'use strict'

const sessions = [{ live: true, guides: true, caption: 'Working', subtitle: 'Prompty  /  Codex' }]
const sampleAmplitude = () => .5 + .24 * sin(clock * 7) + .18 * cos(clock * 19)
const picker = document.querySelectorAll('.picker button')
const talk = $('#talk')
const talkLabel = $('#talk span')
const idleLabel = talkLabel.textContent
const note = $('#demo-note')
const demoNote = note.textContent
const minimumListenMs = 900
const reply = [
  { pose: 'Thinking', caption: 'Transcribing', durationMs: 1000 },
  { pose: 'Working', caption: 'Running tests', durationMs: 1400 },
  { pose: 'Completed', caption: 'Tests passed', durationMs: 1500 }
]
let activeInput
let startedAtMs
let replyTimer

function ui() {
  picker.forEach((button, index) => button.setAttribute('aria-pressed', index === who))
  $('#pause').setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation')
  face.setAttribute('aria-label', companions[who].name + ' in a sample Codex session, ' + sessions[0].caption)
  render()
}

function showSample(pose, caption) {
  sessions[0].caption = caption
  note.textContent = caption + ' · "Run the tests."'
  change(states.indexOf(pose))
}

function resetDemo() {
  clearTimeout(replyTimer)
  activeInput = undefined
  talkLabel.textContent = idleLabel
  note.textContent = demoNote
  sessions[0].caption = 'Working'
  change(states.indexOf('Working'))
}

function listen(source) {
  if (activeInput !== undefined) return
  clearTimeout(replyTimer)
  activeInput = source
  startedAtMs = performance.now()
  talkLabel.textContent = 'Release'
  showSample('Listening', 'Listening')
}

function playReply(index) {
  if (index === reply.length) return resetDemo()
  const step = reply[index]
  showSample(step.pose, step.caption)
  replyTimer = setTimeout(() => playReply(index + 1), step.durationMs)
}

function release(source) {
  if (activeInput !== source) return
  activeInput = undefined
  talkLabel.textContent = idleLabel
  const elapsedMs = performance.now() - startedAtMs
  replyTimer = setTimeout(() => playReply(0), Math.max(0, minimumListenMs - elapsedMs))
}

function cancelHold() {
  if (activeInput !== undefined) resetDemo()
}

talk.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return
  talk.setPointerCapture(event.pointerId)
  listen(event.pointerId)
}
talk.onpointerup = event => release(event.pointerId)
talk.onlostpointercapture = talk.onpointercancel = event => {
  if (activeInput === event.pointerId) resetDemo()
}
talk.oncontextmenu = event => event.preventDefault()
talk.onkeydown = event => {
  if (event.key === 'Escape') resetDemo()
  if (event.key !== ' ' && event.key !== 'Enter') return
  event.preventDefault()
  if (!event.repeat) listen(event.key)
}
talk.onkeyup = event => release(event.key)
talk.onclick = event => {
  if (event.detail !== 0) return
  listen('click')
  release('click')
}
talk.onblur = cancelHold
window.addEventListener('blur', cancelHold)

ctx.scale(face.width / 466, face.height / 466)
picker.forEach((button, index) => button.onclick = () => choose(index))
choose(0, states.indexOf('Working'))
$('#simulator figcaption').hidden = false
if ('IntersectionObserver' in window) {
  faceInViewport = false
  new IntersectionObserver(([entry]) => {
    faceInViewport = entry.isIntersecting
    motion()
  }).observe(face)
}
motion()
