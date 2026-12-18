import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const timeout = 1500

export function consoleActive(rows, uid) {
  return rows.some(
    (row) =>
      row.kCGSSessionOnConsoleKey === true &&
      row.kCGSessionLoginDoneKey === true &&
      row.kCGSSessionUserIDKey === uid &&
      !row.CGSSessionScreenIsLocked,
  )
}

export async function isUnlocked() {
  if (process.platform === 'darwin') {
    const { stdout } = await run(
      '/bin/sh',
      ['-c', '/usr/sbin/ioreg -n Root -d 1 -a | /usr/bin/plutil -extract IOConsoleUsers json -o - -'],
      { timeout },
    )
    return consoleActive(JSON.parse(stdout), process.getuid())
  }
  if (process.platform === 'linux') {
    const { stdout } = await run(
      'loginctl',
      ['show-session', 'self', '-p', 'Active', '-p', 'LockedHint', '-p', 'Remote'],
      { timeout },
    )
    const flags = stdout.trim().split('\n')
    return ['Active=yes', 'LockedHint=no', 'Remote=no'].every((flag) => flags.includes(flag))
  }
  return false
}

export function privateDirectory(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = lstatSync(dir)
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077) {
    throw new Error('Prompty needs a private directory owned by your account. Check permissions on ' + dir)
  }
}

function publish(file, contents) {
  const temp = file + '.' + process.pid
  writeFileSync(temp, contents, { mode: 0o600, flag: 'wx' })
  renameSync(temp, file)
}

export function publishDesktop(directory, endpoint, roots) {
  privateDirectory(directory)
  const file = join(directory, 'desktop.json')
  const contents = JSON.stringify({ ...endpoint, roots, pid: process.pid }) + '\n'
  publish(file, contents)
  return () => {
    if (existsSync(file) && readFileSync(file, 'utf8') === contents) unlinkSync(file)
  }
}

export function settings(directory) {
  privateDirectory(directory)
  const file = join(directory, 'settings.json')
  const initial = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { companion: 'Pip', delivery: 'steer' }
  const { companion, delivery } = initial
  if (!['Pip', 'Tuck'].includes(companion) || !['steer', 'queue'].includes(delivery)) {
    throw new Error('Invalid companion or delivery preference in ' + file)
  }
  return {
    preferences: { companion, delivery },
    save(next) {
      publish(file, JSON.stringify(next) + '\n')
    },
  }
}
