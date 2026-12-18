import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { WebSocketServer } from 'ws'
import { createAgents } from './index.mjs'

async function setup(t) {
  const root = await mkdtemp('/tmp/agents-')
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
  const boundary = { env, root, thread, turn, writes, errors }
  ws.on('connection', socket => {
    boundary.socket = socket
    socket.on('message', frame => {
      const { id, method, params } = JSON.parse(frame.toString())
      let result
      switch (method) {
        case 'initialize': result = { userAgent: boundary.userAgent ?? 'prompty/0.178.0 (fixture)' }; break
        case 'initialized': return
        case 'thread/loaded/list': result = { data: boundary.unloaded ? [] : [thread.id] }; break
        case 'thread/list': result = { data: [thread] }; break
        case 'thread/turns/list': result = { data: [turn] }; break
        case 'thread/read': result = { thread }; break
        case 'turn/start':
        case 'turn/steer':
          writes.push({ method, params })
          if (boundary.lost) return socket.terminate()
          result = { turn, turnId: turn.id }
          break
        default: assert.fail('Unexpected RPC ' + method)
      }
      socket.send(JSON.stringify({ id, result }))
    })
  })
  const agents = createAgents({
    roots: [root], onError: e => errors.push(e.message), onChange() {}, allowIdle: true, env,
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
    await agents.select(row.id)
    return (await agents.list())[0]
  }
  boundary.send = (row, overrides) => agents.send({
    id: row.id, revision: row.revision, mode: 'steer', text: 'Change this', canSend: () => true, ...overrides,
  })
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
    await assert.rejects(send(blocked, { mode: 'send' }))
  }
  thread.status.activeFlags = []
  for (const type of ['enteredReviewMode', 'contextCompaction']) {
    turn.items = [{ type }]
    await assert.rejects(send(row))
  }
  turn.items = []
  await assert.rejects(send(row, { canSend: () => false }))
  await assert.rejects(send(row, { mode: 'queue' }))
  await assert.rejects(send(row, { mode: 'send' }))
  turn.id = randomUUID()
  await assert.rejects(send(row))
  assert.deepEqual(writes, [])
})

test('finished plain questions invite follow-ups without exposing sensitive previews', async t => {
  const { selected, thread, turn } = await setup(t)
  thread.status = { type: 'idle' }
  turn.status = 'completed'
  for (const [text, state, detail] of [
    ['Run tests?', 'waiting', 'Run tests?'],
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

test('dictation uses one ordinary input on the selected Codex thread in every turn state', async t => {
  const { selected, send, thread, turn, writes } = await setup(t)
  const row = await selected()
  assert.ok(row.dictation)
  const prompt = { mode: 'dictate', revision: row.dictation }
  for (const status of [
    { type: 'idle' },
    { type: 'active', activeFlags: [] },
    { type: 'active', activeFlags: ['waitingOnUserInput'] },
    { type: 'active', activeFlags: ['waitingOnApproval'] },
  ]) {
    thread.status = status
    turn.status = status.type === 'idle' ? 'completed' : 'inProgress'
    turn.id = randomUUID()
    await send(row, prompt)
    assert.deepEqual(writes.splice(0), [{
      method: 'turn/start',
      params: { threadId: thread.id, input: [{ type: 'text', text: 'Change this', text_elements: [] }] },
    }])
  }
  await assert.rejects(send(row, { ...prompt, canSend: () => false }))
  thread.sessionId = randomUUID()
  await assert.rejects(send(row, prompt))
  thread.canAcceptDirectInput = false
  await assert.rejects(send(row, { mode: 'dictate', revision: undefined }))
  assert.deepEqual(writes, [])
})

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
  assert.notEqual(current.currentTurn, row.currentTurn)
  await assert.rejects(boundary.send(row))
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
    await agents.select(row.id)
    await assert.rejects(send(row))
  }
  assert.deepEqual(writes, [])
})
