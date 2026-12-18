import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { request } from 'node:http'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function handle(...parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
}

const maxName = 24
const maxProject = 20
const suffixLength = 6

function label(text, limit) {
  if (typeof text !== 'string') return ''
  return Array.from(text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim()).slice(0, limit).join('')
}

export async function session(roots, agent, nativeId, cwd, title) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.includes('\0')) return
  let directory
  try {
    directory = await realpath(cwd)
  } catch (error) {
    if (['ENOENT', 'EACCES', 'ENOTDIR', 'ELOOP'].includes(error.code)) return
    throw error
  }
  const allowed = roots.some(root => {
    const path = relative(root, directory)
    return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
  })
  if (!allowed) return
  const id = handle(agent, nativeId, directory)
  const name = (label(title, maxName) || 'Conversation') + ' · ' + id.slice(0, suffixLength)
  return { id, name, project: label(basename(directory), maxProject), agent, actions: [] }
}

const timeoutMs = 1500

export function channelPath(home, { pid, sessionId }) {
  return join(home, '.prompty', 'claude-' + handle(pid, sessionId) + '.sock')
}

function channelRequest(socketPath, method, headers, body) {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(timeoutMs)
    const req = request({ socketPath, method, headers, signal, agent: false }, resolve)
    req.on('error', reject)
    req.end(body)
  })
}

async function inspectChannel(home, row) {
  const path = channelPath(home, row)
  try {
    const dir = await lstat(dirname(path))
    const socket = await lstat(path)
    if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077 ||
        !socket.isSocket() || socket.uid !== dir.uid || socket.mode & 0o077) return
    const response = await channelRequest(path, 'GET')
    let body = ''
    response.setEncoding('utf8')
    for await (const chunk of response) body += chunk
    const { sessionId, pid, cwd, revision } = JSON.parse(body)
    if (response.statusCode === 200 && sessionId === row.sessionId && pid === row.pid &&
        cwd === await realpath(row.cwd) && typeof revision === 'string' && uuid.test(revision)) {
      return { path, revision }
    }
  } catch (error) {
    if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error
  }
}

export async function forward(channel, text) {
  const response = await channelRequest(channel.path, 'POST', { 'If-Match': channel.revision }, text)
  response.resume()
  if (response.statusCode !== 204) throw new Error('Channel did not confirm forwarding')
}

export async function claudeSessions(roots, entries, selected, home) {
  if (!Array.isArray(entries)) throw new Error('Invalid Claude listing')
  const rows = []
  let target
  for (const row of entries) {
    if (!row || !['interactive', 'background'].includes(row.kind) || !Number.isSafeInteger(row.startedAt)) continue
    if (['failed', 'stopped', 'done'].includes(row.state)) continue
    const nativeId = [row.kind, row.sessionId, row.id, row.pid, row.startedAt]
    const entry = await session(roots, 'Claude Code', nativeId, row.cwd, row.name)
    if (!entry) continue
    let state
    if (row.status === 'waiting' || row.state === 'blocked') {
      state = ['permission prompt', 'sandbox request'].includes(row.waitingFor) ? 'approval' : 'waiting'
    } else if (row.status === 'busy' || row.state === 'working') state = 'working'
    else if (row.status === 'idle') state = 'idle'
    else continue
    const sessionRow = { ...entry, state, revision: handle(entry.id, state), detail: 'Use Claude Code on your computer' }
    rows.push(sessionRow)
    if (!home || entry.id !== selected || state !== 'idle' || row.kind !== 'interactive' ||
        row.state != null || row.waitingFor != null || !Number.isSafeInteger(row.pid) || row.pid <= 1 ||
        typeof row.sessionId !== 'string' || !uuid.test(row.sessionId) ||
        entries.some(other => other !== row && (other?.pid === row.pid || other?.sessionId === row.sessionId))) continue
    const channel = await inspectChannel(home, row)
    if (!channel) continue
    sessionRow.revision = handle(entry.id, channel.revision)
    sessionRow.actions.push('send')
    sessionRow.detail = 'Claude channel'
    target = { row: sessionRow, channel }
  }
  return { rows, target }
}
