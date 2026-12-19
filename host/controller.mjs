import { createHmac, randomBytes } from 'node:crypto'

const maxSessions = 12
const frameMs = 20
// The board can drain for 3 s, then finish a Bluetooth packet and cross the Mac relay.
const transportGraceMs = 5000
const finalizationTimeoutMs = 30_000
const maxUtteranceIds = 4096
const deviceVoiceBytes = 512
export const maxPromptChars = 4000
const changed = 'Conversation changed. Nothing sent.'
const invalidAudio = 'Incomplete audio. Please try again.'
const isUtterance = (value) => typeof value === 'string' && /^[A-Za-z0-9-]{8,40}$/.test(value)
function clip(value, limit, keepEnd = false) {
  const bytes = Buffer.from((value ?? '').replace(/[\x00-\x1f\x7f]/g, ' '))
  if (bytes.length <= limit) return bytes.toString()
  if (keepEnd) {
    let start = bytes.length - limit
    while ((bytes[start] & 0xc0) === 0x80) start++
    return bytes.toString('utf8', start)
  }
  while ((bytes[limit] & 0xc0) === 0x80) limit--
  return bytes.toString('utf8', 0, limit)
}

function displayName(name) {
  const suffix = name.match(/ · [0-9a-f]{6}$/)?.[0]
  if (!suffix) return clip(name, 72)
  return clip(name.slice(0, -suffix.length), 72 - Buffer.byteLength(suffix)) + suffix
}

export function createController({ agents, speech, isUnlocked, preferences, save }) {
  const recordingLimitMs = () => speech ? speech.maxSeconds * 1000 : 0
  const clients = new Set()
  const nonce = randomBytes(32)
  const used = new Set()
  let lockEpoch = 0
  let sessions = [],
    selected = null,
    preferred,
    unlocked = false,
    failure = ''
  let recording,
    refreshTask,
    refreshAgain = false

  function handle(...fields) {
    return createHmac('sha256', nonce).update(JSON.stringify(fields)).digest('hex').slice(0, 12)
  }

  function modeFor(session, voice = false) {
    if (voice && session?.dictation) return 'dictate'
    if (!session || ['approval', 'disconnected'].includes(session.state)) return null
    if (session.actions.includes('send')) return 'send'
    return session.actions.includes(preferences.delivery) ? preferences.delivery : null
  }

  function snapshot() {
    const limit = recordingLimitMs()
    return {
      type: 'snapshot',
      ...preferences,
      selected,
      message: failure,
      speech: limit > 0,
      recordingLimitMs: limit,
      providers: agents.status?.(),
      device: [...clients].some((client) => client.source === 'device'),
      sessions: sessions.map((s) => ({
        id: s.handle,
        revision: s.token,
        voiceRevision: s.voiceToken,
        agent: clip(s.agent, 20),
        project: clip(s.project, 48),
        name: displayName(s.name),
        state: s.state,
        detail: clip(s.detail, 160),
        canTalk: limit > 0 && !!modeFor(s, true),
        canType: !!modeFor(s),
      })),
    }
  }

  function publish(verified = false) {
    const message = snapshot()
    const signature = JSON.stringify(message)
    for (const client of clients) {
      if ((!verified && !client.last) || signature === client.last) continue
      client.last = signature
      client.send(message)
    }
  }

  function sameTarget(job) {
    const current = sessions.find((s) => s.handle === selected)
    return (
      unlocked &&
      clients.has(job.client) &&
      job.client.connected() &&
      recording === job &&
      current?.handle === job.session.handle &&
      (job.mode === 'dictate'
        ? current.dictation === job.session.dictation
        : current.token === job.session.token && modeFor(current) === job.mode)
    )
  }

  function report(job, state, text = '') {
    if (!clients.has(job.client)) return
    const transcript = state === 'partial' || state === 'sending'
    const limit = transcript && job.client.source === 'browser' ? maxPromptChars * 4 : deviceVoiceBytes
    job.client.send({ type: 'voice', utterance: job.utterance, state, text: clip(text, limit, transcript) })
  }

  function stop(job, state, text) {
    if (recording !== job) return
    recording = undefined
    clearTimeout(job.timer)
    if (job.input) job.input.cancel()
    report(job, state, text)
  }

  speech?.onChange?.(() => {
    if (!speech.maxSeconds && (recording?.input || recording?.pending))
      stop(recording, 'error', 'Speech interrupted. Nothing sent.')
    publish()
  })

  async function verifyAccess() {
    try {
      if (await isUnlocked()) return true
      failure = 'Unlock your computer to continue.'
    } catch {
      failure = 'Could not verify the computer is unlocked.'
    }
    lockEpoch++
    unlocked = false
    sessions = []
    selected = null
    await agents.select(null)
    if (recording && !recording.sending) stop(recording, 'error', changed)
    publish(true)
    return false
  }

  async function scan() {
    try {
      const epoch = lockEpoch
      if (!(await verifyAccess())) return
      const rows = await agents.list()
      if (!(await verifyAccess()) || epoch !== lockEpoch) return
      unlocked = true
      failure = ''
      const available = rows.map((s) => ({
        ...s, handle: handle(s.id), token: handle(s.id, s.revision),
        voiceToken: handle(s.id, s.dictation ?? s.revision),
      }))
      if (preferred === undefined && available.length)
        preferred = available.length === 1 ? available[0].handle : null
      const active = available.find((s) => s.handle === preferred)
      sessions = available.slice(0, maxSessions)
      if (active && !sessions.includes(active)) sessions[maxSessions - 1] = active
      const next = active?.handle ?? null
      if (selected !== next) {
        selected = next
        await agents.select(sessions.find((s) => s.handle === selected)?.id ?? null)
        refreshAgain = true
      }
    } catch {
      failure = 'Cannot read sessions. Reconnecting.'
      sessions = []
      unlocked = false
      selected = null
    }
    if (recording && !recording.sending && !sameTarget(recording)) stop(recording, 'error', changed)
    publish(true)
  }

  function refresh({ poll = false } = {}) {
    if (!clients.size) return
    if (refreshTask) {
      if (!poll) refreshAgain = true
      return refreshTask
    }
    refreshTask = (async () => {
      do {
        refreshAgain = false
        await scan()
      } while (refreshAgain && clients.size)
    })().finally(() => {
      refreshTask = undefined
    })
    return refreshTask
  }

  function begin(client, message) {
    if (!isUtterance(message.utterance)) throw new Error('Invalid recording ID.')
    if (used.has(message.utterance)) throw new Error('Recording already handled.')
    if (recording) throw new Error('Another message is in progress.')
    const session = sessions.find((s) => s.handle === selected)
    const voice = message.type === 'begin'
    const mode = modeFor(session, voice)
    const token = voice ? session?.voiceToken : session?.token
    if (!unlocked || !mode || session.handle !== message.id || token !== message.revision) {
      throw new Error(changed)
    }
    const limit = recordingLimitMs()
    if (voice && (!limit || ![16000, 24000].includes(message.sampleRate)))
      throw new Error('Speech is unavailable.')
    if (used.size >= maxUtteranceIds) used.delete(used.values().next().value)
    used.add(message.utterance)
    const job = { client, session, mode, utterance: message.utterance, frames: 0 }
    recording = job
    if (voice) {
      job.maxFrames = limit / frameMs
      job.frameBytes = (message.sampleRate * 2 * frameMs) / 1000
      job.timer = setTimeout(() => stop(job, 'error', 'Recording timed out.'), limit + transportGraceMs)
      // The browser can stream and release before the Mac finishes checking access.
      job.pending = []
      void listen(job, message.sampleRate)
    }
    return job
  }

  async function listen(job, sampleRate) {
    try {
      if (!(await verifyAccess()) || !sameTarget(job)) return stop(job, 'error', changed)
      let latestPreview = 0
      job.input = speech.begin({
        sampleRate,
        async onPartial(text) {
          const preview = ++latestPreview
          if (await verifyAccess() && preview === latestPreview && sameTarget(job) && !job.released)
            report(job, 'partial', text)
        },
      })
      for (const frame of job.pending) job.input.push(frame)
      job.pending = undefined
      if (job.released) void finish(job)
      else report(job, 'listening')
    } catch (error) {
      stop(job, 'error', error.message)
    }
  }

  function audio(job, frame) {
    // A canceled recording can still have frames in transit. Preserve the original reason.
    if (!job || job.released) return
    if (job.frames >= job.maxFrames) throw new Error('Recording limit reached. Try a shorter prompt.')
    if (frame.length !== 4 + job.frameBytes || frame.readUInt32LE(0) !== job.frames) throw new Error(invalidAudio)
    if (job.pending) job.pending.push(frame.subarray(4))
    else job.input.push(frame.subarray(4))
    job.frames++
  }

  async function finish(job, typed) {
    job.released = true
    if (job.pending) return
    clearTimeout(job.timer)
    job.timer = setTimeout(() => stop(job, 'error', 'Transcription timed out.'), finalizationTimeoutMs)
    try {
      if (job.input) report(job, 'transcribing')
      const text = job.input ? await job.input.finish() : typed
      job.input = undefined
      if (recording !== job) return
      if (typeof text !== 'string' || !text.trim() || text.length > maxPromptChars || text.includes('\0')) {
        return stop(job, 'error', 'No usable prompt. Please try again.')
      }
      if (job.mode !== 'dictate') await refresh()
      if (!sameTarget(job)) return stop(job, 'error', changed)
      const { id, revision, dictation } = job.session
      const result = await agents.send({
        id,
        revision: job.mode === 'dictate' ? dictation : revision,
        mode: job.mode,
        text: text.trim(),
        canSend: async () => (await verifyAccess()) && sameTarget(job),
        onDispatch() {
          clearTimeout(job.timer)
          job.sending = true
          report(job, 'sending', text)
        },
      })
      stop(job, result.status)
      await refresh()
    } catch (error) {
      stop(job, 'error', error.message)
    }
  }

  function connect(send, source, connected = () => true) {
    const client = { send, source, connected }
    clients.add(client)
    void refresh()
    function receive(message) {
      if (!clients.has(client) || !client.last) return
      if (source === 'control' && message?.type !== 'select' && message?.type !== 'companion')
        return send({ type: 'error', message: 'Use the device for dictation.' })
      const job = recording?.client === client ? recording : undefined
      const startsJob = message?.type === 'begin' || message?.type === 'prompt'
      if (startsJob && job && job.utterance === message.utterance) return
      try {
        if (Buffer.isBuffer(message)) return audio(job, message)
        if (!message || typeof message !== 'object') throw new Error('Invalid message.')
        switch (message.type) {
          case 'prompt':
            if (source !== 'browser' || typeof message.text !== 'string') throw new Error('Invalid prompt.')
            void finish(begin(client, message), message.text)
            return
          case 'begin':
            begin(client, message)
            return
          case 'end':
            if (!job || job.released || message.utterance !== job.utterance) return
            if (!job.frames || message.frames !== job.frames) throw new Error(invalidAudio)
            void finish(job)
            return
          case 'cancel':
            if (job && !job.sending && job.utterance === message.utterance)
              stop(job, 'canceled', 'Nothing sent.')
            return
          case 'select': {
            const session = sessions.find((s) => s.handle === message.id)
            if (!session || recording) throw new Error('Selection unavailable.')
            preferred = session.handle
            selected = session.handle
            publish()
            void agents.select(session.id).then(refresh, () => {
              selected = null
              void refresh()
            })
            return
          }
          case 'companion':
          case 'delivery': {
            if (recording) throw new Error('Finish your message first.')
            if (message.type === 'delivery' && message.mode === 'queue')
              throw new Error('Queue is available in the simulator only.')
            const update =
              message.type === 'companion' && ['Pip', 'Tuck'].includes(message.name)
                ? { companion: message.name }
                : message.type === 'delivery' && message.mode === 'steer'
                  ? { delivery: message.mode }
                  : null
            if (!update) throw new Error('Unknown preference.')
            const next = { ...preferences, ...update }
            save(next)
            preferences = next
            publish()
            return
          }
          default:
            throw new Error('Unknown message.')
        }
      } catch (error) {
        const utterance = message?.utterance
        if (job && !startsJob && !job.sending) return stop(job, 'error', error.message)
        if (isUtterance(utterance)) return report({ client, utterance }, 'error', error.message)
        send({ type: 'error', message: clip(error.message, 120) })
      }
    }
    function disconnect() {
      if (!clients.delete(client)) return
      if (recording?.client === client && !recording.sending) stop(recording, 'canceled')
      if (source === 'device') publish()
    }
    return { receive, disconnect }
  }

  return { connect, refresh }
}
