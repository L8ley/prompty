import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cache } from './index.mjs'

// Use the same pinned whisper.cpp sample on hosts without a speech synthesizer.
export function sample(sampleRate) {
  const wav = readFileSync(join(cache, 'sample.wav'))
  const offset = wav.indexOf('data')
  assert.ok(offset > 0)
  assert.equal(wav.readUInt32LE(24), 16000)
  const pcm = wav.subarray(offset + 8, offset + 8 + wav.readUInt32LE(offset + 4))
  const clip = Buffer.alloc(5 * sampleRate * 2)
  const leadIn = sampleRate / 10
  for (let i = leadIn; i < clip.length / 2; i++) {
    const position = (i - leadIn) * 16000 / sampleRate
    const left = Math.floor(position)
    const a = pcm.readInt16LE(2 * left)
    const b = pcm.readInt16LE(2 * (left + 1))
    clip.writeInt16LE(Math.round(a + (b - a) * (position - left)), i * 2)
  }
  return clip
}

export function checkTranscript(text) {
  assert.equal(text.toLowerCase().replace(/[^a-z ]/g, ''), 'and so my fellow americans ask not')
}
