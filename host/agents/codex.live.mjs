import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createAgents } from './index.mjs'
import { connectCodex } from './socket.mjs'
import WebSocket from 'ws'
import { createSpeech } from '../speech/index.mjs'
import { checkTranscript, sample } from '../speech/sample.mjs'
import { createController } from '../controller.mjs'
import { listen } from '../server.mjs'

const waitMs = 10_000
const cleanupRetries = 3

async function until(check, description) {
  const deadline = Date.now() + waitMs
  do {
    const result = await check()
    if (result) return result
    await delay(50)
  } while (Date.now() < deadline)
  assert.fail('Timed out waiting for ' + (description ?? String(check)))
}

function userInputs(turn) {
  return turn.items.filter(item => item.type === 'userMessage').map(item => item.content[0].text)
}

async function dictate(agents, name, whileSpeaking) {
  const speech = await createSpeech()
  const controller = createController({
    agents, speech, isUnlocked: async () => true,
    preferences: { companion: 'Pip', delivery: 'steer' },
  })
  const service = await listen({ controller, port: 0 })
  const board = new WebSocket('ws://' + new URL(service.url).host + '/device', service.desktop.bridgeToken)
  try {
    const messages = []
    board.on('message', bytes => messages.push(JSON.parse(bytes)))
    await once(board, 'open')
    await controller.refresh()
    const snapshot = await until(() => messages.find(m => m.type === 'snapshot'))
    assert.equal(snapshot.selected, null)
    const { id } = snapshot.sessions.find(row => row.name === name)
    const send = message => board.send(JSON.stringify(message))
    send({ type: 'select', id })
    const { voiceRevision } = await until(() => messages.findLast(m => m.selected === id)?.sessions
      .find(row => row.id === id && row.canTalk))
    const utterance = 'device-12345'
    const sampleRate = 24000
    send({ type: 'begin', id, revision: voiceRevision, utterance, sampleRate })
    await until(() => messages.some(m => m.state === 'listening'))
    const audio = sample(sampleRate)
    const frameBytes = 960
    const frames = audio.length / frameBytes
    for (let i = 0; i < frames; i++) {
      const frame = Buffer.alloc(frameBytes + 4)
      frame.writeUInt32LE(i)
      audio.copy(frame, 4, i * frameBytes, (i + 1) * frameBytes)
      board.send(frame)
      if (i === frames / 2) {
        await until(() => messages.some(m => m.state === 'partial'))
        if (whileSpeaking) {
          await whileSpeaking()
          await controller.refresh()
          assert.ok(!messages.some(m => m.state === 'error'))
        }
      }
    }
    assert(!messages.some(m => m.state === 'sending'))
    send({ type: 'end', utterance, frames })
    const result = await until(() => messages.find(m => ['sent', 'error'].includes(m.state)))
    assert.equal(result.state, 'sent', result.text)
    assert.equal(result.text, '')
    const { text } = messages.find(m => m.state === 'sending')
    checkTranscript(text)
    return text
  } finally {
    board.terminate()
    await service.close()
    speech.close()
  }
}

test('a second client steers an existing turn, dictates over the authenticated Mac bridge and leaves approvals alone', async t => {
  const root = await realpath(await mkdtemp('/tmp/pty-'))
  const requests = []
  const provider = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString()
    requests.push(body)
    const id = String(requests.length)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const event = value => res.write('data: ' + JSON.stringify(value) + '\n\n')
    event({ type: 'response.created', response: { id } })
    if (body.includes('hold-12') && !body.includes('steer-37')) return
    if (body.includes('hold-voice') && !/fellow americans/i.test(body)) return
    const item = body.includes('please-review') ? {
      id, type: 'function_call', call_id: 'approval-' + id, name: 'exec_command',
      arguments: JSON.stringify({ cmd: 'pwd', sandbox_permissions: 'require_escalated', justification: 'Show test cwd?' }),
    } : { id, type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Fixture reply. Run tests?' }] }
    event({ type: 'response.output_item.done', item })
    event({ type: 'response.completed', response: { id, usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } } })
    res.end()
  })
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  const env = { HOME: root, CODEX_HOME: root, PATH: process.env.PATH, GIT_ALLOW_PROTOCOL: 'file' }
  await mkdir(root + '/app-server-control', { mode: 0o700 })
  await writeFile(root + '/config.toml', `
    model_provider = "fixture"
    model = "gpt-5.4"
    check_for_update_on_startup = false
    sandbox_mode = "read-only"
    approval_policy = "on-request"
    [features]
    plugins = false
    [model_providers.fixture]
    name = "Fixture"
    base_url = "http://127.0.0.1:${provider.address().port}/v1"
    wire_api = "responses"
    [projects."${root}"]
    trust_level = "trusted"
  `)
  const server = spawn('codex', ['app-server', '--listen', 'unix://'], { env, cwd: root, stdio: 'ignore' })
  t.after(async () => {
    provider.closeAllConnections()
    provider.close()
    // A server waiting for a native approval defers SIGTERM until the turn ends.
    if (server.exitCode == null && server.kill('SIGKILL')) await once(server, 'exit')
    await rm(root, { recursive: true, force: true, maxRetries: cleanupRetries })
  })
  const events = []
  const owner = await until(async () => connectCodex(env, method => events.push(method), () => {}))
  const errors = []
  const agents = createAgents({ roots: [root], env, allowIdle: true, onChange() {}, onError: e => errors.push(e.message) })
  t.after(async () => {
    owner.close()
    await agents.close()
  })
  async function start(threadId, text, cwd) {
    await owner.call('turn/start', { threadId, cwd, input: [{ type: 'text', text, text_elements: [] }] })
  }
  async function readThread(threadId) {
    const { thread } = await owner.call('thread/read', { threadId, includeTurns: true })
    return thread
  }
  const { thread: first } = await owner.call('thread/start', { cwd: root })
  const { thread: second } = await owner.call('thread/start', { cwd: root })
  await start(first.id, 'same-name')
  await start(second.id, 'same-name')
  await owner.call('thread/start', { cwd: root })
  const sessions = await until(async () => {
    const rows = await agents.list()
    return rows.length === 2 && rows.every(row => row.state === 'idle') && rows
  })
  assert.notEqual(sessions[0].name, sessions[1].name)
  const { id } = sessions[0]
  await agents.select(id)
  async function selected() {
    return (await agents.list()).find(row => row.id === id)
  }
  function waitForSteering(text) {
    return until(async () => {
      const row = await selected()
      return row.actions.includes('steer') && requests.some(body => body.includes(text)) && row
    }, 'steering after ' + text)
  }
  function nextCompletedTurn(previous) {
    return until(async () => {
      const { lastCompletedTurn } = await selected()
      return lastCompletedTurn !== previous && lastCompletedTurn
    }, 'a completed turn after ' + previous)
  }
  const initial = await selected()
  assert.equal(initial.detail, 'Fixture reply. Run tests?')
  assert.equal(initial.state, 'idle')
  const submit = (snapshot, mode, text) => agents.send({ id, revision: snapshot.revision, mode, text, canSend: () => true })
  assert.deepEqual(await submit(initial, 'send', 'hold-12'), { status: 'sent' })
  const active = await waitForSteering('hold-12')
  assert.ok(active.currentTurn)
  assert.equal(active.state, 'working')
  await assert.rejects(submit(initial, 'send', 'stale-59'))
  assert.deepEqual(await submit(active, 'steer', 'steer-37'), { status: 'sent' })
  await until(async () => (await selected()).lastCompletedTurn === active.currentTurn)
  await assert.rejects(submit(active, 'steer', 'stale-59'))
  assert.ok(requests.some(body => ['same-name', 'Fixture reply', 'hold-12', 'steer-37'].every(text => body.includes(text))))
  assert.ok(!requests.some(body => body.includes('stale-59')))
  const histories = await Promise.all([readThread(first.id), readThread(second.id)])
  assert.ok(histories.every(thread => thread.cwd === root))
  assert.deepEqual(histories.map(thread => thread.turns.length).sort(), [1, 2])
  const { id: threadId, turns } = histories.find(thread => thread.turns.length === 2)
  assert.deepEqual(userInputs(turns[1]), ['hold-12', 'steer-37'])
  const beforeArchive = await selected()
  await assert.rejects(agents.send({
    id, revision: beforeArchive.dictation, mode: 'dictate', text: 'stale-59',
    async canSend() {
      await owner.call('thread/archive', { threadId })
      await owner.call('thread/unarchive', { threadId })
      await owner.call('thread/resume', { threadId, excludeTurns: true })
      return true
    },
  }), /Nothing sent/)
  assert.notEqual((await selected()).dictation, beforeArchive.dictation)
  await start(threadId, 'hold-voice')
  const working = await waitForSteering('hold-voice')
  const steering = await dictate(agents, initial.name)
  await until(async () => (await selected()).lastCompletedTurn === working.currentTurn)
  const steered = await readThread(threadId)
  assert.equal(steered.turns.length, 3)
  assert.deepEqual(userInputs(steered.turns.at(-1)), ['hold-voice', steering])

  const transcript = await dictate(agents, initial.name)
  const previous = await nextCompletedTurn(working.currentTurn)
  const dictated = await readThread(threadId)
  assert.equal(dictated.turns.length, 4)
  assert.deepEqual(userInputs(dictated.turns.at(-1)), [transcript])

  let intervening
  const followUp = await dictate(agents, initial.name, async () => {
    await start(threadId, 'typed during dictation')
    intervening = await nextCompletedTurn(previous)
  })
  await nextCompletedTurn(intervening)
  const updated = await readThread(threadId)
  assert.equal(updated.turns.length, 6)
  assert.deepEqual(updated.turns.slice(-2).map(userInputs), [['typed during dictation'], [followUp]])

  const idle = await selected()
  await submit(idle, 'send', 'please-review')
  await until(() => events.includes('item/commandExecution/requestApproval'))
  const approval = await selected()
  assert.equal(approval.state, 'approval')
  assert.deepEqual(approval.actions, [])
  await assert.rejects(submit(approval, 'send', 'yes'))
  await assert.rejects(submit(approval, 'steer', 'yes'))
  await dictate(agents, initial.name)
  assert.equal((await selected()).state, 'approval')
  assert.ok(!events.includes('serverRequest/resolved'))

  const other = sessions[1]
  const otherId = histories.find(thread => thread.id !== threadId).id
  await agents.select(other.id)
  const { dictation } = (await agents.list()).find(row => row.id === other.id)
  const dictateAfterTurn = cwd => {
    let intervened = false
    return agents.send({
      id: other.id, revision: dictation, mode: 'dictate', text: 'pinned reply',
      async canSend() {
        if (intervened) return true
        intervened = true
        await start(otherId, 'typed while checking access', cwd)
        await until(async () => (await readThread(otherId)).status.type === 'idle')
        return true
      },
    })
  }
  assert.deepEqual(await dictateAfterTurn(root), { status: 'sent' })
  await until(async () => (await readThread(otherId)).status.type === 'idle')
  const project = root + '/other'
  await mkdir(project)
  await assert.rejects(dictateAfterTurn(project), /Nothing sent/)
  const changed = await readThread(otherId)
  assert.equal(changed.cwd, project)
  const received = changed.turns.flatMap(userInputs)
  assert.deepEqual(received, ['same-name', 'typed while checking access', 'pinned reply', 'typed while checking access'])
  assert.deepEqual(errors, [])
})
