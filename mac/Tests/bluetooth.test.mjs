import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHostTest } from './swift.mjs'

test('Bluetooth identity, framing, relay recovery and ordered audio delivery through the native bridge', async (t) => {
  const messages = []
  const { run } = await startHostTest(t, 'BluetoothTests', [
    'mac/Bluetooth/BluetoothBridge.swift', 'mac/Bluetooth/BoardWire.swift',
    'mac/Bluetooth/BoardChallenge.swift', 'mac/Bluetooth/DeviceRelay.swift',
  ], {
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
  })
  await run(10_000)
  const frames = 50
  assert.deepEqual(messages[0], { type: 'begin' })
  assert.equal(messages.length, frames + 2)
  for (let i = 0; i < frames; i++) {
    const frame = Buffer.alloc(964)
    frame.writeUInt32LE(i)
    assert.deepEqual(messages[i + 1], frame)
  }
  assert.deepEqual(messages.at(-1), { type: 'end', frames })
})
