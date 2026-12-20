import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const app = await readFile(new URL('../web/app.js', import.meta.url), 'utf8')
const companion = await readFile(new URL('../web/companion.js', import.meta.url), 'utf8')
const simulator = await readFile(new URL('../web/simulator.js', import.meta.url), 'utf8')

function browser(panel) {
  const elements = new Map()
  const element = () => ({
    dataset: {}, children: [], value: '', classList: { toggle() {} },
    setAttribute(name, value) { this[name] = String(value) },
    addEventListener() {}, append() {}, replaceChildren() {},
  })
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, element())
    return elements.get(selector)
  }
  $('#face').getContext = () => ({ measureText: text => ({ width: text.length }) })
  const screen = element()
  screen.dataset.panel = panel
  const location = { hash: panel ? '#playground/pip/' + panel : '' }
  const sent = []
  let socket
  class WebSocket {
    static OPEN = 1
    readyState = WebSocket.OPEN
    constructor() { socket = this }
    send(message) { sent.push(JSON.parse(message)) }
  }
  runInNewContext(companion + '\n' + (panel ? simulator : app) + '\nfunction render() {}', {
    WebSocket, crypto, window: { addEventListener() {} },
    document: {
      querySelector: $, createElement: element, addEventListener() {},
      querySelectorAll: selector => selector === '[data-panel]' ? [screen] : [],
    },
    location, history: { replaceState(data, title, hash) { location.hash = hash } },
    sessionStorage: { getItem: () => '0'.repeat(64) },
    matchMedia: () => ({ matches: true }), cancelAnimationFrame() {},
    setTimeout, clearTimeout, setInterval, clearInterval,
  })
  const receive = message => socket.onmessage({ data: JSON.stringify(message) })
  return { $, receive, sent, screen }
}

for (const panel of ['approval', 'question']) {
  test('simulator leaves the ' + panel + ' open after a voice message', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    const { $, screen } = browser(panel)
    assert.equal($('#talk').disabled, false)
    assert.equal($('#side').disabled, false)
    $('#talk').onclick({ detail: 0 })
    t.mock.timers.runAll()
    assert.match($('#notice').textContent, /Sending .*Audio tests/)
    t.mock.timers.runAll()
    assert.match($('#notice').textContent, new RegExp('sent.*' + panel + '.*open', 'i'))
    assert.equal(screen['aria-pressed'], 'true')
  })
}

test('simulator disables BOOT until deliberate display sleep ends', () => {
  const { $ } = browser('idle')
  const power = $('#power')
  const side = $('#side')
  const face = $('#face')
  power.onclick({ detail: 0 })
  assert.equal(power['aria-pressed'], 'true')
  assert.equal(side.disabled, true)
  face.onkeydown({ key: 'Enter' })
  assert.equal(power['aria-pressed'], 'false')
  assert.equal(side.disabled, false)
  power.onclick({ detail: 0 })
  power.onclick({ detail: 0 })
  assert.equal(side.disabled, false)
})

test('simulator wakes from automatic dimming on BOOT and ignores PWR during capture', () => {
  const { $ } = browser('sleeping')
  const face = $('#face')
  const side = $('#side')
  const power = $('#power')
  side.setPointerCapture = () => {}
  assert.equal(side.disabled, false)
  side.onpointerdown({ button: 0, isPrimary: true, pointerId: 1 })
  try {
    assert.match(face['aria-label'], /Listening/)
    power.onclick({ detail: 0 })
    assert.equal(power['aria-pressed'], 'false')
    assert.match(face['aria-label'], /Listening/)
  } finally {
    side.onpointercancel({ pointerId: 1 })
  }
  assert.doesNotMatch(face['aria-label'], /Sleeping/)
})

test('simulator ignores long PWR holds and presses that overlap capture', () => {
  const { $ } = browser('idle')
  const power = $('#power')
  const side = $('#side')
  side.setPointerCapture = () => {}
  const pressPower = timeStamp => power.onpointerdown({ isPrimary: true, button: 0, timeStamp, preventDefault() {} })
  pressPower(0)
  power.onclick({ detail: 1, timeStamp: 800 })
  assert.equal(power['aria-pressed'], 'false')

  pressPower(1000)
  side.onpointerdown({ isPrimary: true, button: 0, pointerId: 1 })
  side.onpointercancel({ pointerId: 1 })
  power.onclick({ detail: 1, timeStamp: 1150 })
  assert.equal(power['aria-pressed'], 'false')

  pressPower(1200)
  power.onclick({ detail: 1, timeStamp: 1300 })
  assert.equal(power['aria-pressed'], 'true')
})

for (const [state, expected] of [
  ['sent', 'Accepted by the agent.'],
  ['error', 'No receipt. Check your computer before trying again.'],
]) {
  test('browser clears private text and keeps the ' + state + ' result with its conversation', () => {
    const { $, receive, sent } = browser()
    const session = { id: 'one', revision: 'a', name: 'Project', state: 'idle', canType: true }
    const other = { ...session, id: 'two', name: 'Other project' }
    const open = { type: 'snapshot', selected: session.id, sessions: [session, other], companion: 'Pip' }
    receive(open)
    $('#draft').value = 'Private words'
    $('#draft').oninput()
    $('#send').onclick()
    const [{ utterance }] = sent
    receive({ type: 'voice', utterance, state: 'sending', text: 'Private words' })
    assert.equal($('#transcript').textContent, 'Private words')
    receive({ ...open, sessions: [], selected: null, message: 'Unlock your computer to continue.' })
    assert.equal($('#transcript').textContent, '')
    receive({ type: 'voice', utterance: 'another', state: 'sent', text: '' })
    assert.doesNotMatch($('#notice').textContent, /Accepted/)
    receive({ type: 'voice', utterance, state, text: state === 'error' ? expected : '' })
    assert.equal($('#notice').textContent, expected)
    receive(open)
    assert.equal($('#notice').textContent, expected)
    assert.equal($('#transcript').textContent, '')
    receive({ ...open, selected: other.id })
    assert.equal($('#notice').textContent, '')
    assert.equal(sent.length, 1)
  })
}
