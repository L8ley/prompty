import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { WebSocketServer } from 'ws'
import { createController } from '../controller.mjs'
import { createAgents } from './index.mjs'

async function setup(t) {
  const root = await realpath(await mkdtemp('/tmp/agents-'))
  const socketPath = root + '/socket'
  const server = createServer()
  const ws = new WebSocketServer({ server })
  server.listen(socketPath)
  await once(server, 'listening')
  const env = { PATH: root, socketPath, version: '0.178.0', claude: '[]' }
  const codex = `#!/bin/sh
printf '{"status":"running","socketPath":"%s","appServerVersion":"%s"}' "$socketPath" "$version"`
  await writeFile(root + '/codex', codex, { mode: 0o700 })
  await writeFile(root + '/claude', '#!/bin/sh\necho "$claude"', { mode: 0o700 })
  const thread = {
    id: randomUUID(), sessionId: randomUUID(), cwd: root, source: 'cli', preview: 'hidden prompt',
    status: { type: 'active', activeFlags: [] }, canAcceptDirectInput: true,
    environments: [{ environmentId: 'local', cwd: root }],
  }
  const turn = { id: randomUUID(), items: [], status: 'inProgress' }
  const writes = [], errors = []
  const threads = [thread]
  const boundary = { env, root, thread, threads, turn, writes, errors, unreadableIds: [] }
  ws.on('connection', socket => {
    boundary.socket = socket
    socket.on('message', frame => {
      const { id, method, params } = JSON.parse(frame.toString())
      let result
      switch (method) {
        case 'initialize': result = { userAgent: boundary.userAgent ?? 'prompty/0.178.0 (fixture)' }; break
        case 'initialized': return
        case 'thread/loaded/list':
          result = { data: boundary.unloaded ? [] : [...threads.map(t => t.id), ...boundary.unreadableIds] }
          break
        case 'thread/list':
          if (params.includedThreadIds.some(id => boundary.unreadableIds.includes(id))) {
            return socket.send(JSON.stringify({ id, error: { code: -32603 } }))
          }
          result = { data: boundary.hidden && params.currentAccountOnly ? [] : threads.filter(t => params.includedThreadIds.includes(t.id)) }
          break
        case 'thread/turns/list':
          if (params.threadId === boundary.stalledThread) return t.mock.timers.runAll()
          if (params.threadId === boundary.turnError) return socket.send(JSON.stringify({ id, error: { code: -32603 } }))
          result = { data: [turn] }
          break
        case 'thread/items/list': {
          if (boundary.historyError) return socket.send(JSON.stringify({ id, error: { code: -32602 } }))
          const items = boundary.history ?? []
          const start = params.cursor ? items.findIndex(item => item.id === params.cursor.itemId) + 1 : 0
          result = { data: items.slice(start).map(item => ({ turnId: turn.id, item })) }
          break
        }
        case 'thread/read':
          boundary.onRead?.()
          result = { thread: threads.find(t => t.id === params.threadId) }
          break
        case 'turn/start':
        case 'turn/steer':
          writes.push({ method, params })
          if (boundary.lost) return socket.terminate()
          result = { turn, turnId: turn.id }
          break
        default: assert.fail('Unexpected RPC ' + method)
      }
      socket.send(JSON.stringify({ id, result }))
      if (method === 'thread/read' && boundary.closeAfterRead) {
        socket.send(JSON.stringify({ method: 'thread/closed', params: { threadId: thread.id } }))
      }
    })
  })
  const agents = createAgents({
    roots: [root], onError: e => errors.push(e.message), onChange: () => boundary.onChange?.(), env,
  })
  t.after(async () => {
    await agents.close()
    ws.close()
    server.close()
    await rm(root, { recursive: true, force: true })
  })
  boundary.agents = agents
  boundary.selected = async () => {
    const [row] = await agents.list()
    agents.select(row.id)
    return (await agents.list())[0]
  }
  boundary.send = (row, mode = 'steer', canSend = () => true) => agents.send({
    id: row.id, revision: mode === 'dictate' ? row.dictation : row.revision, mode, text: 'Change this', canSend,
  })
  boundary.notify = async (method, status) => {
    boundary.socket.send(JSON.stringify({ method, params: { threadId: thread.id, status } }))
    // Wait for a round trip so the client sees the event before the access check returns.
    await agents.list()
  }
  return boundary
}

test('a busy Codex thread shows work even when its running command is missing from the summary', async t => {
  const { agents, selected, turn } = await setup(t)
  turn.items = [{ type: 'userMessage' }]
  assert.equal((await agents.list())[0].state, 'working')
  assert.equal((await selected()).state, 'working')
  for (const status of ['inProgress', 'completed']) {
    turn.items = [{ type: 'commandExecution', status }]
    assert.equal((await agents.list())[0].state, 'working')
  }
})

test('rechecks current status before sending and hides unrelated content', async t => {
  const { selected, thread, turn, send, agents, writes } = await setup(t)
  const row = await selected()
  assert.deepEqual(row.actions, ['steer'])
  assert.ok(!JSON.stringify(row).includes(thread.preview))
  turn.items = [{ type: 'commandExecution', status: 'inProgress' }]
  for (const [flag, state] of [['waitingOnApproval', 'approval'], ['waitingOnUserInput', 'waiting']]) {
    thread.status.activeFlags = [flag]
    const [blocked] = await agents.list()
    assert.equal(blocked.state, state)
    assert.deepEqual(blocked.actions, [])
    await assert.rejects(send(row))
    await assert.rejects(send(blocked, 'send'))
  }
  thread.status.activeFlags = []
  for (const type of ['enteredReviewMode', 'contextCompaction']) {
    turn.items = [{ type }]
    await assert.rejects(send(row))
  }
  turn.items = []
  await assert.rejects(send(row, 'steer', () => false))
  await assert.rejects(send(row, 'queue'))
  await assert.rejects(send(row, 'send'))
  turn.id = randomUUID()
  await assert.rejects(send(row))
  assert.deepEqual(writes, [])
})

test('plain replies stay idle and allow follow-ups without exposing sensitive previews', async t => {
  const { selected, thread, turn } = await setup(t)
  thread.status = { type: 'idle' }
  turn.status = 'completed'
  for (const [text, state, detail] of [
    ["Received! How's the animation looking now?", 'idle', "Received! How's the animation looking now?"],
    ['Run tests?', 'idle', 'Run tests?'],
    ['Finished.', 'idle', 'Finished.'],
    ['Paste the password?', 'idle', undefined],
  ]) {
    turn.items = [{ type: 'agentMessage', text }]
    const row = await selected()
    assert.equal(row.state, state)
    assert.equal(row.detail, detail)
    assert.deepEqual(row.actions, ['send'])
  }
})

function reply(id, index) {
  const questionItemId = JSON.stringify(['request_user_input_async', id, index])
  const answers = JSON.stringify([{ answer: 'Private reply', questionItemId }])
  const text = `<send_user_message_question_reply>\n${answers}\n</send_user_message_question_reply>`
  return { type: 'userMessage', id: randomUUID(), clientId: randomUUID(), content: [{ type: 'text', text }] }
}

test('Codex holds the question until all matching answers arrive, even while work continues', async t => {
  const fixture = await setup(t)
  const { agents, selected, thread, turn } = fixture
  const ask = {
    type: 'agentMessage', delivery: 'async', phase: 'final_answer', id: 'call_one',
    questions: [{ title: 'First' }, { title: 'Second' }], text: 'Private questions',
  }
  turn.items = [ask]
  fixture.history = [ask]
  const open = await selected()
  assert.equal(open.state, 'waiting')
  assert.equal(open.detail, 'Answer on your computer')
  assert.ok(!JSON.stringify(open).includes('Private'))
  assert.ok(open.dictation)
  fixture.history.push(reply('call_one', 0), reply('different', 1), {
    type: 'userMessage', id: randomUUID(), clientId: null, content: [{ type: 'text', text: 'Keep going' }],
  })
  turn.items = [{ type: 'agentMessage', text: 'Still working', phase: 'commentary' }]
  assert.equal((await agents.list())[0].state, 'waiting')
  agents.select(null)
  assert.equal((await agents.list())[0].state, 'waiting')
  agents.select(open.id)
  assert.equal((await agents.list())[0].state, 'waiting')
  thread.status.activeFlags = ['waitingOnApproval']
  assert.equal((await agents.list())[0].state, 'waiting')
  fixture.history.push(reply('call_one', 1))
  assert.equal((await agents.list())[0].state, 'approval')
  thread.status.activeFlags = ['waitingOnUserInput']
  assert.equal((await agents.list())[0].state, 'waiting')
  thread.status.activeFlags = []
  assert.equal((await agents.list())[0].state, 'working')
  turn.items = [ask]
  assert.equal((await agents.list())[0].state, 'working')
})

test('the Codex question tray closes when a turn ends', async t => {
  for (const status of ['completed', 'interrupted', 'failed']) {
    const fixture = await setup(t)
    const { agents, selected, thread, turn } = fixture
    turn.items = [{ type: 'agentMessage', delivery: 'async', id: 'call_two', questions: [{ title: 'Choose' }] }]
    fixture.history = turn.items
    assert.equal((await selected()).state, 'waiting')
    turn.status = status
    thread.status = { type: 'idle' }
    turn.items = [{ type: 'agentMessage', text: 'Done.' }]
    const [row] = await agents.list()
    assert.equal(row.state, { completed: 'completed', interrupted: 'idle', failed: 'error' }[status])
  }
})

test('a terminal submission clears the tray while agent updates and direct dictation leave it open', async t => {
  const fixture = await setup(t)
  const { agents, selected, turn } = fixture
  const ask = { type: 'agentMessage', delivery: 'async', id: 'first', questions: [{ title: 'Choose' }] }
  const message = { type: 'userMessage', id: randomUUID(), clientId: null, content: [{ type: 'text', text: 'Go' }] }
  turn.items = [{ type: 'agentMessage', id: 'update', text: 'Progress.' }]
  fixture.history = [ask, turn.items[0], message]
  assert.equal((await agents.list())[0].state, 'waiting')
  assert.equal((await selected()).state, 'waiting')
  fixture.history.push({ ...message, id: randomUUID(), clientId: randomUUID() })
  turn.items = [ask]
  assert.equal((await agents.list())[0].state, 'working')
  fixture.history.push({ ...ask, id: 'next' })
  assert.equal((await agents.list())[0].state, 'waiting')
  turn.id = randomUUID()
  fixture.history = [message]
  assert.equal((await agents.list())[0].state, 'working')
})

test('a rejected question history read keeps the session available and does not clear a prompt', async t => {
  const fixture = await setup(t)
  const { agents, selected, errors } = fixture
  fixture.history = [{ type: 'agentMessage', delivery: 'async', id: 'ask', questions: [{ title: 'Choose' }] }]
  const open = await selected()
  assert.equal(open.state, 'waiting')
  fixture.historyError = true
  const [row] = await agents.list()
  assert.equal(row?.state, 'waiting')
  assert.equal(row.dictation, open.dictation)
  assert.equal(errors.length, 1)
  fixture.historyError = false
  fixture.history.push(reply('ask', 0))
  assert.equal((await agents.list())[0].state, 'working')
})

test('switching publishes only the inspected selection, even during a scan', async t => {
  const fixture = await setup(t)
  const { agents, thread, threads } = fixture
  threads.push({ ...thread, id: randomUUID(), sessionId: randomUUID(), canAcceptDirectInput: false })
  const controller = createController({
    agents, isUnlocked: async () => true, speech: { maxSeconds: 120 }, preferences: { companion: 'Pip' },
  })
  fixture.onChange = () => controller.refresh()
  const messages = []
  const board = controller.connect(message => messages.push(message), 'device')
  t.after(board.disconnect)
  await controller.refresh({ poll: true })
  const [first, second] = messages.pop().sessions
  const poll = controller.refresh({ poll: true })
  board.receive({ type: 'select', id: first.id })
  await poll
  assert.deepEqual(messages.map(m => [m.selected, m.sessions[0].canTalk]), [[first.id, true]])
  messages.length = 0
  fixture.onRead = () => {
    fixture.onRead = undefined
    board.receive({ type: 'select', id: second.id })
  }
  await controller.refresh()
  assert.deepEqual(messages.map(m => [m.selected, m.sessions[1].canTalk]), [[second.id, false]])
  messages.length = 0
  fixture.closeAfterRead = true
  fixture.onRead = () => { fixture.unloaded = true }
  board.receive({ type: 'select', id: first.id })
  await controller.refresh({ poll: true })
  assert.deepEqual(messages.map(m => m.selected), [null])
})

test('an unrelated turn read failure preserves dictation, a failed target check blocks it', async t => {
  const fixture = await setup(t)
  const { agents, selected, send, thread, threads, writes, errors } = fixture
  const other = { ...thread, id: randomUUID(), sessionId: randomUUID() }
  threads.push(other)
  const row = await selected()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const failure of ['turnError', 'stalledThread']) {
    fixture[failure] = other.id
    const [current] = await agents.list()
    assert.equal(current?.dictation, row.dictation, failure)
    fixture[failure] = undefined
  }
  assert.equal(errors.length, 2)
  await send(row, 'dictate')
  fixture.turnError = thread.id
  await assert.rejects(send(row, 'dictate'), /Nothing sent/)
  assert.deepEqual(writes.map(write => write.params.threadId), [thread.id])
})

test('unknown Codex activity flags do not signal a question or authorize steering', async t => {
  const { thread, selected } = await setup(t)
  thread.status.activeFlags = ['unrecognized']
  const row = await selected()
  assert.equal(row.state, 'working')
  assert.deepEqual(row.actions, [])
})

test('dictation uses one ordinary input on the selected Codex thread in every turn state', async t => {
  const { agents, selected, send, thread, turn, writes } = await setup(t)
  const row = await selected()
  assert.ok(row.dictation)
  for (const status of [
    { type: 'idle' },
    { type: 'active', activeFlags: [] },
    { type: 'active', activeFlags: ['waitingOnUserInput'] },
    { type: 'active', activeFlags: ['waitingOnApproval'] },
  ]) {
    thread.status = status
    turn.status = status.type === 'idle' ? 'completed' : 'inProgress'
    turn.id = randomUUID()
    await send(row, 'dictate')
    assert.deepEqual(writes.splice(0), [{
      method: 'turn/start',
      params: { threadId: thread.id, input: [{ type: 'text', text: 'Change this', text_elements: [] }] },
    }])
  }
  await assert.rejects(send(row, 'dictate', () => false))
  thread.sessionId = randomUUID()
  await assert.rejects(send(row, 'dictate'))
  thread.sessionId = ''
  thread.status.activeFlags = []
  const [unverified] = await agents.list()
  assert.equal(unverified.dictation, undefined)
  assert.deepEqual(unverified.actions, [])
  thread.sessionId = randomUUID()
  thread.canAcceptDirectInput = false
  await assert.rejects(send({ ...row, dictation: undefined }, 'dictate'))
  assert.deepEqual(writes, [])
})

test('dictation checks only the pinned thread and still requires account and project access', async t => {
  const fixture = await setup(t)
  const { selected, thread, root, send, writes } = fixture
  const row = await selected()
  fixture.unreadableIds.push(randomUUID())
  assert.deepEqual(await send(row, 'dictate'), { status: 'sent' })
  fixture.hidden = true
  await assert.rejects(send(row, 'dictate'), /Nothing sent/)
  fixture.hidden = false
  thread.cwd = root + '/outside'
  thread.environments[0].cwd = thread.cwd
  await symlink('/tmp', thread.cwd)
  await assert.rejects(send(row, 'dictate'), /Nothing sent/)
  assert.deepEqual(writes.map(write => write.params.threadId), [thread.id])
})

test('a status change during the final access check keeps dictation and invalidates a typed draft', async t => {
  const { selected, notify, thread, turn, send, writes } = await setup(t)
  const row = await selected()
  const changeTurn = async (canAcceptDirectInput = true) => {
    turn.id = randomUUID()
    thread.canAcceptDirectInput = canAcceptDirectInput
    await notify('thread/status/changed', thread.status)
    return true
  }
  await assert.rejects(send(row, 'steer', changeTurn), /Nothing sent/)
  let remainingTurns = 2
  const advanceTurns = () => remainingTurns-- > 0 ? changeTurn() : true
  assert.deepEqual(await send(row, 'dictate', advanceTurns), { status: 'sent' })
  await assert.rejects(send(row, 'dictate', () => changeTurn(false)), /Nothing sent/)
  assert.deepEqual(writes.map(write => [write.method, write.params.threadId]), [['turn/start', thread.id]])
})

test('revoking access while checking an intervening turn prevents dispatch', async t => {
  const fixture = await setup(t)
  const { selected, notify, thread, send, writes } = fixture
  const row = await selected()
  let unlocked = true
  const canSend = async () => {
    if (!unlocked) return false
    await notify('thread/status/changed', thread.status)
    fixture.onRead = () => { unlocked = false }
    return true
  }
  await assert.rejects(send(row, 'dictate', canSend), /Nothing sent/)
  assert.deepEqual(writes, [])
})

test('a close during the initial session read invalidates that selection', async t => {
  const fixture = await setup(t)
  fixture.closeAfterRead = true
  const row = await fixture.selected()
  fixture.closeAfterRead = false
  await assert.rejects(fixture.send(row, 'dictate'), /Nothing sent/)
  assert.deepEqual(fixture.writes, [])
})

for (const method of ['thread/closed', 'thread/status/changed']) {
  test('a reopened thread cannot inherit dictation after ' + method, async t => {
    const { selected, agents, thread, notify, send, writes } = await setup(t)
    const row = await selected()
    let reopened = false
    const canSend = async () => {
      if (reopened) return true
      reopened = true
      if (method === 'thread/closed') thread.sessionId = randomUUID()
      await notify(method, method === 'thread/closed' ? undefined : { type: 'notLoaded' })
      return true
    }
    await assert.rejects(send(row, 'dictate', canSend), /Nothing sent/)
    await assert.rejects(send(row, 'dictate'), /Nothing sent/)
    assert.deepEqual(writes, [])
    const [current] = await agents.list()
    assert.notEqual(current.dictation, row.dictation)
    assert.deepEqual(await send(current, 'dictate'), { status: 'sent' })
    assert.equal(writes.length, 1)
  })
}

test('serializes writes and pins the native turn without changing settings', async t => {
  const { selected, thread, turn, send, writes } = await setup(t)
  const row = await selected()
  const first = send(row)
  await assert.rejects(send(row))
  assert.deepEqual(await first, { status: 'sent' })
  await assert.rejects(send(row))
  assert.deepEqual(writes, [{ method: 'turn/steer', params: {
    threadId: thread.id, expectedTurnId: turn.id, input: [{ type: 'text', text: 'Change this', text_elements: [] }],
  } }])
})

test('drops a lost receipt and never retries across a reconnect', async t => {
  const boundary = await setup(t)
  const row = await boundary.selected()
  boundary.lost = true
  await assert.rejects(boundary.send(row), /No receipt/)
  const current = await boundary.selected()
  assert.notEqual(current.revision, row.revision)
  assert.notEqual(current.dictation, row.dictation)
  assert.notEqual(current.currentTurn, row.currentTurn)
  await assert.rejects(boundary.send(row))
  await assert.rejects(boundary.send(row, 'dictate'))
  assert.equal(boundary.writes.length, 1)
})

test('no write destination for unloaded, foreign, or unreadable conversations', async t => {
  const boundary = await setup(t)
  const row = await boundary.selected()
  boundary.unloaded = true
  await assert.rejects(boundary.send(row))
  boundary.unloaded = false
  boundary.thread.environments = []
  await assert.rejects(boundary.send(row))
  boundary.thread.cwd = boundary.root + '/outside'
  await symlink('/tmp', boundary.thread.cwd)
  assert.deepEqual(await boundary.agents.list(), [])
  await assert.rejects(boundary.send(row))
  assert.deepEqual(boundary.writes, [])
})

test('shared Codex terminals identify Prompty in the client suffix', async t => {
  const boundary = await setup(t)
  boundary.env.version = '0.179.0'
  boundary.userAgent = 'codex-tui/0.179.0 (Mac OS 27.2.1; arm64) rex/1.0.1 (prompty; 0.1.0)'
  const row = await boundary.selected()
  assert.deepEqual(row.actions, ['steer'])
  await boundary.send(row)
  assert.equal(boundary.writes[0].params.expectedTurnId, boundary.turn.id)
})

for (const userAgent of [
  'codex-tui/0.178.0 (fixture) (prompty; 0.1.0)',
  'codex-tui/0.179.0 (fixture) (other; 0.1.0)',
  'other/0.179.0 (fixture) (prompty; 0.1.0)',
  'codex-tui/0.179.0 (fixture) (prompty; 0.1.1)',
]) {
  test('no writes with mismatched shared handshake ' + userAgent, async t => {
    const boundary = await setup(t)
    boundary.env.version = '0.179.0'
    boundary.userAgent = userAgent
    const row = await boundary.selected()
    assert.deepEqual(row.actions, [])
    await assert.rejects(boundary.send(row))
    assert.deepEqual(boundary.writes, [])
  })
}

test('Codex on a public socket or an untested version has no write access', async t => {
  const { env, root, agents, selected } = await setup(t)
  await chmod(root, 0o755)
  assert.deepEqual(await agents.list(), [])
  assert.equal(agents.status().codex, 'unavailable')
  await chmod(root, 0o700)
  env.version = 'other'
  assert.deepEqual((await selected()).actions, [])
  assert.equal(agents.status().codex, 'read-only')
})

test('Claude agent view can list blocked jobs without a process or session ID', async t => {
  const { root, env, agents, send, writes } = await setup(t)
  const base = { kind: 'background', startedAt: Date.now(), cwd: root }
  env.claude = JSON.stringify([
    { ...base, id: 'a', state: 'blocked' },
    { ...base, id: 'b', state: 'stopped' },
    { ...base, id: 'c', state: 'working', cwd: '/tmp' },
    { ...base, kind: 'interactive', status: 'waiting', waitingFor: 'permission prompt', pid: 11 },
    { ...base, kind: 'interactive', status: 'busy', pid: 12 },
  ])
  const rows = (await agents.list()).filter(row => row.agent === 'Claude Code')
  assert.deepEqual(rows.map(row => row.state), ['waiting', 'approval', 'working'])
  for (const row of rows) {
    assert.deepEqual(row.actions, [])
    agents.select(row.id)
    await assert.rejects(send(row))
  }
  assert.deepEqual(writes, [])
})
