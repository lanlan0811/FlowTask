// FlowTask v2.7.5 所有用户安装与失败回滚真实验收（需管理员会话）：
//   1) 备份并临时隐藏当前用户的 FlowTask 登记，避免旧 2.7.4 安装器的迁移逻辑影响本机已有安装；
//   2) 以 /S /allusers 安装 2.7.4 基线到隔离目录；
//   3) 以不带 /update 的 /S /allusers 升级到 2.7.5（安装器自行识别已有原目录原类型安装）；
//   4) 首次启动清理备份并验证程序可启动；
//   5) 占用安装目录内文件后执行同版本修复，验证失败回滚、旧版本保持、登记/标记一致、应用仍可启动；
//   6) 通过注册的 QuietUninstallString 静默卸载并核对登记、文件、快捷方式与数据保留；
//   7) 恢复所有用户登记、当前用户登记、快捷方式、自启动与安装器状态。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const root = process.cwd()
const productGuid = '576c0242-9317-5526-9f5b-5725b75ef81a'
const hkcuInstallKey = `HKCU\\Software\\${productGuid}`
const hkcuUninstallKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const hklmInstallKey = `HKLM\\Software\\${productGuid}`
const hklmUninstallKey = `HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const runKey = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const runValue = 'com.flowtask.desktop'
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const tempRoot = os.tmpdir()
const legacyInstaller = path.resolve(process.argv[2] || path.join(root, 'apps', 'desktop', 'release', 'FlowTask-2.7.4-x64.exe'))
const newInstaller = path.resolve(process.argv[3] || path.join(root, 'apps', 'desktop', 'release', 'FlowTask-2.7.5-x64.exe'))
const outDir = path.join(root, '.dsh', 'evidence', 'v2.7.5', 'all-users-rollback')
const report = { startedAt: new Date().toISOString(), steps: [], failures: [], checks: {} }
const failures = report.failures
function check(condition, message) {
  if (!condition) failures.push(message)
  return Boolean(condition)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 300000, ...options })
}
function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`
}
function runPowerShell(script) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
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
function regQuery(key) {
  return run('reg', ['query', key]).status === 0
}
function deleteKey(key) {
  run('reg', ['delete', key, '/f'])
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
function listDirs(parent, prefix) {
  try {
    return fs.readdirSync(parent, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(prefix)).map((e) => path.join(parent, e.name))
  } catch {
    return []
  }
}
function tempUninstallDirs() {
  return fs.readdirSync(tempRoot).filter((name) => name.startsWith('FlowTaskUninstall-') || name.startsWith('FlowTaskUninstallEngine-'))
}
function snapshotDirectory(directory) {
  if (!fs.existsSync(directory)) return null
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v275-au-backup-'))
  const copy = path.join(target, 'copy')
  fs.cpSync(directory, copy, { recursive: true })
  return { target, copy }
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
function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}
function runInstaller(installerPath, args, label) {
  const started = Date.now()
  const result = spawnSync(installerPath, args, { encoding: 'utf8', windowsHide: true, timeout: 300000 })
  const step = { type: 'installer', label, args, exitCode: result.status, durationMs: Date.now() - started, stderr: (result.stderr ?? '').slice(-1000) }
  report.steps.push(step)
  return { ...result, durationMs: step.durationMs }
}
async function waitForHealth(dataDir, expectedVersion) {
  let server = null
  for (let attempt = 0; attempt < 450; attempt += 1) {
    const file = path.join(dataDir, 'server.json')
    if (fs.existsSync(file)) {
      server = readJson(file)
      if (server?.port) break
    }
    await sleep(200)
  }
  if (!server?.port) throw new Error('等待 server.json 超时')
  let health = null
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/health`)
      if (response.ok) {
        health = await response.json()
        if (health?.version === expectedVersion) break
      }
    } catch {
      // Health endpoint not ready yet.
    }
    await sleep(250)
  }
  if (!health) throw new Error('等待健康检查超时')
  return health
}
async function launchInstalled(exePath, dataDir, userDataDir) {
  fs.rmSync(path.join(dataDir, 'server.json'), { force: true })
  const env = { ...process.env, FLOWTASK_DATA_DIR: dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(exePath, [`--user-data-dir=${userDataDir}`], { cwd: path.dirname(exePath), env, stdio: 'ignore', windowsHide: true })
  const health = await waitForHealth(dataDir)
  return { child, health }
}
async function stopInstalled(child) {
  if (!child?.pid) return
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  await sleep(1800)
}
function waitForProcessExit(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(child.exitCode)
    child.once('exit', (code) => resolve(code))
    child.once('error', () => resolve(null))
  })
}
function splitCommand(command) {
  const trimmed = String(command ?? '').trim()
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1)
    return { executable: trimmed.slice(1, end), args: trimmed.slice(end + 1).trim().split(/\s+/).filter(Boolean) }
  }
  const parts = trimmed.split(/\s+/).filter(Boolean)
  return { executable: parts[0], args: parts.slice(1) }
}
function queryVisibleUninstallWindow() {
  const script = [
    `$items = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -in @('FlowTaskUninstall','FlowTaskUninstall.host','FlowTaskUninstallerEngine') } | Where-Object { $_.MainWindowHandle.ToInt64() -ne 0 })`,
    `if ($items.Count -gt 0) { 'WINDOW' } else { 'NONE' }`
  ].join('\n')
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
    let stdout = ''
    const finish = () => resolve(stdout.includes('WINDOW'))
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.on('error', finish)
    child.on('close', finish)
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
report.isAdmin = runPowerShell('([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)').stdout.trim()

// 环境备份
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v275-au-env-'))
const backup = {
  registry: {},
  shortcuts: [],
  run: {
    hkcu: readRegistryString(`HKCU\\${runKey}`, runValue),
    hklm: readRegistryString(`HKLM\\${runKey}`, runValue)
  },
  stateDir: snapshotDirectory(path.join(localAppData, 'FlowTaskInstaller', 'state')),
  handoffDir: snapshotDirectory(path.join(localAppData, 'FlowTaskInstaller', 'handoff'))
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
      if (imported.status !== 0) errors.push(`恢复 ${name} 失败：${imported.stderr || imported.stdout}`)
    }
  }
  for (const shortcut of listShortcuts()) fs.rmSync(shortcut, { force: true })
  for (const item of backup.shortcuts) {
    try {
      fs.mkdirSync(path.dirname(item.original), { recursive: true })
      fs.copyFileSync(item.copy, item.original)
    } catch (error) {
      errors.push(`恢复快捷方式失败：${error.message}`)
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
  return errors
}

const installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v275-au-install-'))
const installParent = path.dirname(installDir)
const siblingDirsBefore = new Set(fs.readdirSync(installParent).filter((name) => name.startsWith('FlowTaskUpdate')))
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v275-au-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v275-au-user-'))
const installedExe = path.join(installDir, '简程 FlowTask.exe')
const frontend = path.join(installDir, 'resources', 'FlowTaskUninstall.exe')
let appChild = null
let holder = null
let holderReadyPath = null

try {
  check(report.isAdmin === 'True', '当前会话不是管理员，无法进行所有用户安装验收')
  fs.writeFileSync(path.join(dataDir, 'all-users-retention.txt'), 'keep\n', 'utf8')

  // 隐藏当前用户登记，避免旧 2.7.4 安装器的跨类型迁移逻辑触碰本机已有安装文件。
  deleteKey(hkcuInstallKey)
  deleteKey(hkcuUninstallKey)

  // 1) 2.7.4 所有用户基线安装。
  const base = runInstaller(legacyInstaller, ['/S', '/allusers', `/D=${installDir}`], 'legacy-allusers-install')
  check(base.status === 0, `2.7.4 所有用户基线安装退出码不是 0：${base.status} ${(base.stderr ?? '').slice(-300)}`)
  report.baseline = {
    installedVersion: readVersionInfo(installedExe),
    hklmInstallLocation: readRegistryString(hklmInstallKey, 'InstallLocation'),
    hklmDisplayVersion: readRegistryString(hklmUninstallKey, 'DisplayVersion'),
    hkcuInstallPresent: regQuery(hkcuInstallKey)
  }
  check(JSON.stringify(report.baseline.installedVersion).includes('2.7.4'), '所有用户基线版本不是 2.7.4')
  check(
    (report.baseline.hklmInstallLocation ?? '').toLowerCase() === path.resolve(installDir).toLowerCase(),
    `所有用户基线登记位置不符合隔离目录：${report.baseline.hklmInstallLocation}`
  )
  check(!report.baseline.hkcuInstallPresent, '所有用户基线安装意外写入了当前用户登记')

  // 2) 以不带 /update 的静默所有用户方式升级到 2.7.5，安装器自行识别已有原目录原类型安装。
  const upgrade = runInstaller(newInstaller, ['/S', '/allusers', `/D=${installDir}`], 'v275-allusers-update')
  check(upgrade.status === 0, `2.7.5 所有用户覆盖更新退出码不是 0：${upgrade.status} ${(upgrade.stderr ?? '').slice(-300)}`)
  report.update = {
    durationMs: upgrade.durationMs,
    installedVersion: readVersionInfo(installedExe),
    hklmDisplayVersion: readRegistryString(hklmUninstallKey, 'DisplayVersion'),
    hklmUninstallString: readRegistryString(hklmUninstallKey, 'UninstallString'),
    hklmQuietUninstallString: readRegistryString(hklmUninstallKey, 'QuietUninstallString'),
    hklmInstallLocation: readRegistryString(hklmInstallKey, 'InstallLocation'),
    backupDirs: listDirs(installParent, 'FlowTaskUpdateBackup-').length,
    stagingDirs: listDirs(installParent, 'FlowTaskUpdateStaging-').length
  }
  check(JSON.stringify(report.update.installedVersion).includes('2.7.5'), '所有用户覆盖更新后版本不是 2.7.5')
  check(report.update.hklmDisplayVersion === '2.7.5', `HKLM 卸载登记版本不是 2.7.5：${report.update.hklmDisplayVersion}`)
  check(
    typeof report.update.hklmUninstallString === 'string' &&
      report.update.hklmUninstallString.toLowerCase().includes('resources\\flowtaskuninstall.exe') &&
      /\/allusers\b/i.test(report.update.hklmUninstallString),
    `HKLM 卸载入口未指向 WPF 前端或缺少 /allusers：${report.update.hklmUninstallString}`
  )
  check(/\/allusers\b/i.test(report.update.hklmQuietUninstallString ?? '') && /\/S\b/i.test(report.update.hklmQuietUninstallString ?? ''), 'HKLM 静默卸载入口缺少 /allusers 或 /S')
  check(
    (report.update.hklmInstallLocation ?? '').toLowerCase() === path.resolve(installDir).toLowerCase(),
    '所有用户覆盖更新后登记位置变化'
  )
  check(report.update.backupDirs === 1, `所有用户覆盖更新应保留 1 个备份目录，实际 ${report.update.backupDirs}`)
  check(report.update.stagingDirs === 0, `所有用户覆盖更新后残留暂存目录 ${report.update.stagingDirs}`)
  check(fs.existsSync(frontend), '所有用户覆盖更新后缺少 WPF 卸载前端')
  check(
    fs.existsSync(path.join(installDir, 'resources', 'FlowTaskUninstallEngine.exe')),
    '所有用户覆盖更新后缺少 resources\\FlowTaskUninstallEngine.exe'
  )
  check(
    !fs.existsSync(path.join(installDir, 'Uninstall 简程 FlowTask.exe')),
    '所有用户覆盖更新后仍安装根目录旧卸载引擎'
  )
  if (report.update.backupDirs === 1) {
    const backupDirPath = listDirs(installParent, 'FlowTaskUpdateBackup-')[0]
    report.update.backupVersion = readVersionInfo(path.join(backupDirPath, '简程 FlowTask.exe'))
    check(JSON.stringify(report.update.backupVersion).includes('2.7.4'), '所有用户备份不是原 2.7.4 安装')
  }

  // 3) 首次启动清理备份并证明应用可启动。
  {
    const launched = await launchInstalled(installedExe, dataDir, userDataDir)
    appChild = launched.child
    report.firstLaunch = {
      health: launched.health,
      backupCleaned: listDirs(installParent, 'FlowTaskUpdateBackup-').length === 0
    }
    check(launched.health?.version === '2.7.5', `所有用户首次启动 /health 版本不是 2.7.5：${JSON.stringify(launched.health)}`)
    check(report.firstLaunch.backupCleaned, '所有用户首次启动后未清理上一版本备份')
    await stopInstalled(appChild)
    appChild = null
  }

  // 4) 占用安装目录内的文件（拒绝删除共享），同版本修复必须在切换前失败并保持旧版本可用。
  {
    const heldFile = path.join(installDir, 'resources', 'app.asar')
    holderReadyPath = path.join(tempRoot, `flowtask-v275-au-holder-${Date.now()}.ready`)
    fs.rmSync(holderReadyPath, { force: true })
    const holderScript = `$stream = [IO.File]::Open(${psQuote(heldFile)}, 'Open', 'Read', 'Read'); [IO.File]::WriteAllText(${psQuote(holderReadyPath)}, 'ready'); Start-Sleep -Seconds 240; $stream.Close()`
    holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', holderScript], { stdio: 'ignore', windowsHide: true })
    holder.on('error', () => undefined)
    let holderReady = false
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (fs.existsSync(holderReadyPath)) {
        holderReady = true
        break
      }
      await sleep(100)
    }
    check(holderReady, '所有用户文件占用 holder 未在修复前确认持锁')
    const held = runInstaller(newInstaller, ['/S', '/allusers', `/D=${installDir}`], 'v275-repair-while-file-in-use')
    await sleep(500)
    report.rollback = {
      exitCode: held.status,
      durationMs: held.durationMs,
      installedVersion: readVersionInfo(installedExe),
      hklmDisplayVersion: readRegistryString(hklmUninstallKey, 'DisplayVersion'),
      hklmInstallLocation: readRegistryString(hklmInstallKey, 'InstallLocation'),
      activeMarkerPresent: fs.existsSync(path.join(localAppData, 'FlowTaskInstaller', 'state', 'update.active')),
      stagingDirs: listDirs(installParent, 'FlowTaskUpdateStaging-').length,
      backupDirs: listDirs(installParent, 'FlowTaskUpdateBackup-').length,
      diagnostic: fs.existsSync(path.join(localAppData, 'FlowTaskInstaller', 'state', 'update-diagnostic.log'))
        ? fs.readFileSync(path.join(localAppData, 'FlowTaskInstaller', 'state', 'update-diagnostic.log'), 'utf8').slice(-2000)
        : null
    }
    check(held.status === 6, `文件被占用时修复退出码应为 6（切换前失败并回滚），实际 ${held.status}`)
    check(JSON.stringify(report.rollback.installedVersion).includes('2.7.5'), '文件被占用回滚后旧版本（2.7.5）不在位')
    check(report.rollback.hklmDisplayVersion === '2.7.5', '文件被占用回滚后 HKLM 卸载登记未保持 2.7.5')
    check(
      (report.rollback.hklmInstallLocation ?? '').toLowerCase() === path.resolve(installDir).toLowerCase(),
      '文件被占用回滚后 HKLM 安装登记位置异常'
    )
    check(!report.rollback.activeMarkerPresent, '文件被占用回滚后仍残留 update.active 标记')
    check(report.rollback.stagingDirs === 0, `文件被占用回滚后残留暂存目录 ${report.rollback.stagingDirs}`)
    check(report.rollback.backupDirs === 0, `文件被占用回滚后残留备份目录 ${report.rollback.backupDirs}`)
    try {
      spawnSync('taskkill', ['/PID', String(holder.pid), '/T', '/F'], { windowsHide: true })
    } catch {
      // Holder process already exited.
    }
    await Promise.race([waitForProcessExit(holder), sleep(3000)])
    holder = null
    fs.rmSync(holderReadyPath, { force: true })
    await sleep(1500)
    const relaunched = await launchInstalled(installedExe, dataDir, userDataDir)
    appChild = relaunched.child
    report.rollback.relaunchHealth = relaunched.health
    check(relaunched.health?.version === '2.7.5', `回滚后应用无法正常启动：${JSON.stringify(relaunched.health)}`)
    await stopInstalled(appChild)
    appChild = null
  }

  // 5) 通过 HKLM 注册的 QuietUninstallString 执行所有用户静默卸载。
  {
    const quiet = readRegistryString(hklmUninstallKey, 'QuietUninstallString')
    const command = splitCommand(quiet)
    report.uninstall = { quietCommand: quiet, executable: command.executable, args: command.args }
    check(
      path.resolve(command.executable ?? '').toLowerCase() === path.resolve(frontend).toLowerCase(),
      `HKLM 静默卸载入口未指向 WPF 前端：${command.executable}`
    )
    const before = new Set(tempUninstallDirs())
    const startedAt = Date.now()
    const child = spawn(command.executable, command.args, { windowsHide: true, stdio: 'ignore' })
    child.on('error', () => undefined)
    let finished = false
    let observedTempDirectory = false
    let observedWindow = false
    let monitorStopped = false
    const exitCodePromise = new Promise((resolve) => {
      child.once('exit', (code) => resolve(code))
      child.once('error', () => resolve(null))
    })
    void exitCodePromise.then(() => {
      finished = true
    })
    const windowMonitor = (async () => {
      while (!monitorStopped) {
        await sleep(800)
        if (monitorStopped) break
        if (await queryVisibleUninstallWindow()) observedWindow = true
      }
    })()
    while (!finished && Date.now() - startedAt < 300000) {
      await sleep(100)
      if (tempUninstallDirs().some((name) => !before.has(name))) observedTempDirectory = true
    }
    monitorStopped = true
    await windowMonitor
    const exitCode = await exitCodePromise
    report.uninstall.exitCode = exitCode
    report.uninstall.durationMs = Date.now() - startedAt
    check(exitCode === 0, `所有用户静默卸载退出码不是 0：${exitCode}`)
    check(!fs.existsSync(installDir), '所有用户静默卸载后安装目录仍然存在')
    check(!regQuery(hklmInstallKey), '所有用户静默卸载后 HKLM 安装登记仍然存在')
    check(!regQuery(hklmUninstallKey), '所有用户静默卸载后 HKLM 卸载登记仍然存在')
    for (const shortcut of listShortcuts()) {
      if (shortcut.includes('Programs') || shortcut.includes('Desktop')) {
        // 只核对公共位置；当前用户快捷方式属于本机已有安装，不在此次所有用户安装范围内。
        const isPublic = shortcut.includes(process.env.PUBLIC || 'C:\\Users\\Public') || shortcut.includes(process.env.ProgramData || 'C:\\ProgramData')
        if (isPublic) check(!fs.existsSync(shortcut), `所有用户静默卸载后公共快捷方式仍然存在：${shortcut}`)
      }
    }
    check(fs.existsSync(path.join(dataDir, 'all-users-retention.txt')), '所有用户静默卸载后数据目录保留标记被删除')
    await sleep(3000)
    report.uninstall.remainingTempDirs = tempUninstallDirs().filter((name) => !before.has(name))
    check(report.uninstall.remainingTempDirs.length === 0, `所有用户静默卸载后临时副本未清理：${report.uninstall.remainingTempDirs.join(', ')}`)
    report.uninstall.observedTempDirectory = observedTempDirectory
    report.uninstall.observedWindow = observedWindow
    check(observedTempDirectory, '所有用户静默卸载期间未观察到临时卸载前端目录')
    check(!observedWindow, '所有用户静默卸载期间观察到了卸载窗口')
  }
} catch (error) {
  failures.push(`所有用户/回滚验收异常：${error instanceof Error ? error.stack || error.message : String(error)}`)
} finally {
  try {
    if (holder) {
      spawnSync('taskkill', ['/PID', String(holder.pid), '/T', '/F'], { windowsHide: true })
      await Promise.race([waitForProcessExit(holder), sleep(3000)])
    }
    if (holderReadyPath) fs.rmSync(holderReadyPath, { force: true })
    if (appChild) await stopInstalled(appChild)
    await sleep(1500)
    const restoreErrors = restoreEnvironment()
    if (restoreErrors.length > 0) {
      failures.push(...restoreErrors)
      report.restoreErrors = restoreErrors
    } else {
      report.environmentRestored = true
    }
    for (const target of [installDir, dataDir, userDataDir]) {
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
    } catch {
      // 测试目录清理失败不影响环境恢复结论。
    }
    if ((report.restoreErrors ?? []).length === 0) fs.rmSync(backupDir, { recursive: true, force: true })
  } catch (error) {
    report.cleanupWarnings = report.cleanupWarnings ?? []
    report.cleanupWarnings.push(`收尾处理失败：${error instanceof Error ? error.message : String(error)}`)
  }
  report.finishedAt = new Date().toISOString()
  report.passed = failures.length === 0
  fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stdout.write(`${report.passed ? 'PASS' : 'FAIL'} all-users/rollback report: ${path.join(outDir, 'report.json')}\n`)
  if (!report.passed) for (const failure of failures) process.stderr.write(`- ${failure}\n`)
  process.exitCode = report.passed ? 0 : 1
}
