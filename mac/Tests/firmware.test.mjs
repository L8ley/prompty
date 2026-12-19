import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const MiB = 1024 * 1024

function image(project, bytes = 352) {
  const header = Buffer.alloc(bytes - 32)
  header.set([0xe9, 1, 2, 0x4f])
  header[12] = 9
  header[17] = 99
  header[23] = 1
  header.writeUInt32LE(header.length - 48, 28)
  if (project) {
    header.writeUInt32LE(0xabcd5432, 32)
    header.write('1.0', 48)
    header.write(project, 80)
  } else {
    header[32] = 0x50
    header.write('v5.5.5', 40)
  }
  header[header.length - 1] = header.subarray(32, header.length - 16).reduce((sum, byte) => sum ^ byte, 0xef)
  return Buffer.concat([header, createHash('sha256').update(header).digest()])
}

function partitionTable(appBytes) {
  const table = Buffer.alloc(3072, 0xff)
  table.set(Buffer.from(
    'aa50010200900000006000006e76730000000000000000000000000000000000' +
    'aa50010100f00000001000007068795f696e6974000000000000000000000000' +
    'aa5000000000010000000000666163746f727900000000000000000000000000' +
    'ebebffffffffffffffffffffffffffff', 'hex'))
  table.writeUInt32LE(appBytes, 72)
  table.set(createHash('md5').update(table.subarray(0, 96)).digest(), 112)
  return table
}

test('USB firmware checks, private backup and verified writes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'prompty firmware-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const executable = join(dir, 'FirmwareTests')
  execFileSync('xcrun', [
    'swiftc', '-warnings-as-errors', 'mac/ESPTool.swift', 'mac/Firmware.swift', 'mac/FirmwareInstaller.swift',
    'mac/Tests/FirmwareTests.swift', '-o', executable,
  ])

  writeFileSync(join(dir, 'old-table.bin'), partitionTable(4 * MiB))
  writeFileSync(join(dir, 'old-app.bin'), image('prompty'))
  writeFileSync(join(dir, 'other-app.bin'), image('another'))
  writeFileSync(join(dir, 'oversize.bin'), image('prompty', 8 * MiB + 16))
  if (process.env.PROMPTY_FIRMWARE_DIR) {
    for (const file of ['prompty.bin', 'bootloader.bin', 'partition-table.bin']) {
      cpSync(join(process.env.PROMPTY_FIRMWARE_DIR, file), join(dir, file))
    }
  } else {
    writeFileSync(join(dir, 'partition-table.bin'), partitionTable(8 * MiB))
    writeFileSync(join(dir, 'bootloader.bin'), image())
    writeFileSync(join(dir, 'prompty.bin'), image('prompty', 8 * MiB))
  }

  const tool = join(dir, 'esptool')
  writeFileSync(tool, String.raw`#!/bin/bash
set -e
cd '${dir.replaceAll("'", "'\\''")}'
test -z "$ESPTOOL_PORT"
test "$HOME" = /var/empty
test "$1 $2" = "--chip esp32s3"
test "$3 $4 $5 $6 $7" = "--port-filter vid=0x303a pid=0x1001 name=/dev/cu.usbmodem123 serial=AB:CD:EF:00:01:02"
shift 7
test "$1" = "--after"
reset="$2"
shift 2
fault=$(cat fault)
echo 'esptool v5.7.0'
echo 'Connected to ESP32-S3 on /dev/cu.usbmodem123:'
if [[ "$fault" == wrongChip ]]; then
  echo 'Chip type:          ESP32-C3 (QFN32) (revision v0.2)'
else
  echo 'Chip type:          ESP32-S3 (QFN56) (revision v0.2)'
fi
if [[ "$fault" != noPSRAM ]]; then echo 'Features:           Wi-Fi, BT, Embedded PSRAM 8MB (AP_3v3)'; fi
if [[ "$fault" == swapped && "$1" == verify-flash ]]; then
  echo 'MAC:                ab:cd:ef:00:01:03'
else
  echo 'MAC:                ab:cd:ef:00:01:02'
fi
if [[ "$1" == write-flash ]]; then
  echo "$@" >> writes
  test "$reset" = hard-reset
  [[ "$fault" != disconnect ]] || exit 1
  shift
  while [[ $# -gt 0 ]]; do
    test -f "$2"
    if [[ "$fault" != unverified ]]; then echo 'Hash of data verified.'; fi
    shift 2
  done
  exit 0
fi
test "$reset" = no-reset
case "$1" in
  --no-stub)
    test "$2" = get-security-info
    if [[ "$fault" != secure ]]; then echo 'Secure Boot: Disabled'; fi
    if [[ "$fault" != encrypted ]]; then echo 'Flash Encryption: Disabled'; fi ;;
  flash-id)
    if [[ "$fault" != small ]]; then echo 'Detected flash size: 16MB'; fi ;;
  read-flash)
    test "$2 $3" = "0x0 0x1000000"
    cat board.bin > "$4" ;;
  verify-flash)
    test "$2" = 0x0
    cmp -s board.bin "$3"
    echo 'Verification successful (digest matched).' ;;
  *) exit 2 ;;
esac
`, { mode: 0o700 })

  execFileSync(executable, [dir], {
    env: { ESPTOOL_PORT: '/dev/cu.usbmodemOther' },
    timeout: 60_000,
  })
  const app = '0x10000 ' + join(dir, 'prompty.bin')
  const tableAndApp = '0x8000 ' + join(dir, 'partition-table.bin') + ' ' + app
  assert.deepEqual(readFileSync(join(dir, 'writes'), 'utf8').trim().split('\n'), [
    'write-flash ' + app,
    'write-flash ' + tableAndApp,
    'write-flash ' + tableAndApp,
    'write-flash 0x0 ' + join(dir, 'bootloader.bin') + ' ' + tableAndApp,
    'write-flash ' + tableAndApp,
    'write-flash ' + app,
    'write-flash ' + app,
    'write-flash ' + app,
    'write-flash ' + app,
  ])
})
