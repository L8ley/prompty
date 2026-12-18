import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const envDir = join(homedir(), '.espressif', 'python_env')
const args = process.argv.slice(2)
const profile =
  process.env.IDF_PYTHON_ENV_PATH ||
  (existsSync(envDir) && readdirSync(envDir).find((name) => name.startsWith('idf5.5_')))
const python = profile
  ? join(process.env.IDF_PYTHON_ENV_PATH || join(envDir, profile), 'bin', 'python')
  : 'python3'

const result = spawnSync(python, ['firmware/pair.py', ...args], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
