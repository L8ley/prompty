import { setTimeout as sleep } from 'node:timers/promises'
import { createSpeech } from './index.mjs'
import { sample, checkTranscript } from './sample.mjs'

const sampleRate = 24000
const frameMs = 20
const frameBytes = sampleRate * 2 * frameMs / 1000
const pcm = sample(sampleRate)
const runs = 5
const start = performance.now()
const speech = await createSpeech()
process.stdout.write(`Worker startup ${Math.round(performance.now() - start)} ms\n`)

try {
  for (let run = 1; run <= runs; run++) {
    const press = performance.now()
    let first
    const recording = speech.begin({
      sampleRate,
      onPartial() {
        first ??= performance.now()
      },
    })
    for (let offset = 0; offset < pcm.length; offset += frameBytes) {
      const due = press + (1 + offset / frameBytes) * frameMs
      const delay = due - performance.now()
      if (delay > 0) await sleep(delay)
      recording.push(pcm.subarray(offset, offset + frameBytes))
    }
    const release = performance.now()
    const text = await recording.finish()
    const latency = Math.round(performance.now() - release)
    checkTranscript(text)
    if (!first) throw new Error('No partial arrived before release.')
    process.stdout.write(`Run ${run}, first preview ${Math.round(first - press)} ms, final ${latency} ms after release\n`)
  }
} finally {
  speech.close()
}
