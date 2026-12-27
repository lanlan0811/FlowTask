// v2.6.6 WPF 安装外壳真实 Windows 冒烟：备份并恢复现有安装登记、快捷方式与自启动值，
// 在临时目录验证 /S 默认当前用户安装、/health、静默升级数据保留、卸载与数据保留。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'

const root = process.cwd()
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = process.env.FLOWTASK_SMOKE_VERSION || packageJson.version
const installer = path.resolve(
  process.argv[2] || path.join(root, 'apps', 'desktop', 'release', `FlowTask-${version}-x64.exe`)
)
const productGuid = '576c0242-9317-5526-9f5b-5725b75ef81a'
const installRegistryKey = `HKCU\\Software\\${productGuid}`
const uninstallRegistryKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const runRegistryKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const runValueName = 'com.flowtask.desktop'
const outDir = path.join(root, '.dsh', 'evidence', 'v2.6.6', 'installer-smoke')
const report = {
  capturedAt: new Date().toISOString(),
  version,
  installer: {
    path: path.relative(root, installer).replaceAll('\\', '/'),
    bytes: fs.existsSync(installer) ? fs.statSync(installer).size : null
  },
  steps: [],
  failures: []
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const failures = report.failures
function check(condition, message) {
  if (!condition) failures.push(message)
  return Boolean(condition)
}
function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
    ...options
  })
}
function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`
}
function regQuery(key, valueName) {
  const result = run('reg', ['query', key, ...(valueName ? ['/v', valueName] : [])])
  return { ok: result.status === 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}
function registryProviderPath(key) {
  return key.replace(/^HKCU\\/i, 'HKCU:\\').replace(/^HKLM\\/i, 'HKLM:\\')
}
function readRegistryString(key, valueName) {
  const script = [
    `$value = Get-ItemPropertyValue -LiteralPath ${psQuote(registryProviderPath(key))} -Name ${psQuote(valueName)} -ErrorAction SilentlyContinue`,
    "if ($null -eq $value) { [Console]::Out.Write('__ABSENT__') } else { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$value))) }"
  ].join('; ')
  const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
  if (result.status !== 0) return undefined
  const output = (result.stdout ?? '').trim()
  if (output === '__ABSENT__') return null
  try {
    return Buffer.from(output, 'base64').toString('utf8')
  } catch {
    return undefined
  }
}
function writeRegistryString(key, valueName, value) {
  const encoded = Buffer.from(value, 'utf8').toString('base64')
  const script = `$value = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psQuote(encoded)})); New-ItemProperty -LiteralPath ${psQuote(registryProviderPath(key))} -Name ${psQuote(valueName)} -Value $value -PropertyType String -Force | Out-Null`
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
}
function readInstallLocation() {
  const value = readRegistryString(installRegistryKey, 'InstallLocation')
  return typeof value === 'string' ? value : null
}
function deleteRegistryKey(key) {
  run('reg', ['delete', key, '/f'])
}
function readVersionInfo(filePath) {
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Item -LiteralPath ${psQuote(filePath)}).VersionInfo | Select-Object FileVersion,ProductVersion,ProductName | ConvertTo-Json -Compress`
  const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
  try {
    return JSON.parse((result.stdout ?? '').trim())
  } catch {
    return { error: result.stdout || result.stderr || `exit ${result.status}` }
  }
}
function shortcuts() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const publicDesktop = path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop')
  return [
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', '简程 FlowTask.lnk'),
    path.join(os.homedir(), 'Desktop', '简程 FlowTask.lnk'),
    path.join(publicDesktop, '简程 FlowTask.lnk')
  ]
}
function readAutostartValue() {
  const value = readRegistryString(runRegistryKey, runValueName)
  return typeof value === 'string' ? value : null
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
if (!fs.existsSync(installer)) {
  process.stderr.write(`Installer not found: ${installer}\n`)
  process.exit(1)
}

const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-installer-smoke-backup-'))
const backup = {
  registry: {},
  shortcuts: [],
  autostart: readAutostartValue(),
  originalInstallLocation: readInstallLocation()
}
for (const [name, key] of [
  ['install', installRegistryKey],
  ['uninstall', uninstallRegistryKey]
]) {
  if (regQuery(key).ok) {
    const file = path.join(backupDir, `${name}.reg`)
    const exported = run('reg', ['export', key, file, '/y'])
    if (exported.status === 0) backup.registry[name] = file
  }
}
for (const shortcut of shortcuts()) {
  if (fs.existsSync(shortcut)) {
    const copy = path.join(backupDir, `shortcut-${backup.shortcuts.length}.lnk`)
    fs.copyFileSync(shortcut, copy)
    backup.shortcuts.push({ original: shortcut, copy })
  }
}
report.backup = {
  registryKeys: Object.keys(backup.registry),
  shortcuts: backup.shortcuts.map((item) => item.original),
  autostartValuePresent: backup.autostart !== null,
  originalInstallLocation: backup.originalInstallLocation
}

function restoreEnvironment() {
  const errors = []
  for (const [name, file] of Object.entries(backup.registry)) {
    const key = name === 'install' ? installRegistryKey : uninstallRegistryKey
    deleteRegistryKey(key)
    const imported = run('reg', ['import', file])
    if (imported.status !== 0) errors.push(`恢复 ${name} 注册表失败：${imported.stderr || imported.stdout}`)
  }
  if (!backup.registry.install) deleteRegistryKey(installRegistryKey)
  if (!backup.registry.uninstall) deleteRegistryKey(uninstallRegistryKey)
  for (const shortcut of shortcuts()) {
    fs.rmSync(shortcut, { force: true })
  }
  for (const item of backup.shortcuts) {
    try {
      fs.mkdirSync(path.dirname(item.original), { recursive: true })
      fs.copyFileSync(item.copy, item.original)
    } catch (error) {
      errors.push(`恢复快捷方式失败：${item.original}：${error.message}`)
    }
  }
  if (backup.autostart !== null) {
    const restored = writeRegistryString(runRegistryKey, runValueName, backup.autostart)
    if (restored.status !== 0) errors.push(`恢复自启动值失败：${restored.stderr || restored.stdout}`)
  } else {
    run('reg', ['delete', runRegistryKey, '/v', runValueName, '/f'])
  }
  const restoredLocation = readInstallLocation()
  if ((restoredLocation ?? null) !== (backup.originalInstallLocation ?? null)) {
    errors.push(`恢复后的安装登记不一致：期望 ${backup.originalInstallLocation ?? '不存在'}，实际 ${restoredLocation ?? '不存在'}`)
  }
  if (readAutostartValue() !== backup.autostart) {
    errors.push('恢复后的自启动值不一致')
  }
  return errors
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}
function runInstaller(args, label) {
  const started = Date.now()
  const result = spawnSync(installer, args, {
    windowsHide: true,
    timeout: 180000,
    encoding: 'utf8'
  })
  const step = {
    label,
    args,
    exitCode: result.status,
    signal: result.signal,
    durationMs: Date.now() - started,
    stdout: (result.stdout ?? '').slice(-2000),
    stderr: (result.stderr ?? '').slice(-2000),
    error: result.error ? String(result.error) : null
  }
  report.steps.push({ type: 'installer', ...step })
  return result
}

async function waitForHealth(dataDir) {
  let server = null
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const file = path.join(dataDir, 'server.json')
    if (fs.existsSync(file)) {
      server = readJson(file)
      if (server?.port) break
    }
    await sleep(200)
  }
  if (!server?.port) throw new Error('等待已安装应用 server.json 超时')
  let healthResponse = null
  let lastError = null
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      healthResponse = await fetch(`http://127.0.0.1:${server.port}/health`)
      if (healthResponse.ok) break
      lastError = new Error(`HTTP ${healthResponse.status}`)
    } catch (error) {
      lastError = error
    }
    healthResponse = null
    await sleep(250)
  }
  if (!healthResponse) {
    throw new Error(`已安装应用健康检查失败：${lastError instanceof Error ? lastError.message : String(lastError)}`)
  }
  const health = await healthResponse.json()
  const config = readJson(path.join(dataDir, 'config.json'))
  return { server, healthResponse, health, config }
}

async function launchInstalled(exePath, dataDir, userDataDir) {
  fs.rmSync(path.join(dataDir, 'server.json'), { force: true })
  const env = {
    ...process.env,
    FLOWTASK_DATA_DIR: dataDir,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
  }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(exePath, [`--user-data-dir=${userDataDir}`], {
    cwd: path.dirname(exePath),
    env,
    stdio: 'ignore',
    windowsHide: true
  })
  const ready = await waitForHealth(dataDir)
  return { child, ...ready }
}
async function stopInstalled(child) {
  if (!child?.pid) return
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  await sleep(1800)
}
async function waitForUninstallFinished(installDir, installedExe, uninstallerPath, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let stableChecks = 0
  while (Date.now() < deadline) {
    const gone = !fs.existsSync(installedExe) && !fs.existsSync(uninstallerPath)
    if (!fs.existsSync(installDir) || gone) {
      stableChecks += 1
      if (stableChecks >= 5) return true
    } else {
      stableChecks = 0
    }
    await sleep(500)
  }
  return !fs.existsSync(installedExe) && !fs.existsSync(uninstallerPath)
}

const installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v266-install-'))
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v266-smoke-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v266-smoke-user-'))
const installedExe = path.join(installDir, '简程 FlowTask.exe')
const uninstaller = path.join(installDir, 'Uninstall 简程 FlowTask.exe')
const retentionMarker = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'flowtask-desktop',
  `installer-smoke-retention-${randomUUID()}.marker`
)
let restoreErrors
let appChild = null
let uninstallAttempted = false

try {
  report.installer.versionInfo = readVersionInfo(installer)
  check(
    JSON.stringify(report.installer.versionInfo).includes(`${version}.0`),
    `安装包 PE 版本不是 ${version}.0：${JSON.stringify(report.installer.versionInfo)}`
  )
  report.installer.sha256 = createHash('sha256').update(fs.readFileSync(installer)).digest('hex')

  // 1) 新安装：仅 /S 与 /D=，验证默认当前用户安装和 /D= 原意转发。
  const first = runInstaller(['/S', `/D=${installDir}`], 'silent-install-default-current-user')
  check(first.status === 0, `静默新安装退出码不是 0：${first.status}`)
  check(fs.existsSync(installedExe), '静默安装后未找到已安装的 FlowTask 可执行文件')
  const installedLocation = readInstallLocation()
  report.installedLocation = installedLocation
  check(
    installedLocation && path.resolve(installedLocation).toLowerCase() === path.resolve(installDir).toLowerCase(),
    `/D= 临时目录未生效：登记位置为 ${installedLocation}`
  )
  check(fs.existsSync(uninstaller), '安装后未找到 NSIS 卸载程序')
  report.installedVersion = readVersionInfo(installedExe)
  check(
    JSON.stringify(report.installedVersion).includes(version),
    `已安装程序版本不是 ${version}：${JSON.stringify(report.installedVersion)}`
  )
  if (first.status === 0 && fs.existsSync(installedExe)) {
    report.launch1 = {}
    const launched = await launchInstalled(installedExe, dataDir, userDataDir)
    appChild = launched.child
    report.launch1.healthStatus = launched.healthResponse.status
    report.launch1.health = launched.health
    check(
      launched.healthResponse.status === 200 && launched.health?.version === version,
      `/health 版本不是 ${version}：${JSON.stringify(launched.health)}`
    )
    const token = launched.config?.apiToken
    check(typeof token === 'string' && token.length > 0, '隔离数据目录缺少 apiToken')
    const createdResponse = await fetch(`http://127.0.0.1:${launched.server.port}/api/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'x-flowtask-client': 'installer-smoke'
      },
      body: JSON.stringify({ title: '安装升级数据保留验证任务', description: 'v2.6.6 installer smoke' })
    })
    const created = await createdResponse.json()
    report.launch1.createdTask = { status: createdResponse.status, id: created?.id, title: created?.title }
    check(createdResponse.status === 201 || createdResponse.status === 200, `创建验证任务失败：HTTP ${createdResponse.status}`)
    check(typeof created?.id === 'string', '创建验证任务未返回任务 ID')
    report.taskId = created?.id ?? null
    await stopInstalled(appChild)
    appChild = null
  }

  // 2) 静默升级：显式 /currentuser 与相同 /D=，验证已有数据和任务保留。
  const second = runInstaller(
    ['/S', '/currentuser', `/D=${installDir}`],
    'silent-upgrade-same-directory'
  )
  check(second.status === 0, `静默升级退出码不是 0：${second.status}`)
  report.upgradedVersion = readVersionInfo(installedExe)
  check(
    JSON.stringify(report.upgradedVersion).includes(version),
    `升级后程序版本不是 ${version}：${JSON.stringify(report.upgradedVersion)}`
  )
  check(fs.existsSync(path.join(dataDir, 'flowtask-v2.db')), '升级后隔离数据目录中的数据库丢失')

  fs.mkdirSync(path.dirname(retentionMarker), { recursive: true })
  fs.writeFileSync(retentionMarker, 'retain me across uninstall\n', 'utf8')

  if (second.status === 0 && fs.existsSync(installedExe) && report.taskId) {
    report.launch2 = {}
    const relaunched = await launchInstalled(installedExe, dataDir, userDataDir)
    appChild = relaunched.child
    report.launch2.healthStatus = relaunched.healthResponse.status
    report.launch2.health = relaunched.health
    check(
      relaunched.healthResponse.status === 200 && relaunched.health?.version === version,
      `升级后 /health 版本不是 ${version}：${JSON.stringify(relaunched.health)}`
    )
    const taskResponse = await fetch(
      `http://127.0.0.1:${relaunched.server.port}/api/tasks/${report.taskId}`,
      { headers: { Authorization: `Bearer ${relaunched.config?.apiToken}` } }
    )
    const taskBody = await taskResponse.json()
    report.launch2.task = { status: taskResponse.status, id: taskBody?.task?.id ?? taskBody?.id, title: taskBody?.task?.title ?? taskBody?.title }
    check(taskResponse.status === 200, `升级后读取验证任务失败：HTTP ${taskResponse.status}`)
    check(
      (taskBody?.task?.title ?? taskBody?.title) === '安装升级数据保留验证任务',
      `升级后任务数据未保留：${JSON.stringify(report.launch2.task)}`
    )
    await stopInstalled(appChild)
    appChild = null
  }

  // 3) 卸载：NSIS 卸载程序继续负责清理快捷方式与登记，数据保留。
  if (fs.existsSync(uninstaller)) {
    uninstallAttempted = true
    const uninstallResult = spawnSync(uninstaller, ['/currentuser', '/S'], {
      windowsHide: true,
      timeout: 300000,
      encoding: 'utf8'
    })
    report.steps.push({
      type: 'uninstaller',
      exitCode: uninstallResult.status,
      durationMs: null,
      stdout: (uninstallResult.stdout ?? '').slice(-2000),
      stderr: (uninstallResult.stderr ?? '').slice(-2000)
    })
    check(uninstallResult.status === 0, `静默卸载退出码不是 0：${uninstallResult.status}`)
    const finished = await waitForUninstallFinished(installDir, installedExe, uninstaller, 300000)
    check(finished, '静默卸载未在等待窗口内完成')
    check(!fs.existsSync(installedExe), '卸载后已安装程序仍然存在')
    check(fs.existsSync(retentionMarker), '卸载后用户 AppData 数据保留标记被删除')
    check(fs.existsSync(path.join(dataDir, 'flowtask-v2.db')), '卸载后隔离数据目录数据库被删除')
    report.uninstall = {
      appRemoved: !fs.existsSync(installedExe),
      appDataMarkerRetained: fs.existsSync(retentionMarker),
      isolatedDataRetained: fs.existsSync(path.join(dataDir, 'flowtask-v2.db'))
    }
    report.steps.push('uninstall-data-retention')
  }

  report.defenderScan = scanInstaller(installer)
  if (report.defenderScan.available) {
    check(
      report.defenderScan.status === 0,
      `Windows Defender 扫描未通过：退出码 ${report.defenderScan.status}`
    )
  }
  report.steps.push('silent-install-upgrade-uninstall')
} catch (error) {
  failures.push(`安装器冒烟异常：${error instanceof Error ? error.stack || error.message : String(error)}`)
} finally {
  try {
    if (appChild) await stopInstalled(appChild)
    if (!uninstallAttempted && fs.existsSync(uninstaller) && fs.existsSync(installedExe)) {
      spawnSync(uninstaller, ['/currentuser', '/S'], { windowsHide: true, timeout: 300000 })
      await waitForUninstallFinished(installDir, installedExe, uninstaller, 300000)
    }
    await sleep(1500)
    restoreErrors = restoreEnvironment()
    if (restoreErrors.length > 0) {
      report.restoreErrors = restoreErrors
      report.backupDirectory = backupDir
      failures.push(...restoreErrors)
    } else {
      report.environmentRestored = true
      try {
        fs.rmSync(backupDir, { recursive: true, force: true })
      } catch (error) {
        report.cleanupWarnings = [`删除登记备份失败：${error.message}`]
      }
    }
    const cleanupTargets = [retentionMarker, installDir, dataDir, userDataDir]
    report.cleanupWarnings = report.cleanupWarnings ?? []
    for (const target of cleanupTargets) {
      try {
        await sleep(250)
        fs.rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
      } catch (error) {
        report.cleanupWarnings.push(`清理临时项失败：${target}：${error.message}`)
      }
    }
  } catch (error) {
    report.cleanupWarnings = report.cleanupWarnings ?? []
    report.cleanupWarnings.push(`收尾处理失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  }
}

if (failures.length > 0) process.exitCode = 1

function scanInstaller(filePath) {
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
  const candidates = [
    path.join(programFiles, 'Windows Defender', 'MpCmdRun.exe'),
    'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform'
  ]
  let mp = candidates[0]
  if (!fs.existsSync(mp)) {
    const platformRoot = candidates[1]
    if (fs.existsSync(platformRoot)) {
      const dirs = fs
        .readdirSync(platformRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(platformRoot, entry.name, 'MpCmdRun.exe'))
        .filter((candidate) => fs.existsSync(candidate))
        .sort()
      mp = dirs.at(-1) ?? null
    } else {
      mp = null
    }
  }
  if (!mp) return { available: false, reason: 'MpCmdRun.exe not found' }
  const service = run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "(Get-Service WinDefend -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Status).ToString()"
  ])
  const serviceStatus = (service.stdout ?? '').trim()
  const result = run(mp, ['-Scan', '-ScanType', '3', '-File', filePath], { timeout: 300000 })
  const combined = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  const featureDisabled =
    result.status === 2 &&
    /Product\/Feature disabled|0x80004005/i.test(combined) &&
    /^Stopped$/i.test(serviceStatus)
  return {
    available: !featureDisabled,
    attempted: true,
    featureDisabled,
    unavailableReason: featureDisabled
      ? 'Windows Defender 服务 WinDefend 处于 Stopped，MpCmdRun 报告 Product/Feature disabled（0x80004005）'
      : null,
    serviceStatus,
    executable: mp,
    status: result.status,
    stdout: (result.stdout ?? '').slice(-4000),
    stderr: (result.stderr ?? '').slice(-4000)
  }
}
