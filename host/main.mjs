import { parseArgs } from 'node:util'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { realpathSync, statSync } from 'node:fs'
import { createAgents } from './agents/index.mjs'
import { createController } from './controller.mjs'
import { isUnlocked, publishDesktop, settings } from './local.mjs'
import { listen } from './server.mjs'
import { createSpeech } from './speech/index.mjs'

const scanMs = 2000
const directory = join(homedir(), '.prompty')

async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string', multiple: true },
      desktop: { type: 'boolean' },
      bundled: { type: 'boolean' },
      'text-only': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help || !values.root?.length) {
    console.info(
      'Usage: npm start -- --root /path/to/project [--root /another] [--text-only]',
    )
    if (!values.help) process.exitCode = 1
    return
  }
  const roots = values.root.map((path) => {
    const root = realpathSync(path)
    if (!statSync(root).isDirectory()) throw new Error('Expected a project directory.')
    return root
  })
  const preferences = settings(directory)
  const onError = (error) => console.error(error.message)
  const executable = values.bundled ? join(dirname(process.execPath), 'prompty-speech') : undefined
  const speech = values['text-only'] ? null : await createSpeech({ onError, executable })
  let server,
    retire,
    interval,
    closing = false
  const agents = createAgents({
    roots,
    allowIdle: true,
    onError,
    onChange: () => {
      if (!closing) void controller.refresh()
    },
  })
  const controller = createController({ agents, speech, isUnlocked, ...preferences })
  async function close() {
    if (closing) return
    closing = true
    clearInterval(interval)
    if (values.desktop) process.stdin.pause()
    retire?.()
    await server?.close()
    speech?.close()
    await agents.close()
  }
  try {
    server = await listen({ controller })
    retire = publishDesktop(directory, server.desktop, roots)
    process.once('SIGTERM', close)
    process.once('SIGINT', close)
    if (values.desktop) {
      process.stdin.once('end', close)
      process.stdin.resume()
    } else console.info('Open this private link on this computer\n' + server.url)
    interval = setInterval(() => void controller.refresh({ poll: true }), scanMs)
  } catch (error) {
    await close()
    throw error
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
