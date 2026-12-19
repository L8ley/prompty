import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const app = await readFile(new URL('../web/app.js', import.meta.url), 'utf8')

function browser() {
  const elements = new Map()
  const element = () => ({
    dataset: {}, children: [], value: '', classList: { toggle() {} },
    setAttribute() {}, append() {}, replaceChildren() {},
  })
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, element())
    return elements.get(selector)
  }
  const sent = []
  let socket
  class WebSocket {
    static OPEN = 1
    readyState = WebSocket.OPEN
    constructor() { socket = this }
    send(message) { sent.push(JSON.parse(message)) }
  }
  runInNewContext(app + '\nfunction change() { ui() }', {
    $, WebSocket, crypto, window: { addEventListener() {} },
    document: { querySelectorAll: () => [], createElement: element },
    location: { hash: '' }, sessionStorage: { getItem: () => '0'.repeat(64) },
    ctx: { measureText: text => ({ width: text.length }) },
    face: element(), companions: [{ name: 'Pip' }], who: 0, paused: false,
    motion() {}, render() {}, setTimeout() {}, clearTimeout() {},
  })
  const receive = message => socket.onmessage({ data: JSON.stringify(message) })
  return { $, receive, sent }
}

for (const [state, expected] of [
  ['sent', 'Accepted by the agent.'],
  ['error', 'No receipt. Check your computer before trying again.'],
]) {
  test('browser clears private text and keeps the ' + state + ' result with its conversation', () => {
    const { $, receive, sent } = browser()
    const session = { id: 'one', revision: 'a', name: 'Project', canType: true }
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
