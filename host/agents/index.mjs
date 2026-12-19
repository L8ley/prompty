import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { discover, dispatch } from './codex.mjs'
import { claudeSessions, forward } from './sessions.mjs'
import { commandJson, connectCodex } from './socket.mjs'

const claudeIntervalMs = 4_000
const celebrationMs = 1_500
const changed = 'Conversation changed. Nothing sent.'
const unknown = 'No receipt. Check your computer before trying again.'

export function createAgents({ roots, onChange, onError, allowIdle = false, env = process.env }) {
  const status = { codex: 'unavailable', claude: 'unavailable' }
  const questions = new Map()
  let allowed, client, generation, selected, pin, activeTurn, celebration
  let closed = false
  let scanning, sending = false
  let listing, claudeRows = [], nextClaudeScan = 0

  function resetPin() {
    const runtime = randomUUID()
    pin = { runtime, epoch: runtime }
    activeTurn = celebration = undefined
  }

  function event(method, params) {
    if (!pin?.threadId || params?.threadId !== pin.threadId) return
    if (!['thread/status/changed', 'thread/closed', 'thread/settings/updated', 'serverRequest/resolved'].includes(method)) return
    // A reloaded thread can retain both its thread ID and its session ID.
    if (method === 'thread/closed' || params.status?.type === 'notLoaded') resetPin()
    else pin.epoch = randomUUID()
    onChange()
  }

  function disconnect(instance) {
    if (generation !== instance || !client) return
    status.codex = 'unavailable'
    client = null
    resetPin()
    if (!closed) onChange()
  }

  async function codex() {
    try {
      if (!client) {
        const instance = randomUUID()
        const connection = await connectCodex(env, event, () => disconnect(instance))
        if (!connection) return []
        if (closed) {
          connection.close()
          return []
        }
        generation = instance
        client = connection
        status.codex = client.canWrite ? 'connected' : 'read-only'
      }
      const current = pin
      const { rows, target } = await discover(client, {
        ...options(), questions: client.supportsQuestionHistory ? questions : undefined, onError,
      })
      if (target && current === pin) {
        const row = target.row
        if (row.state === 'idle' && row.lastCompletedTurn && row.lastCompletedTurn === activeTurn) {
          celebration = { token: activeTurn, until: Date.now() + celebrationMs }
        }
        activeTurn = row.currentTurn
        if (celebration?.token === row.lastCompletedTurn && Date.now() < celebration?.until) row.state = 'completed'
      }
      return rows
    } catch {
      onError(new Error('Cannot read Codex. Check your local daemon.'))
      status.codex = 'unavailable'
      resetPin()
      client?.close()
      client = null
      return []
    }
  }

  function options() {
    return { roots: allowed, selected, generation, allowIdle, pin }
  }

  async function claude(force = false) {
    try {
      if (force || Date.now() >= nextClaudeScan) {
        nextClaudeScan = Date.now() + claudeIntervalMs
        listing = await commandJson('claude', ['agents', '--json'], env)
      }
      if (listing === undefined) return { rows: [] }
      const result = await claudeSessions(allowed, listing, selected, allowIdle && env.HOME)
      status.claude = 'connected'
      claudeRows = result.rows
      return result
    } catch (error) {
      status.claude = 'unavailable'
      listing = undefined
      claudeRows = []
      if (error.code !== 'ENOENT') onError(new Error('Cannot read Claude Code agents.'))
      return { rows: [] }
    }
  }

  async function scan() {
    if (closed || !roots.length) return []
    allowed ??= await Promise.all(roots.map(root => realpath(root)))
    const [codexRows, { rows }] = await Promise.all([codex(), claude()])
    return [...codexRows, ...rows]
  }

  return {
    status: () => ({ ...status }),
    async list() {
      scanning ??= scan().finally(() => { scanning = undefined })
      return scanning
    },
    async select(id) {
      if (selected === id) return
      selected = id
      resetPin()
      onChange()
    },
    async send({ id, revision, mode, text, canSend, onDispatch }) {
      if (closed || sending || !id || selected !== id || typeof text !== 'string' || !text.trim()) {
        throw new Error(changed)
      }
      const connection = client
      sending = true
      try {
        if (claudeRows.some(row => row.id === id)) {
          const { target } = await claude(true)
          if (target?.row.id !== id || mode !== 'send' || revision !== target.row.revision ||
              await canSend?.() !== true || closed || selected !== id) throw new Error(changed)
          onDispatch?.()
          try {
            await forward(target.channel, text)
          } catch {
            throw new Error(unknown)
          }
          return { status: 'forwarded' }
        }
        const current = pin
        if (!connection || !current?.threadId) throw new Error(changed)
        let target
        for (;;) {
          const result = await discover(connection, { ...options(), onlyThreadId: current.threadId })
            .catch(() => { throw new Error(changed) })
          target = result.target
          if (!target) throw new Error(changed)
          const { row } = target
          const matches = mode === 'dictate'
            ? row.dictation && row.dictation === revision
            : row.revision === revision && row.actions.includes(mode)
          if (!matches || await canSend?.() !== true || closed || connection !== client || current !== pin)
            throw new Error(changed)
          // A new turn can also change projects. Only dictation can follow it.
          if (target.epoch === current.epoch) break
          if (mode !== 'dictate') throw new Error(changed)
        }
        onDispatch?.()
        current.epoch = randomUUID()
        try {
          await dispatch(connection, target, mode, text)
        } catch {
          throw new Error(unknown)
        }
        return { status: 'sent' }
      } finally {
        sending = false
        onChange()
      }
    },
    async close() {
      closed = true
      client?.close()
      await scanning
    },
  }
}
