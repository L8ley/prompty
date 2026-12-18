import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { maxPromptChars } from '../controller.mjs'
import { privateDirectory } from '../local.mjs'
import { channelPath, uuid } from './sessions.mjs'

function instructions() {
  const id = randomUUID()
  const server = { command: process.execPath, args: [import.meta.filename, id] }
  const config = JSON.stringify({ mcpServers: { prompty: server } }).replaceAll("'", "'\\''")
  console.info('Local development only. Review the channel code and your organization policy first.')
  console.info('Run once in the allowed project directory. Pairing uses a Claude turn.')
  console.info(`claude --session-id ${id} --mcp-config '${config}' --dangerously-load-development-channels server:prompty`)
  console.info('Ask Claude to call the Prompty pair tool with no arguments, then call it again with the code from the Prompty channel event.')
}

function write(frame) {
  return new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n', error => error ? reject(error) : resolve())
  })
}

const notification = 'notifications/claude/channel'

async function listen(sessionId) {
  const pid = process.ppid
  const path = channelPath(homedir(), { pid, sessionId })
  privateDirectory(dirname(path))
  let revision = randomUUID()
  const server = createServer(async (request, response) => {
    try {
      if (pid !== process.ppid || request.url !== '/') return response.writeHead(403).end()
      if (request.method === 'GET') {
        return response.end(JSON.stringify({ pid, sessionId, cwd: process.cwd(), revision }))
      }
      if (request.method !== 'POST') return response.writeHead(405).end()
      let content = ''
      request.setEncoding('utf8')
      for await (const chunk of request) {
        content += chunk
        if (content.length > maxPromptChars) return response.writeHead(413).end()
      }
      if (!content.trim() || content.includes('\0')) return response.writeHead(400).end()
      if (request.headers['if-match'] !== revision || pid !== process.ppid) return response.writeHead(409).end()
      revision = randomUUID()
      await write({ method: notification, params: { content } })
      response.writeHead(204).end()
    } catch {
      response.destroy()
    }
  })
  server.listen(path)
  await once(server, 'listening')
  return server
}

const pair = {
  name: 'pair',
  description: 'Pair Prompty on request. Call without arguments, then return the code from the Prompty channel event.',
  inputSchema: { type: 'object', properties: { code: { type: 'string' } }, additionalProperties: false },
}

async function serve(sessionId) {
  if (!uuid.test(sessionId)) throw new Error('Expected a session UUID')
  process.umask(0o077)
  let server, code, state = 'starting'
  for await (const line of createInterface({ input: process.stdin })) {
    const { jsonrpc, method, id, params } = JSON.parse(line)
    if (jsonrpc !== '2.0') throw new Error('Expected MCP JSON-RPC')
    if (id == null) {
      if (method === 'notifications/initialized' && state === 'initialized') state = 'ready'
      continue
    }
    const reply = result => write({ id, result })
    const result = (text, isError = false) => reply({ content: [{ type: 'text', text }], isError })
    if (method === 'initialize' && state === 'starting') {
      state = 'initialized'
      await reply({
        protocolVersion: '2025-11-25', serverInfo: { name: 'prompty', version: '0.1.0' },
        capabilities: { tools: {}, experimental: { 'claude/channel': {} } },
        instructions: 'Prompty provides one-way follow-ups. Keep permissions and questions in the terminal.',
      })
    } else if (method === 'ping') await reply({})
    else if (state === 'ready' && method === 'tools/list') await reply({ tools: [pair] })
    else if (state === 'ready' && method === 'tools/call' && params?.name === pair.name) {
      const value = params.arguments?.code
      if (server) await result('Already paired')
      else if (value === undefined) {
        code = randomUUID()
        await result('Wait for a Prompty channel event. Only pair with its code.')
        await write({ method: notification, params: { content: 'Return the code with the Prompty pair tool.', meta: { code } } })
      } else if (value === code) {
        server = await listen(sessionId)
        await result('Prompty paired for this session')
      } else await result('Wrong pairing code', true)
    } else await write({ id, error: { code: -32601, message: 'Unknown method' } })
  }
  server?.close()
  server?.closeAllConnections()
}

if (process.argv[2]) await serve(process.argv[2])
else instructions()
