import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { compileSwiftTest } from './swift.mjs'

test('speech setup accepts only the expected model and preserves a previous copy on failed verification', t => {
  const { dir, executable } = compileSwiftTest(t, 'ModelTests', ['mac/SpeechModel.swift'])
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
