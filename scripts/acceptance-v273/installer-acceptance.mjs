// FlowTask v2.7.3 真实 Windows 验收：
//   1) 用已发布的 2.7.2 安装包在隔离目录安装并写入任务/设置；
//   2) 旧路径升级（2.7.2 → 2.7.2，会调用旧卸载器）与 2.7.3 覆盖更新（不带 /update，
//      由安装器自行识别已有安装）各计时一次；
//   3) 校验覆盖更新未调用旧卸载器（备份目录保存的是原 2.7.2 文件）、登记/快捷方式、
//      旧版独有文件移除、数据保留、首次启动清理备份、启动保护；
//   4) 通过实际注册的 Windows 卸载入口验证取消、临时目录运行、静默无窗口与清理核验。
// 运行前备份并在结束后恢复当前用户的 FlowTask 安装登记、快捷方式、自启动与安装器状态。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'

const root = process.cwd()
const productGuid = '576c0242-9317-5526-9f5b-5725b75ef81a'
const installRegistryKey = `HKCU\\Software\\${productGuid}`
const uninstallRegistryKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const runRegistryKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const runValueName = 'com.flowtask.desktop'
const legacyVersion = '2.7.2'
const newVersion = '2.7.3'
const legacyInstaller = path.resolve(
  process.argv[2] || path.join(root, 'apps', 'desktop', 'release', `FlowTask-${legacyVersion}-x64.exe`)
)
const newInstaller = path.resolve(
  process.argv[3] || path.join(root, 'apps', 'desktop', 'release', `FlowTask-${newVersion}-x64.exe`)
)
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const tempRoot = os.tmpdir()
const outDir = path.join(root, '.dsh', 'evidence', 'v2.7.3', 'installer-acceptance')
const report = {
  startedAt: new Date().toISOString(),
  versions: { legacy: legacyVersion, target: newVersion },
  installers: {},
  steps: [],
  checks: {},
  failures: [],
  timings: {}
}
const failures = report.failures
function check(condition, message) {
  if (!condition) failures.push(message)
  return Boolean(condition)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 300000,
    ...options
  })
}
function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`
}
function runPowerShell(script, options = {}) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], options)
}
function registryProviderPath(key) {
  return key.replace(/^HKCU\\/i, 'HKCU:\\').replace(/^HKLM\\/i, 'HKLM:\\')
}
function readRegistryString(key, valueName) {
  const script = [
    `$value = Get-ItemPropertyValue -LiteralPath ${psQuote(registryProviderPath(key))} -Name ${psQuote(valueName)} -ErrorAction SilentlyContinue`,
    "if ($null -eq $value) { [Console]::Out.Write('__ABSENT__') } else { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$value))) }"
  ].join('; ')
  const result = runPowerShell(script)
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
  return runPowerShell(script)
}
function readInstallLocation() {
  const value = readRegistryString(installRegistryKey, 'InstallLocation')
  return typeof value === 'string' ? value : null
}
function deleteRegistryKey(key) {
  run('reg', ['delete', key, '/f'])
}
function regQuery(key, valueName) {
  const result = run('reg', ['query', key, ...(valueName ? ['/v', valueName] : [])])
  return { ok: result.status === 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}
function readVersionInfo(filePath) {
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Item -LiteralPath ${psQuote(filePath)}).VersionInfo | Select-Object FileVersion,ProductVersion,ProductName | ConvertTo-Json -Compress`
  const result = runPowerShell(script)
  try {
    return JSON.parse((result.stdout ?? '').trim())
  } catch {
    return { error: result.stdout || result.stderr || `exit ${result.status}` }
  }
}
function readAutostartValue() {
  const value = readRegistryString(runRegistryKey, runValueName)
  return typeof value === 'string' ? value : null
}
function shortcuts() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  return [
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', '简程 FlowTask.lnk'),
    path.join(os.homedir(), 'Desktop', '简程 FlowTask.lnk')
  ]
}
function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}
function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}
function listDirs(parent, prefix) {
  try {
    return fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
      .map((entry) => path.join(parent, entry.name))
  } catch {
    return []
  }
}
function readInstallerState(name) {
  try {
    return fs.readFileSync(path.join(localAppData, 'FlowTaskInstaller', 'state', name), 'utf8')
  } catch {
    return null
  }
}
function snapshotDirectory(directory) {
  if (!fs.existsSync(directory)) return null
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v273-backup-'))
  const copy = path.join(target, 'copy')
  fs.cpSync(directory, copy, { recursive: true })
  return { target, copy, existed: true }
}
function restoreDirectorySnapshot(directory, snapshot) {
  if (!snapshot) {
    fs.rmSync(directory, { recursive: true, force: true })
    return
  }
  fs.rmSync(directory, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(directory), { recursive: true })
  fs.cpSync(snapshot.copy, directory, { recursive: true })
  fs.rmSync(snapshot.target, { recursive: true, force: true })
}
function getProcesses(names) {
  const list = names.map((name) => `'${name}'`).join(',')
  const script = [
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8`,
    `$items = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -in @(${list}) } | ForEach-Object {`,
    `  $p = $null; try { $p = $_.Path } catch {}`,
    `  [pscustomobject]@{ Id = $_.Id; ProcessName = $_.ProcessName; Path = $p; Title = $_.MainWindowTitle; HasWindow = ($_.MainWindowHandle.ToInt64() -ne 0) }`,
    `})`,
    `ConvertTo-Json -InputObject $items -Compress -Depth 3`
  ].join('\n')
  const result = runPowerShell(script)
  try {
    const parsed = JSON.parse((result.stdout ?? '').trim() || '[]')
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

function getProcessesAsync(names) {
  const list = names.map((name) => `'${name}'`).join(',')
  const script = [
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8`,
    `$items = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -in @(${list}) } | ForEach-Object {`,
    `  $p = $null; try { $p = $_.Path } catch {}`,
    `  [pscustomobject]@{ Id = $_.Id; ProcessName = $_.ProcessName; Path = $p; Title = $_.MainWindowTitle; HasWindow = ($_.MainWindowHandle.ToInt64() -ne 0) }`,
    `})`,
    `ConvertTo-Json -InputObject $items -Compress -Depth 3`
  ].join('\n')
  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true }
    )
    let stdout = ''
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      try {
        const parsed = JSON.parse(stdout.trim() || '[]')
        resolve(Array.isArray(parsed) ? parsed : [parsed])
      } catch {
        resolve([])
      }
    }
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.on('error', finish)
    child.on('close', finish)
  })
}

function runInstaller(installerPath, args, label, timeout = 300000) {
  const started = Date.now()
  const result = spawnSync(installerPath, args, {
    windowsHide: true,
    timeout,
    encoding: 'utf8'
  })
  const step = {
    type: 'installer',
    label,
    installerVersion: label,
    args,
    exitCode: result.status,
    signal: result.signal,
    durationMs: Date.now() - started,
    stdout: (result.stdout ?? '').slice(-2000),
    stderr: (result.stderr ?? '').slice(-2000),
    error: result.error ? String(result.error) : null
  }
  report.steps.push(step)
  return { ...result, durationMs: step.durationMs }
}
async function waitForHealth(dataDir, expectedVersion, timeoutMs = 90000) {
  let server = null
  for (let attempt = 0; attempt < Math.ceil(timeoutMs / 200); attempt += 1) {
    const file = path.join(dataDir, 'server.json')
    if (fs.existsSync(file)) {
      server = readJson(file)
      if (server?.port) break
    }
    await sleep(200)
  }
  if (!server?.port) throw new Error('等待已安装应用 server.json 超时')
  let health = null
  let lastError = null
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/health`)
      if (response.ok) {
        health = await response.json()
        if (!expectedVersion || health?.version === expectedVersion) break
        lastError = new Error(`health version=${health?.version}`)
      } else {
        lastError = new Error(`HTTP ${response.status}`)
      }
    } catch (error) {
      lastError = error
    }
    await sleep(250)
  }
  if (!health) throw new Error(`已安装应用健康检查失败：${lastError instanceof Error ? lastError.message : String(lastError)}`)
  const config = readJson(path.join(dataDir, 'config.json'))
  return { server, health, config }
}
async function launchInstalled(exePath, dataDir, userDataDir) {
  fs.rmSync(path.join(dataDir, 'server.json'), { force: true })
  const env = { ...process.env, FLOWTASK_DATA_DIR: dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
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
async function createTask(port, token) {
  const response = await fetch(`http://127.0.0.1:${port}/api/tasks`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-flowtask-client': 'installer-acceptance'
    },
    body: JSON.stringify({ title: 'v2.7.3 覆盖更新数据保留验证', description: 'installer-acceptance' })
  })
  const body = await response.json()
  return { status: response.status, body }
}
function readNewInstallerLog(beforeFiles) {
  const dir = path.join(localAppData, 'FlowTaskInstaller', 'logs')
  let candidates
  try {
    candidates = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith('install-') && name.endsWith('.log') && !beforeFiles.has(name))
      .map((name) => path.join(dir, name))
  } catch {
    return null
  }
  if (candidates.length === 0) return null
  candidates.sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs)
  return candidates[0]
}
function parseLogPhases(logPath) {
  if (!logPath) return []
  const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/)
  const phases = []
  for (const line of lines) {
    const match = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) \[INFO\] (?:Stage [^(]+\(|Inner progress )([a-z_]+)\/([a-z0-9-]+)/.exec(line)
    if (match) {
      const stamp = new Date(match[1].replace(' ', 'T')).getTime()
      phases.push({ at: stamp, phase: match[2], action: match[3] })
    }
  }
  return phases
}
function phaseDurations(phases) {
  const transitions = []
  for (let index = 0; index < phases.length; index += 1) {
    const current = phases[index]
    const next = phases[index + 1]
    transitions.push({
      phase: current.phase,
      action: current.action,
      durationMs: next ? Math.max(0, next.at - current.at) : null
    })
  }
  return transitions
}
function splitUninstallCommand(command) {
  const trimmed = String(command ?? '').trim()
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1)
    if (end > 0) {
      return {
        executable: trimmed.slice(1, end),
        args: trimmed.slice(end + 1).trim().split(/\s+/).filter(Boolean)
      }
    }
  }
  const parts = trimmed.split(/\s+/).filter(Boolean)
  return { executable: parts[0], args: parts.slice(1) }
}
async function waitForProcessExit(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(child.exitCode)
    child.once('exit', (code) => resolve(code))
    child.once('error', () => resolve(null))
  })
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
for (const file of [legacyInstaller, newInstaller]) {
  if (!fs.existsSync(file)) {
    process.stderr.write(`安装包不存在：${file}\n`)
    process.exit(1)
  }
}
report.installers = {
  legacy: { path: legacyInstaller, bytes: fs.statSync(legacyInstaller).size, sha256: sha256File(legacyInstaller), versionInfo: readVersionInfo(legacyInstaller) },
  target: { path: newInstaller, bytes: fs.statSync(newInstaller).size, sha256: sha256File(newInstaller), versionInfo: readVersionInfo(newInstaller) }
}
check(
  JSON.stringify(report.installers.target.versionInfo).includes(`${newVersion}.0`),
  `2.7.3 安装包 PE 版本不是 ${newVersion}.0`
)
check(
  JSON.stringify(report.installers.legacy.versionInfo).includes(`${legacyVersion}.0`),
  `2.7.2 基线安装包 PE 版本不是 ${legacyVersion}.0`
)

// 备份当前用户安装登记、快捷方式、自启动与安装器状态目录。
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v273-env-backup-'))
const backup = {
  registry: {},
  shortcuts: [],
  autostart: readAutostartValue(),
  originalInstallLocation: readInstallLocation(),
  stateDir: snapshotDirectory(path.join(localAppData, 'FlowTaskInstaller', 'state')),
  handoffDir: snapshotDirectory(path.join(localAppData, 'FlowTaskInstaller', 'handoff'))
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
  for (const shortcut of shortcuts()) fs.rmSync(shortcut, { force: true })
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
  restoreDirectorySnapshot(path.join(localAppData, 'FlowTaskInstaller', 'state'), backup.stateDir)
  restoreDirectorySnapshot(path.join(localAppData, 'FlowTaskInstaller', 'handoff'), backup.handoffDir)
  fs.rmSync(path.join(localAppData, 'flowtask-installer-stop.pid'), { force: true })
  const restoredLocation = readInstallLocation()
  if ((restoredLocation ?? null) !== (backup.originalInstallLocation ?? null)) {
    errors.push(`恢复后的安装登记不一致：期望 ${backup.originalInstallLocation ?? '不存在'}，实际 ${restoredLocation ?? '不存在'}`)
  }
  if (readAutostartValue() !== backup.autostart) errors.push('恢复后的自启动值不一致')
  return errors
}

const installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v273-install-'))
const installParent = path.dirname(installDir)
const siblingDirsBefore = new Set(
  fs.readdirSync(installParent).filter((name) => name.startsWith('FlowTaskUpdate'))
)
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v273-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v273-user-'))
const installedExe = path.join(installDir, '简程 FlowTask.exe')
const uninstallerEngine = path.join(installDir, 'Uninstall 简程 FlowTask.exe')
const frontend = path.join(installDir, 'resources', 'FlowTaskUninstall.exe')
const tempUninstallDirs = () =>
  fs
    .readdirSync(tempRoot)
    .filter((name) => name.startsWith('FlowTaskUninstall-') || name.startsWith('FlowTaskUninstallEngine-'))
let appChild = null
let uninstallAttempted = false
const cleanupTargets = [installDir, dataDir, userDataDir, backupDir]
let restoreErrors

try {
  // 1) 用已发布的 2.7.2 安装包建立基线。
  const baseInstall = runInstaller(legacyInstaller, ['/S', '/currentuser', `/D=${installDir}`], 'legacy-baseline-install')
  check(baseInstall.status === 0, `2.7.2 静默基线安装退出码不是 0：${baseInstall.status}`)
  const baseVersion = readVersionInfo(installedExe)
  check(JSON.stringify(baseVersion).includes(legacyVersion), `基线安装版本不是 ${legacyVersion}：${JSON.stringify(baseVersion)}`)
  report.baseline = { installedVersion: baseVersion, location: readInstallLocation() }
  check(
    (readInstallLocation() ?? '').toLowerCase() === path.resolve(installDir).toLowerCase(),
    '基线安装未登记到隔离临时目录'
  )

  // 2) 启动 2.7.2 应用，写入真实任务与设置。
  {
    const launched = await launchInstalled(installedExe, dataDir, userDataDir)
    appChild = launched.child
    check(launched.health?.version === legacyVersion, `2.7.2 /health 版本不是 ${legacyVersion}：${JSON.stringify(launched.health)}`)
    const token = launched.config?.apiToken
    check(typeof token === 'string' && token.length > 0, '2.7.2 隔离数据目录缺少 apiToken')
    const created = await createTask(launched.server.port, token)
    report.task = { status: created.status, id: created.body?.id, title: created.body?.title }
    check(created.status === 201 || created.status === 200, `创建验证任务失败：HTTP ${created.status}`)
    check(typeof created.body?.id === 'string', '创建验证任务未返回任务 ID')
    await stopInstalled(appChild)
    appChild = null
    const configPath = path.join(dataDir, 'config.json')
    const config = readJson(configPath)
    if (config?.preferences) {
      config.preferences.autoCheckUpdates = false
      config.preferences.updateSource = 'gitcode'
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8')
    }
    report.config = {
      path: configPath,
      sha256: fs.existsSync(configPath) ? sha256File(configPath) : null,
      preferences: { autoCheckUpdates: config?.preferences?.autoCheckUpdates, updateSource: config?.preferences?.updateSource }
    }
  }
  fs.writeFileSync(path.join(dataDir, 'retention-marker.txt'), 'keep\n', 'utf8')
  fs.writeFileSync(path.join(userDataDir, 'retention-marker.txt'), 'keep\n', 'utf8')

  // 3) 旧升级路径计时：同一 2.7.2 安装包覆盖安装同目录（会先调用旧卸载器）。
  const legacyUpgrade = runInstaller(legacyInstaller, ['/S', '/currentuser', `/D=${installDir}`], 'legacy-upgrade-baseline')
  check(legacyUpgrade.status === 0, `2.7.2 → 2.7.2 旧升级路径退出码不是 0：${legacyUpgrade.status}`)
  report.timings.legacyUpgradeMs = legacyUpgrade.durationMs
  check(
    JSON.stringify(readVersionInfo(installedExe)).includes(legacyVersion),
    '旧升级路径后版本不是 2.7.2'
  )
  const oldOnlyMarker = path.join(installDir, 'legacy-only-marker.txt')
  fs.writeFileSync(oldOnlyMarker, 'only in legacy install\n', 'utf8')
  const oldInstallFileCount = fs.readdirSync(installDir).length

  // 4) 2.7.3 覆盖更新：不带 /update 与 /expectedversion，由安装外壳自行识别已有安装。
  const logsBefore = new Set(
    (() => {
      try {
        return fs.readdirSync(path.join(localAppData, 'FlowTaskInstaller', 'logs'))
      } catch {
        return []
      }
    })()
  )
  const newUpgrade = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${installDir}`], 'v273-in-place-update')
  report.timings.inPlaceUpdateMs = newUpgrade.durationMs
  check(newUpgrade.status === 0, `2.7.3 覆盖更新退出码不是 0：${newUpgrade.status}；${(newUpgrade.stderr ?? '').slice(-500)}`)
  const updatedVersion = readVersionInfo(installedExe)
  report.updated = { installedVersion: updatedVersion }
  {
    const diagnosticPath = path.join(localAppData, 'FlowTaskInstaller', 'state', 'update-diagnostic.log')
    report.updateDiagnostic = fs.existsSync(diagnosticPath)
      ? fs.readFileSync(diagnosticPath, 'utf8').slice(-4000)
      : null
  }
  check(JSON.stringify(updatedVersion).includes(newVersion), `覆盖更新后程序版本不是 ${newVersion}：${JSON.stringify(updatedVersion)}`)
  check(fs.existsSync(frontend), '覆盖更新后缺少 WPF 卸载前端 resources\\FlowTaskUninstall.exe')
  check(fs.existsSync(uninstallerEngine), '覆盖更新后缺少 NSIS 卸载引擎')
  check(fs.existsSync(path.join(installDir, 'resources', 'update-manifest.txt')), '覆盖更新后缺少 update-manifest.txt')
  check(!fs.existsSync(oldOnlyMarker), '覆盖更新后旧版独有文件仍存在于正式目录')
  report.installFilesAfter = { count: fs.readdirSync(installDir).length, legacyCountBefore: oldInstallFileCount }

  // 5) 登记与备份：旧卸载器若被调用，备份目录中将是 2.7.3 文件而不是原 2.7.2 安装。
  const backupDirs = listDirs(installParent, 'FlowTaskUpdateBackup-')
  const stagingDirs = listDirs(installParent, 'FlowTaskUpdateStaging-')
  report.updateTransaction = {
    backupDirs: backupDirs.map((dir) => ({ path: dir, files: fs.readdirSync(dir).length })),
    stagingDirs: stagingDirs.map((dir) => ({ path: dir, files: fs.readdirSync(dir).length }))
  }
  check(backupDirs.length === 1, `覆盖更新应保留 1 个上一版本备份目录，实际 ${backupDirs.length}`)
  check(stagingDirs.length === 0, `覆盖更新结束后不应残留暂存目录，实际 ${stagingDirs.length}`)
  if (backupDirs.length === 1) {
    const backupExe = path.join(backupDirs[0], '简程 FlowTask.exe')
    const backupVersion = fs.existsSync(backupExe) ? readVersionInfo(backupExe) : { error: 'missing' }
    report.updateTransaction.backupVersion = backupVersion
    check(
      JSON.stringify(backupVersion).includes(legacyVersion) && !JSON.stringify(backupVersion).includes(newVersion),
      `备份目录不是原 2.7.2 安装（可能调用了旧卸载器）：${JSON.stringify(backupVersion)}`
    )
    check(fs.existsSync(path.join(backupDirs[0], 'legacy-only-marker.txt')), '备份目录缺少旧版独有文件，无法证明未调用旧卸载器')
    check(!fs.existsSync(path.join(backupDirs[0], 'resources', 'update-manifest.txt')), '备份目录包含 2.7.3 才有的 update-manifest.txt')
  }
  report.registry = {
    installLocation: readInstallLocation(),
    displayVersion: readRegistryString(uninstallRegistryKey, 'DisplayVersion'),
    uninstallString: readRegistryString(uninstallRegistryKey, 'UninstallString'),
    quietUninstallString: readRegistryString(uninstallRegistryKey, 'QuietUninstallString')
  }
  check(
    (readInstallLocation() ?? '').toLowerCase() === path.resolve(installDir).toLowerCase(),
    '覆盖更新后安装登记位置发生变化'
  )
  check(report.registry.displayVersion === newVersion, `卸载登记显示版本不是 ${newVersion}：${report.registry.displayVersion}`)
  check(
    typeof report.registry.uninstallString === 'string' &&
      report.registry.uninstallString.toLowerCase().includes('resources\\flowtaskuninstall.exe'),
    `Windows 卸载入口未指向 WPF 前端：${report.registry.uninstallString}`
  )
  check(
    typeof report.registry.quietUninstallString === 'string' && / \/S\b/i.test(report.registry.quietUninstallString),
    `静默卸载入口缺少 /S：${report.registry.quietUninstallString}`
  )
  check(fs.existsSync(path.join(installDir, 'Uninstall 简程 FlowTask.exe')), '覆盖更新后缺少 NSIS 卸载引擎')
  check(fs.existsSync(oldOnlyMarker) === false, '旧版独有文件未从正式目录移除')

  // 6) 首次启动前仍保留备份与待清理标记；启动后立即清理且不丢数据。
  const pendingBefore = readInstallerState('update.pending')
  report.updateTransaction.pendingBeforeLaunch = pendingBefore !== null
  check(pendingBefore !== null && pendingBefore.includes(newVersion), '首次启动前缺少包含 2.7.3 的 update.pending 标记')
  check(readInstallerState('update.active') === null, '覆盖更新成功后仍残留 update.active 标记')
  {
    const launched = await launchInstalled(installedExe, dataDir, userDataDir)
    appChild = launched.child
    report.firstLaunch = { health: launched.health, serverVersion: launched.health?.version }
    check(launched.health?.version === newVersion, `首次启动 /health 版本不是 ${newVersion}：${JSON.stringify(launched.health)}`)
    const token = launched.config?.apiToken
    const taskId = report.task?.id
    if (token && taskId) {
      const response = await fetch(`http://127.0.0.1:${launched.server.port}/api/tasks/${taskId}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const body = await response.json()
      const title = body?.task?.title ?? body?.title
      report.firstLaunch.task = { status: response.status, title }
      check(response.status === 200, `更新后读取任务失败：HTTP ${response.status}`)
      check(title === 'v2.7.3 覆盖更新数据保留验证', `更新后任务数据不一致：${title}`)
    } else {
      check(false, '更新后缺少 apiToken 或任务 ID，无法验证任务保留')
    }
    const configAfter = readJson(path.join(dataDir, 'config.json'))
    report.firstLaunch.config = {
      preferences: { autoCheckUpdates: configAfter?.preferences?.autoCheckUpdates, updateSource: configAfter?.preferences?.updateSource },
      sha256: sha256File(path.join(dataDir, 'config.json'))
    }
    check(
      configAfter?.preferences?.autoCheckUpdates === false && configAfter?.preferences?.updateSource === 'gitcode',
      `更新后设置未保留：${JSON.stringify(report.firstLaunch.config.preferences)}`
    )
    check(fs.existsSync(path.join(dataDir, 'retention-marker.txt')), '更新后数据目录保留标记丢失')
    check(fs.existsSync(path.join(userDataDir, 'retention-marker.txt')), '更新后用户数据目录保留标记丢失')
    check(fs.existsSync(path.join(dataDir, 'flowtask-v2.db')), '更新后数据库文件丢失')
    await stopInstalled(appChild)
    appChild = null

    const backupGone = listDirs(installParent, 'FlowTaskUpdateBackup-').length === 0
    check(backupGone, '新版本首次启动后未清理上一版本备份')
    check(readInstallerState('update.pending') === null, '新版本首次启动后未清理 update.pending 标记')
    report.firstLaunch.backupCleaned = backupGone
    report.firstLaunch.pendingCleared = readInstallerState('update.pending') === null
    report.firstLaunch.taskRetained = fs.existsSync(path.join(dataDir, 'flowtask-v2.db'))
  }

  // 7) 解析新安装器日志中的阶段耗时。
  {
    const logPath = readNewInstallerLog(logsBefore)
    const phases = parseLogPhases(logPath)
    report.timings.updateLog = { path: logPath, phases: phaseDurations(phases) }
    const phaseIds = new Set(phases.map((item) => item.phase))
    check(phaseIds.has('verify'), '更新日志缺少校验阶段')
    check(phaseIds.has('stage'), '更新日志缺少暂存阶段')
    check(phaseIds.has('switch'), '更新日志缺少切换阶段')
    check(phaseIds.has('register'), '更新日志缺少登记阶段')
    report.timings.speedupRatio =
      report.timings.inPlaceUpdateMs > 0
        ? Number((report.timings.legacyUpgradeMs / report.timings.inPlaceUpdateMs).toFixed(2))
        : null
    check(
      report.timings.inPlaceUpdateMs <= report.timings.legacyUpgradeMs,
      `覆盖更新耗时(${report.timings.inPlaceUpdateMs}ms)未低于旧路径(${report.timings.legacyUpgradeMs}ms)`
    )
  }

  // 8) 交互卸载取消：前端从临时目录运行、取消不改动文件、退出后临时副本自清理。
  if (!fs.existsSync(frontend)) {
    check(false, '覆盖更新后缺少 WPF 卸载前端，跳过交互取消验证')
  } else {
    const before = new Set(tempUninstallDirs())
    const started = spawn(frontend, ['/currentuser'], { stdio: 'ignore', windowsHide: false })
    started.on('error', () => undefined)
    let windowInfo = null
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await sleep(250)
      const candidates = getProcesses(['FlowTaskUninstall'])
      windowInfo = candidates.find((item) => item.HasWindow && item.Title && item.Title.includes('卸载')) ?? null
      if (windowInfo) break
    }
    report.interactiveUninstall = { window: windowInfo }
    check(windowInfo !== null, '交互卸载窗口未出现')
    if (windowInfo) {
      const expectedTemp = path.resolve(tempRoot).toLowerCase()
      check(
        typeof windowInfo.Path === 'string' &&
          path.resolve(windowInfo.Path).toLowerCase().startsWith(expectedTemp) &&
          path.resolve(windowInfo.Path).toLowerCase().includes('flowtaskuninstall-'),
        `卸载前端未从临时目录运行：${windowInfo.Path}`
      )
      const close = runPowerShell(`(Get-Process -Id ${Number(windowInfo.Id)} -ErrorAction SilentlyContinue).CloseMainWindow() | Out-Null`)
      check(close.status === 0, '无法向卸载确认窗口发送关闭请求')
      await Promise.race([waitForProcessExit(started), sleep(10000)])
      await sleep(3500)
      check(fs.existsSync(installedExe), '取消卸载后程序文件被移除')
      check(fs.existsSync(frontend), '取消卸载后卸载前端被移除')
      check(regQuery(uninstallRegistryKey).ok, '取消卸载后卸载登记被删除')
      const after = tempUninstallDirs().filter((name) => !before.has(name))
      report.interactiveUninstall.remainingTempDirs = after
      check(after.length === 0, `取消卸载退出后临时副本未自行清理：${after.join(', ')}`)
    }
    if (started.exitCode === null) {
      try {
        spawnSync('taskkill', ['/PID', String(started.pid), '/T', '/F'], { windowsHide: true })
      } catch {
        // Process already exited.
      }
    }
  }

  // 9) 通过 Windows 注册的静默卸载入口执行卸载，验证无窗口与清理核验。
  if (!fs.existsSync(frontend)) {
    check(false, '缺少 WPF 卸载前端，无法执行注册的静默卸载入口')
  } else {
    uninstallAttempted = true
    const quiet = readRegistryString(uninstallRegistryKey, 'QuietUninstallString')
    const command = splitUninstallCommand(quiet)
    report.uninstall = { quietCommand: quiet, executable: command.executable, args: command.args }
    check(
      path.resolve(command.executable ?? '').toLowerCase() === path.resolve(frontend).toLowerCase(),
      `静默卸载入口未指向已安装 WPF 前端：${command.executable}`
    )
    const before = new Set(tempUninstallDirs())
    const startedAt = Date.now()
    const child = spawn(command.executable, command.args, { windowsHide: true, stdio: 'ignore' })
    child.on('error', () => undefined)
    let observedWindow = false
    let observedTempProcess = false
    let observedTempDirectory = false
    let monitorStopped = false
    const windowMonitor = (async () => {
      while (!monitorStopped) {
        await sleep(800)
        if (monitorStopped) break
        const processes = await getProcessesAsync([
          'FlowTaskUninstall',
          'FlowTaskUninstall.host',
          'FlowTaskUninstallerEngine'
        ])
        if (processes.some((item) => item.HasWindow)) observedWindow = true
      }
    })()
    const exitPromise = waitForProcessExit(child)
    let finished = false
    void exitPromise.then(() => {
      finished = true
    })
    while (!finished && Date.now() - startedAt < 300000) {
      await sleep(100)
      // The temp frontend directory is created before the child starts and
      // removed after it exits, so polling the filesystem observes the
      // temp-copy behaviour deterministically even on a fast machine.
      if (tempUninstallDirs().some((name) => !before.has(name))) {
        observedTempDirectory = true
      }
    }
    monitorStopped = true
    await windowMonitor
    const code = await exitPromise
    const durationMs = Date.now() - startedAt
    report.uninstall.exitCode = code
    report.uninstall.durationMs = durationMs
    report.uninstall.observedWindow = observedWindow
    report.uninstall.observedTempDirectory = observedTempDirectory
    report.uninstall.observedTempProcess = observedTempProcess || observedTempDirectory
    report.timings.silentUninstallMs = durationMs
    check(code === 0, `静默卸载退出码不是 0：${code}`)
    check(!observedWindow, '静默卸载期间观察到了卸载窗口')
    check(
      !fs.existsSync(installedExe) && !fs.existsSync(frontend) && !fs.existsSync(uninstallerEngine),
      '静默卸载后仍有程序文件残留'
    )
    check(!fs.existsSync(installDir), '静默卸载后安装目录仍然存在')
    check(!regQuery(installRegistryKey).ok, '静默卸载后安装登记仍然存在')
    check(!regQuery(uninstallRegistryKey).ok, '静默卸载后卸载登记仍然存在')
    for (const shortcut of shortcuts()) {
      check(!fs.existsSync(shortcut), `静默卸载后快捷方式仍然存在：${shortcut}`)
    }
    check(fs.existsSync(path.join(dataDir, 'flowtask-v2.db')), '卸载后隔离数据目录数据库被删除')
    check(fs.existsSync(path.join(dataDir, 'retention-marker.txt')), '卸载后数据目录保留标记被删除')
    check(fs.existsSync(path.join(userDataDir, 'retention-marker.txt')), '卸载后用户数据目录保留标记被删除')
    check(readInstallerState('uninstall.active') === null, '卸载成功后仍残留 uninstall.active 标记')
    await sleep(3000)
    const after = tempUninstallDirs().filter((name) => !before.has(name))
    report.uninstall.remainingTempDirs = after
    check(after.length === 0, `静默卸载退出后临时副本未清理：${after.join(', ')}`)
    check(observedTempDirectory, '静默卸载期间未观察到临时卸载前端目录（无法证明临时目录运行）')
    report.afterUninstall = {
      installDirExists: fs.existsSync(installDir),
      dataDirExists: fs.existsSync(dataDir),
      userDataDirExists: fs.existsSync(userDataDir)
    }
  }
} catch (error) {
  failures.push(`验收脚本异常：${error instanceof Error ? error.stack || error.message : String(error)}`)
} finally {
  try {
    if (appChild) await stopInstalled(appChild)
    if (!uninstallAttempted && fs.existsSync(frontend) && fs.existsSync(installedExe)) {
      const quiet = readRegistryString(uninstallRegistryKey, 'QuietUninstallString')
      if (typeof quiet === 'string') {
        const command = splitUninstallCommand(quiet)
        spawnSync(command.executable, command.args, { windowsHide: true, timeout: 300000 })
      }
    }
    await sleep(1500)
    restoreErrors = restoreEnvironment()
    if (restoreErrors.length > 0) {
      failures.push(...restoreErrors)
      report.restoreErrors = restoreErrors
    } else {
      report.environmentRestored = true
    }
    for (const target of cleanupTargets) {
      try {
        fs.rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
      } catch (error) {
        report.cleanupWarnings = report.cleanupWarnings ?? []
        report.cleanupWarnings.push(`清理临时项失败：${target}：${error.message}`)
      }
    }
    try {
      for (const name of fs.readdirSync(installParent)) {
        if (name.startsWith('FlowTaskUpdate') && !siblingDirsBefore.has(name)) {
          fs.rmSync(path.join(installParent, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
        }
      }
    } catch (error) {
      report.cleanupWarnings = report.cleanupWarnings ?? []
      report.cleanupWarnings.push(`清理临时更新目录失败：${error instanceof Error ? error.message : String(error)}`)
    }
    if (restoreErrors && restoreErrors.length === 0) fs.rmSync(backupDir, { recursive: true, force: true })
  } catch (error) {
    report.cleanupWarnings = report.cleanupWarnings ?? []
    report.cleanupWarnings.push(`收尾处理失败：${error instanceof Error ? error.message : String(error)}`)
  }
  report.finishedAt = new Date().toISOString()
  report.passed = failures.length === 0
  fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stdout.write(`${report.passed ? 'PASS' : 'FAIL'} installer acceptance report: ${path.join(outDir, 'report.json')}\n`)
  if (!report.passed) {
    for (const failure of failures) process.stderr.write(`- ${failure}\n`)
  }
  process.exitCode = report.passed ? 0 : 1
}
