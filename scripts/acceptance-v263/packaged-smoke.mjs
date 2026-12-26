import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const root = process.cwd()
const out = path.join(root, '.dsh', 'evidence', 'v2.6.3', 'packaged-smoke')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const exe = path.join(root, 'apps', 'desktop', 'release', 'win-unpacked', '简程 FlowTask.exe')
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-packaged-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-packaged-user-'))
const env = { ...process.env, FLOWTASK_DATA_DIR: dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(exe, [`--user-data-dir=${userDataDir}`], {
  cwd: root,
  env,
  stdio: 'ignore',
  windowsHide: true
})
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let report
try {
  let server = null
  for (let attempt = 0; attempt < 180; attempt += 1) {
    const file = path.join(dataDir, 'server.json')
    if (fs.existsSync(file)) {
      server = JSON.parse(fs.readFileSync(file, 'utf8'))
      break
    }
    await sleep(250)
  }
  if (!server) throw new Error('等待打包版 server.json 超时')
  const response = await fetch(`http://127.0.0.1:${server.port}/health`)
  const health = await response.json()
  report = {
    capturedAt: new Date().toISOString(),
    executable: path.relative(root, exe).replaceAll('\\', '/'),
    port: server.port,
    httpStatus: response.status,
    health,
    versionMatches: health?.version === '2.6.3',
    dataDirCreated: fs.existsSync(dataDir),
    files: fs.readdirSync(dataDir).sort()
  }
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  if (response.status !== 200 || health?.version !== '2.6.3') process.exitCode = 1
} catch (error) {
  report = { capturedAt: new Date().toISOString(), error: String(error) }
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stderr.write(`${String(error)}\n`)
  process.exitCode = 1
} finally {
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  await sleep(500)
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
