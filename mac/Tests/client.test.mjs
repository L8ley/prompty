import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { createController } from '../../host/controller.mjs'
import { startHostTest } from './swift.mjs'

test('native controls change the shared selection and companion without delivering prompts', async (t) => {
  const delivered = [], saved = []
  let locked = false
  const agent = { project: 'Calendar', agent: 'Codex', revision: 'initial', actions: ['send'] }
  const controller = createController({
    preferences: { companion: 'Pip', delivery: 'steer' },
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
      async select(id) {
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
  await run(15_000, reopened, ...invalid)
  assert.deepEqual(saved, [{ companion: 'Tuck', delivery: 'steer' }])
  assert.deepEqual(delivered, [])
})
