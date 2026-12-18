'use strict'

class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.samples = new Int16Array(sampleRate / 50)
    this.count = 0
    this.sequence = 0
    this.done = false
    this.port.onmessage = () => {
      this.done = true
      if (this.count) {
        this.samples.fill(0, this.count)
        this.flush()
      }
      this.port.postMessage({ frames: this.sequence })
    }
  }

  flush() {
    const frame = new ArrayBuffer(4 + this.samples.byteLength)
    new DataView(frame).setUint32(0, this.sequence++, true)
    new Int16Array(frame, 4).set(this.samples)
    this.port.postMessage(frame, [frame])
    this.count = 0
  }

  process(inputs) {
    if (this.done) return false
    const channel = inputs[0][0]
    if (!channel) return true
    for (const value of channel) {
      this.samples[this.count++] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)))
      if (this.count === this.samples.length) this.flush()
    }
    return true
  }
}
registerProcessor('prompty-capture', Capture)
