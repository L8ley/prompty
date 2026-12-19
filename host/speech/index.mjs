import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import model from './model.json' with { type: 'json' }

export const cache = process.platform === 'darwin'
  ? join(homedir(), 'Library', 'Caches', 'Prompty', 'speech')
  : join(homedir(), '.cache', 'prompty', 'speech')
// A full Whisper window can omit the newest words in single-segment mode.
const previewWindowSeconds = 15
const firstPreviewMs = 700
const partialIntervalMs = 850
const workerTimeoutMs = 20000
const unavailable = 'Speech unavailable. Run bash host/speech/setup.sh and restart the host.'
const retry = new Map([
  ['quiet', 'No speech detected. Try again.'],
  ['clipped', 'Audio clipped. Try speaking more softly.'],
  ['uncertain', 'Speech unclear. Try again.'],
])

export async function createSpeech({ onError, executable = join(cache, 'prompty-speech') } = {}) {
  let worker = startWorker(executable, recover)
  let onChange
  let canRecover = true
  let closed = false

  async function recover() {
    onChange?.()
    onError?.(new Error('Speech worker stopped.'))
    // A replacement that dies before its first recording must not cause a restart loop.
    if (!canRecover || closed) return
    canRecover = false
    worker = startWorker(executable, recover)
    try {
      await worker.ready
    } catch (error) {
      if (!closed) onError?.(error)
      return
    }
    onChange?.()
  }

  await worker.ready
  return {
    get maxSeconds() { return worker.maxSeconds },
    onChange(listener) { onChange = listener },
    begin(options) {
      const recording = worker.begin(options)
      canRecover = true
      return recording
    },
    close() {
      closed = true
      worker.close()
    },
  }
}

function startWorker(executable, onFailure) {
  const worker = spawn(executable, [join(cache, model.filename)], {
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let active, pending, timer
  let closed = false
  let maxSeconds = 0

  function close() {
    if (closed) return
    closed = true
    active?.cancel()
    clearTimeout(timer)
    pending?.reject(new Error(unavailable))
    worker.kill()
  }

  function failed() {
    if (closed) return
    close()
    if (maxSeconds) onFailure()
  }

  function response() {
    pending = Promise.withResolvers()
    timer = setTimeout(failed, workerTimeoutMs)
    return pending.promise
  }

  worker.on('error', failed)
  worker.on('close', failed)
  worker.stdin.on('error', failed)
  const lines = createInterface({ input: worker.stdout })
  lines.on('error', failed)
  lines.on('line', line => {
    if (!pending || line === 'error') return failed()
    clearTimeout(timer)
    pending.resolve(line)
    pending = undefined
  })
  const ready = response().then(line => {
    const match = /^ready ([1-9]\d*)$/.exec(line)
    if (closed || !match) {
      close()
      throw new Error(unavailable)
    }
    maxSeconds = Number(match[1])
  })

  function begin({ sampleRate, onPartial }) {
    if (closed || !maxSeconds) throw new Error(unavailable)
    if (active) throw new Error('Already recording.')
    if (![16000, 24000].includes(sampleRate)) throw new Error('Unsupported sample rate.')
    const pcm = Buffer.alloc(sampleRate * 2 * maxSeconds)
    const intervalBytes = sampleRate * 2 * partialIntervalMs / 1000
    const previewBytes = sampleRate * 2 * previewWindowSeconds
    let bytes = 0
    let nextPartial = sampleRate * 2 * firstPreviewMs / 1000
    let previewQueued = false
    let finishing = false

    function cancel() {
      if (active !== recording) return
      active = undefined
      pcm.fill(0)
    }

    function checkActive() {
      if (active !== recording) throw new Error('Recording cancelled.')
    }

    async function transcribe(final) {
      // Only one batch can own the pipe. A cancelled batch drains before reuse.
      if (pending) await pending.promise
      checkActive()
      const start = final ? 0 : Math.max(0, bytes - previewBytes)
      const samples = pcm.subarray(start, bytes)
      const header = Buffer.alloc(12)
      header.writeUInt32LE(sampleRate)
      header.writeUInt32LE(samples.length / 2, 4)
      header.writeUInt32LE(Number(final), 8)
      const message = Buffer.concat([header, samples])
      worker.stdin.write(message, () => message.fill(0))
      const line = await response()
      checkActive()
      if (retry.has(line)) {
        if (final) throw new Error(retry.get(line))
        return
      }
      if (!line.startsWith('text ')) throw new Error(unavailable)
      const text = line.slice(5).trim()
      if (!/[a-z0-9]/i.test(text) || text.includes('\uFFFD')) {
        if (final) throw new Error(retry.get('uncertain'))
        return
      }
      return text
    }

    function push(chunk) {
      checkActive()
      if (finishing) throw new Error('Recording finished.')
      if (!Buffer.isBuffer(chunk) || !chunk.length || chunk.length % 2 || bytes + chunk.length > pcm.length) {
        cancel()
        throw new Error('Incomplete or oversized audio. Try again.')
      }
      bytes += chunk.copy(pcm, bytes)
      if (!onPartial || pending || previewQueued || bytes < nextPartial) return
      // Let a release in the same batch claim the worker before a speculative preview.
      previewQueued = true
      setImmediate(preview)
    }

    async function preview() {
      previewQueued = false
      if (active !== recording || finishing) return
      const end = bytes
      try {
        const text = await transcribe(false)
        nextPartial = !text && end < intervalBytes ? intervalBytes : end + intervalBytes
        if (text && active === recording && !finishing) onPartial(text)
      } catch {
        if (active === recording) failed()
      }
    }

    async function finish() {
      checkActive()
      if (finishing) throw new Error('Recording finished.')
      finishing = true
      try {
        if (!bytes) throw new Error(retry.get('quiet'))
        return await transcribe(true)
      } finally {
        cancel()
      }
    }

    const recording = { push, finish, cancel }
    active = recording
    return recording
  }

  return { begin, close, ready, get maxSeconds() { return closed ? 0 : maxSeconds } }
}
