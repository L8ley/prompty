import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'

const crop = { x: 33, y: 60, width: 400, height: 292 }
const blinkPoses = [0, 2, 3, 4, 6, 7]
const blinkPhases = [.25, .56, .75, 1]
const voiceLevels = 8
const paletteSize = 256
const transitionSteps = [0, 3, 4, 7, 3, 4, 3, 3, 10]
const guideModes = ['rest', 'recording', 'power']

function render({ crop, blinkPoses, blinkPhases, voiceLevels, transitionSteps, guideModes }) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 466
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const characters = []
  const gestureFps = 30, typingFps = 60
  const gestureFrames = Math.round(gestureSeconds * gestureFps)
  const typingFrames = Math.round(typingCycleSeconds * typingFps)
  for (let who = 0; who < 2; who++) {
    function sprite(state, { blink = 0, level = 0, direction = 1, elapsed = gestureSeconds, phase = 0 } = {}) {
      const pose = poses[state].slice()
      const motion = settled(state, level)
      if (state === 3) typing(motion, pose, blink ? typingPause : phase)
      motion.headX = gesture(motion, pose, state, elapsed, direction)
      motion.headY = pose[1]
      motion.tip = tipAngle(pose, level)
      if (state === 0 || state === 2) {
        motion.tip += direction * sin(elapsed / gestureSeconds * tau * 2) * .1
      }
      draw(context, who, state, 'home', null, pose, 0, blink, level, 1, motion)
      return readSprite()
    }
    function readSprite() {
      const { data } = context.getImageData(crop.x, crop.y, crop.width, crop.height)
      const packed = []
      for (let i = 0; i < data.length; i += 4) {
        const color = (data[i] >> 3) << 11 | (data[i+1] >> 2) << 5 | (data[i+2] >> 3)
        if (packed.at(-1) === color && packed.at(-2) < 65535) packed[packed.length-2]++
        else packed.push(1, color)
      }
      return packed
    }
    const stills = poses.map((_, state) => sprite(state))
    for (const state of blinkPoses) {
      for (const blink of blinkPhases) stills.push(sprite(state, { blink }))
    }
    for (let step = 1; step <= voiceLevels; step++) stills.push(sprite(1, { level: step / voiceLevels }))
    const banks = []
    for (const [state, direction] of [[0, -1], [0, 1], [4, 1], [5, 1], [2, 1]]) {
      banks.push(Array.from({ length: gestureFrames }, (_, step) =>
        sprite(state, { elapsed: (step + .5) * gestureSeconds / gestureFrames, direction })))
    }
    banks.push(Array.from({ length: typingFrames }, (_, i) => sprite(3, { phase: i / typingFrames })))
    for (const [state, steps] of transitionSteps.entries()) {
      if (!steps) continue
      banks.push(Array.from({ length: steps }, (_, i) => {
        drawTransition(context, who, state, (i + 1) / (steps + 1))
        return readSprite()
      }))
    }
    characters.push([stills, ...banks])
  }
  const durations = entrySeconds.map(seconds => Math.round(seconds * 1000))
  const keyFrames = typingFrames / (2 * beatsPerBurst)
  const guides = guideModes.map(mode => {
    const middle = canvas.height / 2
    context.clearRect(0, 0, canvas.width, canvas.height)
    drawButtonGuides(context, mode)
    return [0, middle].map(top => {
      const { data } = context.getImageData(0, top, canvas.width, middle)
      let left = canvas.width, first = middle, right = -1, last = -1
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue
        const pixel = i / 4
        const x = pixel % canvas.width, y = Math.floor(pixel / canvas.width)
        left = Math.min(left, x)
        right = Math.max(right, x)
        first = Math.min(first, y)
        last = Math.max(last, y)
      }
      const width = right - left + 1, height = last - first + 1
      const { data: rgba } = context.getImageData(left, top + first, width, height)
      const bgra = []
      for (let i = 0; i < rgba.length; i += 4) bgra.push(rgba[i + 2], rgba[i + 1], rgba[i], rgba[i + 3])
      return { x: left, y: top + first, width, height, bgra }
    })
  })
  document.querySelector('pre').textContent = JSON.stringify({ characters, durations, keyFrames, guides })
}

function paletteFor(frequency) {
  return [...frequency.keys()].sort((a, b) => frequency.get(b) - frequency.get(a)).slice(0, paletteSize)
}

function colorTable(frames) {
  const frequency = new Map()
  for (const runs of frames) {
    for (let j = 0; j < runs.length; j += 2) {
      const color = runs[j + 1]
      frequency.set(color, (frequency.get(color) ?? 0) + runs[j])
    }
  }
  const palette = paletteFor(frequency)
  const colors = new Map(palette.map(color => [color, color]))
  function distance(a, b) {
    return 4*((a >> 11) - (b >> 11))**2 +
      (((a >> 5) & 63) - ((b >> 5) & 63))**2 + 4*((a & 31) - (b & 31))**2
  }
  for (const color of frequency.keys()) {
    if (colors.has(color)) continue
    const closest = palette.reduce((a, b) => distance(color, a) <= distance(color, b) ? a : b)
    colors.set(color, closest)
  }
  return { palette, colors }
}

function quantize(runs, runCounts, { palette, colors }) {
  const pixels = new Uint16Array(crop.width * crop.height)
  let left = crop.width, top = crop.height, right = 0, bottom = 0
  let start = 0
  for (let j = 0; j < runs.length; j += 2) {
    const end = start + runs[j]
    const color = colors.get(runs[j + 1])
    if (color) {
      const y = Math.floor(start / crop.width)
      assert.equal(y, Math.floor((end - 1) / crop.width))
      left = Math.min(left, start % crop.width)
      right = Math.max(right, (end - 1) % crop.width)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    if (pixels[start - 1] !== color) runCounts.set(color, (runCounts.get(color) ?? 0) + 1)
    pixels.fill(color, start, end)
    start = end
  }
  assert.equal(start, pixels.length)
  const bounds = [left + crop.x, top + crop.y, right + crop.x, bottom + crop.y]
  return { pixels, palette, bounds }
}

// Each split trades one extra panel transfer for fewer unchanged pixels.
function bestSplit(points) {
  function areas(ordered) {
    let left = Infinity, top = Infinity, right = -1, bottom = -1
    const sizes = ordered.map(([x, y]) => {
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
      return (right - left + 1) * (bottom - top + 1)
    })
    return { sizes, rect: [left, top, right, bottom] }
  }

  let best = { saving: 0, points }
  for (const axis of [0, 1]) {
    points.sort((a, b) => a[axis] - b[axis])
    const { sizes, rect } = areas(points)
    const reverse = areas(points.toReversed()).sizes
    best.rect = rect
    for (let i = 1; i < points.length; i++) {
      if (points[i - 1][axis] === points[i][axis]) continue
      const saving = sizes.at(-1) - sizes[i - 1] - reverse[points.length - i - 1]
      if (saving > best.saving) best = { points, rect, saving, axis, cut: points[i][axis] }
    }
  }
  return best
}

function damage(reference, frames) {
  const points = []
  for (let i = 0; i < reference.pixels.length; i++) {
    if (frames.every(frame => frame.pixels[i] === reference.pixels[i])) continue
    points.push([(i % crop.width + crop.x) & ~1, (Math.floor(i / crop.width) + crop.y) & ~1])
  }
  if (!points.length) return []
  const regions = [bestSplit(points)]
  const maxRegions = 20, minPixelsSaved = 800
  while (regions.length < maxRegions) {
    regions.sort((a, b) => b.saving - a.saving)
    if (regions[0].saving < minPixelsSaved) break
    const { axis, cut, points } = regions.shift()
    regions.push(bestSplit(points.filter(p => p[axis] < cut)), bestSplit(points.filter(p => p[axis] >= cut)))
  }
  return regions.map(({ rect }) => rect)
}

function encode({ pixels, palette, bounds }, previous, rects, common) {
  if (previous && !rects.length) return Buffer.alloc(0)
  // Stable indices across frames give DEFLATE repeated runs without changing the quantized colors.
  const extras = palette.filter(color => !common.includes(color))
  const table = common.map(color => extras.length && !palette.includes(color) ? extras.pop() : color)
  assert.equal(extras.length, 0)
  const indices = new Map(table.map((color, index) => [color, index]))
  const words = [rects.length, ...bounds, ...rects.flat(), ...table]
  const maxRun = 255, maxSkip = 256
  for (let i = 0; i < pixels.length;) {
    const start = i
    while (previous && i < pixels.length && pixels[i] === previous.pixels[i]) i++
    if (i === pixels.length) break
    // A zero run length skips one to 256 unchanged pixels. Trailing skips are implicit.
    for (let skip = i - start; skip > 0; skip -= maxSkip) words.push(Math.min(maxSkip, skip) - 1)
    let end = i + 1
    // Extending a solid run across unchanged pixels costs less than splitting it with skips.
    while (end - i < maxRun && pixels[end] === pixels[i]) end++
    words.push((end - i) << 8 | indices.get(pixels[i]))
    i = end
  }
  const bytes = Buffer.alloc(words.length * 2)
  words.forEach((word, i) => bytes.writeUInt16LE(word, i * 2))
  return bytes
}

function packCharacter(banks) {
  const runCounts = new Map()
  const voiceStart = banks[0].length - voiceLevels
  const blinkStart = voiceStart - blinkPoses.length * blinkPhases.length
  const typingIndex = banks.length - transitionSteps.length
  // Typing pauses use blink frames from the stills, so their colors must match.
  const shared = colorTable([...banks[0], ...banks[typingIndex]])
  const [stills, ...animations] = banks.map((bank, i) => {
    const table = i === 0 || i === typingIndex ? shared : colorTable(bank)
    return bank.map(runs => quantize(runs, runCounts, table))
  })
  const common = paletteFor(runCounts)
  assert.equal(common.length, paletteSize)
  const typing = animations[typingIndex - 1]
  const typingHold = typing.length * 3 / 8
  const rects = new Map()
  function sharedDamage(base, frames) {
    const changes = damage(base, frames)
    for (const frame of [base, ...frames]) rects.set(frame, changes)
  }
  for (const [i, state] of blinkPoses.entries()) {
    const index = blinkStart + i * blinkPhases.length
    const base = state === 3 ? typing[typingHold] : stills[state]
    sharedDamage(base, stills.slice(index, index + blinkPhases.length))
  }
  const voice = stills.slice(voiceStart)
  const listening = stills[1]
  sharedDamage(listening, voice)
  // A sound level can jump to any other level. Each must paint every pixel that varies.
  const voiceBase = { pixels: Int32Array.from(listening.pixels, (color, i) =>
    voice.every(frame => frame.pixels[i] === color) ? color : -1) }
  const sprites = stills.map((frame, i) =>
    encode(frame, i >= voiceStart ? voiceBase : null, rects.get(frame) ?? [], common))
  for (const bank of animations) {
    bank.forEach((frame, i) => {
      const previous = bank.at(i - 1)
      const keyframe = i === 0 || (bank === typing && i % typingHold === 0)
      sprites.push(encode(frame, keyframe ? null : previous, damage(previous, [frame]), common))
    })
  }
  return sprites
}

function writeButtonGuides(guides) {
  const pixels = []
  let offset = 0
  const rows = guides.map(pair => {
    const images = pair.map(({ x, y, width, height, bgra }) => {
      const stride = width * 4
      assert.equal(bgra.length, stride * height)
      const descriptor = `        { ${x}, ${y}, {
            .header = { .magic = LV_IMAGE_HEADER_MAGIC, .cf = LV_COLOR_FORMAT_ARGB8888,
                        .w = ${width}, .h = ${height}, .stride = ${stride} },
            .data_size = ${bgra.length}, .data = button_guide_pixels + ${offset},
        } },`
      pixels.push(Buffer.from(bgra))
      offset += bgra.length
      return descriptor
    })
    return `    {\n${images.join('\n')}\n    },`
  })
  writeFileSync(new URL('main/button_guides.bin', import.meta.url), Buffer.concat(pixels))
  writeFileSync(new URL('main/button_guides.h', import.meta.url), `// Generated by firmware/artwork.mjs with button_guides.bin.
#pragma once

#include "lvgl.h"

enum ButtonGuideMode { ${guideModes.map(mode => 'GUIDE_' + mode.toUpperCase()).join(', ')} };
typedef struct {
    int x, y;
    lv_image_dsc_t image;
} ButtonGuide;

extern const uint8_t button_guide_pixels[] asm("_binary_button_guides_bin_start");
static const ButtonGuide button_guides[${guideModes.length}][2] = {
${rows.join('\n')}
};
`)
}

const source = readFileSync(new URL('../web/companion.js', import.meta.url), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'prompty-art-'))
try {
  const html = join(dir, 'art.html')
  const layout = JSON.stringify({ crop, blinkPoses, blinkPhases, voiceLevels, transitionSteps, guideModes })
  writeFileSync(html, `<body id="simulator" hidden><canvas id="face"></canvas><button id="pause"></button><pre></pre>
    <script>${source}</script><script>(${render.toString()})(${layout})</script></body>`)
  const output = execFileSync(process.env.CHROME ?? 'chromium',
    ['--headless', '--dump-dom', '--disable-gpu', '--user-data-dir=' + dir, pathToFileURL(html).href],
    { encoding: 'utf8', maxBuffer: 64_000_000 })
  const { characters, durations, keyFrames, guides } = JSON.parse(output.match(/<pre>(\{.*\})<\/pre>/)[1])
  assert.equal(characters.length, 2)
  assert.equal(durations.length, transitionSteps.length)
  assert(durations.every(ms => Number.isInteger(ms) && ms > 0))
  assert(Number.isInteger(keyFrames) && keyFrames > 0)
  for (const banks of characters) assert.deepEqual(banks.map(bank => bank.length), [41, 24, 24, 24, 24, 24, 96, ...transitionSteps.slice(1)])
  const sprites = characters.flatMap(packCharacter)
  const offsets = Buffer.alloc(4 * (sprites.length + 1))
  let offset = offsets.length
  offsets.writeUInt32LE(offset)
  sprites.forEach((sprite, i) => {
    offset += sprite.length
    offsets.writeUInt32LE(offset, (i + 1) * 4)
  })
  const size = Buffer.alloc(4)
  size.writeUInt32LE(offset)
  const compressed = deflateSync(Buffer.concat([offsets, ...sprites]), { level: 9 })
  writeFileSync(new URL('main/companions.bin', import.meta.url), Buffer.concat([size, compressed]))
  writeFileSync(new URL('main/transitions.h', import.meta.url), `// Generated by firmware/artwork.mjs with companions.bin.
#pragma once

enum { TRANSITION_FRAMES = ${transitionSteps.reduce((sum, steps) => sum + steps, 0)}, KEY_FRAMES = ${keyFrames} };
static const int transition_steps[POSES] = { ${transitionSteps.join(', ')} };
static const int transition_ms[POSES] = { ${durations.join(', ')} };
`)
  writeButtonGuides(guides)
} finally {
  rmSync(dir, { recursive: true })
}
