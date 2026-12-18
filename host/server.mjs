import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer as http } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'

const heartbeatMs = 10_000
const maxPayload = 16 * 1024
const maxBacklog = 128 * 1024
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self' ws://127.0.0.1:*; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}
const assets = new Map([
  ['/', ['web/index.html', 'text/html']],
  ['/web/prompty.png', ['web/prompty.png', 'image/png']],
  ['/web/app.js', ['web/app.js', 'text/javascript']],
  ['/web/simulator.js', ['web/simulator.js', 'text/javascript']],
  ['/web/companion.js', ['web/companion.js', 'text/javascript']],
  ['/web/style.css', ['web/style.css', 'text/css']],
  ['/web/live.css', ['web/live.css', 'text/css']],
  ['/web/capture.js', ['web/capture.js', 'text/javascript']],
  ['/simulator.html', ['simulator.html', 'text/html']],
  ['/mac/Artwork/Pip.svg', ['mac/Artwork/Pip.svg', 'image/svg+xml']],
  ['/mac/Artwork/Tuck.svg', ['mac/Artwork/Tuck.svg', 'image/svg+xml']],
  ['/studies.png', ['studies.png', 'image/png']],
  ['/direction.md', ['direction.md', 'text/plain']],
])

function page(req, res) {
  const asset = assets.get(req.url)
  if (req.method !== 'GET' || !asset) return res.writeHead(404).end()
  const [path, mime] = asset
  const policy = { ...headers }
  if (path === 'simulator.html')
    policy['Content-Security-Policy'] =
      "default-src 'self'; connect-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"
  const body = readFileSync(new URL('../' + path, import.meta.url))
  res.writeHead(200, { ...policy, 'Content-Type': mime + '; charset=utf-8' }).end(body)
}

export async function listen({ controller, port = 7331 }) {
  let authority, bridge
  const server = http((req, res) => {
    if (req.headers.host !== authority) return res.writeHead(403).end()
    page(req, res)
  })
  const token = randomBytes(32).toString('hex')
  const controlToken = randomBytes(32).toString('hex')
  const bridgeToken = randomBytes(32).toString('hex')
  const channels = new WebSocketServer({ noServer: true, maxPayload, perMessageDeflate: false })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const credential = req.headers['sec-websocket-protocol']
    if (req.headers.host !== authority) return socket.destroy()
    const browser = req.url === '/live' && req.headers.origin === 'http://' + authority && credential === token
    const native = req.headers.origin === undefined
    const control = native && req.url === '/control' && credential === controlToken
    const device = native && req.url === '/device' && credential === bridgeToken && !bridge
    if (!browser && !control && !device) return socket.destroy()

    channels.handleUpgrade(req, socket, head, (ws) => {
      if (device) bridge = ws
      ws.alive = true
      ws.on('pong', () => {
        ws.alive = true
      })
      ws.on('error', () => ws.terminate())
      const connected = () => ws.readyState === WebSocket.OPEN
      const client = controller.connect(
        (message) => {
          if (!connected()) return
          if (ws.bufferedAmount > maxBacklog) return ws.terminate()
          ws.send(JSON.stringify(message))
        },
        device ? 'device' : control ? 'control' : 'browser',
        connected,
      )
      ws.on('close', () => {
        if (bridge === ws) bridge = undefined
        client.disconnect()
      })
      ws.on('message', (payload, binary) => {
        if (!connected()) return
        if (binary) return client.receive(payload)
        let message
        try {
          message = JSON.parse(payload.toString())
        } catch {
          return ws.close(1007, 'Invalid JSON')
        }
        client.receive(message)
      })
    })
  })

  const heartbeat = setInterval(() => {
    for (const socket of channels.clients) {
      if (!socket.alive || socket.readyState !== WebSocket.OPEN) socket.terminate()
      else {
        socket.alive = false
        socket.ping()
      }
    }
  }, heartbeatMs)
  async function close() {
    clearInterval(heartbeat)
    for (const socket of channels.clients) socket.terminate()
    channels.close()
    if (!server.listening) return
    server.close()
    server.closeAllConnections()
  }

  try {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    authority = '127.0.0.1:' + server.address().port
    const desktop = { url: 'ws://' + authority + '/control', token: controlToken, bridgeToken }
    return { url: 'http://' + authority + '/#' + token, desktop, close }
  } catch (error) {
    await close()
    throw error
  }
}
