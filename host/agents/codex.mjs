import { handle, session, uuid } from './sessions.mjs'

const pageLimit = 100
const maxPages = 50
const restricted = new Set(['enteredReviewMode', 'exitedReviewMode', 'contextCompaction'])

async function* pages(client, method, params = {}) {
  let cursor = params.cursor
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
      if (status.activeFlags.includes('waitingOnUserInput')) return 'waiting'
      if (status.activeFlags.includes('waitingOnApproval')) return 'approval'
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

function collectQuestions(pending, item) {
  if (item.type === 'agentMessage' && item.delivery === 'async' && Array.isArray(item.questions)) {
    for (const index of item.questions.keys()) {
      pending.add(JSON.stringify(['request_user_input_async', item.id, index]))
    }
  }
  // CLI submissions carry a client ID and dismiss the tray. Direct turn/start dictation leaves it open.
  if (!pending.size || item.type !== 'userMessage' || !item.clientId || !Array.isArray(item.content)) return
  const text = item.content.find(part => part?.type === 'text')?.text
  const reply = /^<send_user_message_question_reply>\s*(\[.*\])\s*<\/send_user_message_question_reply>$/s.exec(text)
  if (!reply) {
    pending.clear()
    return
  }
  let answers
  try {
    answers = JSON.parse(reply[1])
  } catch (error) {
    if (error instanceof SyntaxError) return
    throw error
  }
  if (!Array.isArray(answers)) return
  for (const answer of answers) {
    if (typeof answer?.answer === 'string') pending.delete(answer.questionItemId)
  }
}

async function latestTurn(client, threadId, itemsView) {
  const { data } = await client.call('thread/turns/list', { threadId, limit: 1, itemsView })
  if (!Array.isArray(data)) throw new Error('Invalid Codex turns')
  return data[0] ?? null
}

// Turn summaries omit replies and can replace a question with a later message.
async function hasOpenQuestions(client, { questions, onError }, threadId, turn) {
  const previous = questions.get(threadId)
  try {
    if (turn === undefined) turn = await latestTurn(client, threadId, 'notLoaded')
    if (turn?.status !== 'inProgress' || !uuid.test(turn.id)) {
      questions.delete(threadId)
      return false
    }
    const sameTurn = previous?.turnId === turn.id
    const pending = new Set(sameTurn ? previous.pending : [])
    let anchor = sameTurn ? previous.anchor : undefined
    const params = {
      threadId, turnId: turn.id, cursor: anchor ? { type: 'item', itemId: anchor } : undefined,
      deferImages: true, deferOutput: { commandExecution: true, mcpToolCall: true },
    }
    for await (const entries of pages(client, 'thread/items/list', params)) {
      for (const { item, turnId } of entries) {
        if (turnId !== turn.id || typeof item?.id !== 'string') throw new Error('Invalid Codex item')
        collectQuestions(pending, item)
        if (item.completedAtMs != null || item.type === 'userMessage' || item.questions?.length) anchor = item.id
      }
    }
    questions.set(threadId, { turnId: turn.id, pending, anchor })
    return pending.size > 0
  } catch (error) {
    onError(new Error('Cannot refresh Codex questions.', { cause: error }))
    if (!previous || (turn && previous.turnId !== turn.id)) return false
    previous.anchor = undefined
    return previous.pending.size > 0
  }
}

async function inspect(client, entry, metadata, turn, { generation, pin }) {
  const threadId = metadata.id
  const { epoch, runtime } = pin
  const { thread } = await client.call('thread/read', { threadId })
  if (thread?.id !== threadId || thread.cwd !== metadata.cwd || thread.parentThreadId ||
      thread.sessionId !== metadata.sessionId) return
  const state = activity(thread.status)
  if (!state) return
  const row = { ...entry, state }
  const sessionKey = handle(generation, entry.id, thread.sessionId, runtime)
  row.revision = handle(sessionKey, epoch, turn?.id, turn?.status, state)
  const destination = { threadId, turnId: turn?.id, epoch, row }
  if (state === 'approval' || state === 'waiting') {
    row.detail = state === 'approval' ? 'Review on your computer' : 'Answer on your computer'
  }
  if (!turn || !uuid.test(turn.id) || !Array.isArray(turn.items) ||
      !turn.items.every(item => typeof item?.type === 'string')) return destination
  const environments = thread.environments
  const local = environments?.length === 1 && environments[0].environmentId === 'local' &&
    environments[0].cwd === thread.cwd
  const writable = local && client.canWrite && thread.canAcceptDirectInput === true &&
    typeof thread.sessionId === 'string' && thread.sessionId.length > 0
  if (writable) row.dictation = sessionKey
  const token = handle(generation, entry.id, turn.id)
  if (turn.items.some(item => restricted.has(item.type))) return destination

  if (turn.status === 'inProgress' && ['working', 'waiting', 'approval'].includes(state)) {
    row.currentTurn = token
    if (state === 'working' && writable && !thread.status.activeFlags.length) row.actions.push('steer')
  }
  if (state === 'idle' && turn.status === 'completed') {
    row.lastCompletedTurn = token
    row.detail = preview(turn.items)
    if (writable) row.actions.push('send')
  }
  if (state === 'idle' && turn.status === 'failed') row.state = 'error'
  if (state === 'idle' && turn.status === 'interrupted') row.detail = 'Stopped'
  return destination
}

// Already-loaded threads accept input directly. Resuming could reopen an unloaded
// thread and would make this client a recipient for native approval requests.
export async function discover(client, options) {
  const { roots, selected, generation, questions, onlyThreadId } = options
  const rows = []
  const loaded = new Set()
  let target
  for await (const page of pages(client, 'thread/loaded/list')) {
    const ids = onlyThreadId ? page.filter(id => id === onlyThreadId) : page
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
        if (thread.status.type === 'active') loaded.add(thread.id)
        let row = { ...entry, state, revision: handle(generation, thread.id, state) }
        let turn
        if (entry.id === selected) {
          options.pin.threadId = thread.id
          turn = await latestTurn(client, thread.id, 'summary')
          target = await inspect(client, entry, thread, turn, options)
          if (!target) continue
          row = target.row
        }
        if (questions && ['working', 'approval'].includes(row.state) &&
            await hasOpenQuestions(client, options, thread.id, turn)) {
          row.state = 'waiting'
          row.detail = 'Answer on your computer'
        }
        rows.push(row)
      }
    }
    if (onlyThreadId) break
  }
  if (questions) {
    for (const id of questions.keys()) if (!loaded.has(id)) questions.delete(id)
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
