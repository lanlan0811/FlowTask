// v2.6.5 打包态隔离冒烟：版本、8 个 MCP 工具、随包 DSH 插件与隔离首次启动。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

const VERSION = '2.6.5'
const root = process.cwd()
const out = path.join(root, '.dsh', 'evidence', 'v2.6.5', 'packaged-smoke')
const exe = path.join(root, 'apps', 'desktop', 'release', 'win-unpacked', '简程 FlowTask.exe')
const installer = path.join(root, 'apps', 'desktop', 'release', `FlowTask-${VERSION}-x64.exe`)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const failures = []
const report = { capturedAt: new Date().toISOString(), steps: [] }

function check(condition, message) {
  if (!condition) failures.push(message)
}

function readVersion(exePath) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `(Get-Item -LiteralPath '${exePath.replaceAll("'", "''")}').VersionInfo | Select-Object FileVersion,ProductVersion | ConvertTo-Json -Compress`
    ],
    { encoding: 'utf8', windowsHide: true }
  )
  try {
    return JSON.parse(result.stdout.trim())
  } catch {
    return { error: result.stdout || result.stderr || `exit ${result.status}` }
  }
}

fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
if (!fs.existsSync(exe)) {
  process.stderr.write(`找不到打包程序：${exe}\n`)
  process.exit(1)
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v265-packaged-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v265-packaged-user-'))
const env = {
  ...process.env,
  FLOWTASK_DATA_DIR: dataDir,
  ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
}
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(exe, [`--user-data-dir=${userDataDir}`], {
  cwd: root,
  env,
  stdio: 'ignore',
  windowsHide: true
})

try {
  let server = null
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const file = path.join(dataDir, 'server.json')
    if (fs.existsSync(file)) {
      try {
        server = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (server?.port) break
      } catch {
        server = null
      }
    }
    await sleep(200)
  }
  if (!server) throw new Error('等待打包版 server.json 超时')
  report.port = server.port
  const response = await fetch(`http://127.0.0.1:${server.port}/health`)
  const health = await response.json()
  report.health = { httpStatus: response.status, body: health }
  check(response.status === 200 && health?.version === VERSION, `health 版本不是 ${VERSION}：${JSON.stringify(health)}`)
  report.steps.push(`health-${VERSION}`)

  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  check(typeof config.apiToken === 'string' && config.apiToken.length > 0, '隔离配置缺少 apiToken')
  const toolsResponse = await fetch(`http://127.0.0.1:${server.port}/api/mcp/tools`, {
    headers: { Authorization: `Bearer ${config.apiToken}` }
  })
  const toolsBody = await toolsResponse.json()
  const tools = Array.isArray(toolsBody?.tools) ? toolsBody.tools : []
  const manageTasks = tools.find((tool) => tool.name === 'manage_tasks')
  const manageGate = tools.find((tool) => tool.name === 'manage_delivery_gate')
  report.mcp = {
    httpStatus: toolsResponse.status,
    toolCount: tools.length,
    toolNames: tools.map((tool) => tool.name),
    hasBindGitRepo: JSON.stringify(manageTasks?.inputSchema ?? {}).includes('bind_git_repo'),
    hasBindWorkspace: JSON.stringify(manageGate?.inputSchema ?? {}).includes('bind_workspace')
  }
  check(toolsResponse.status === 200, `MCP 工具列表 HTTP ${toolsResponse.status}`)
  check(tools.length === 8, `MCP 工具数量应为 8，实际 ${tools.length}`)
  check(report.mcp.hasBindGitRepo, '打包态 MCP 缺少 bind_git_repo')
  check(report.mcp.hasBindWorkspace, '打包态 MCP 缺少 bind_workspace')
  report.steps.push('mcp-tools-8-and-bind-actions')
  await sleep(1200)
} catch (error) {
  failures.push(`打包态运行失败：${error instanceof Error ? error.message : String(error)}`)
} finally {
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  await sleep(1800)
}

try {
  const sqlite = new DatabaseSync(path.join(dataDir, 'flowtask-v2.db'), { readOnly: true })
  try {
    const migrations = sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all()
      .map((row) => row.id)
    report.database = { migrations, has0013: migrations.includes('0013_delivery_gate_terminal_latch') }
    check(report.database.has0013, '隔离首次启动缺少 0013 迁移')
    report.steps.push('fresh-database-0013')
  } finally {
    sqlite.close()
  }
} catch (error) {
  failures.push(`隔离数据库核对失败：${error instanceof Error ? error.message : String(error)}`)
}

report.versionInfo = { unpackedExe: readVersion(exe) }
if (fs.existsSync(installer)) {
  report.versionInfo.installer = {
    path: path.relative(root, installer).replaceAll('\\', '/'),
    bytes: fs.statSync(installer).size,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(installer)).digest('hex'),
    version: readVersion(installer)
  }
} else {
  failures.push(`找不到安装包：${installer}`)
}
const pluginDir = path.join(path.dirname(exe), 'resources', 'resources', 'dsh-plugin')
const pluginPackage = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
report.packaged = {
  appAsarBytes: fs.statSync(path.join(path.dirname(exe), 'resources', 'app.asar')).size,
  dshPlugin: {
    version: pluginPackage.version,
    enginesPresent: Boolean(pluginPackage.engines?.dsh),
    peerDependencies: pluginPackage.peerDependencies ?? null
  },
  mcpStdioBytes: fs.statSync(path.join(path.dirname(exe), 'resources', 'mcp-stdio', 'index.cjs')).size
}
check(pluginPackage.version === VERSION, `随包 DSH 插件版本不是 ${VERSION}：${pluginPackage.version}`)
check(!pluginPackage.engines?.dsh, '随包 DSH 插件仍声明 engines.dsh')
check(JSON.stringify(report.versionInfo.unpackedExe).includes(VERSION), `win-unpacked 版本不是 ${VERSION}`)
if (fs.existsSync(installer)) {
  check(JSON.stringify(report.versionInfo.installer.version).includes(VERSION), `安装包版本不是 ${VERSION}`)
}

report.failures = failures
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(
  `${JSON.stringify(
    {
      failures,
      health: report.health,
      mcp: report.mcp,
      packaged: report.packaged,
      versionInfo: report.versionInfo
    },
    null,
    2
  )}\n`
)

fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
if (failures.length > 0) process.exitCode = 1
