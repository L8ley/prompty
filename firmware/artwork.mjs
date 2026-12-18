import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

function render() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 466
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const frames = []
  for (let who = 0; who < 2; who++) {
    function sprite(state, { blink = 0, level = 0, direction = 1, elapsed = gestureSeconds, phase = 0 } = {}) {
      const pose = poses[state].slice()
      const motion = settled(state, level)
      if (state === 3 && !blink) typing(motion, pose, phase)
      motion.headX = gesture(motion, pose, state, elapsed, direction)
      motion.headY = pose[1]
      motion.tip = tipAngle(pose, level)
      if (state === 0 || state === 2) {
        motion.tip += direction * sin(elapsed / gestureSeconds * tau * 2) * .1
      }
      draw(context, who, state, 'home', null, pose, 0, blink, level, 1, motion)
      const { data } = context.getImageData(33, 60, 400, 292)
      const packed = []
      for (let i = 0; i < data.length; i += 4) {
        const color = (data[i] >> 3) << 11 | (data[i+1] >> 2) << 5 | (data[i+2] >> 3)
        if (packed.at(-1) === color && packed.at(-2) < 65535) packed[packed.length-2]++
        else packed.push(1, color)
      }
      frames.push(packed)
    }
    for (let state = 0; state < poses.length; state++) sprite(state)
    for (const state of [0, 2, 3, 4, 6, 7]) {
      for (const blink of [.56, 1]) sprite(state, { blink })
    }
    for (let step = 1; step <= 8; step++) sprite(1, { level: step / 8 })
    const thoughtFrameMs = 100, gestureFrameMs = 80
    for (const [state, direction] of [[0, -1], [0, 1], [4, 1], [5, 1], [2, 1]]) {
      const steps = Math.round(gestureSeconds * 1000 / (state === 2 ? thoughtFrameMs : gestureFrameMs))
      for (let step = 0; step < steps; step++) {
        sprite(state, { elapsed: (step + .5) * gestureSeconds / steps, direction })
      }
    }
    const typingFrames = Math.round(typingCycleSeconds * 20)
    for (let i = 0; i < typingFrames; i++) sprite(3, { phase: i / typingFrames })
  }
  document.querySelector('pre').textContent = JSON.stringify(frames)
}

const source = readFileSync(new URL('../web/companion.js', import.meta.url), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'prompty-art-'))
try {
  const html = join(dir, 'art.html')
  writeFileSync(html, `<body id="simulator" hidden><canvas id="face"></canvas><button id="pause"></button><pre></pre>
    <script>${source}</script><script>(${render.toString()})()</script></body>`)
  const output = execFileSync(process.env.CHROME ?? 'chromium',
    ['--headless', '--dump-dom', '--disable-gpu', '--user-data-dir=' + dir, pathToFileURL(html).href],
    { encoding: 'utf8', maxBuffer: 20_000_000 })
  const frames = JSON.parse(output.match(/<pre>(\[.*\])<\/pre>/)[1])
  assert.equal(frames.length, 218)
  const offsets = Buffer.alloc(4 * frames.length)
  let offset = offsets.length
  const sprites = frames.map((runs, i) => {
    offsets.writeUInt32LE(offset, i * 4)
    const frequency = new Map()
    for (let j = 0; j < runs.length; j += 2) {
      const color = runs[j + 1]
      frequency.set(color, (frequency.get(color) ?? 0) + runs[j])
    }
    const palette = [...frequency.keys()].sort((a, b) => frequency.get(b) - frequency.get(a)).slice(0, 256)
    const colors = new Map(palette.map((color, index) => [color, index]))
    function distance(a, b) {
      return 4*((a >> 11) - (b >> 11))**2 +
        (((a >> 5) & 63) - ((b >> 5) & 63))**2 + 4*((a & 31) - (b & 31))**2
    }
    for (const color of frequency.keys()) {
      if (colors.has(color)) continue
      const closest = palette.reduce((a, b) => distance(color, a) <= distance(color, b) ? a : b)
      colors.set(color, colors.get(closest))
    }
    const encoded = Array(256).fill(0)
    palette.forEach((color, index) => encoded[index] = color)
    let pixels = 0
    for (let j = 0; j < runs.length; j += 2) {
      pixels += runs[j]
      for (let length = runs[j]; length > 0; length -= 255) {
        encoded.push((Math.min(length, 255) << 8) | colors.get(runs[j + 1]))
      }
    }
    const data = Buffer.alloc(encoded.length * 2)
    encoded.forEach((word, index) => data.writeUInt16LE(word, index * 2))
    assert.equal(pixels, 400 * 292)
    offset += data.length
    return data
  })
  writeFileSync(new URL('main/companions.bin', import.meta.url), Buffer.concat([offsets, ...sprites]))
} finally {
  rmSync(dir, { recursive: true })
}
