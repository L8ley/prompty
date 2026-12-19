import assert from 'node:assert/strict'
import { sample, checkTranscript } from './sample.mjs'
import { after, before, test } from 'node:test'
import { createSpeech } from './index.mjs'

let speech
const previewTimeout = { timeout: 20000 }
const midWordMs = 4250
before(async () => {
  speech = await createSpeech()
})
after(() => speech?.close())

test('a missing bundled worker does not run a cached executable', async t => {
  await assert.rejects(async () => {
    const unexpected = await createSpeech({ executable: '/missing/prompty-speech' })
    t.after(unexpected.close)
  }, /Speech unavailable/)
})

function noise(sampleRate, amplitude, durationMs) {
  const pcm = Buffer.alloc(sampleRate * 2 * durationMs / 1000)
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.sin(i * 0.1) * amplitude, i)
  return pcm
}

function withPreview(t, sampleRate) {
  const first = Promise.withResolvers()
  const recording = speech.begin({ sampleRate, onPartial: first.resolve })
  t.after(recording.cancel)
  return { recording, preview: first.promise }
}

function transcribe(sampleRate, ...chunks) {
  const recording = speech.begin({ sampleRate })
  for (const chunk of chunks) recording.push(chunk)
  return recording.finish()
}

for (const sampleRate of [16000, 24000]) {
  const bytesPerMs = sampleRate * 2 / 1000
  for (const [prefixMs, words] of [[700, /^and so\b/i], [2500, /fellow americans/i]]) {
    test(`preview after ${prefixMs} ms and decode the full recording at ${sampleRate} Hz`, previewTimeout, async t => {
      const { recording, preview } = withPreview(t, sampleRate)
      const audio = sample(sampleRate)
      const end = prefixMs * bytesPerMs
      recording.push(audio.subarray(0, end))
      assert.match(await preview, words)
      recording.push(audio.subarray(end))
      checkTranscript(await recording.finish())
      await assert.rejects(recording.finish())
    })
  }

  test(`a loud start still produces a preview and final words at ${sampleRate} Hz`, previewTimeout, async t => {
    const { recording, preview } = withPreview(t, sampleRate)
    recording.push(Buffer.concat([noise(sampleRate, 5000, 20), sample(sampleRate)]))
    checkTranscript(await preview)
    checkTranscript(await recording.finish())
  })

  test(`button sounds on press and release do not block quiet speech at ${sampleRate} Hz`, async () => {
    const click = noise(sampleRate, 30000, 20)
    const audio = sample(sampleRate)
    for (let i = 0; i < audio.length; i += 2) audio.writeInt16LE(Math.round(audio.readInt16LE(i) / 8), i)
    const cut = audio.subarray(0, midWordMs * bytesPerMs)
    assert.match(await transcribe(sampleRate, Buffer.concat([click, cut])), /my fellow america/i)
    checkTranscript(await transcribe(sampleRate, Buffer.concat([click, audio])))
    checkTranscript(await transcribe(sampleRate, Buffer.concat([audio, click])))
  })

  test(`release during speech transcribes the captured audio at ${sampleRate} Hz with or without browser padding`, async () => {
    const audio = sample(sampleRate)
    const cut = audio.subarray(0, midWordMs * bytesPerMs)
    const padding = Buffer.alloc(20 * bytesPerMs)
    assert.match(await transcribe(sampleRate, cut), /my fellow americans/i)
    assert.match(await transcribe(sampleRate, cut, padding), /my fellow americans/i)
    checkTranscript(await transcribe(sampleRate, audio))
  })
}

test('release and cancel discard queued previews without affecting the next recording', previewTimeout, async t => {
  const sampleRate = 24000
  const audio = sample(sampleRate)
  const partials = []
  const onPartial = text => partials.push(text)
  const cancelled = speech.begin({ sampleRate, onPartial })
  cancelled.push(audio)
  cancelled.cancel()

  const released = speech.begin({ sampleRate, onPartial })
  released.push(audio)
  checkTranscript(await released.finish())

  const { recording, preview } = withPreview(t, sampleRate)
  recording.push(audio)
  checkTranscript(await preview)
  assert.deepEqual(partials, [])
})

test('speech after a full silent window produces live words and a final transcript', previewTimeout, async t => {
  const sampleRate = 24000
  const { recording, preview } = withPreview(t, sampleRate)
  recording.push(Buffer.concat([Buffer.alloc(sampleRate * 2 * 30), sample(sampleRate)]))
  checkTranscript(await preview)
  checkTranscript(await recording.finish())
})

test('the final pass includes words on both sides of the 30 second window', async () => {
  const sampleRate = 24000
  const phrase = sample(sampleRate)
  const silence = Buffer.alloc(sampleRate * 2 * 23)
  const text = await transcribe(sampleRate, Buffer.concat([phrase, silence, phrase]))
  assert.equal(text.match(/my fellow Americans,? ask not/gi)?.length, 2)
})

test('invalid input invalidates the whole recording', async () => {
  assert.throws(() => speech.begin({ sampleRate: 44100 }), /rate/i)
  for (const invalid of [Buffer.alloc(0), Buffer.alloc(3), Buffer.alloc(16000 * 2 * speech.maxSeconds)]) {
    const recording = speech.begin({ sampleRate: 16000 })
    recording.push(Buffer.alloc(640))
    assert.throws(() => recording.push(invalid))
    await assert.rejects(recording.finish())
  }
})

test('silence, constant noise and overloaded audio require a retry', async () => {
  const sampleRate = 16000
  for (const [clip, reason] of [
    [Buffer.alloc(sampleRate), /speech/i],
    [noise(sampleRate, 5000, 1000), /speech/i],
    [Buffer.alloc(sampleRate, 127), /clip/i],
  ]) {
    await assert.rejects(transcribe(sampleRate, clip), reason)
  }
})

test('cancel during inference discards the result and releases the recorder immediately', async () => {
  const sampleRate = 16000
  const partials = []
  const recording = speech.begin({ sampleRate, onPartial: text => partials.push(text) })
  assert.throws(() => speech.begin({ sampleRate }))
  recording.push(sample(sampleRate))
  const result = recording.finish()
  recording.cancel()
  const next = speech.begin({ sampleRate })
  next.push(Buffer.alloc(sampleRate))
  await assert.rejects(result, /cancel/i)
  await assert.rejects(next.finish(), /speech/i)
  assert.deepEqual(partials, [])
})
