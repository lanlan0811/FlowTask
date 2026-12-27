// v2.6.4 打包态隔离冒烟：v2.6.3 旧库升级备份、0013 迁移、/health、8 个 MCP 工具与新绑定能力。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import Database from 'better-sqlite3'

const root = process.cwd()
const out = path.join(root, '.dsh', 'evidence', 'v2.6.4', 'packaged-smoke')
const fixtureDir = path.join(root, '.dsh', 'evidence', 'v2.6.4', 'migration', 'fixture-v263-data')
const exe = path.join(root, 'apps', 'desktop', 'release', 'win-unpacked', '简程 FlowTask.exe')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const failures = []
const report = { capturedAt: new Date().toISOString(), steps: [] }

function check(condition, message) {
  if (!condition) failures.push(message)
}
function copyDir(source, target) {
  fs.mkdirSync(target, { recursive: true })
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(target, entry.name)
    if (entry.isDirectory()) copyDir(from, to)
    else fs.copyFileSync(from, to)
  }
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
if (!fs.existsSync(path.join(fixtureDir, 'flowtask-v2.db'))) {
  process.stderr.write(`找不到 v2.6.3 旧库夹具：${fixtureDir}；请先运行 migration-fixture.mjs\n`)
  process.exit(1)
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-packaged-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v264-packaged-user-'))
copyDir(fixtureDir, dataDir)
fs.rmSync(path.join(dataDir, 'server.json'), { force: true })
const beforeSqlite = new Database(path.join(dataDir, 'flowtask-v2.db'), { readonly: true })
const beforeRunCounts = beforeSqlite.prepare('SELECT root_task_id, COUNT(*) AS count FROM delivery_gate_runs GROUP BY root_task_id').all()
beforeSqlite.close()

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
  check(response.status === 200 && health?.version === '2.6.4', `health 版本不是 2.6.4：${JSON.stringify(health)}`)
  report.steps.push('health-2.6.4')

  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  check(typeof config.apiToken === 'string' && config.apiToken.length > 0, '隔离配置缺少 apiToken')
  const toolsResponse = await fetch(`http://127.0.0.1:${server.port}/api/mcp/tools`, {
    headers: { Authorization: `Bearer ${config.apiToken}` }
  })
  const toolsBody = await toolsResponse.json()
  const tools = Array.isArray(toolsBody?.tools) ? toolsBody.tools : []
  const toolNames = tools.map((tool) => tool.name)
  const manageTasks = tools.find((tool) => tool.name === 'manage_tasks')
  const manageGate = tools.find((tool) => tool.name === 'manage_delivery_gate')
  const tasksSchema = JSON.stringify(manageTasks?.inputSchema ?? {})
  const gateSchema = JSON.stringify(manageGate?.inputSchema ?? {})
  report.mcp = {
    httpStatus: toolsResponse.status,
    toolCount: tools.length,
    toolNames,
    hasBindGitRepo: tasksSchema.includes('bind_git_repo'),
    hasBindWorkspace: gateSchema.includes('bind_workspace'),
    manageTasksDescriptionHasBind: String(manageTasks?.description ?? '').includes('bind_git_repo'),
    manageGateDescriptionHasBind: String(manageGate?.description ?? '').includes('bind_workspace')
  }
  check(toolsResponse.status === 200, `MCP 工具列表 HTTP ${toolsResponse.status}`)
  check(tools.length === 8, `MCP 工具数量应为 8，实际 ${tools.length}`)
  check(report.mcp.hasBindGitRepo && report.mcp.manageTasksDescriptionHasBind, '打包态 MCP 缺少 bind_git_repo')
  check(report.mcp.hasBindWorkspace && report.mcp.manageGateDescriptionHasBind, '打包态 MCP 缺少 bind_workspace')
  report.steps.push('mcp-tools-8-and-bind-actions')

  // 留出启动协调时间，确认升级后不会为旧终态根任务补开新 run。
  await sleep(2500)
} catch (error) {
  failures.push(`打包态运行失败：${error instanceof Error ? error.message : String(error)}`)
} finally {
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  await sleep(1800)
}

try {
  const sqlite = new Database(path.join(dataDir, 'flowtask-v2.db'), { readonly: true })
  try {
    const migrations = sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all()
      .map((row) => row.id)
    const configs = sqlite
      .prepare(
        'SELECT root_task_id, terminal_latch_epoch, terminal_latch_reason, terminal_latch_run_id FROM delivery_gate_configs ORDER BY root_task_id'
      )
      .all()
    const runs = sqlite
      .prepare('SELECT id, root_task_id, status, cancelled_at FROM delivery_gate_runs ORDER BY id')
      .all()
    const afterRunCounts = sqlite
      .prepare('SELECT root_task_id, COUNT(*) AS count FROM delivery_gate_runs GROUP BY root_task_id')
      .all()
    const sessions = sqlite
      .prepare('SELECT id, status, policy FROM cognitive_sessions ORDER BY id')
      .all()
      .map((row) => ({ id: row.id, status: row.status, policy: JSON.parse(row.policy) }))
    report.database = {
      migrations,
      has0013: migrations.includes('0013_delivery_gate_terminal_latch'),
      configs,
      runs,
      beforeRunCounts,
      afterRunCounts,
      sessions
    }
    check(report.database.has0013, '打包升级后缺少 0013 迁移')
    const passedConfig = configs.find((row) => row.root_task_id === '10000000-0000-4000-8000-000000000301')
    const cancelledConfig = configs.find((row) => row.root_task_id === '10000000-0000-4000-8000-000000000302')
    check(passedConfig?.terminal_latch_reason === 'passed', '旧已通过门禁未回填终态锁')
    check(cancelledConfig?.terminal_latch_reason === 'cancelled', '旧已取消门禁未回填终态锁')
    check(cancelledConfig?.terminal_latch_run_id === '30000000-0000-4000-8000-000000000302', '取消终态锁 run 回填错误')
    const cancelledRun = runs.find((row) => row.id === '30000000-0000-4000-8000-000000000302')
    check(Boolean(cancelledRun?.cancelled_at), '旧取消运行未回填 cancelled_at')
    check(
      JSON.stringify(beforeRunCounts) === JSON.stringify(afterRunCounts),
      `升级启动后终态根任务新增了验证运行：${JSON.stringify(afterRunCounts)}`
    )
    check(runs.length === 2, `升级后运行数量异常：${runs.length}`)
    const byId = new Map(sessions.map((session) => [session.id, session]))
    check(
      byId.get('50000000-0000-4000-8000-000000000301')?.status === 'paused' &&
        byId.get('50000000-0000-4000-8000-000000000301')?.policy.maxRetriesPerTask === 5,
      '暂停的旧默认会话未升为 5 次或状态被改动'
    )
    check(
      byId.get('50000000-0000-4000-8000-000000000302')?.status === 'escalated' &&
        byId.get('50000000-0000-4000-8000-000000000302')?.policy.maxRetriesPerTask === 5,
      '升级处理的旧默认会话未升为 5 次或状态被改动'
    )
    check(
      byId.get('50000000-0000-4000-8000-000000000303')?.status === 'completed' &&
        byId.get('50000000-0000-4000-8000-000000000303')?.policy.maxRetriesPerTask === 3,
      '终态历史会话被改动重试预算'
    )
    check(
      byId.get('50000000-0000-4000-8000-000000000304')?.policy.retryBaseDelayMs === 30000 &&
        byId.get('50000000-0000-4000-8000-000000000304')?.policy.maxRetriesPerTask === 3,
      '自定义策略会话被改动'
    )
    report.steps.push('0013-backfill-and-clean-startup')
  } finally {
    sqlite.close()
  }

  const backupsDir = path.join(dataDir, 'backups')
  const backupNames = fs.existsSync(backupsDir)
    ? fs.readdirSync(backupsDir).filter((name) => name.startsWith('flowtask-v2-') && name.endsWith('.db'))
    : []
  report.backups = { directory: path.join(path.basename(dataDir), 'backups'), names: backupNames }
  check(backupNames.length >= 1, '升级前未生成数据库备份')
  if (backupNames.length > 0) {
    const backup = new Database(path.join(backupsDir, backupNames[0]), { readonly: true })
    try {
      const backupMigrations = backup
        .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
        .all()
        .map((row) => row.id)
      report.backups.oldMigrations = backupMigrations
      check(backupMigrations.at(-1) === '0012_notification_history', '升级备份不是迁移前的 0012 旧库')
    } finally {
      backup.close()
    }
  }
  report.configPresent = fs.existsSync(path.join(dataDir, 'config.json'))
  report.dataFiles = fs.readdirSync(dataDir).sort().slice(0, 80)
  report.steps.push('backup-and-0013-upgrade')
} catch (error) {
  failures.push(`升级结果核对失败：${error instanceof Error ? error.message : String(error)}`)
}

report.versionInfo = {
  unpackedExe: readVersion(exe)
}
const installer = path.join(root, 'apps', 'desktop', 'release', 'FlowTask-2.6.4-x64.exe')
if (fs.existsSync(installer)) {
  report.versionInfo.installer = {
    path: path.relative(root, installer).replaceAll('\\', '/'),
    bytes: fs.statSync(installer).size,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(installer)).digest('hex'),
    version: readVersion(installer)
  }
}
const pluginDir = path.join(path.dirname(exe), 'resources', 'resources', 'dsh-plugin')
const pluginPackage = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
const pluginFiles = []
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else pluginFiles.push({ name: path.relative(pluginDir, full).replaceAll('\\', '/'), size: fs.statSync(full).size })
  }
}
walk(pluginDir)
report.packaged = {
  appAsarBytes: fs.statSync(path.join(path.dirname(exe), 'resources', 'app.asar')).size,
  dshPlugin: {
    version: pluginPackage.version,
    enginesPresent: Boolean(pluginPackage.engines?.dsh),
    peerDependencies: pluginPackage.peerDependencies ?? null,
    fileCount: pluginFiles.length,
    bytes: pluginFiles.reduce((sum, file) => sum + file.size, 0)
  },
  mcpStdioBytes: fs.statSync(path.join(path.dirname(exe), 'resources', 'mcp-stdio', 'index.cjs')).size
}
check(pluginPackage.version === '2.6.4', `随包 DSH 插件版本不是 2.6.4：${pluginPackage.version}`)
check(!pluginPackage.engines?.dsh, '随包 DSH 插件仍声明 engines.dsh')

report.failures = failures
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(`${JSON.stringify({ failures, health: report.health, mcp: report.mcp, backups: report.backups, packaged: report.packaged, versionInfo: report.versionInfo }, null, 2)}\n`)

fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
if (failures.length > 0) process.exitCode = 1
