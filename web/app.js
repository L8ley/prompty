'use strict'

const sessions = [{ live: true, caption: 'Connecting', subtitle: '' }]
const statuses = {
  idle: 0,
  thinking: 2,
  working: 3,
  waiting: 4,
  approval: 4,
  completed: 5,
  error: 6,
  disconnected: 7,
}
const labels = {
  idle: 'Ready',
  thinking: 'Thinking',
  working: 'Working',
  waiting: 'Needs input',
  approval: 'Review needed',
  completed: 'Finished',
  error: 'Turn failed',
  disconnected: 'Offline',
}
const sampleRate = 24000,
  maxBufferedBytes = 96000
const confirmationMs = 3000
const talk = $('#talk'),
  side = $('#side'),
  draft = $('#draft'),
  delivery = $('#delivery')
const buttons = [...document.querySelectorAll('.companion button')]
const transcript = $('#transcript')
let socket,
  snapshot,
  job,
  notice = '',
  level = 0,
  retryMs = 500,
  reconnect
let expanded = false,
  resultTimer,
  result = '',
  draftTarget
const selected = () => snapshot?.sessions.find((s) => s.id === snapshot.selected)
const sampleAmplitude = () => level
const active = () => socket?.readyState === WebSocket.OPEN
const token = location.hash.slice(1) || sessionStorage.getItem('connection')
if (location.hash) {
  sessionStorage.setItem('connection', token)
  history.replaceState(null, '', '/')
}

function send(message) {
  if (!active()) return false
  socket.send(JSON.stringify(message))
  return true
}

function fit(text, width, size) {
  ctx.font = size + 'px -apple-system,BlinkMacSystemFont,Arial,sans-serif'
  if (ctx.measureText(text).width <= width) return text
  const suffix = text.includes(' · ') ? '…' + text.slice(text.lastIndexOf(' · ')) : '…'
  const chars = Array.from(text)
  while (chars.length && ctx.measureText(chars.join('') + suffix).width > width) chars.pop()
  return chars.join('') + suffix
}

function paintFace() {
  const item = selected()
  const status = item
    ? labels[item.state]
    : snapshot?.sessions.length
      ? 'Pick a session'
      : snapshot
        ? 'At rest'
        : 'Offline'
  const session = sessions[0]
  session.name = fit(item?.name ?? status, 360, 30)
  session.project = fit(item?.project ?? '', 175, 21)
  session.agent = item?.agent ?? ''
  session.caption = result || (job ? job.phase : status)
  session.subtitle = item ? fit(item.name, 252, 20) : ''
  let poseIndex = item ? statuses[item.state] : snapshot ? 0 : 7
  if (job) poseIndex = job.phase === 'Listening' ? 1 : 2
  const index = companions.findIndex((c) => c.name === snapshot?.companion)
  const panel = expanded && item && !job ? 'detail' : 'home'
  if (index >= 0 && index !== who) choose(index, poseIndex, panel)
  else change(poseIndex, panel)
}

function renderThreads() {
  const list = $('#threads')
  const focused = document.activeElement?.dataset.id
  list.replaceChildren()
  for (const row of snapshot?.sessions ?? []) {
    const button = document.createElement('button')
    button.className = 'thread'
    button.dataset.id = row.id
    button.dataset.state = row.state
    button.setAttribute('aria-pressed', row.id === snapshot.selected)
    const copy = document.createElement('span'),
      title = document.createElement('strong')
    const context = document.createElement('small'),
      badge = document.createElement('em')
    const suffix = row.name.match(/ · [0-9a-f]{6}$/)?.[0]
    const name = document.createElement('span')
    name.textContent = suffix ? row.name.slice(0, -suffix.length) : row.name
    title.append(name)
    if (suffix) title.append(suffix)
    button.title = row.name
    context.textContent = row.project + ' / ' + row.agent
    badge.textContent = labels[row.state]
    copy.append(title, context)
    button.append(copy, badge)
    button.onclick = (event) => {
      if (event.detail) button.blur()
      selectSession(row.id)
    }
    list.append(button)
    if (row.id === focused) button.focus({ preventScroll: true })
  }
}

function ui() {
  const item = selected(),
    busy = !!job
  const canCancel = job?.holding
  $('#connection').textContent = snapshot ? 'Host connected' : 'Disconnected'
  $('#connection').classList.toggle('online', !!snapshot)
  $('#scope').textContent = snapshot?.sessions.length ? 'Live on this computer' : 'Local host'
  $('#pause').textContent = paused ? 'Play motion' : 'Pause motion'
  buttons.forEach((button, i) => {
    button.disabled = !snapshot || busy
    button.setAttribute('aria-pressed', i === who)
  })
  for (const button of $('#threads').children) button.disabled = busy
  let empty = ''
  if (!snapshot)
    empty = token
      ? 'Waiting for the host. If it restarted, open the new private link.'
      : 'Open the private link printed by npm start.'
  else if (snapshot.message) empty = snapshot.message
  else if (!snapshot.sessions.length)
    empty =
      snapshot.providers?.codex === 'unavailable'
        ? 'No sessions found. Start Codex in a shared project and check that its local daemon is running.'
        : 'Start a task in a shared project. Open conversations will appear here.'
  else if (!item) empty = 'Select the conversation you want to follow.'
  $('#empty').textContent = empty
  $('#detail').textContent =
    item?.detail || (item && !item.canType ? 'Continue this session on your computer.' : '')
  $('#reply').hidden = !item || (!busy && !item.canType && !item.canTalk)
  $('#entry').hidden = busy || !item?.canType
  $('#send').disabled = busy || !item?.canType || !draft.value.trim()
  talk.hidden = !snapshot?.speech || job?.typed === true
  talk.disabled = side.disabled = !item?.canTalk || !!draft.value || (busy && !job.holding)
  for (const key of [talk, side]) key.classList.toggle('held', !!job?.holding)
  $('#talk span').textContent = job?.holding ? 'Release to send' : (job?.phase ?? 'Hold to talk')
  $('#discard').hidden = !canCancel
  $('#discard').textContent = 'Discard recording'
  delivery.disabled = busy || !snapshot
  if (snapshot) delivery.value = snapshot.delivery
  $('#policy').textContent =
    'Release to send to the selected conversation. Approvals stay in the terminal.'
  $('#notice').textContent = notice
  $('#devices').textContent = snapshot?.device
    ? 'Device connected'
    : snapshot?.speech
      ? 'Local speech ready'
      : 'Browser'
  face.setAttribute('aria-label', [item?.name, sessions[0].caption].filter(Boolean).join(', '))
  render()
}

function selectSession(id) {
  if (job || id === snapshot.selected) return
  send({ type: 'select', id })
}

function cleanCapture(current) {
  clearTimeout(current.timeout)
  current.stream?.getTracks().forEach((track) => track.stop())
  current.node?.port.close()
  if (current.context && current.context.state !== 'closed') void current.context.close()
  level = 0
}

function clearTranscript() {
  transcript.textContent = ''
  transcript.hidden = true
}

function complete(message, caption = '') {
  const keepTranscript = caption && job && !job.typed && job.id === selected()?.id
  if (job) cleanCapture(job)
  job = undefined
  if (!keepTranscript) clearTranscript()
  notice = message
  result = caption
  clearTimeout(resultTimer)
  if (caption)
    resultTimer = setTimeout(() => {
      result = ''
      notice = ''
      clearTranscript()
      paintFace()
    }, confirmationMs)
  paintFace()
}

function discard(reason = 'Canceled. Nothing sent.') {
  if (!job || job.released || job.phase === 'Sending') return
  if (job.begun) send({ type: 'cancel', utterance: job.utterance })
  complete(reason)
}

function voiceMessage(message) {
  if (!job || message.utterance !== job.utterance) return
  switch (message.state) {
    case 'listening':
      return
    case 'partial':
    case 'sending':
      transcript.hidden = false
      transcript.textContent = message.text
      transcript.scrollTop = transcript.scrollHeight
      if (message.state === 'partial') return
      job.phase = 'Sending'
      break
    case 'transcribing':
      job.phase = 'Transcribing'
      break
    case 'sent':
      return complete('Accepted by the agent.', 'Sent')
    case 'forwarded':
      return complete('Forwarded to the Claude channel. Check the terminal for delivery.', 'Forwarded')
    case 'queued':
      return complete('Queued for the next turn.', 'Queued')
    case 'canceled':
    case 'error':
      return complete(message.text)
  }
  paintFace()
}

function applySnapshot(next) {
  const previous = selected()
  snapshot = next
  const item = selected()
  if (previous?.id !== item?.id || snapshot.message) {
    clearTranscript()
    expanded = false
    result = ''
    notice = ''
    clearTimeout(resultTimer)
  }
  if (draftTarget && (draftTarget.id !== item?.id || draftTarget.revision !== item?.revision)) {
    draft.value = ''
    draftTarget = undefined
    notice = 'Conversation changed. Draft discarded.'
  }
  if (snapshot.message && job) complete(snapshot.message)
  renderThreads()
  paintFace()
}

function clearConnection() {
  const pending = job?.released || job?.typed
  socket = undefined
  snapshot = undefined
  draft.value = ''
  draftTarget = undefined
  expanded = false
  renderThreads()
  complete(pending ? 'Check the terminal before retrying.' : '')
}

function connect() {
  if (!/^[a-f0-9]{64}$/.test(token)) return
  const connection = new WebSocket('ws://' + location.host + '/live', token)
  socket = connection
  connection.onmessage = ({ data }) => {
    if (socket !== connection) return
    const message = JSON.parse(data)
    if (message.type === 'snapshot') {
      retryMs = 500
      applySnapshot(message)
    } else if (message.type === 'voice') voiceMessage(message)
    else if (message.type === 'error') {
      notice = message.message
      ui()
    }
  }
  connection.onclose = () => {
    if (socket !== connection) return
    clearConnection()
    reconnect = setTimeout(connect, retryMs)
    retryMs = Math.min(10000, retryMs * 2)
  }
}

function startJob(phase) {
  const { id, voiceRevision } = selected()
  clearTranscript()
  clearTimeout(resultTimer)
  notice = result = ''
  job = { id, voiceRevision, utterance: crypto.randomUUID(), phase }
  return job
}

function submit() {
  const item = selected()
  if (
    !active() ||
    job ||
    !item?.canType ||
    !draft.value.trim() ||
    draftTarget?.id !== item.id ||
    draftTarget.revision !== item.revision
  )
    return
  const current = startJob('Sending')
  current.typed = true
  current.begun = true
  send({
    type: 'prompt',
    id: item.id,
    revision: item.revision,
    utterance: current.utterance,
    text: draft.value.trim(),
  })
  draft.value = ''
  draftTarget = undefined
  paintFace()
}

async function record(trigger) {
  if (!active() || talk.disabled || job || !selected()?.canTalk) return
  const current = startJob('Opening mic')
  current.trigger = trigger
  current.holding = true
  voice = 0
  paintFace()
  try {
    const context = new AudioContext({ sampleRate })
    current.context = context
    await Promise.all([context.resume(), context.audioWorklet.addModule('web/capture.js')])
    if (job !== current) return
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false })
    if (job !== current) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }
    current.stream = stream
    const node = new AudioWorkletNode(context, 'prompty-capture', { numberOfOutputs: 0 })
    current.node = node
    stream.getAudioTracks()[0].onended = () => {
      if (job === current) discard('Microphone disconnected.')
    }
    node.onprocessorerror = () => {
      if (job === current) discard('Audio interrupted. Try again.')
    }
    node.port.onmessage = ({ data }) => {
      if (job !== current) return
      if (!active() || socket.bufferedAmount > maxBufferedBytes)
        return discard('Connection too slow. Try again.')
      if (data instanceof ArrayBuffer) {
        socket.send(data)
        const samples = new Int16Array(data, 4)
        let energy = 0
        for (const value of samples) energy += value * value
        level = Math.min(1, (9 * Math.sqrt(energy / samples.length)) / 32768)
      } else {
        cleanCapture(current)
        current.released = send({ type: 'end', utterance: current.utterance, frames: data.frames })
      }
    }
    const { id, voiceRevision, utterance } = current
    current.begun = send({ type: 'begin', id, revision: voiceRevision, utterance, sampleRate })
    current.source = context.createMediaStreamSource(stream)
    current.source.connect(node)
    current.timeout = setTimeout(
      () => discard('Recording limit reached. Please try a shorter message.'),
      snapshot.recordingLimitMs,
    )
    current.phase = 'Listening'
    paintFace()
  } catch {
    if (job === current) discard('Microphone unavailable. Check browser permission and try again.')
  }
}

function release(trigger) {
  if (!job?.holding || job.trigger !== trigger) return
  if (!job.node) return discard('Microphone was not ready. Hold until listening starts.')
  job.holding = false
  job.phase = 'Transcribing'
  clearTimeout(job.timeout)
  job.stream.getTracks().forEach((track) => track.stop())
  job.node.port.postMessage('flush')
  job.timeout = setTimeout(() => discard('Audio interrupted. Try again.'), 1500)
  paintFace()
}

for (const key of [talk, side]) {
  key.onpointerdown = (e) => {
    if (key.disabled || !e.isPrimary || e.button !== 0) return
    key.setPointerCapture(e.pointerId)
    void record(e.pointerId)
  }
  key.onpointerup = (e) => release(e.pointerId)
  key.onpointercancel = key.onlostpointercapture = (e) => {
    if (job?.holding && job.trigger === e.pointerId) discard()
  }
  key.oncontextmenu = (e) => e.preventDefault()
}

draft.oninput = () => {
  draftTarget = draft.value ? selected() : undefined
  ui()
}
draft.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    submit()
  }
}
$('#send').onclick = submit
$('#discard').onclick = () => discard()
for (const button of buttons) {
  button.onclick = (event) => {
    if (event.detail) button.blur()
    send({ type: 'companion', name: button.textContent })
  }
}
delivery.onchange = () => send({ type: 'delivery', mode: delivery.value })
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') discard()
  if (e.code !== 'Space' || e.target.closest('textarea,select,a,summary,button:not(.talk):not(#side)')) return
  e.preventDefault()
  if (!e.repeat) void record('keyboard')
})
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') release('keyboard')
})
window.addEventListener('blur', () => {
  if (job?.holding) discard()
})
window.addEventListener('pagehide', () => {
  clearTimeout(reconnect)
  const current = socket
  clearConnection()
  current?.close()
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) connect()
})

function cycle(direction) {
  if (job || !snapshot?.sessions.length) return
  const rows = snapshot.sessions
  const i = rows.indexOf(selected())
  selectSession(rows[(i + direction + rows.length) % rows.length].id)
}
function inspect() {
  if (job) return discard()
  expanded = !expanded
  paintFace()
}
let touch
face.onpointerdown = (e) => {
  face.setPointerCapture(e.pointerId)
  touch = e.clientX
}
face.onpointercancel = () => {
  touch = undefined
}
face.onpointerup = (e) => {
  if (touch === undefined) return
  const delta = e.clientX - touch
  touch = undefined
  if (Math.abs(delta) > 40) cycle(delta < 0 ? 1 : -1)
  else inspect()
}
face.onkeydown = (e) => {
  if (e.key === 'Enter') inspect()
  if (e.key === 'ArrowLeft') cycle(-1)
  if (e.key === 'ArrowRight') cycle(1)
}
paintFace()
motion()
connect()
