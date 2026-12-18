import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { listen } from './server.mjs'

test('the Mac bridge has an exclusive channel separate from authorized browser sessions', async (t) => {
  const peers = []
  const server = await listen({
    port: 0,
    controller: {
      connect(send, source) {
        peers.push(source)
        send({ type: 'snapshot' })
        return { receive: (message) => send(message), disconnect() {} }
      },
    },
  })
  t.after(() => server.close())
  const url = new URL(server.url)
  const endpoint = 'ws://' + url.host + '/live'
  const token = url.hash.slice(1)
  const device = 'ws://' + url.host + '/device'
  const { bridgeToken } = server.desktop
  assert.notEqual(token, bridgeToken)
  const controls = 'ws://' + url.host + '/control'
  const controlToken = server.desktop.token
  assert.equal(server.desktop.url, controls)
  assert.notEqual(controlToken, token)
  assert.notEqual(controlToken, bridgeToken)
  assert.equal(url.hostname, '127.0.0.1')
  async function request(socket) {
    try {
      const [body] = await once(socket, 'message')
      assert.equal(JSON.parse(body).type, 'snapshot')
      return socket
    } catch (error) {
      socket.terminate()
      throw error
    }
  }

  await assert.rejects(request(new WebSocket(endpoint, { origin: url.origin })))
  await assert.rejects(request(new WebSocket(endpoint, token, { origin: 'https://other.invalid' })))
  await assert.rejects(request(new WebSocket(device)))
  await assert.rejects(request(new WebSocket(device, token)))
  await assert.rejects(request(new WebSocket(device, bridgeToken, { origin: url.origin })))
  await assert.rejects(request(new WebSocket(endpoint, bridgeToken, { origin: url.origin })))
  await assert.rejects(request(new WebSocket(controls, token)))
  await assert.rejects(request(new WebSocket(controls, controlToken, { origin: url.origin })))
  await assert.rejects(request(new WebSocket(endpoint, controlToken, { origin: url.origin })))
  await assert.rejects(request(new WebSocket(device, controlToken)))
  assert.deepEqual(peers, [])
  await request(new WebSocket(controls, controlToken))

  const web = await request(new WebSocket(endpoint, token, { origin: url.origin }))
  const connectBoard = () => request(new WebSocket(device, bridgeToken))
  const board = await connectBoard()
  await assert.rejects(connectBoard())
  assert.deepEqual(peers, ['control', 'browser', 'device'])
  web.send(JSON.stringify({ type: 'hello' }))
  const [reply] = await once(web, 'message')
  assert.deepEqual(JSON.parse(reply), { type: 'hello' })
  board.send('bad json')
  const [code] = await once(board, 'close')
  assert.equal(code, 1007)
  const paired = await connectBoard()
  web.send('{"type":"still-live"}')
  const [after] = await once(web, 'message')
  assert.equal(JSON.parse(after).type, 'still-live')
  const closed = once(paired, 'close', { signal: AbortSignal.timeout(2000) })
  await server.close()
  await closed
  const next = await listen({ port: 0, controller: { connect() { assert.fail('Retired token accepted') } } })
  t.after(() => next.close())
  await assert.rejects(request(new WebSocket('ws://' + new URL(next.url).host + '/device', bridgeToken)))
})

test('live sessions and simulator serve the same Prompty icon', async t => {
  const server = await listen({ port: 0 })
  t.after(() => server.close())
  for (const page of ['/', '/simulator.html']) {
    const response = await fetch(new URL(page, server.url))
    const html = await response.text()
    const icon = html.match(/<link rel="icon" href="([^"]+)"/)
    assert.ok(icon, page)
    assert.equal(new URL(icon[1], response.url).pathname, '/web/prompty.png')
  }
  const image = await fetch(new URL('/web/prompty.png', server.url))
  assert.equal(image.status, 200)
  assert.match(image.headers.get('content-type'), /^image\/png\b/)
  assert.equal(Buffer.from(await image.arrayBuffer()).readUInt32BE(), 0x89504e47)
  assert.equal((await fetch(new URL('/web/other.png', server.url))).status, 404)
})

test('the local simulator serves the Pip and Tuck portraits', async t => {
  const server = await listen({ port: 0 })
  t.after(() => server.close())
  const page = await fetch(new URL('/simulator.html', server.url))
  const images = [...(await page.text()).matchAll(/<img[^>]* src="([^"]+)"/g)]
  for (const src of ['mac/Artwork/Pip.svg', 'mac/Artwork/Tuck.svg']) {
    assert.ok(images.some(([, path]) => path === src), src)
    const response = await fetch(new URL(src, page.url))
    assert.equal(response.status, 200, src)
    assert.match(response.headers.get('content-type'), /^image\/svg\+xml\b/)
    const artwork = await readFile(new URL('../' + src, import.meta.url))
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), artwork)
  }
  assert.equal((await fetch(new URL('/mac/Artwork/PromptyTemplate.svg', server.url))).status, 404)
})

test('the local simulator loads its scripts without inline code or an agent connection', async t => {
  const server = await listen({ port: 0 })
  t.after(() => server.close())
  const page = await fetch(new URL('/simulator.html', server.url))
  const scripts = [...(await page.text()).matchAll(/<script[^>]* src="([^"]+)"/g)]
  assert.ok(scripts.length > 0)
  for (const [, src] of scripts) {
    const url = new URL(src, page.url)
    assert.equal(url.origin, new URL(page.url).origin)
    const response = await fetch(url)
    assert.equal(response.status, 200, src)
    assert.match(response.headers.get('content-type'), /^text\/javascript\b/)
  }
  const policy = page.headers.get('content-security-policy')
  assert.match(policy, /connect-src 'none'/)
  assert.doesNotMatch(policy, /'unsafe-inline'/)
})
