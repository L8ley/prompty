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

function noiseBurst(sampleRate, amplitude) {
  const noise = Buffer.alloc(sampleRate * 2 * 20 / 1000)
  for (let i = 0; i < noise.length; i += 2) noise.writeInt16LE(Math.sin(i * 0.1) * amplitude, i)
  return noise
}

for (const sampleRate of [16000, 24000]) {
  test(`700 ms of speech can preview before release at ${sampleRate} Hz`, previewTimeout, async t => {
    const audio = sample(sampleRate)
    const first = Promise.withResolvers()
    const recording = speech.begin({ sampleRate, onPartial: first.resolve })
    t.after(recording.cancel)
    const prefixMs = 700
    const end = sampleRate * 2 * prefixMs / 1000
    recording.push(audio.subarray(0, end))
    assert.match(await first.promise, /^and so\b/i)
    recording.push(audio.subarray(end))
    checkTranscript(await recording.finish())
  })

  test(`a loud start still produces a preview and final words at ${sampleRate} Hz`, previewTimeout, async t => {
    const first = Promise.withResolvers()
    const recording = speech.begin({ sampleRate, onPartial: first.resolve })
    t.after(recording.cancel)
    recording.push(Buffer.concat([noiseBurst(sampleRate, 5000), sample(sampleRate)]))
    checkTranscript(await first.promise)
    checkTranscript(await recording.finish())
  })

  test(`button sounds on press and release do not block quiet speech at ${sampleRate} Hz`, async () => {
    const noise = noiseBurst(sampleRate, 30000)
    const audio = sample(sampleRate)
    for (let i = 0; i < audio.length; i += 2) audio.writeInt16LE(Math.round(audio.readInt16LE(i) / 8), i)
    const cut = speech.begin({ sampleRate })
    cut.push(Buffer.concat([noise, audio.subarray(0, sampleRate * 2 * midWordMs / 1000)]))
    assert.match(await cut.finish(), /my fellow america/i)
    const complete = speech.begin({ sampleRate })
    complete.push(Buffer.concat([noise, audio]))
    checkTranscript(await complete.finish())
    const release = speech.begin({ sampleRate })
    release.push(Buffer.concat([audio, noise]))
    checkTranscript(await release.finish())
  })

  test(`stream at ${sampleRate} Hz, then decode the full recording`, previewTimeout, async () => {
    const pcm = sample(sampleRate)
    const first = Promise.withResolvers()
    const recording = speech.begin({ sampleRate, onPartial: first.resolve })
    const midpoint = sampleRate * 5
    recording.push(pcm.subarray(0, midpoint))
    assert.match(await first.promise, /fellow americans/i)
    recording.push(pcm.subarray(midpoint))
    checkTranscript(await recording.finish())
    await assert.rejects(recording.finish())
  })

  test(`release during speech transcribes the captured audio at ${sampleRate} Hz with or without browser padding`, async () => {
    const audio = sample(sampleRate)
    const bytesPerMs = sampleRate * 2 / 1000
    for (const paddingMs of [0, 20]) {
      const recording = speech.begin({ sampleRate })
      recording.push(audio.subarray(0, midWordMs * bytesPerMs))
      if (paddingMs) recording.push(Buffer.alloc(paddingMs * bytesPerMs))
      assert.match(await recording.finish(), /my fellow americans/i)
    }
    const complete = speech.begin({ sampleRate })
    complete.push(audio)
    checkTranscript(await complete.finish())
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

  const first = Promise.withResolvers()
  const next = speech.begin({ sampleRate, onPartial: first.resolve })
  t.after(next.cancel)
  next.push(audio)
  checkTranscript(await first.promise)
  assert.deepEqual(partials, [])
})

test('speech after a full silent window produces live words and a final transcript', previewTimeout, async t => {
  const sampleRate = 24000
  const first = Promise.withResolvers()
  const recording = speech.begin({ sampleRate, onPartial: first.resolve })
  t.after(recording.cancel)
  recording.push(Buffer.concat([Buffer.alloc(sampleRate * 2 * 30), sample(sampleRate)]))
  checkTranscript(await first.promise)
  checkTranscript(await recording.finish())
})

test('the final pass includes words on both sides of the 30 second window', async () => {
  const sampleRate = 24000
  const phrase = sample(sampleRate)
  const recording = speech.begin({ sampleRate })
  recording.push(Buffer.concat([phrase, Buffer.alloc(sampleRate * 2 * 23), phrase]))
  const text = await recording.finish()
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
  const noise = Buffer.alloc(sampleRate * 2)
  for (let i = 0; i < noise.length; i += 2) noise.writeInt16LE(Math.sin(i * 0.1) * 5000, i)
  for (const [clip, reason] of [
    [Buffer.alloc(sampleRate), /speech/i],
    [noise, /speech/i],
    [Buffer.alloc(sampleRate, 127), /clip/i],
  ]) {
    const recording = speech.begin({ sampleRate })
    recording.push(clip)
    await assert.rejects(recording.finish(), reason)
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
