'use strict'

const sessions = [{ live: true, caption: 'Working', subtitle: 'Prompty  /  Codex' }]
const sampleAmplitude = () => 0
const picker = document.querySelectorAll('.picker button')

function ui() {
  picker.forEach((button, index) => button.setAttribute('aria-pressed', index === who))
  $('#pause').setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation')
  face.setAttribute('aria-label', companions[who].name + ' typing in a sample Codex session')
  render()
}

ctx.scale(face.width / 466, face.height / 466)
picker.forEach((button, index) => button.onclick = () => choose(index))
choose(0, states.indexOf('Working'))
$('figcaption').hidden = false
motion()
