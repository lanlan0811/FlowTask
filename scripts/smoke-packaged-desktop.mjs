#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const exe = path.join(root, 'apps', 'desktop', 'release', 'win-unpacked', '简程 FlowTask.exe')
const outDir = path.join(root, '.dsh', 'evidence', `v${version}`, 'packaged-smoke')
const reportPath = path.join(outDir, 'report.json')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const failures = []
const cleanupWarnings = []
const report = {
  capturedAt: new Date().toISOString(),
  version,
  exe: path.relative(root, exe).replaceAll('\\', '/'),
  checks: []
}

function check(name, condition, message) {
  report.checks.push({ name, passed: Boolean(condition) })
  if (!condition) failures.push(message)
  return Boolean(condition)
}

function readWindowsVersion(filePath) {
  if (process.platform !== 'win32') return null
  const quoted = filePath.replaceAll("'", "''")
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `(Get-Item -LiteralPath '${quoted}').VersionInfo | Select-Object FileVersion,ProductVersion | ConvertTo-Json -Compress`
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 30_000 }
  )
  try {
    return JSON.parse((result.stdout ?? '').trim())
  } catch {
    return { error: result.stdout || result.stderr || `exit ${result.status}` }
  }
}

async function killProcessTree(child) {
  if (!child || !child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  } else {
    child.kill('SIGTERM')
  }
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(5000)])
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

if (!fs.existsSync(exe)) {
  report.failures = [`找不到打包程序：${exe}`]
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stderr.write(`${report.failures[0]}\n`)
  process.exit(1)
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-packaged-smoke-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-packaged-smoke-user-'))
const env = { ...process.env, FLOWTASK_DATA_DIR: dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
delete env.ELECTRON_RUN_AS_NODE
let child = null
let stdout = ''
let stderr = ''

try {
  report.executableVersion = readWindowsVersion(exe)
  check(
    'executable-version',
    JSON.stringify(report.executableVersion).includes(version),
    `win-unpacked 可执行文件版本不是 ${version}：${JSON.stringify(report.executableVersion)}`
  )
  report.appAsarBytes = fs.statSync(path.join(path.dirname(exe), 'resources', 'app.asar')).size

  child = spawn(exe, [`--user-data-dir=${userDataDir}`], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  })
  let exitInfo = null
  child.once('error', (error) => {
    exitInfo = { error: error.message }
  })
  child.once('exit', (code, signal) => {
    exitInfo = { code, signal }
  })
  child.stdout.on('data', (chunk) => {
    stdout = `${stdout}${chunk.toString('utf8')}`.slice(-32_768)
  })
  child.stderr.on('data', (chunk) => {
    stderr = `${stderr}${chunk.toString('utf8')}`.slice(-32_768)
  })

  let server = null
  const serverPath = path.join(dataDir, 'server.json')
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (fs.existsSync(serverPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(serverPath, 'utf8'))
        if (parsed?.port) {
          server = parsed
          break
        }
      } catch {
        server = null
      }
    }
    if (exitInfo) break
    await sleep(200)
  }
  if (!server) {
    throw new Error(
      `等待打包版 server.json 超时或主进程提前退出：${JSON.stringify(exitInfo)} stdout=${stdout.slice(-1200)} stderr=${stderr.slice(-1200)}`
    )
  }
  report.port = server.port
  const healthResponse = await fetch(`http://127.0.0.1:${server.port}/health`, {
    signal: AbortSignal.timeout(15_000)
  })
  const health = await healthResponse.json()
  report.health = { httpStatus: healthResponse.status, body: health }
  check(
    'health-version',
    healthResponse.status === 200 && health?.version === version,
    `打包版 /health 版本不是 ${version}：HTTP ${healthResponse.status} ${JSON.stringify(health)}`
  )

  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  const toolsResponse = await fetch(`http://127.0.0.1:${server.port}/api/mcp/tools`, {
    headers: { Authorization: `Bearer ${config.apiToken}` },
    signal: AbortSignal.timeout(15_000)
  })
  const toolsBody = await toolsResponse.json()
  const tools = Array.isArray(toolsBody?.tools) ? toolsBody.tools : []
  report.mcp = {
    httpStatus: toolsResponse.status,
    toolCount: tools.length,
    toolNames: tools.map((tool) => tool.name)
  }
  check(
    'mcp-tools-http',
    toolsResponse.status === 200,
    `打包版 MCP 工具列表 HTTP ${toolsResponse.status}`
  )
  check('mcp-tool-count-8', tools.length === 8, `打包版 MCP 工具数量应为 8，实际 ${tools.length}`)
  await sleep(500)
  check(
    'main-process-alive',
    child.exitCode === null,
    `打包版主进程在健康检查后退出：${JSON.stringify(exitInfo)}`
  )
} catch (error) {
  failures.push(`打包版启动冒烟失败：${error instanceof Error ? error.message : String(error)}`)
} finally {
  await killProcessTree(child)
  report.stdoutTail = stdout.slice(-4000)
  report.stderrTail = stderr.slice(-4000)
  for (const directory of [dataDir, userDataDir]) {
    try {
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    } catch (error) {
      cleanupWarnings.push(
        `清理隔离目录失败：${directory}（${error instanceof Error ? error.message : String(error)}）`
      )
    }
  }
}

report.failures = failures
report.cleanupWarnings = cleanupWarnings
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
process.stdout.write(
  `${JSON.stringify(
    {
      failures,
      version: report.version,
      health: report.health ?? null,
      mcp: report.mcp ?? null,
      appAsarBytes: report.appAsarBytes ?? null,
      report: path.relative(root, reportPath).replaceAll('\\', '/')
    },
    null,
    2
  )}\n`
)
if (failures.length > 0) process.exitCode = 1
