// FlowTask v2.7.5 real Windows acceptance (current-user scenarios):
//   1) Cross-volume silent uninstall (install on D:, TEMP on C:) with data retention;
//   2) Embedded-engine priority (installed engine removed, frontend still uninstalls);
//   3) Direct NSIS engine run: interactive delegates to WPF UI, silent self-migrates;
//   4) Reproduce the original 2.7.3 half-uninstalled state by running the old root
//      engine directly, then repair with the 2.7.5 installer and verify data retention;
//   5) Repair a missing directory / missing version / missing uninstall registration;
//   6) File-in-use rollback keeps the old installation intact and clears markers.
// The script backs up and restores HKCU/HKLM FlowTask registration, shortcuts,
// autostart values and installer state around all scenarios.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'

const root = process.cwd()
const productGuid = '576c0242-9317-5526-9f5b-5725b75ef81a'
const hkcuInstallKey = `HKCU\\Software\\${productGuid}`
const hkcuUninstallKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const hklmInstallKey = `HKLM\\Software\\${productGuid}`
const hklmUninstallKey = `HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const runKey = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const runValue = 'com.flowtask.desktop'
const legacyVersion = '2.7.3'
const newVersion = '2.7.5'
const legacyInstaller = path.resolve(
  process.argv[2] || path.join(root, 'apps', 'desktop', 'release', `FlowTask-${legacyVersion}-x64.exe`)
)
const newInstaller = path.resolve(
  process.argv[3] || path.join(root, 'apps', 'desktop', 'release', `FlowTask-${newVersion}-x64.exe`)
)
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const tempRoot = os.tmpdir()
const acceptanceRoot = process.env.FLOWTASK_ACCEPTANCE_ROOT || 'D:\\'
if (!fs.existsSync(acceptanceRoot)) throw new Error(`验收根目录不存在：${acceptanceRoot}`)
const workRoot = fs.mkdtempSync(path.join(acceptanceRoot, 'flowtask-v275-'))
const outDir = path.join(root, '.dsh', 'evidence', 'v2.7.5', 'installer-acceptance')
const report = {
  startedAt: new Date().toISOString(),
  versions: { legacy: legacyVersion, target: newVersion },
  installers: {},
  environment: {},
  scenarios: {},
  steps: [],
  timings: {},
  failures: []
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
function registryPath(key) {
  return key.replace(/^HKCU\\/i, 'HKCU:\\').replace(/^HKLM\\/i, 'HKLM:\\')
}
function readRegistryString(key, valueName) {
  const script = [
    `$value = Get-ItemPropertyValue -LiteralPath ${psQuote(registryPath(key))} -Name ${psQuote(valueName)} -ErrorAction SilentlyContinue`,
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
  const script = `$value = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psQuote(encoded)})); New-ItemProperty -LiteralPath ${psQuote(registryPath(key))} -Name ${psQuote(valueName)} -Value $value -PropertyType String -Force | Out-Null`
  return runPowerShell(script)
}
function regQuery(key, valueName) {
  const args = ['query', key]
  if (valueName) args.push('/v', valueName)
  return run('reg', args).status === 0
}
function deleteKey(key) {
  run('reg', ['delete', key, '/f'])
}
function readVersionInfo(filePath) {
  if (!fs.existsSync(filePath)) return { error: 'missing', path: filePath }
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Item -LiteralPath ${psQuote(filePath)}).VersionInfo | Select-Object FileVersion,ProductVersion,ProductName | ConvertTo-Json -Compress`
  const result = runPowerShell(script)
  try {
    return JSON.parse((result.stdout ?? '').trim())
  } catch {
    return { error: result.stdout || result.stderr || `exit ${result.status}` }
  }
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
function tempUninstallDirs() {
  try {
    return fs
      .readdirSync(tempRoot)
      .filter((name) => name.startsWith('FlowTaskUninstall-') || name.startsWith('FlowTaskUninstallEngine-'))
  } catch {
    return []
  }
}
function listShortcuts() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const programData = process.env.ProgramData || 'C:\\ProgramData'
  const publicDesktop = path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop')
  return [
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', '简程 FlowTask.lnk'),
    path.join(os.homedir(), 'Desktop', '简程 FlowTask.lnk'),
    path.join(publicDesktop, '简程 FlowTask.lnk'),
    path.join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', '简程 FlowTask.lnk')
  ]
}
function snapshotDirectory(directory) {
  if (!fs.existsSync(directory)) return null
  const target = fs.mkdtempSync(path.join(tempRoot, 'flowtask-v275-env-'))
  const copy = path.join(target, 'copy')
  fs.cpSync(directory, copy, { recursive: true })
  return { target, copy }
}
function restoreDirectorySnapshot(directory, snapshot) {
  fs.rmSync(directory, { recursive: true, force: true })
  if (!snapshot) return
  fs.mkdirSync(path.dirname(directory), { recursive: true })
  fs.cpSync(snapshot.copy, directory, { recursive: true })
  fs.rmSync(snapshot.target, { recursive: true, force: true })
}
function readInstallerState(name) {
  try {
    return fs.readFileSync(path.join(localAppData, 'FlowTaskInstaller', 'state', name), 'utf8')
  } catch {
    return null
  }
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
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true
    })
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
function runInstaller(installerPath, args, label) {
  const started = Date.now()
  const result = spawnSync(installerPath, args, {
    windowsHide: true,
    timeout: 300000,
    encoding: 'utf8'
  })
  const step = {
    type: 'installer',
    label,
    args,
    exitCode: result.status,
    durationMs: Date.now() - started,
    stderr: (result.stderr ?? '').slice(-1200)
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
  for (let attempt = 0; attempt < 100; attempt += 1) {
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
  if (!health) throw new Error(`健康检查失败：${lastError instanceof Error ? lastError.message : String(lastError)}`)
  const config = readJson(path.join(dataDir, 'config.json'))
  return { server, health, config }
}
async function launchInstalled(exePath, dataDir, userDataDir) {
  if (!fs.existsSync(exePath)) {
    throw new Error(`已安装程序不存在：${exePath}`)
  }
  fs.rmSync(path.join(dataDir, 'server.json'), { force: true })
  const env = { ...process.env, FLOWTASK_DATA_DIR: dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(exePath, [`--user-data-dir=${userDataDir}`], {
    cwd: path.dirname(exePath),
    env,
    stdio: 'ignore',
    windowsHide: true
  })
  child.on('error', () => undefined)
  const ready = await waitForHealth(dataDir)
  return { child, ...ready }
}
async function stopInstalled(child) {
  if (!child?.pid) return
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  await sleep(1800)
}
async function createTask(port, token, title) {
  const response = await fetch(`http://127.0.0.1:${port}/api/tasks`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-flowtask-client': 'installer-acceptance-v275'
    },
    body: JSON.stringify({ title, description: 'installer-acceptance-v275' })
  })
  const body = await response.json()
  return { status: response.status, body }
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
function waitForProcessExit(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(child.exitCode)
    child.once('exit', (code) => resolve(code))
    child.once('error', () => resolve(null))
  })
}
async function runMonitored(command, args, installParent) {
  const beforeTemp = new Set(tempUninstallDirs())
  const beforeSibling = new Set(
    fs.existsSync(installParent) ? fs.readdirSync(installParent).filter((name) => name.startsWith('FlowTaskUninstall-')) : []
  )
  const startedAt = Date.now()
  const child = spawn(command, args, { windowsHide: true, stdio: 'ignore' })
  child.on('error', () => undefined)
  let observedWindow = false
  let observedTempDirectory = false
  let observedSiblingDirectory = false
  let monitorStopped = false
  const windowMonitor = (async () => {
    while (!monitorStopped) {
      await sleep(700)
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
    if (tempUninstallDirs().some((name) => !beforeTemp.has(name))) observedTempDirectory = true
    try {
      if (
        fs
          .readdirSync(installParent)
          .some((name) => name.startsWith('FlowTaskUninstall-') && !beforeSibling.has(name))
      ) {
        observedSiblingDirectory = true
      }
    } catch {
      // Parent directory may disappear only if the install directory was the root.
    }
  }
  monitorStopped = true
  await windowMonitor
  const exitCode = await exitPromise
  const durationMs = Date.now() - startedAt
  await sleep(3000)
  const remainingTempDirs = tempUninstallDirs().filter((name) => !beforeTemp.has(name))
  const remainingSiblingDirs = listDirs(installParent, 'FlowTaskUninstall-')
    .map((item) => path.basename(item))
    .filter((name) => !beforeSibling.has(name))
  return {
    exitCode,
    durationMs,
    observedWindow,
    observedTempDirectory,
    observedSiblingDirectory,
    remainingTempDirs,
    remainingSiblingDirs
  }
}
function clearEnvironment() {
  for (const key of [hkcuInstallKey, hkcuUninstallKey, hklmInstallKey, hklmUninstallKey]) deleteKey(key)
  for (const shortcut of listShortcuts()) fs.rmSync(shortcut, { force: true })
  for (const hive of ['HKCU', 'HKLM']) run('reg', ['delete', `${hive}\\${runKey}`, '/v', runValue, '/f'])
  fs.rmSync(path.join(localAppData, 'FlowTaskInstaller', 'state'), { recursive: true, force: true })
  fs.rmSync(path.join(localAppData, 'FlowTaskInstaller', 'handoff'), { recursive: true, force: true })
  fs.rmSync(path.join(localAppData, 'flowtask-installer-stop.pid'), { force: true })
}
function createScenario(label) {
  clearEnvironment()
  const installDir = path.join(workRoot, `${label}-install-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`)
  const installParent = path.dirname(installDir)
  const dataDir = fs.mkdtempSync(path.join(tempRoot, `flowtask-v275-${label}-data-`))
  const userDataDir = fs.mkdtempSync(path.join(tempRoot, `flowtask-v275-${label}-user-`))
  const siblingBefore = new Set(
    fs.readdirSync(installParent).filter((name) => name.startsWith('FlowTaskUninstall-'))
  )
  return {
    label,
    installDir,
    installParent,
    dataDir,
    userDataDir,
    installedExe: path.join(installDir, '简程 FlowTask.exe'),
    frontend: path.join(installDir, 'resources', 'FlowTaskUninstall.exe'),
    engine: path.join(installDir, 'resources', 'FlowTaskUninstallEngine.exe'),
    legacyEngine: path.join(installDir, 'Uninstall 简程 FlowTask.exe'),
    siblingBefore,
    dataMarker: path.join(dataDir, 'retention-marker.txt'),
    userMarker: path.join(userDataDir, 'retention-marker.txt')
  }
}
function cleanupScenario(scenario) {
  for (const target of [scenario.installDir, scenario.dataDir, scenario.userDataDir]) {
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
    } catch {
      // Best-effort cleanup of isolated temp folders.
    }
  }
  try {
    for (const name of fs.readdirSync(scenario.installParent)) {
      if (
        (name.startsWith('FlowTaskUpdate') || name.startsWith('FlowTaskUninstall-')) &&
        !scenario.siblingBefore.has(name)
      ) {
        fs.rmSync(path.join(scenario.installParent, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
      }
    }
  } catch {
    // Parent directory is shared with other temp folders.
  }
}
async function verifyHealthyLaunch(scenario, expectedVersion, expectedTaskTitle, expectedConfig) {
  const launched = await launchInstalled(scenario.installedExe, scenario.dataDir, scenario.userDataDir)
  try {
    check(
      launched.health?.version === expectedVersion,
      `${scenario.label}: /health 版本应为 ${expectedVersion}，实际 ${JSON.stringify(launched.health)}`
    )
    if (expectedTaskTitle) {
      const token = launched.config?.apiToken
      const response = await fetch(`http://127.0.0.1:${launched.server.port}/api/tasks`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const body = await response.json()
      const tasks = Array.isArray(body?.tasks)
        ? body.tasks
        : Array.isArray(body?.items)
          ? body.items
          : Array.isArray(body)
            ? body
            : []
      check(
        tasks.some((task) => task.title === expectedTaskTitle),
        `${scenario.label}: 修复后任务数据未保留：${expectedTaskTitle}`
      )
    }
    if (expectedConfig) {
      const config = readJson(path.join(scenario.dataDir, 'config.json'))
      check(
        config?.preferences?.autoCheckUpdates === false && config?.preferences?.updateSource === 'gitcode',
        `${scenario.label}: 修复后设置未保留：${JSON.stringify(config?.preferences)}`
      )
    }
    check(fs.existsSync(scenario.dataMarker), `${scenario.label}: 数据目录保留标记丢失`)
    check(fs.existsSync(scenario.userMarker), `${scenario.label}: 用户数据目录保留标记丢失`)
  } finally {
    await stopInstalled(launched.child)
  }
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
for (const file of [legacyInstaller, newInstaller]) {
  if (!fs.existsSync(file)) {
    process.stderr.write(`安装包不存在：${file}\n`)
    process.exit(1)
  }
}
report.environment = {
  workRoot,
  tempRoot,
  crossVolume: path.parse(workRoot).root.toLowerCase() !== path.parse(tempRoot).root.toLowerCase(),
  isAdmin: runPowerShell(
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'
  ).stdout.trim()
}
report.installers = {
  legacy: { path: legacyInstaller, bytes: fs.statSync(legacyInstaller).size, sha256: sha256File(legacyInstaller), versionInfo: readVersionInfo(legacyInstaller) },
  target: { path: newInstaller, bytes: fs.statSync(newInstaller).size, sha256: sha256File(newInstaller), versionInfo: readVersionInfo(newInstaller) }
}
check(report.environment.crossVolume, '验收安装目录与 TEMP 不在不同卷，无法验证跨盘静默卸载')
check(
  JSON.stringify(report.installers.target.versionInfo).includes(`${newVersion}.0`),
  `2.7.5 安装包 PE 版本不是 ${newVersion}.0`
)
check(
  JSON.stringify(report.installers.legacy.versionInfo).includes(`${legacyVersion}.0`),
  `2.7.3 基线安装包 PE 版本不是 ${legacyVersion}.0`
)

// Environment backup.
const backupDir = fs.mkdtempSync(path.join(tempRoot, 'flowtask-v275-env-'))
const backup = {
  registry: {},
  shortcuts: [],
  run: {
    hkcu: readRegistryString(`HKCU\\${runKey}`, runValue),
    hklm: readRegistryString(`HKLM\\${runKey}`, runValue)
  },
  stateDir: snapshotDirectory(path.join(localAppData, 'FlowTaskInstaller', 'state')),
  handoffDir: snapshotDirectory(path.join(localAppData, 'FlowTaskInstaller', 'handoff')),
  originalHkcuLocation: readRegistryString(hkcuInstallKey, 'InstallLocation'),
  originalHklmLocation: readRegistryString(hklmInstallKey, 'InstallLocation')
}
for (const [name, key] of [
  ['hkcu-install', hkcuInstallKey],
  ['hkcu-uninstall', hkcuUninstallKey],
  ['hklm-install', hklmInstallKey],
  ['hklm-uninstall', hklmUninstallKey]
]) {
  if (regQuery(key)) {
    const file = path.join(backupDir, `${name}.reg`)
    if (run('reg', ['export', key, file, '/y']).status === 0) backup.registry[name] = file
  }
}
for (const shortcut of listShortcuts()) {
  if (fs.existsSync(shortcut)) {
    const copy = path.join(backupDir, `shortcut-${backup.shortcuts.length}.lnk`)
    fs.copyFileSync(shortcut, copy)
    backup.shortcuts.push({ original: shortcut, copy })
  }
}
function restoreEnvironment() {
  const errors = []
  const keys = {
    'hkcu-install': hkcuInstallKey,
    'hkcu-uninstall': hkcuUninstallKey,
    'hklm-install': hklmInstallKey,
    'hklm-uninstall': hklmUninstallKey
  }
  for (const [name, key] of Object.entries(keys)) {
    deleteKey(key)
    if (backup.registry[name]) {
      const imported = run('reg', ['import', backup.registry[name]])
      if (imported.status !== 0) errors.push(`恢复 ${name} 注册表失败：${imported.stderr || imported.stdout}`)
    }
  }
  for (const shortcut of listShortcuts()) fs.rmSync(shortcut, { force: true })
  for (const item of backup.shortcuts) {
    try {
      fs.mkdirSync(path.dirname(item.original), { recursive: true })
      fs.copyFileSync(item.copy, item.original)
    } catch (error) {
      errors.push(`恢复快捷方式失败：${item.original}：${error.message}`)
    }
  }
  for (const [hive, value] of [
    ['HKCU', backup.run.hkcu],
    ['HKLM', backup.run.hklm]
  ]) {
    if (value !== null && value !== undefined) writeRegistryString(`${hive}\\${runKey}`, runValue, value)
    else run('reg', ['delete', `${hive}\\${runKey}`, '/v', runValue, '/f'])
  }
  restoreDirectorySnapshot(path.join(localAppData, 'FlowTaskInstaller', 'state'), backup.stateDir)
  restoreDirectorySnapshot(path.join(localAppData, 'FlowTaskInstaller', 'handoff'), backup.handoffDir)
  fs.rmSync(path.join(localAppData, 'flowtask-installer-stop.pid'), { force: true })
  const restoredHkcu = readRegistryString(hkcuInstallKey, 'InstallLocation')
  const restoredHklm = readRegistryString(hklmInstallKey, 'InstallLocation')
  if ((restoredHkcu ?? null) !== (backup.originalHkcuLocation ?? null)) {
    errors.push(`恢复后的 HKCU 安装登记不一致：期望 ${backup.originalHkcuLocation ?? '不存在'}，实际 ${restoredHkcu ?? '不存在'}`)
  }
  if ((restoredHklm ?? null) !== (backup.originalHklmLocation ?? null)) {
    errors.push(`恢复后的 HKLM 安装登记不一致：期望 ${backup.originalHklmLocation ?? '不存在'}，实际 ${restoredHklm ?? '不存在'}`)
  }
  return errors
}

let currentScenario = null
let holder = null
let holderReadyPath = null

try {
  // Scenario 1: cross-volume silent uninstall with data retention.
  {
    const s = createScenario('cross-volume')
    currentScenario = s
    const result = {}
    try {
      const install = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v275-cross-volume-install')
      check(install.status === 0, `跨盘静默卸载场景安装退出码不是 0：${install.status}`)
      result.installedVersion = readVersionInfo(s.installedExe)
      check(JSON.stringify(result.installedVersion).includes(newVersion), `跨盘场景安装版本不是 ${newVersion}`)
      check(fs.existsSync(s.engine), '2.7.5 安装后缺少 resources\\FlowTaskUninstallEngine.exe')
      check(!fs.existsSync(s.legacyEngine), '2.7.5 安装后仍安装根目录旧卸载引擎')
      check(fs.existsSync(s.frontend), '2.7.5 安装后缺少 resources\\FlowTaskUninstall.exe')
      const reg = {
        location: readRegistryString(hkcuInstallKey, 'InstallLocation'),
        version: readRegistryString(hkcuUninstallKey, 'DisplayVersion'),
        uninstall: readRegistryString(hkcuUninstallKey, 'UninstallString'),
        quiet: readRegistryString(hkcuUninstallKey, 'QuietUninstallString')
      }
      result.registry = reg
      check((reg.location ?? '').toLowerCase() === path.resolve(s.installDir).toLowerCase(), '跨盘场景安装登记位置不一致')
      check(reg.version === newVersion, `跨盘场景卸载登记版本不是 ${newVersion}：${reg.version}`)
      check(typeof reg.uninstall === 'string' && reg.uninstall.toLowerCase().includes('resources\\flowtaskuninstall.exe'), '跨盘场景 UninstallString 未指向 WPF 前端')
      check(typeof reg.quiet === 'string' && reg.quiet.toLowerCase().includes('resources\\flowtaskuninstall.exe') && /\/S\b/i.test(reg.quiet), '跨盘场景 QuietUninstallString 不符合预期')
      fs.writeFileSync(s.dataMarker, 'keep\n', 'utf8')
      fs.writeFileSync(s.userMarker, 'keep\n', 'utf8')
      const taskTitle = 'v2.7.5 跨盘静默卸载数据保留验证'
      const launched = await launchInstalled(s.installedExe, s.dataDir, s.userDataDir)
      try {
        check(launched.health?.version === newVersion, `跨盘场景 /health 版本不是 ${newVersion}`)
        const created = await createTask(launched.server.port, launched.config?.apiToken, taskTitle)
        check(created.status === 201 || created.status === 200, `跨盘场景创建任务失败：HTTP ${created.status}`)
        const configPath = path.join(s.dataDir, 'config.json')
        const config = readJson(configPath)
        if (config?.preferences) {
          config.preferences.autoCheckUpdates = false
          config.preferences.updateSource = 'gitcode'
          fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8')
        }
      } finally {
        await stopInstalled(launched.child)
      }
      const quiet = readRegistryString(hkcuUninstallKey, 'QuietUninstallString')
      const command = splitUninstallCommand(quiet)
      check(path.resolve(command.executable ?? '').toLowerCase() === path.resolve(s.frontend).toLowerCase(), '跨盘场景注册的静默卸载入口未指向已安装前端')
      const uninstall = await runMonitored(command.executable, command.args, s.installParent)
      result.uninstall = uninstall
      check(uninstall.exitCode === 0, `跨盘静默卸载退出码不是 0：${uninstall.exitCode}`)
      check(!uninstall.observedWindow, '跨盘静默卸载期间观察到了窗口')
      check(uninstall.observedSiblingDirectory, '跨盘静默卸载未观察到安装目录父级私有迁移目录')
      check(uninstall.remainingTempDirs.length === 0, `跨盘静默卸载后残留 TEMP 目录：${uninstall.remainingTempDirs.join(', ')}`)
      check(uninstall.remainingSiblingDirs.length === 0, `跨盘静默卸载后残留父级迁移目录：${uninstall.remainingSiblingDirs.join(', ')}`)
      check(!fs.existsSync(s.installDir), '跨盘静默卸载后安装目录仍然存在')
      check(!regQuery(hkcuInstallKey) && !regQuery(hkcuUninstallKey), '跨盘静默卸载后登记仍然存在')
      check(readInstallerState('uninstall.active') === null, '跨盘静默卸载后仍残留 uninstall.active')
      for (const shortcut of listShortcuts().slice(0, 2)) {
        check(!fs.existsSync(shortcut), `跨盘静默卸载后当前用户快捷方式仍然存在：${shortcut}`)
      }
      check(fs.existsSync(path.join(s.dataDir, 'flowtask-v2.db')), '跨盘静默卸载后数据库被删除')
      check(fs.existsSync(s.dataMarker) && fs.existsSync(s.userMarker), '跨盘静默卸载后保留标记被删除')
      const configAfter = readJson(path.join(s.dataDir, 'config.json'))
      check(configAfter?.preferences?.autoCheckUpdates === false && configAfter?.preferences?.updateSource === 'gitcode', '跨盘静默卸载后设置未保留')
      result.dataRetained = fs.existsSync(path.join(s.dataDir, 'flowtask-v2.db')) && fs.existsSync(s.dataMarker)
      report.timings.crossVolumeSilentUninstallMs = uninstall.durationMs
    } finally {
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.crossVolumeSilentUninstall = result
  }

  // Scenario 2: embedded engine priority.
  {
    const s = createScenario('embedded-engine')
    currentScenario = s
    const result = {}
    try {
      const install = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v275-embedded-engine-install')
      check(install.status === 0, `内嵌引擎场景安装退出码不是 0：${install.status}`)
      check(fs.existsSync(s.engine), '内嵌引擎场景安装后缺少安装目录 NSIS 引擎')
      const removedEngine = path.join(workRoot, `removed-engine-${Date.now()}.exe`)
      fs.renameSync(s.engine, removedEngine)
      check(!fs.existsSync(s.engine), '无法移除安装目录引擎以验证内嵌引擎优先')
      fs.writeFileSync(s.dataMarker, 'keep\n', 'utf8')
      const quiet = readRegistryString(hkcuUninstallKey, 'QuietUninstallString')
      const command = splitUninstallCommand(quiet)
      const uninstall = await runMonitored(command.executable, command.args, s.installParent)
      result.uninstall = uninstall
      check(uninstall.exitCode === 0, `移除安装目录引擎后静默卸载退出码不是 0：${uninstall.exitCode}`)
      check(!fs.existsSync(s.installDir), '移除安装目录引擎后安装目录仍然存在')
      check(!regQuery(hkcuUninstallKey) && !regQuery(hkcuInstallKey), '内嵌引擎场景卸载后登记仍然存在')
      check(fs.existsSync(s.dataMarker), '内嵌引擎场景卸载后数据保留标记丢失')
      fs.rmSync(removedEngine, { force: true })
    } finally {
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.embeddedEnginePriority = result
  }

  // Scenario 3: direct NSIS engine run (interactive delegates; silent self-migrates).
  {
    const s = createScenario('direct-engine')
    currentScenario = s
    const result = {}
    try {
      const install = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v275-direct-engine-install')
      check(install.status === 0, `直接运行引擎场景安装退出码不是 0：${install.status}`)
      const interactive = spawn(s.engine, ['/currentuser'], { stdio: 'ignore', windowsHide: false })
      interactive.on('error', () => undefined)
      let windowInfo = null
      for (let attempt = 0; attempt < 80; attempt += 1) {
        await sleep(250)
        const candidates = getProcesses(['FlowTaskUninstall'])
        windowInfo = candidates.find((item) => item.HasWindow && item.Title && item.Title.includes('卸载')) ?? null
        if (windowInfo) break
      }
      result.interactiveWindow = windowInfo
      check(windowInfo !== null, '直接交互运行 NSIS 引擎未委托 WPF 卸载窗口')
      if (windowInfo) {
        check(
          typeof windowInfo.Path === 'string' &&
            path.resolve(windowInfo.Path).toLowerCase().startsWith(path.resolve(tempRoot).toLowerCase()) &&
            path.resolve(windowInfo.Path).toLowerCase().includes('flowtaskuninstall-'),
          `直接交互运行引擎后的卸载窗口未从临时目录运行：${windowInfo.Path}`
        )
        const close = runPowerShell(
          `(Get-Process -Id ${Number(windowInfo.Id)} -ErrorAction SilentlyContinue).CloseMainWindow() | Out-Null`
        )
        check(close.status === 0, '无法关闭直接引擎委托的卸载确认窗口')
        await sleep(3500)
      }
      check(fs.existsSync(s.installedExe) && fs.existsSync(s.frontend) && fs.existsSync(s.engine), '直接交互运行引擎取消后程序文件被改动')
      check(regQuery(hkcuInstallKey) && regQuery(hkcuUninstallKey), '直接交互运行引擎取消后登记被改动')
      if (interactive.exitCode === null) {
        try {
          spawnSync('taskkill', ['/PID', String(interactive.pid), '/T', '/F'], { windowsHide: true })
        } catch {
          // Process already exited.
        }
      }
      const silent = await runMonitored(s.engine, ['/currentuser', '/S'], s.installParent)
      result.silent = silent
      check(silent.exitCode === 0, `直接静默运行 NSIS 引擎退出码不是 0：${silent.exitCode}`)
      check(!silent.observedWindow, '直接静默运行 NSIS 引擎期间观察到了窗口')
      check(silent.observedSiblingDirectory, '直接静默运行引擎未观察到同卷父级私有迁移目录')
      check(silent.remainingTempDirs.length === 0 && silent.remainingSiblingDirs.length === 0, '直接静默运行引擎后残留迁移副本')
      check(!fs.existsSync(s.installDir), '直接静默运行引擎后安装目录仍然存在')
      check(!regQuery(hkcuInstallKey) && !regQuery(hkcuUninstallKey), '直接静默运行引擎后登记仍然存在')
    } finally {
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.directEngine = result
  }

  // Scenario 4: reproduce the original half-uninstalled 2.7.3 state and repair it.
  {
    const s = createScenario('half-uninstall-repair')
    currentScenario = s
    const result = {}
    try {
      const base = runInstaller(legacyInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v273-half-uninstall-baseline')
      check(base.status === 0, `2.7.3 基线安装退出码不是 0：${base.status}`)
      check(JSON.stringify(readVersionInfo(s.installedExe)).includes(legacyVersion), '半卸载基线版本不是 2.7.3')
      check(fs.existsSync(s.legacyEngine), '2.7.3 基线缺少根目录卸载引擎')
      fs.writeFileSync(s.dataMarker, 'keep\n', 'utf8')
      fs.writeFileSync(s.userMarker, 'keep\n', 'utf8')
      const taskTitle = 'v2.7.5 半卸载修复数据保留验证'
      const launched = await launchInstalled(s.installedExe, s.dataDir, s.userDataDir)
      try {
        check(launched.health?.version === legacyVersion, `半卸载基线 /health 版本不是 ${legacyVersion}`)
        const created = await createTask(launched.server.port, launched.config?.apiToken, taskTitle)
        check(created.status === 201 || created.status === 200, `半卸载基线创建任务失败：HTTP ${created.status}`)
        const configPath = path.join(s.dataDir, 'config.json')
        const config = readJson(configPath)
        if (config?.preferences) {
          config.preferences.autoCheckUpdates = false
          config.preferences.updateSource = 'gitcode'
          fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8')
        }
      } finally {
        await stopInstalled(launched.child)
      }
      // The 2.7.3 root engine run directly waits from the install directory,
      // locks its own executable, deletes most files, and returns 6 while
      // leaving uninstall.active and a stale 2.7.3 registration.
      const broken = spawnSync(s.legacyEngine, ['/currentuser', '/S'], {
        windowsHide: true,
        timeout: 120000,
        encoding: 'utf8'
      })
      await sleep(2500)
      result.halfUninstall = {
        exitCode: broken.status,
        uninstallActive: readInstallerState('uninstall.active') !== null,
        mainExecutablePresent: fs.existsSync(s.installedExe),
        frontendPresent: fs.existsSync(s.frontend),
        legacyEnginePresent: fs.existsSync(s.legacyEngine),
        registeredVersion: readRegistryString(hkcuUninstallKey, 'DisplayVersion')
      }
      check(broken.status === 6, `复现原始半卸载状态时旧引擎退出码应为 6，实际 ${broken.status}`)
      check(result.halfUninstall.uninstallActive, '复现半卸载状态后缺少 uninstall.active')
      check(result.halfUninstall.registeredVersion === legacyVersion, `半卸载后登记版本应保持 ${legacyVersion}：${result.halfUninstall.registeredVersion}`)
      check(
        !result.halfUninstall.mainExecutablePresent || !result.halfUninstall.frontendPresent,
        '复现半卸载状态后程序文件仍然完整，未形成真实半卸载'
      )

      const repair = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v275-half-uninstall-repair')
      result.repair = {
        exitCode: repair.status,
        durationMs: repair.durationMs,
        installedVersion: readVersionInfo(s.installedExe),
        enginePresent: fs.existsSync(s.engine),
        legacyEnginePresent: fs.existsSync(s.legacyEngine),
        frontendPresent: fs.existsSync(s.frontend),
        uninstallActive: readInstallerState('uninstall.active') !== null,
        updateActive: readInstallerState('update.active') !== null,
        pendingPresent: readInstallerState('update.pending') !== null,
        displayVersion: readRegistryString(hkcuUninstallKey, 'DisplayVersion'),
        uninstallString: readRegistryString(hkcuUninstallKey, 'UninstallString'),
        backupDirs: listDirs(s.installParent, 'FlowTaskUpdateBackup-').length,
        stagingDirs: listDirs(s.installParent, 'FlowTaskUpdateStaging-').length
      }
      check(repair.status === 0, `2.7.5 修复半卸载安装退出码不是 0：${repair.status}`)
      check(JSON.stringify(result.repair.installedVersion).includes(newVersion), '半卸载修复后版本不是 2.7.5')
      check(result.repair.enginePresent && !result.repair.legacyEnginePresent, '半卸载修复后引擎布局不符合 2.7.5')
      check(!result.repair.uninstallActive && !result.repair.updateActive, '半卸载修复后仍残留操作标记')
      check(result.repair.displayVersion === newVersion, `半卸载修复后登记版本不是 ${newVersion}：${result.repair.displayVersion}`)
      check(typeof result.repair.uninstallString === 'string' && result.repair.uninstallString.toLowerCase().includes('resources\\flowtaskuninstall.exe'), '半卸载修复后 UninstallString 未指向 resources 前端')
      check(result.repair.stagingDirs === 0, '半卸载修复后残留暂存目录')
      await verifyHealthyLaunch(s, newVersion, taskTitle, true)
      check(listDirs(s.installParent, 'FlowTaskUpdateBackup-').length === 0, '半卸载修复后首次启动未清理备份')
      check(readInstallerState('update.pending') === null, '半卸载修复后首次启动未清理 update.pending')
      const quiet = readRegistryString(hkcuUninstallKey, 'QuietUninstallString')
      const command = splitUninstallCommand(quiet)
      const uninstall = await runMonitored(command.executable, command.args, s.installParent)
      result.uninstall = uninstall
      check(uninstall.exitCode === 0 && !fs.existsSync(s.installDir), '半卸载修复后卸载未清理干净')
      check(fs.existsSync(s.dataMarker) && fs.existsSync(s.userMarker), '半卸载修复后卸载丢失数据保留标记')
      report.timings.halfUninstallRepairMs = repair.durationMs
    } finally {
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.halfUninstalledRepair = result
  }

  // Scenario 5: missing directory + missing version + missing uninstall registration.
  {
    const s = createScenario('missing-dir-repair')
    currentScenario = s
    const result = {}
    try {
      const script = [
        `New-Item -Path ${psQuote(registryPath(hkcuInstallKey))} -Force | Out-Null`,
        `New-ItemProperty -LiteralPath ${psQuote(registryPath(hkcuInstallKey))} -Name 'InstallLocation' -Value ${psQuote(s.installDir)} -PropertyType String -Force | Out-Null`
      ].join('; ')
      const seeded = runPowerShell(script)
      check(seeded.status === 0, '无法写入缺失目录修复场景的安装登记')
      check(!fs.existsSync(s.installDir), '缺失目录修复场景的安装目录意外存在')
      check(!regQuery(hkcuUninstallKey), '缺失目录修复场景意外存在卸载登记')
      fs.writeFileSync(s.dataMarker, 'keep\n', 'utf8')
      fs.writeFileSync(s.userMarker, 'keep\n', 'utf8')
      const repair = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v275-missing-dir-missing-version-repair')
      result.repair = {
        exitCode: repair.status,
        durationMs: repair.durationMs,
        installedVersion: readVersionInfo(s.installedExe),
        enginePresent: fs.existsSync(s.engine),
        uninstallActive: readInstallerState('uninstall.active') !== null,
        updateActive: readInstallerState('update.active') !== null,
        pendingPresent: readInstallerState('update.pending') !== null,
        displayVersion: readRegistryString(hkcuUninstallKey, 'DisplayVersion'),
        uninstallString: readRegistryString(hkcuUninstallKey, 'UninstallString'),
        backupDirs: listDirs(s.installParent, 'FlowTaskUpdateBackup-').length,
        stagingDirs: listDirs(s.installParent, 'FlowTaskUpdateStaging-').length
      }
      check(repair.status === 0, `无旧目录/无版本修复退出码不是 0：${repair.status}`)
      check(JSON.stringify(result.repair.installedVersion).includes(newVersion), '无旧目录修复后版本不是 2.7.5')
      check(result.repair.enginePresent, '无旧目录修复后缺少 resources 引擎')
      check(!result.repair.uninstallActive && !result.repair.updateActive, '无旧目录修复后残留操作标记')
      check(result.repair.displayVersion === newVersion, `无旧目录修复后登记版本不是 ${newVersion}：${result.repair.displayVersion}`)
      check(result.repair.uninstallString?.toLowerCase().includes('resources\\flowtaskuninstall.exe'), '无旧目录修复后 UninstallString 不符合预期')
      check(result.repair.backupDirs === 0 && result.repair.stagingDirs === 0, '无旧目录修复不应保留备份或暂存目录')
      check(!result.repair.pendingPresent, '无旧目录修复不应写入 update.pending')
      await verifyHealthyLaunch(s, newVersion, null, false)
      const quiet = readRegistryString(hkcuUninstallKey, 'QuietUninstallString')
      const command = splitUninstallCommand(quiet)
      const uninstall = await runMonitored(command.executable, command.args, s.installParent)
      result.uninstall = uninstall
      check(uninstall.exitCode === 0 && !fs.existsSync(s.installDir), '无旧目录修复后卸载未清理干净')
      check(fs.existsSync(s.dataMarker) && fs.existsSync(s.userMarker), '无旧目录修复后卸载丢失数据保留标记')
    } finally {
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.missingDirectoryRepair = result
  }

  // Scenario 6: file-in-use rollback.
  {
    const s = createScenario('file-lock')
    currentScenario = s
    const result = {}
    try {
      const install = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v275-file-lock-install')
      check(install.status === 0, `文件占用场景安装退出码不是 0：${install.status}`)
      check(JSON.stringify(readVersionInfo(s.installedExe)).includes(newVersion), '文件占用场景安装版本不是 2.7.5')
      fs.writeFileSync(s.dataMarker, 'keep\n', 'utf8')
      fs.writeFileSync(s.userMarker, 'keep\n', 'utf8')
      const heldFile = path.join(s.installDir, 'resources', 'app.asar')
      holderReadyPath = path.join(tempRoot, `flowtask-v275-holder-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.ready`)
      fs.rmSync(holderReadyPath, { force: true })
      const holderScript = `$stream = [IO.File]::Open(${psQuote(heldFile)}, 'Open', 'Read', 'Read'); [IO.File]::WriteAllText(${psQuote(holderReadyPath)}, 'ready'); Start-Sleep -Seconds 240; $stream.Close()`
      holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', holderScript], {
        stdio: 'ignore',
        windowsHide: true
      })
      holder.on('error', () => undefined)
      let holderReady = false
      for (let attempt = 0; attempt < 150; attempt += 1) {
        if (fs.existsSync(holderReadyPath)) {
          holderReady = true
          break
        }
        await sleep(100)
      }
      check(holderReady, '文件占用 holder 未在修复前确认持锁')
      const held = runInstaller(newInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'v275-repair-while-file-in-use')
      await sleep(500)
      result.rollback = {
        exitCode: held.status,
        durationMs: held.durationMs,
        installedVersion: readVersionInfo(s.installedExe),
        displayVersion: readRegistryString(hkcuUninstallKey, 'DisplayVersion'),
        location: readRegistryString(hkcuInstallKey, 'InstallLocation'),
        updateActive: readInstallerState('update.active') !== null,
        stagingDirs: listDirs(s.installParent, 'FlowTaskUpdateStaging-').length,
        backupDirs: listDirs(s.installParent, 'FlowTaskUpdateBackup-').length,
        diagnostic: fs.existsSync(path.join(localAppData, 'FlowTaskInstaller', 'state', 'update-diagnostic.log'))
          ? fs.readFileSync(path.join(localAppData, 'FlowTaskInstaller', 'state', 'update-diagnostic.log'), 'utf8').slice(-2000)
          : null
      }
      check(held.status === 6, `文件被占用时修复退出码应为 6，实际 ${held.status}`)
      check(JSON.stringify(result.rollback.installedVersion).includes(newVersion), '文件占用回滚后旧版本不在位')
      check(result.rollback.displayVersion === newVersion, `文件占用回滚后登记版本不是 ${newVersion}：${result.rollback.displayVersion}`)
      check((result.rollback.location ?? '').toLowerCase() === path.resolve(s.installDir).toLowerCase(), '文件占用回滚后登记位置异常')
      check(!result.rollback.updateActive, '文件占用回滚后仍残留 update.active')
      check(result.rollback.stagingDirs === 0 && result.rollback.backupDirs === 0, '文件占用回滚后残留暂存或备份目录')
      try {
        spawnSync('taskkill', ['/PID', String(holder.pid), '/T', '/F'], { windowsHide: true })
      } catch {
        // Holder already exited.
      }
      await Promise.race([waitForProcessExit(holder), sleep(3000)])
      holder = null
      if (holderReadyPath) fs.rmSync(holderReadyPath, { force: true })
      await sleep(1500)
      await verifyHealthyLaunch(s, newVersion, null, false)
      const quiet = readRegistryString(hkcuUninstallKey, 'QuietUninstallString')
      const command = splitUninstallCommand(quiet)
      const uninstall = await runMonitored(command.executable, command.args, s.installParent)
      result.uninstall = uninstall
      check(uninstall.exitCode === 0 && !fs.existsSync(s.installDir), '文件占用回滚验证后卸载未清理干净')
    } finally {
      if (holder) {
        try {
          spawnSync('taskkill', ['/PID', String(holder.pid), '/T', '/F'], { windowsHide: true })
        } catch {
          // Holder already exited.
        }
        await Promise.race([waitForProcessExit(holder), sleep(3000)])
        holder = null
      }
      if (holderReadyPath) fs.rmSync(holderReadyPath, { force: true })
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.fileLockRollback = result
  }
} catch (error) {
  failures.push(`验收脚本异常：${error instanceof Error ? error.stack || error.message : String(error)}`)
} finally {
  try {
    if (holder) {
      spawnSync('taskkill', ['/PID', String(holder.pid), '/T', '/F'], { windowsHide: true })
      await Promise.race([waitForProcessExit(holder), sleep(3000)])
    }
    if (holderReadyPath) fs.rmSync(holderReadyPath, { force: true })
    await sleep(1000)
    const restoreErrors = restoreEnvironment()
    if (restoreErrors.length > 0) {
      failures.push(...restoreErrors)
      report.restoreErrors = restoreErrors
    } else {
      report.environmentRestored = true
    }
    if (currentScenario) cleanupScenario(currentScenario)
    for (const name of fs.readdirSync(workRoot)) {
      try {
        fs.rmSync(path.join(workRoot, name), { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
      } catch (error) {
        report.cleanupWarnings = report.cleanupWarnings ?? []
        report.cleanupWarnings.push(`清理验收目录失败：${name}：${error.message}`)
      }
    }
    fs.rmSync(workRoot, { recursive: true, force: true })
    if ((report.restoreErrors ?? []).length === 0) fs.rmSync(backupDir, { recursive: true, force: true })
  } catch (error) {
    report.cleanupWarnings = report.cleanupWarnings ?? []
    report.cleanupWarnings.push(`收尾处理失败：${error instanceof Error ? error.message : String(error)}`)
  }
  report.finishedAt = new Date().toISOString()
  report.passed = failures.length === 0
  fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stdout.write(`${report.passed ? 'PASS' : 'FAIL'} installer acceptance report: ${path.join(outDir, 'report.json')}\n`)
  if (!report.passed) for (const failure of failures) process.stderr.write(`- ${failure}\n`)
  process.exitCode = report.passed ? 0 : 1
}
