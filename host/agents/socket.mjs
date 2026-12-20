import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { lstat, realpath } from 'node:fs/promises'
import { connect } from 'node:net'
import { dirname, isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import WebSocket from 'ws'

const timeoutMs = 4_000
const maxPayload = 8 * 1024 * 1024
const supportedVersions = new Set(['0.178.0', '0.179.0'])
const run = promisify(execFile)

export async function commandJson(command, args, env) {
  const { stdout } = await run(command, args, { env, timeout: timeoutMs, maxBuffer: maxPayload })
  return JSON.parse(stdout)
}

async function endpoint(env) {
  let daemon
  try {
    daemon = await commandJson('codex', ['app-server', 'daemon', 'version'], env)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 1) return null
    throw error
  }
  if (daemon.status !== 'running' || !isAbsolute(daemon.socketPath)) throw new Error('Invalid Codex endpoint')
  const path = await realpath(daemon.socketPath)
  const [dir, socket] = await Promise.all([lstat(dirname(path)), lstat(path)])
  if (!dir.isDirectory() || !socket.isSocket() || dir.uid !== process.getuid() ||
      socket.uid !== dir.uid || (dir.mode & 0o077) !== 0) throw new Error('Unsafe Codex endpoint')
  return { ...daemon, socketPath: path }
}

export async function connectCodex(env, onEvent, onClose) {
  const daemon = await endpoint(env)
  if (!daemon) return null
  const socket = new WebSocket('ws://localhost/', {
    createConnection: () => connect({ path: daemon.socketPath }),
    handshakeTimeout: timeoutMs,
    maxPayload,
    perMessageDeflate: false,
  })
  const pending = new Map()
  let nextId = 0
  const close = () => socket.terminate()
  socket.on('error', close)
  socket.on('close', () => {
    for (const { reject } of pending.values()) reject(new Error('Codex disconnected'))
    onClose()
  })
  socket.on('message', (frame, binary) => {
    try {
      if (binary) throw new Error('Expected JSON')
      const message = JSON.parse(frame.toString())
      // Server requests have their own ID namespace. Only the native client may answer them.
      if (typeof message.method === 'string') {
        onEvent(message.method, message.params)
        return
      }
      const request = pending.get(message.id)
      if (!request) return
      if (message.error) request.reject(new Error('Codex rejected the request'))
      else if (message.result && typeof message.result === 'object') request.resolve(message.result)
      else throw new Error('Invalid response')
    } catch {
      close()
    }
  })

  async function call(method, params) {
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Codex disconnected')
    const id = ++nextId
    let timer
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Codex request timed out')), timeoutMs)
        pending.set(id, { resolve, reject })
        socket.send(JSON.stringify({ id, method, params }))
      })
    } finally {
      clearTimeout(timer)
      pending.delete(id)
    }
  }

  try {
    await once(socket, 'open')
    const clientInfo = { name: 'prompty', version: '0.1.0' }
    // The tested daemons can omit images and tool output from the question scan.
    const supportsQuestionHistory = supportedVersions.has(daemon.appServerVersion)
    const capabilities = { experimentalApi: supportsQuestionHistory }
    const { userAgent } = await call('initialize', { clientInfo, capabilities })
    socket.send(JSON.stringify({ method: 'initialized' }))
    const version = daemon.appServerVersion
    // A daemon started by the terminal retains its original name and appends the new client.
    const canWrite = supportedVersions.has(version) && typeof userAgent === 'string' && (
      userAgent.startsWith(`${clientInfo.name}/${version} `) ||
      (userAgent.startsWith(`codex-tui/${version} `) &&
        userAgent.endsWith(` (${clientInfo.name}; ${clientInfo.version})`))
    )
    return { call, close, canWrite, supportsQuestionHistory }
  } catch (error) {
    close()
    throw error
  }
}
