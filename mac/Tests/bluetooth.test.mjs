import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { listen } from '../../host/server.mjs'

test('Bluetooth identity, framing and ordered audio delivery through the native bridge', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'prompty-ble-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const executable = join(dir, 'BluetoothTests')
  execFileSync('xcrun', [
    'swiftc', '-warnings-as-errors', 'mac/HostEndpoint.swift', 'mac/Bluetooth/BoardWire.swift',
    'mac/Bluetooth/BoardChallenge.swift', 'mac/Bluetooth/DeviceRelay.swift', 'mac/Tests/BluetoothTests.swift',
    '-o', executable,
  ])
  const messages = []
  const server = await listen({
    port: 0,
    controller: {
      connect(send, source) {
        assert.equal(source, 'device')
        send({ type: 'snapshot' })
        return {
          receive(message) {
            messages.push(message)
            if (message.type === 'end') send({ type: 'receipt' })
          },
          disconnect() {},
        }
      },
    },
  })
  t.after(() => server.close())
  const file = join(dir, 'desktop.json')
  writeFileSync(file, JSON.stringify({ ...server.desktop, pid: process.pid, roots: [dir] }), { mode: 0o600 })
  await promisify(execFile)(executable, [file, new URL(server.desktop.url).port], { timeout: 10_000 })
  assert.deepEqual(messages[0], { type: 'begin' })
  assert.equal(messages.length, 52)
  for (let i = 0; i < 50; i++) {
    const frame = Buffer.alloc(964)
    frame.writeUInt32LE(i)
    assert.deepEqual(messages[i + 1], frame)
  }
  assert.deepEqual(messages.at(-1), { type: 'end', frames: 50 })
})
