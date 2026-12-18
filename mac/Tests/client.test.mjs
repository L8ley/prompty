import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { createController } from '../../host/controller.mjs'
import { listen } from '../../host/server.mjs'

test('native controls change the shared selection and companion without delivering prompts', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'prompty-mac-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const executable = join(dir, 'ClientTests')
  execFileSync('xcrun', [
    'swiftc', '-warnings-as-errors', '-import-objc-header', 'firmware/main/motion.h',
    'mac/SetupMotion.swift', 'mac/HostClient.swift', 'mac/SpeechModel.swift', 'mac/Bluetooth/ProjectHost.swift', 'mac/HostEndpoint.swift', 'mac/Tests/ClientTests.swift', '-o', executable,
  ])
  const file = join(dir, 'desktop.json')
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
  const server = await listen({ port: 0, controller })
  t.after(() => server.close())
  const endpoint = new URL(server.url)
  const credentials = { ...server.desktop, roots: [dir], pid: process.pid }
  writeFileSync(file, JSON.stringify(credentials), { mode: 0o600 })
  const invalid = [
    { url: 'ws://example.org:' + endpoint.port + '/control' },
    { url: 'ws://' + endpoint.host + '/live' },
    { url: server.desktop.url + '?extra' },
    { url: 'ws://' + endpoint.host + '/device' },
    { token: 'short' }, { bridgeToken: 'short' }, { roots: [] }, { roots: ['relative'] }, { pid: 0 },
  ].map((change, i) => {
    const path = join(dir, 'invalid-' + i)
    writeFileSync(path, JSON.stringify({ ...credentials, ...change }), { mode: 0o600 })
    return path
  })
  const reopened = join(dir, 'reopened.json')
  writeFileSync(reopened, JSON.stringify({ ...credentials, roots: [join(dir, 'Calendar')] }), { mode: 0o600 })
  await promisify(execFile)(executable, [file, endpoint.port, reopened, ...invalid], {
    timeout: 15_000,
    env: { HOME: dir, CFFIXED_USER_HOME: dir },
  })
  assert.deepEqual(saved, [{ companion: 'Tuck', delivery: 'steer' }])
  assert.deepEqual(delivered, [])
})
