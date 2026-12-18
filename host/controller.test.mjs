import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createController } from './controller.mjs'

function setup(t, { beforeSend, refreshRows, connected, source = 'device' } = {}) {
  const agent = {
    id: 'private-id',
    revision: 'a',
    project: 'Desk',
    name: 'Feature',
    agent: 'Codex',
    state: 'working',
    actions: ['steer'],
    currentTurn: 't1',
  }
  const calls = []
  let partial,
    unlocked = true
  const transcript = Promise.withResolvers()
  const bridge = createController({
    agents: {
      list: async () => (refreshRows ? refreshRows(agent) : [agent]),
      select: async () => {},
      async send({ canSend, ...request }) {
        beforeSend?.()
        if ((await canSend()) !== true) throw new Error('Blocked before dispatch')
        calls.push(request)
        return { status: 'sent' }
      },
    },
    speech: {
      maxSeconds: 120,
      begin({ onPartial }) {
        partial = onPartial
        return {
          push() {},
          finish: () => transcript.promise,
          cancel() {
            transcript.resolve('')
          },
        }
      },
    },
    isUnlocked: async () => unlocked,
    preferences: { companion: 'Pip', delivery: 'steer' },
    save: () => {},
  })
  const messages = []
  const client = bridge.connect((message) => messages.push(message), source, connected)
  t.after(() => client.disconnect())
  const begin = () => {
    const { id, voiceRevision } = messages.findLast((m) => m.type === 'snapshot').sessions[0]
    client.receive({ type: 'begin', id, revision: voiceRevision, utterance: 'test-1234', sampleRate: 24000 })
  }
  const frame = (sequence = 0) => {
    const pcm = Buffer.alloc(964)
    pcm.writeUInt32LE(sequence)
    client.receive(pcm)
  }
  const end = () => client.receive({ type: 'end', utterance: 'test-1234', frames: 1 })
  return {
    agent,
    calls,
    messages,
    client,
    bridge,
    transcript,
    begin,
    frame,
    end,
    partial: (text) => partial(text),
    lock() {
      unlocked = false
    },
  }
}

const nextTask = () => new Promise((resolve) => setImmediate(resolve))

test('Mac controls can change companions but cannot start dictation or submit text', async (t) => {
  const s = setup(t, { source: 'control' })
  await s.bridge.refresh()
  const { id, revision } = s.messages.at(-1).sessions[0]
  s.begin()
  assert.equal(s.messages.at(-1).type, 'error')
  s.client.receive({ type: 'prompt', id, revision, text: 'Do not send', utterance: 'test-other' })
  assert.equal(s.messages.at(-1).type, 'error')
  s.client.receive({ type: 'companion', name: 'Tuck' })
  assert.equal(s.messages.at(-1).companion, 'Tuck')
  await nextTask()
  assert.deepEqual(s.calls, [])
})

for (const source of ['device', 'browser']) {
  test(`${source} keeps the same Codex conversation through completion and a newer turn`, async (t) => {
    const s = setup(t, { source })
    s.agent.dictation = 'conversation'
    await s.bridge.refresh()
    const pressed = s.messages.at(-1).sessions[0]
    Object.assign(s.agent, { revision: 'b', state: 'idle', actions: ['send'], currentTurn: undefined })
    await s.bridge.refresh()
    s.client.receive({ type: 'begin', id: pressed.id, revision: pressed.voiceRevision,
      utterance: 'test-1234', sampleRate: 24000 })
    assert.equal(s.messages.at(-1).state, 'listening')
    s.frame()
    Object.assign(s.agent, { revision: 'c', currentTurn: 't2', state: 'thinking', actions: ['steer'] })
    await s.bridge.refresh()
    const working = s.messages.at(-1).sessions[0]
    assert.equal(working.voiceRevision, pressed.voiceRevision)
    assert.notEqual(working.revision, pressed.revision)
    s.partial('Keep recording')
    assert.equal(s.messages.at(-1).text, 'Keep recording')
    s.end()
    Object.assign(s.agent, { revision: 'd', state: 'waiting', actions: [] })
    await s.bridge.refresh()
    s.transcript.resolve('Continue with the tests.')
    await nextTask()
    s.end()
    assert.deepEqual(s.calls, [{ id: s.agent.id, revision: 'conversation', mode: 'dictate', text: 'Continue with the tests.' }])
  })

  test(`${source} never transfers speech to a replacement Codex session`, async (t) => {
    const s = setup(t, { source })
    s.agent.dictation = 'original'
    await s.bridge.refresh()
    s.begin()
    s.frame()
    s.agent.dictation = 'replacement'
    await s.bridge.refresh()
    s.end()
    s.transcript.resolve('Do not transfer.')
    await nextTask()
    assert.deepEqual(s.calls, [])
    assert.ok(s.messages.some(m => m.state === 'error'))
  })

  test(`${source} steers once on release after 30 seconds and only sends the final transcript`, async (t) => {
    const s = setup(t, { source })
    await s.bridge.refresh()
    assert.equal(s.messages.at(-1).recordingLimitMs, 120000)
    s.begin()
    const frames = 31 * 50
    for (let i = 0; i < frames; i++) s.frame(i)
    s.partial('Preview')
    assert.equal(s.messages.at(-1).text, 'Preview')
    assert.deepEqual(s.calls, [])
    const release = { type: 'end', utterance: 'test-1234', frames }
    s.client.receive(release)
    s.client.receive(release)
    s.transcript.resolve('Final only.')
    await nextTask()
    assert.deepEqual(s.calls, [{ id: s.agent.id, revision: 'a', mode: 'steer', text: 'Final only.' }])
  })

  test(`${source} ignores audio in flight after a changed turn without replacing the reason`, async (t) => {
    const s = setup(t, { source })
    await s.bridge.refresh()
    s.begin()
    s.frame()
    s.agent.revision = 'b'
    await s.bridge.refresh()
    s.frame(1)
    s.end()
    await nextTask()
    const errors = s.messages.filter(m => m.type === 'error' || m.state === 'error')
    assert.deepEqual(errors.map(m => m.text ?? m.message), ['Conversation changed. Nothing sent.'])
    assert.deepEqual(s.calls, [])
  })

  test(`${source} keeps the latest words of long revisions without shortening the submitted prompt`, async (t) => {
    const s = setup(t, { source })
    await s.bridge.refresh()
    s.begin()
    s.frame()
    const prefix = 'café '.repeat(96)
    const final = prefix + 'Use the new branch.'
    function checkPreview(message, full) {
      assert(message.text.endsWith(full.slice(-18)))
      assert(full.endsWith(message.text))
      assert(!message.text.includes('�'))
      if (source === 'device') assert(Buffer.byteLength(message.text) <= 512)
      else assert.equal(message.text, full)
    }
    for (const ending of ['Use an old branch.', 'Use the new branch']) {
      s.partial(prefix + ending)
      checkPreview(s.messages.at(-1), prefix + ending)
    }
    s.end()
    s.transcript.resolve(final)
    await nextTask()
    for (const state of ['sending', 'sent']) checkPreview(s.messages.find((m) => m.state === state), final)
    assert.deepEqual(s.calls.map((call) => call.text), [final])
  })
}

test('holding past the advertised limit cancels without sending a partial prompt', async (t) => {
  const s = setup(t)
  await s.bridge.refresh()
  const frames = s.messages.at(-1).recordingLimitMs / 20
  s.begin()
  for (let i = 0; i < frames; i++) s.frame(i)
  assert.equal(s.messages.at(-1).state, 'listening')
  s.frame(frames)
  s.client.receive({ type: 'end', utterance: 'test-1234', frames })
  await nextTask()
  assert.match(s.messages.at(-1).text, /limit reached/i)
  assert.deepEqual(s.calls, [])
})

test('sends only the final text, pinned to the captured revision, once', async (t) => {
  const s = setup(t)
  await s.bridge.refresh()
  assert(!JSON.stringify(s.messages).includes(s.agent.id))
  s.begin()
  s.frame()
  s.partial('Use')
  assert.equal(s.messages.at(-1).text, 'Use')
  assert.deepEqual(s.calls, [])
  s.end()
  assert.deepEqual(s.calls, [])
  s.transcript.resolve('Use SQLite.')
  await nextTask()
  s.end()
  await nextTask()
  assert.deepEqual(s.calls, [{ id: 'private-id', revision: 'a', mode: 'steer', text: 'Use SQLite.' }])
  assert(s.messages.some((m) => m.state === 'sent'))
})

for (const reason of [
  'different turn',
  'approval',
  'lock',
  'disconnect',
  'cancel',
  'lost frame',
  'truncated',
  'stale revision',
]) {
  test('does not submit after ' + reason, async (t) => {
    const s = setup(t)
    await s.bridge.refresh()
    if (reason === 'stale revision') {
      s.agent.revision = 'b'
      await s.bridge.refresh()
      const { id, revision } = s.messages.find((m) => m.type === 'snapshot' && m.sessions.length).sessions[0]
      s.client.receive({ type: 'begin', id, revision, utterance: 'test-1234', sampleRate: 24000 })
    } else s.begin()
    if (reason !== 'truncated') s.frame(reason === 'lost frame' ? 2 : 0)
    s.end()
    if (reason === 'different turn') s.agent.revision = 'b'
    if (reason === 'approval') Object.assign(s.agent, { actions: [], state: 'approval' })
    if (reason === 'lock') s.lock()
    if (reason === 'disconnect') s.client.disconnect()
    if (reason === 'cancel') s.client.receive({ type: 'cancel', utterance: 'test-1234' })
    s.transcript.resolve('Never dispatch this')
    await nextTask()
    assert.deepEqual(s.calls, [])
    if (reason === 'lock') assert.deepEqual(s.messages.findLast((m) => m.type === 'snapshot').sessions, [])
  })
}

test('an idle follow-up stays in its thread and a duplicate release never retries', async (t) => {
  const s = setup(t)
  Object.assign(s.agent, { state: 'idle', actions: ['send'], currentTurn: undefined })
  await s.bridge.refresh()
  s.begin()
  s.frame()
  s.end()
  s.transcript.resolve('Proceed')
  await nextTask()
  s.begin()
  s.frame()
  s.end()
  await nextTask()
  assert.deepEqual(s.calls, [{ id: s.agent.id, revision: 'a', mode: 'send', text: 'Proceed' }])
})

test('locking during dictation hides the final transcript and stops dispatch', async (t) => {
  const s = setup(t)
  s.agent.dictation = 'conversation'
  await s.bridge.refresh()
  s.begin()
  s.frame()
  s.end()
  s.lock()
  s.transcript.resolve('Private final words')
  await nextTask()
  assert.deepEqual(s.calls, [])
  assert.ok(!s.messages.some(m => m.state === 'sending' || m.text === 'Private final words'))
  assert.deepEqual(s.messages.findLast(m => m.type === 'snapshot').sessions, [])
})

test('locking during provider discovery stops the final write', async (t) => {
  const s = setup(t, { beforeSend: () => s.lock() })
  await s.bridge.refresh()
  s.begin()
  s.frame()
  s.end()
  s.transcript.resolve('Stop before dispatch')
  await nextTask()
  assert.deepEqual(s.calls, [])
  assert.deepEqual(s.messages.findLast((m) => m.type === 'snapshot').sessions, [])
})

test('revocation during provider discovery stops a prompt even before socket close', async (t) => {
  let paired = true
  const s = setup(t, {
    connected: () => paired,
    beforeSend: () => {
      paired = false
    },
  })
  await s.bridge.refresh()
  s.begin()
  s.frame()
  s.end()
  s.transcript.resolve('Stop before dispatch')
  await nextTask()
  assert.deepEqual(s.calls, [])
})

test('unsupported delivery never queues or falls back to sending', async (t) => {
  const s = setup(t)
  await s.bridge.refresh()
  s.client.receive({ type: 'delivery', mode: 'queue' })
  assert.equal(s.messages.at(-1).type, 'error')
  assert.equal(s.messages.findLast((m) => m.type === 'snapshot').delivery, 'steer')
  assert.deepEqual(s.calls, [])
})

test('a disappearing session does not move the selection to another project', async (t) => {
  let replaced = false
  const s = setup(t, { refreshRows: (row) => [replaced ? { ...row, id: 'other' } : row] })
  const selection = () => s.messages.findLast((m) => m.type === 'snapshot').selected
  await s.bridge.refresh()
  assert.ok(selection())
  replaced = true
  await s.bridge.refresh()
  await s.bridge.refresh()
  assert.equal(selection(), null)
  replaced = false
  await s.bridge.refresh()
  assert.ok(selection())
})

test('a connection made while locked cannot receive an old session preview', async (t) => {
  const s = setup(t)
  await s.bridge.refresh()
  s.lock()
  const seen = []
  const browser = s.bridge.connect((m) => seen.push(m), 'browser')
  await s.bridge.refresh()
  browser.disconnect()
  assert(seen.length > 0)
  assert(seen.every((m) => m.sessions.length === 0))
})

test('long multibyte names retain a unique suffix within the firmware limit', async (t) => {
  const title = '開発プロジェクトのテスト'.repeat(3)
  const s = setup(t, {
    refreshRows: (row) => ['012abc', '012def'].map((id) => ({ ...row, id, name: title + ' · ' + id })),
  })
  await s.bridge.refresh()
  const labels = s.messages.at(-1).sessions.map((row) => row.name)
  assert.equal(new Set(labels).size, 2)
  assert(labels.every((label) => Buffer.byteLength(label) <= 72 && !label.includes('�')))
})
