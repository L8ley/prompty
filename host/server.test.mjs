import assert from 'node:assert/strict'
import { once } from 'node:events'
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
