import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { createAgents } from './index.mjs'

async function fixture(t) {
  const root = await realpath(await mkdtemp('/tmp/prompty-channel-'))
  const session = {
    kind: 'interactive', status: 'idle', cwd: root, startedAt: Date.now(),
    pid: process.pid, sessionId: randomUUID(),
  }
  const other = { ...session, pid: process.pid + 1, sessionId: randomUUID() }
  const env = { HOME: root, PATH: root, sessions: JSON.stringify([session, other]) }
  await writeFile(root + '/claude', '#!/bin/sh\nprintf "%s" "$sessions"', { mode: 0o700 })
  const child = spawn(process.execPath, [import.meta.dirname + '/channel.mjs', session.sessionId], {
    env, cwd: root, stdio: ['pipe', 'pipe', 'inherit'],
  })
  const agents = createAgents({ roots: [root], env, allowIdle: true, onChange() {}, onError: assert.fail })
  t.after(async () => {
    await agents.close()
    if (child.exitCode == null) {
      child.stdin.end()
      await once(child, 'exit')
    }
    await rm(root, { recursive: true, force: true })
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const read = async () => JSON.parse((await lines.next()).value)
  let id = 0
  function write(method, params, id) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  }
  async function call(method, params) {
    write(method, params, ++id)
    const frame = await read()
    assert.equal(frame.id, id)
    return frame.result
  }
  const init = await call('initialize', {
    clientInfo: { name: 'fixture', version: '1' }, protocolVersion: '2025-11-25', capabilities: {},
  })
  assert.deepEqual(init.capabilities.experimental, { 'claude/channel': {} })
  write('notifications/initialized')
  const tools = await call('tools/list')
  assert.deepEqual(tools.tools.map(tool => tool.name), ['pair'])
  await call('tools/call', { name: 'pair', arguments: {} })
  const challenge = await read()
  assert.equal(challenge.method, 'notifications/claude/channel')
  const pair = (code = challenge.params.meta.code) => call('tools/call', { name: 'pair', arguments: { code } })
  const list = () => agents.list()
  const send = (row, overrides) => agents.send({
    id: row.id, revision: row.revision, mode: 'send', text: 'Check the tests', canSend: () => true, ...overrides,
  })
  return { root, agents, env, session, other, pair, list, send, read, child }
}

test('only a proven channel accepts an idle follow-up, once, with no permission relay', { timeout: 5000 }, async t => {
  const { agents, pair, list, send, read } = await fixture(t)
  const [initial, other] = await list()
  assert.deepEqual(initial.actions, [])
  assert.equal((await pair(randomUUID())).isError, true)
  await agents.select(initial.id)
  assert.deepEqual((await list())[0].actions, [])
  assert.equal((await pair()).isError, false)
  await agents.select(other.id)
  assert.deepEqual((await list())[1].actions, [])
  await agents.select(initial.id)
  const [selected] = await list()
  assert.deepEqual(selected.actions, ['send'])
  await assert.rejects(send(initial))
  await assert.rejects(send(selected, { canSend: () => false }))
  await assert.rejects(send(selected, { mode: 'steer' }))
  assert.deepEqual(await send(selected), { status: 'forwarded' })
  assert.deepEqual(await read(), {
    jsonrpc: '2.0', method: 'notifications/claude/channel', params: { content: 'Check the tests' },
  })
  await assert.rejects(send(selected))
})

test('a stale idle listing cannot send after the MCP connection closes', { timeout: 5000 }, async t => {
  const { agents, child, pair, list, send } = await fixture(t)
  await pair()
  await agents.select((await list())[0].id)
  const [selected] = await list()
  assert.deepEqual(selected.actions, ['send'])
  child.stdin.end()
  assert.deepEqual(await once(child, 'exit'), [0, null])
  await assert.rejects(send(selected), /Nothing sent/)
  assert.deepEqual((await list())[0].actions, [])
})

const invalidListings = {
  busy: { status: 'busy' },
  approval: { status: 'waiting', waitingFor: 'permission prompt' },
  dialog: { waitingFor: 'dialog open' },
  'missing session ID': { sessionId: undefined },
  'replacement session': { sessionId: randomUUID() },
  'missing process': { pid: undefined },
  background: { kind: 'background' },
  'disallowed project': { cwd: '/tmp' },
  'changed start time': { startedAt: 1 },
}

for (const [reason, change] of Object.entries(invalidListings)) {
  test('Claude rechecks before forwarding and rejects ' + reason, { timeout: 5000 }, async t => {
    const { agents, session, env, pair, list, send } = await fixture(t)
    await pair()
    await agents.select((await list())[0].id)
    const [selected] = await list()
    assert.deepEqual(selected.actions, ['send'])
    env.sessions = JSON.stringify([{ ...session, ...change }])
    await assert.rejects(send(selected), /Nothing sent/)
  })
}

test('an ambiguous owner or exposed channel disables Claude writes', { timeout: 5000 }, async t => {
  const { root, agents, session, other, env, pair, list, send } = await fixture(t)
  await pair()
  await agents.select((await list())[0].id)
  const [selected] = await list()
  assert.deepEqual(selected.actions, ['send'])
  env.sessions = JSON.stringify([session, { ...other, pid: session.pid }])
  await assert.rejects(send(selected), /Nothing sent/)
  env.sessions = JSON.stringify([session])
  await chmod(root + '/.prompty', 0o755)
  await assert.rejects(send(selected), /Nothing sent/)
  assert.deepEqual((await list())[0].actions, [])
})
