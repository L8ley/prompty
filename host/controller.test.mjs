import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as nextTask } from 'node:timers/promises'
import { createController } from './controller.mjs'
import { cache, createSpeech } from './speech/index.mjs'
import { checkTranscript, sample } from './speech/sample.mjs'

const sampleRate = 24000
const frameMs = 20
const frameBytes = sampleRate * 2 * frameMs / 1000
const defaultUtterance = 'test-1234'

async function setup(t, {
  session, speech, beforeSend, receipt, refreshRows, connected, isUnlocked, source = 'device',
} = {}) {
  const agent = {
    id: 'private-id',
    revision: 'a',
    project: 'Desk',
    name: 'Feature',
    agent: 'Codex',
    state: 'working',
    actions: ['steer'],
    currentTurn: 't1',
    ...session,
  }
  const calls = []
  const audio = []
  let partial,
    unlocked = true
  const transcript = Promise.withResolvers()
  const bridge = createController({
    agents: {
      list: async () => (refreshRows ? refreshRows(agent) : [agent]),
      select: async () => {},
      async send({ canSend, onDispatch, ...request }) {
        beforeSend?.()
        if ((await canSend()) !== true) throw new Error('Blocked before dispatch')
        onDispatch()
        calls.push(request)
        return receipt ?? { status: 'sent' }
      },
    },
    speech: speech ?? {
      maxSeconds: 120,
      begin({ onPartial }) {
        partial = onPartial
        return {
          push(frame) { audio.push(frame) },
          finish: () => transcript.promise,
          cancel() { transcript.resolve('') },
        }
      },
    },
    isUnlocked: isUnlocked ?? (async () => unlocked),
    preferences: { companion: 'Pip', delivery: 'steer' },
    save: () => {},
  })
  const messages = []
  const client = bridge.connect((message) => messages.push(message), source, connected)
  t.after(() => client.disconnect())
  await bridge.refresh()
  const snapshot = () => messages.findLast(m => m.type === 'snapshot')
  const begin = (utterance = defaultUtterance, { id, voiceRevision } = snapshot().sessions[0]) => {
    client.receive({ type: 'begin', id, revision: voiceRevision, utterance, sampleRate })
  }
  const frame = (sequence = 0, samples) => {
    const packet = Buffer.alloc(4 + frameBytes)
    packet.writeUInt32LE(sequence)
    samples?.copy(packet, 4)
    client.receive(packet)
  }
  const end = (frames = 1, utterance = defaultUtterance) => client.receive({ type: 'end', utterance, frames })
  return {
    agent, calls, audio, messages, client, bridge, snapshot, begin, frame, end,
    record() {
      begin()
      frame()
      end()
    },
    async transcribe(text) {
      transcript.resolve(text)
      await nextTask()
    },
    get partial() { return partial },
    lock() { unlocked = false },
  }
}

async function listening(t, options) {
  const s = await setup(t, options)
  s.begin()
  await nextTask()
  assert.equal(s.messages.at(-1).state, 'listening')
  return s
}

test('Mac controls can change companions but cannot start dictation or submit text', async (t) => {
  const s = await setup(t, { source: 'control' })
  const { id, revision } = s.snapshot().sessions[0]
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
    const s = await setup(t, { source, session: { dictation: 'conversation' } })
    const pressed = s.snapshot().sessions[0]
    Object.assign(s.agent, { revision: 'b', state: 'idle', actions: ['send'], currentTurn: undefined })
    await s.bridge.refresh()
    s.begin(defaultUtterance, pressed)
    await nextTask()
    assert.equal(s.messages.at(-1).state, 'listening')
    s.frame()
    Object.assign(s.agent, { revision: 'c', currentTurn: 't2', state: 'thinking', actions: ['steer'] })
    await s.bridge.refresh()
    const working = s.snapshot().sessions[0]
    assert.equal(working.voiceRevision, pressed.voiceRevision)
    assert.notEqual(working.revision, pressed.revision)
    await s.partial('Keep recording')
    assert.equal(s.messages.at(-1).text, 'Keep recording')
    s.end()
    Object.assign(s.agent, { revision: 'd', state: 'waiting', actions: [] })
    await s.bridge.refresh()
    await s.transcribe('Continue with the tests.')
    s.end()
    assert.deepEqual(s.calls, [{ id: s.agent.id, revision: 'conversation', mode: 'dictate', text: 'Continue with the tests.' }])
  })

  test(`${source} never transfers speech to a replacement Codex session`, async (t) => {
    const s = await setup(t, { source, session: { dictation: 'original' } })
    s.begin()
    s.frame()
    s.agent.dictation = 'replacement'
    await s.bridge.refresh()
    s.end()
    await s.transcribe('Do not transfer.')
    assert.deepEqual(s.calls, [])
    assert.ok(s.messages.some(m => m.state === 'error'))
  })

  test(`${source} steers once on release after 30 seconds and only sends the final transcript`, async (t) => {
    const s = await listening(t, { source })
    assert.equal(s.snapshot().recordingLimitMs, 120000)
    const frames = 31_000 / frameMs
    for (let i = 0; i < frames; i++) s.frame(i)
    await s.partial('Preview')
    assert.equal(s.messages.at(-1).text, 'Preview')
    assert.deepEqual(s.calls, [])
    s.end(frames)
    s.end(frames)
    await s.transcribe('Final only.')
    assert.deepEqual(s.calls, [{ id: s.agent.id, revision: 'a', mode: 'steer', text: 'Final only.' }])
  })

  test(`${source} ignores audio in flight after a changed turn without replacing the reason`, async (t) => {
    const s = await setup(t, { source })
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
    const s = await setup(t, { source })
    s.begin()
    s.frame()
    await nextTask()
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
      await s.partial(prefix + ending)
      checkPreview(s.messages.at(-1), prefix + ending)
    }
    s.end()
    await s.transcribe(final)
    checkPreview(s.messages.find((m) => m.state === 'sending'), final)
    assert.equal(s.messages.find((m) => m.state === 'sent').text, '')
    assert.deepEqual(s.calls.map((call) => call.text), [final])
  })
}

test('holding past the advertised limit cancels without sending a partial prompt', async (t) => {
  const s = await listening(t)
  const frames = s.snapshot().recordingLimitMs / frameMs
  for (let i = 0; i < frames; i++) s.frame(i)
  assert.equal(s.messages.at(-1).state, 'listening')
  s.frame(frames)
  s.end(frames)
  await nextTask()
  assert.match(s.messages.at(-1).text, /limit reached/i)
  assert.deepEqual(s.calls, [])
})

test('sends only the final text, pinned to the captured revision, once', async (t) => {
  const s = await setup(t)
  assert(!JSON.stringify(s.messages).includes(s.agent.id))
  s.begin()
  s.frame()
  await nextTask()
  await s.partial('Use')
  assert.equal(s.messages.at(-1).text, 'Use')
  assert.deepEqual(s.calls, [])
  s.end()
  assert.deepEqual(s.calls, [])
  await s.transcribe('Use SQLite.')
  s.end()
  await nextTask()
  assert.deepEqual(s.calls, [{ id: 'private-id', revision: 'a', mode: 'steer', text: 'Use SQLite.' }])
  assert(s.messages.some((m) => m.state === 'sent'))
})

for (const [reason, interrupt] of [
  ['different turn', s => { s.agent.revision = 'b' }],
  ['approval', s => Object.assign(s.agent, { actions: [], state: 'approval' })],
  ['disconnect', s => s.client.disconnect()],
  ['cancel', s => s.client.receive({ type: 'cancel', utterance: defaultUtterance })],
]) {
  test('does not submit after ' + reason, async (t) => {
    const s = await setup(t)
    s.record()
    interrupt(s)
    await s.transcribe('Never dispatch this')
    assert.deepEqual(s.calls, [])
  })
}

for (const [reason, frames] of [['lost frame', [2]], ['truncated', []]]) {
  test('does not submit after ' + reason, async (t) => {
    const s = await setup(t)
    s.begin()
    for (const sequence of frames) s.frame(sequence)
    s.end()
    await s.transcribe('Never dispatch this')
    assert.match(s.messages.at(-1).text, /Incomplete audio/)
    assert.deepEqual(s.calls, [])
  })
}

test('does not submit after stale revision', async (t) => {
  const s = await setup(t)
  const pressed = s.snapshot().sessions[0]
  s.agent.revision = 'b'
  await s.bridge.refresh()
  s.begin(defaultUtterance, pressed)
  s.frame()
  s.end()
  await s.transcribe('Never dispatch this')
  assert.match(s.messages.at(-1).text, /Conversation changed/)
  assert.deepEqual(s.calls, [])
})

test('an idle follow-up stays in its thread and a duplicate release never retries', async (t) => {
  const s = await setup(t, { session: { state: 'idle', actions: ['send'], currentTurn: undefined } })
  s.record()
  await s.transcribe('Proceed')
  s.record()
  await nextTask()
  assert.deepEqual(s.calls, [{ id: s.agent.id, revision: 'a', mode: 'send', text: 'Proceed' }])
})

for (const dictation of [undefined, 'conversation']) {
  const mode = dictation ? 'dictation' : 'steering'
  test(`locking during ${mode} hides the final transcript and stops dispatch`, async (t) => {
    const s = await setup(t, { session: { dictation } })
    s.record()
    s.lock()
    await s.transcribe('Private final words')
    assert.deepEqual(s.calls, [])
    assert.ok(!s.messages.some(m => m.state === 'sending' || m.text === 'Private final words'))
    assert.deepEqual(s.snapshot().sessions, [])
  })
}

test('locking during provider discovery stops the final write', async (t) => {
  const s = await setup(t, { beforeSend: () => s.lock() })
  s.record()
  await s.transcribe('Stop before dispatch')
  assert.deepEqual(s.calls, [])
  assert.deepEqual(s.snapshot().sessions, [])
})

test('revocation during provider discovery stops a prompt even before socket close', async (t) => {
  let paired = true
  const s = await setup(t, { connected: () => paired, beforeSend() { paired = false } })
  s.record()
  await s.transcribe('Stop before dispatch')
  assert.deepEqual(s.calls, [])
})

test('unsupported delivery never queues or falls back to sending', async (t) => {
  const s = await setup(t)
  s.client.receive({ type: 'delivery', mode: 'queue' })
  assert.equal(s.messages.at(-1).type, 'error')
  assert.equal(s.snapshot().delivery, 'steer')
  assert.deepEqual(s.calls, [])
})

test('a disappearing session does not move the selection to another project', async (t) => {
  let replaced = false
  const s = await setup(t, { refreshRows: (row) => [replaced ? { ...row, id: 'other' } : row] })
  assert.ok(s.snapshot().selected)
  replaced = true
  await s.bridge.refresh()
  await s.bridge.refresh()
  assert.equal(s.snapshot().selected, null)
  replaced = false
  await s.bridge.refresh()
  assert.ok(s.snapshot().selected)
})

test('a connection made while locked cannot receive an old session preview', async (t) => {
  const s = await setup(t)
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
  const s = await setup(t, {
    refreshRows: (row) => ['012abc', '012def'].map((id) => ({ ...row, id, name: title + ' · ' + id })),
  })
  const labels = s.messages.at(-1).sessions.map((row) => row.name)
  assert.equal(new Set(labels).size, 2)
  assert(labels.every((label) => Buffer.byteLength(label) <= 72 && !label.includes('�')))
})

test('a lock between polls prevents listening and speech input', async (t) => {
  const s = await setup(t)
  s.lock()
  s.begin()
  s.frame()
  await nextTask()
  assert.deepEqual(s.audio, [])
  assert.deepEqual(s.messages.filter(m => m.type === 'voice').map(m => m.state), ['error'])
  assert.deepEqual(s.messages.at(-1).sessions, [])
})

test('a new lock withholds a live caption before the next poll', async (t) => {
  const s = await setup(t)
  s.begin()
  s.frame()
  await nextTask()
  await s.partial('Visible')
  assert.equal(s.messages.at(-1).text, 'Visible')
  s.lock()
  await s.partial('Private')
  assert.ok(!s.messages.some(m => m.text === 'Private'))
  assert.deepEqual(s.messages.at(-1).sessions, [])
  assert.deepEqual(s.calls, [])
})

test('a slow access check cannot replace newer words with an old caption', async (t) => {
  let access = true
  const s = await listening(t, { isUnlocked: () => access })
  const slow = Promise.withResolvers()
  access = slow.promise
  const older = s.partial('Move')
  access = true
  await s.partial('Move it back')
  slow.resolve(true)
  await older
  assert.equal(s.messages.at(-1).text, 'Move it back')
})

test('an earlier unlock result cannot restore sessions after a lock', async (t) => {
  let access = true
  const s = await listening(t, { isUnlocked: () => access })
  const poll = s.bridge.refresh()
  const stale = Promise.withResolvers()
  access = stale.promise
  await nextTask()
  access = false
  await s.partial('Private')
  const locked = s.messages.length
  stale.resolve(true)
  await poll
  assert.ok(s.messages.slice(locked).every(message => !message.sessions?.length))
})

test('early browser audio and release survive the initial unlock check in order', async (t) => {
  const s = await setup(t, { source: 'browser' })
  s.begin()
  for (let i = 0; i < 3; i++) s.frame(i, Buffer.alloc(frameBytes, i + 1))
  s.end(3)
  assert.deepEqual(s.audio, [])
  await s.transcribe('All words')
  assert.deepEqual(s.audio.map(frame => frame[0]), [1, 2, 3])
  assert.deepEqual(s.calls.map(call => call.text), ['All words'])
})

test('a repeated begin leaves the first take intact and reports a different ID separately', async (t) => {
  const s = await setup(t)
  s.begin()
  s.frame()
  s.begin()
  s.begin('test-other')
  s.end()
  await s.transcribe('Original take')
  const errors = s.messages.filter(m => m.state === 'error')
  assert.deepEqual(errors.map(m => m.utterance), ['test-other'])
  assert.deepEqual(s.calls.map(call => call.text), ['Original take'])
})

for (const status of ['sent', 'forwarded']) {
  test('a lock after dispatch preserves a private ' + status + ' receipt', async (t) => {
    const receipt = Promise.withResolvers()
    const s = await setup(t, { source: 'browser', receipt: receipt.promise })
    s.record()
    await s.transcribe('Private words')
    assert.equal(s.calls.length, 1)
    assert.equal(s.messages.at(-1).text, 'Private words')
    s.lock()
    await s.bridge.refresh()
    assert.deepEqual(s.messages.at(-1).sessions, [])
    const afterLock = s.messages.length
    receipt.resolve({ status })
    await nextTask()
    assert.deepEqual(s.messages.slice(afterLock), [
      { type: 'voice', utterance: defaultUtterance, state: status, text: '' },
    ])
    assert.equal(s.calls.length, 1)
  })
}

test('a release just under the cap allows for a delayed board drain without extending capture', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await listening(t)
  const frames = 119_800 / frameMs
  for (let i = 0; i < frames; i++) {
    t.mock.timers.tick(frameMs)
    s.frame(i)
  }
  t.mock.timers.tick(2999)
  s.end(frames)
  await s.transcribe('Final word')
  assert.deepEqual(s.calls.map(call => call.text), ['Final word'])
})

test('a stalled take eventually releases the recorder', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await listening(t)
  t.mock.timers.tick(130_000)
  assert.match(s.messages.at(-1).text, /timed out/)
  s.begin('test-next')
  await nextTask()
  assert.equal(s.messages.at(-1).state, 'listening')
})

test('a worker exit withdraws speech, drops the interrupted take and recovers for a new press', { timeout: 30_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'prompty-speech-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const executable = join(dir, 'worker')
  writeFileSync(executable, `#!/bin/sh
if mkdir "$0.first" 2>/dev/null; then
  echo "ready 120"
  head -c 1 >/dev/null
  exit 1
fi
exec "$(dirname "$0")/speech" "$@"
`, { mode: 0o700 })
  symlinkSync(join(cache, 'prompty-speech'), join(dir, 'speech'))
  const failed = Promise.withResolvers()
  const speech = await createSpeech({ executable, onError: failed.resolve })
  t.after(speech.close)
  const s = await setup(t, { speech })
  s.begin()
  for (let i = 0; i < 50; i++) s.frame(i)
  await failed.promise
  assert.equal(s.snapshot().speech, false)
  assert.equal(s.snapshot().sessions[0].canTalk, false)
  assert.equal(s.snapshot().recordingLimitMs, 0)
  assert.equal(s.messages.findLast(m => m.type === 'voice').state, 'error')
  s.end()
  s.begin('test-unavailable')
  assert.equal(s.messages.at(-1).state, 'error')
  await t.waitFor(() => assert.ok(s.snapshot().speech), { timeout: 20_000 })
  assert.equal(s.snapshot().sessions[0].canTalk, true)
  assert.equal(s.snapshot().recordingLimitMs, 120000)
  assert.deepEqual(s.calls, [])
  const recovered = 'test-recovered'
  s.begin(recovered)
  const pcm = sample(sampleRate)
  const frames = pcm.length / frameBytes
  for (let i = 0; i < frames; i++) s.frame(i, pcm.subarray(i * frameBytes, (i + 1) * frameBytes))
  s.end(frames, recovered)
  await t.waitFor(() => assert.ok(s.messages.some(m => m.state === 'sent')), { timeout: 5000 })
  assert.equal(s.calls.length, 1)
  checkTranscript(s.calls[0].text)
})
