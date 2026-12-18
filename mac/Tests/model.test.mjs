import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('speech setup accepts only the expected model and preserves a previous copy on failed verification', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prompty-model-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const executable = join(dir, 'ModelTests')
  execFileSync('xcrun', ['swiftc', '-warnings-as-errors', 'mac/SpeechModel.swift', 'mac/Tests/ModelTests.swift', '-o', executable])
  const valid = {
    filename: 'test.bin', bytes: 3, url: 'https://example.org/test.bin',
    sha256: createHash('sha256').update('abc').digest('hex'),
  }
  writeFileSync(join(dir, 'model.json'), JSON.stringify(valid))
  const invalid = [
    { filename: '../escape' }, { filename: '.' }, { url: 'http://example.org/model' },
    { bytes: 0 }, { sha256: 'not-a-digest' }, { url: 'file:///tmp/model' },
  ].map((change, index) => {
    const file = join(dir, String(index))
    writeFileSync(file, JSON.stringify({ ...valid, ...change }))
    return file
  })
  execFileSync(executable, [dir, ...invalid])
})
