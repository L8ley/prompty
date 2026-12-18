import { handle, session, uuid } from './sessions.mjs'

const pageLimit = 100
const maxPages = 50
const restricted = new Set(['enteredReviewMode', 'exitedReviewMode', 'contextCompaction'])

async function* pages(client, method, params = {}) {
  let cursor
  for (let page = 0; page < maxPages; page++) {
    const { data, nextCursor } = await client.call(method, { ...params, cursor, limit: pageLimit })
    if (!Array.isArray(data) || data.length > pageLimit) throw new Error('Invalid Codex page')
    yield data
    if (nextCursor == null) return
    if (typeof nextCursor !== 'string' || nextCursor === cursor) break
    cursor = nextCursor
  }
  throw new Error('Invalid Codex pagination')
}

function activity(status) {
  switch (status?.type) {
    case 'systemError': return 'error'
    case 'idle': return 'idle'
    case 'active':
      if (!Array.isArray(status.activeFlags)) return
      if (status.activeFlags.includes('waitingOnApproval')) return 'approval'
      if (status.activeFlags.length) return 'waiting'
      // Observers can see an active thread while its running tool is absent from the turn summary.
      return 'working'
  }
}

const maxPreview = 90
function preview(items) {
  const last = items.findLast(item => item.type === 'agentMessage')
  if (last?.questions?.length || last?.moderation != null || last?.phase === 'commentary') return
  const text = last?.text
  if (typeof text === 'string' && text.length <= maxPreview &&
      /^[\p{L}\p{M} ,.'!?-]+$/u.test(text) && !/\b(secret|password|key|token|passphrase)\b/i.test(text)) return text
}

async function inspect(client, entry, metadata, { generation, revision, allowIdle }) {
  const threadId = metadata.id
  const { data } = await client.call('thread/turns/list', { threadId, limit: 1, itemsView: 'summary' })
  const { thread } = await client.call('thread/read', { threadId })
  if (thread?.id !== threadId || thread.cwd !== metadata.cwd || thread.parentThreadId ||
      thread.sessionId !== metadata.sessionId || !Array.isArray(data)) return
  const state = activity(thread.status)
  if (!state) return
  const row = { ...entry, state }
  const turn = data[0]
  const epoch = revision(threadId)
  row.revision = handle(generation, entry.id, epoch, turn?.id, turn?.status, state)
  const destination = { threadId, turnId: turn?.id, epoch, row }
  if (state === 'approval' || state === 'waiting') {
    row.detail = state === 'approval' ? 'Review on your computer' : 'Answer on your computer'
  }
  if (!turn || !uuid.test(turn.id) || !Array.isArray(turn.items) ||
      !turn.items.every(item => typeof item?.type === 'string')) return destination
  const environments = thread.environments
  const local = environments?.length === 1 && environments[0].environmentId === 'local' &&
    environments[0].cwd === thread.cwd
  const writable = local && client.canWrite && thread.canAcceptDirectInput === true
  if (writable && allowIdle) row.dictation = handle(generation, entry.id, thread.sessionId)
  const token = handle(generation, entry.id, turn.id)
  if (turn.items.some(item => restricted.has(item.type))) return destination

  if (turn.status === 'inProgress' && ['working', 'waiting', 'approval'].includes(state)) {
    row.currentTurn = token
    if (state === 'working' && writable) row.actions.push('steer')
  }
  if (state === 'idle' && turn.status === 'completed') {
    row.lastCompletedTurn = token
    row.detail = preview(turn.items)
    if (row.detail?.trimEnd().endsWith('?')) row.state = 'waiting'
    if (writable && allowIdle) row.actions.push('send')
  }
  if (state === 'idle' && turn.status === 'failed') row.state = 'error'
  if (state === 'idle' && turn.status === 'interrupted') row.detail = 'Stopped'
  return destination
}

// Already-loaded threads accept input directly. Resuming could reopen an unloaded
// thread and would make this client a recipient for native approval requests.
export async function discover(client, options) {
  const { roots, selected, generation } = options
  const rows = []
  let target
  for await (const ids of pages(client, 'thread/loaded/list')) {
    if (!ids.length) continue
    if (!ids.every(id => typeof id === 'string' && uuid.test(id))) throw new Error('Invalid thread ID')
    const params = { includedThreadIds: ids, currentAccountOnly: true, useStateDbOnly: true }
    for await (const threads of pages(client, 'thread/list', params)) {
      for (const thread of threads) {
        if (!ids.includes(thread?.id) || thread.parentThreadId || thread.agentRole || thread.ephemeral ||
            !['cli', 'vscode', 'appServer'].includes(thread.source) ||
            typeof thread.preview !== 'string' || !thread.preview.trim()) continue
        const state = activity(thread.status)
        if (!state) continue
        const entry = await session(roots, 'Codex', thread.id, thread.cwd, thread.name)
        if (!entry) continue
        if (entry.id !== selected) {
          rows.push({ ...entry, state, revision: handle(generation, thread.id, state) })
          continue
        }
        target = await inspect(client, entry, thread, options)
        if (target) rows.push(target.row)
      }
    }
  }
  return { rows, target }
}

export async function dispatch(client, target, mode, text) {
  const { threadId, turnId } = target
  const input = [{ type: 'text', text, text_elements: [] }]
  if (mode === 'steer') {
    const receipt = await client.call('turn/steer', { threadId, input, expectedTurnId: turnId })
    if (receipt.turnId !== turnId) throw new Error('Unexpected steering receipt')
  } else {
    // Codex chooses atomically whether to steer the current turn or start a follow-up.
    const receipt = await client.call('turn/start', { threadId, input })
    if (!uuid.test(receipt.turn?.id)) throw new Error('Unexpected turn receipt')
  }
}
