// DSH-compatible MCP stdio reconnect harness for installer acceptance.
// DSH's mcp-client defaults to reconnect after a lost stdio connection:
// enabled=true, initialDelayMs=500, maxAttempts=10.  This child keeps that
// behavior so the real installer can be exercised without writing the user's
// DSH profile or depending on the DSH UI.
import fs from 'node:fs'
import { spawn } from 'node:child_process'

const args = new Map()
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1])
}
const executablePath = args.get('--exe')
const bridgePath = args.get('--bridge')
const dataDir = args.get('--data')
const logPath = args.get('--log')
const readyPath = args.get('--ready')
if (!executablePath || !bridgePath || !dataDir || !logPath || !readyPath) {
  throw new Error('dsh-respawner requires --exe --bridge --data --log --ready')
}

let stopping = false
let child = null
let retryTimer = null
let readyWritten = false

function log(entry) {
  fs.appendFileSync(logPath, `${JSON.stringify({ time: Date.now(), ...entry })}\n`, 'utf8')
}

function scheduleRetry() {
  if (stopping) return
  retryTimer = setTimeout(launch, 500)
}

function launch() {
  if (stopping) return
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', FLOWTASK_DATA_DIR: dataDir }
  delete env.DSH_PROFILE
  const startedAt = Date.now()
  let current = null
  try {
    current = spawn(executablePath, [bridgePath], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
  } catch (error) {
    log({ type: 'error', error: String(error) })
    scheduleRetry()
    return
  }
  child = current
  const record = { pid: current.pid, startedAt }
  let settled = false
  const finish = () => {
    if (settled) return
    settled = true
    if (child === current) child = null
    scheduleRetry()
  }
  log({ type: 'spawn', ...record })
  if (!readyWritten) {
    readyWritten = true
    fs.writeFileSync(readyPath, JSON.stringify({ pid: process.pid, childPid: current.pid }), 'utf8')
  }
  let stderr = ''
  current.stderr.on('data', (chunk) => {
    stderr = (stderr + String(chunk)).slice(-600)
  })
  current.once('error', (error) => {
    log({ type: 'error', pid: current.pid, error: String(error) })
    finish()
  })
  current.once('exit', (code, signal) => {
    log({
      type: 'exit',
      pid: record.pid,
      code,
      signal,
      lifetimeMs: Date.now() - startedAt,
      stderr
    })
    finish()
  })
}

function stop() {
  stopping = true
  if (retryTimer) clearTimeout(retryTimer)
  if (child) {
    try {
      child.kill()
    } catch {
      // Best effort; the acceptance driver also kills the whole process tree.
    }
  }
  process.exit(0)
}

process.on('SIGTERM', stop)
process.on('SIGINT', stop)
launch()
