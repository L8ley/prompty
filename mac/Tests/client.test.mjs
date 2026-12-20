import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createController } from '../../host/controller.mjs'
import { startHostTest } from './swift.mjs'

test('native controls change the shared selection and companion without delivering prompts', async (t) => {
  const delivered = [], saved = []
  let locked = false
  const agent = { project: 'Calendar', agent: 'Codex', revision: 'initial', actions: ['send'] }
  const controller = createController({
    preferences: { companion: 'Pip' },
    save: (next) => {
      saved.push(next)
    },
    isUnlocked: async () => !locked,
    agents: {
      async list() {
        return [
          { ...agent, id: 'a', name: 'Review', state: 'approval' },
          { ...agent, id: 'b', name: 'Edit', state: 'idle' },
        ]
      },
      select(id) {
        if (saved.length && id === 'a') locked = true
      },
      async send({ id, text, mode, revision }) {
        delivered.push({ id, text, mode, revision })
        return { status: 'sent' }
      },
    },
  })
  const { dir, endpoint, writeEndpoint, run } = await startHostTest(t, 'ClientTests', [
    '-import-objc-header', 'firmware/main/motion.h', 'mac/SetupMotion.swift',
  ], controller)
  const invalid = [
    { url: 'ws://example.org:' + endpoint.port + '/control' },
    { url: 'ws://' + endpoint.host + '/live' },
    { url: endpoint.href + '?extra' },
    { url: 'ws://' + endpoint.host + '/device' },
    { token: 'short' }, { bridgeToken: 'short' }, { roots: [] }, { roots: ['relative'] }, { pid: 0 },
  ].map((change, i) => writeEndpoint('invalid-' + i, change))
  const reopened = writeEndpoint('reopened.json', { roots: [join(dir, 'Calendar')] })
  const host = join(dir, 'PromptyHost', 'host')
  mkdirSync(host, { recursive: true })
  writeFileSync(join(host, 'main.mjs'), `
    import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
    import { parseArgs } from 'node:util'
    const { values } = parseArgs({ options: { root: { type: 'string', multiple: true }, desktop: { type: 'boolean' } } })
    const roots = values.root.map(path => realpathSync(path))
    const endpoint = { ...JSON.parse(readFileSync('../desktop.json')), pid: process.pid }
    writeFileSync('../wider.json', JSON.stringify(endpoint), { mode: 0o600 })
    writeFileSync('../managed.json', JSON.stringify({ ...endpoint, roots }), { mode: 0o600 })
    process.stdin.resume()
  `)
  await run(15_000, reopened, ...invalid)
  assert.deepEqual(saved, [{ companion: 'Tuck' }])
  assert.deepEqual(delivered, [])
})
