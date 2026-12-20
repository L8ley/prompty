import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { consoleActive, publishDesktop, settings } from './local.mjs'

test('only an unlocked local session owned by the host user can publish', () => {
  const row = { kCGSSessionOnConsoleKey: true, kCGSessionLoginDoneKey: true, kCGSSessionUserIDKey: 501 }
  assert(consoleActive([row], 501))
  assert(!consoleActive([{ ...row, CGSSessionScreenIsLocked: true }], 501))
  assert(!consoleActive([{ ...row, kCGSSessionOnConsoleKey: false }], 501))
  assert(!consoleActive([row], 502))
  assert(!consoleActive([], 501))
})

test('companion preferences stay readable by v0.2.1 after a switch', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'prompty-prefs-'))
  t.after(() => rmSync(dir, { recursive: true }))
  assert.deepEqual(settings(dir).preferences, { companion: 'Pip' })
  const file = join(dir, 'settings.json')
  writeFileSync(file, JSON.stringify({ companion: 'Tuck', delivery: 'queue' }))
  const { preferences, save } = settings(dir)
  assert.deepEqual(preferences, { companion: 'Tuck' })
  save({ companion: 'Pip' })
  assert.deepEqual(JSON.parse(readFileSync(file)), { companion: 'Pip', delivery: 'steer' })
  writeFileSync(file, '{"companion":"unknown"}')
  assert.throws(() => settings(dir))
})

test('desktop discovery is private and only the current instance can retire its endpoint', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'prompty-desktop-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'desktop.json')
  const endpoint = { url: 'ws://127.0.0.1:7331/control', token: 'a'.repeat(64), bridgeToken: 'b'.repeat(64) }
  const retire = publishDesktop(dir, endpoint, ['/first'])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(readFileSync(file)), { ...endpoint, roots: ['/first'], pid: process.pid })
  const stop = publishDesktop(dir, { ...endpoint, token: 'c'.repeat(64) }, ['/second'])
  retire()
  assert.equal(JSON.parse(readFileSync(file)).token, 'c'.repeat(64))
  stop()
  assert.equal(existsSync(file), false)
})
