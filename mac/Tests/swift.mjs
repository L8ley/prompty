import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { listen } from '../../host/server.mjs'

export function compileSwiftTest(t, name, inputs) {
  const dir = mkdtempSync(join(tmpdir(), `prompty ${name}-`))
  t.after(() => rmSync(dir, { recursive: true }))
  // macOS shares UserDefaults by executable name even with a temporary home.
  const executable = join(dir, basename(dir))
  execFileSync('xcrun', ['swiftc', '-warnings-as-errors', ...inputs, `mac/Tests/${name}.swift`, '-o', executable])
  return { dir, executable }
}

export async function startHostTest(t, name, inputs, controller) {
  const { dir, executable } = compileSwiftTest(t, name, [
    'mac/HostEndpoint.swift', 'mac/HostClient.swift', 'mac/SpeechModel.swift', 'mac/Bluetooth/ProjectHost.swift',
    ...inputs,
  ])
  const server = await listen({ port: 0, controller })
  t.after(() => server.close())
  const endpoint = new URL(server.desktop.url)
  function writeEndpoint(filename, overrides) {
    const path = join(dir, filename)
    const credentials = { ...server.desktop, roots: [dir], pid: process.pid, ...overrides }
    writeFileSync(path, JSON.stringify(credentials), { mode: 0o600 })
    return path
  }
  const file = writeEndpoint('desktop.json')
  function run(timeout, ...args) {
    return promisify(execFile)(executable, [file, endpoint.port, ...args], {
      timeout,
      env: { HOME: dir, CFFIXED_USER_HOME: dir, PATH: dirname(process.execPath) },
    })
  }
  return { dir, endpoint, writeEndpoint, run }
}
