// Real Windows installer acceptance for DSH MCP stdio auto-reconnect.
//
// Scenario A: install 2.7.10 into an isolated directory, start it, run a
// DSH-compatible stdio client that respawns FlowTask.exe every 500ms, then run
// the 2.7.11 installer without closing the client.  The update must succeed
// and the diagnostic must prove the executable was held to stop respawns.
//
// Scenario B: hold a non-executable file in the installation so the directory
// switch fails, keep the same respawn client running, and verify rollback
// restores the held executable and leaves the old version launchable.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const root = process.cwd()
const legacyVersion = '2.7.10'
const targetVersion = '2.7.11'
const legacyInstaller = path.resolve(
  process.argv[2] ||
    path.join(root, 'apps', 'desktop', 'release', `FlowTask-${legacyVersion}-x64.exe`)
)
const targetInstaller = path.resolve(
  process.argv[3] ||
    path.join(root, 'apps', 'desktop', 'release', `FlowTask-${targetVersion}-x64.exe`)
)
const productGuid = '576c0242-9317-5526-9f5b-5725b75ef81a'
const hkcuInstallKey = `HKCU\\Software\\${productGuid}`
const hkcuUninstallKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const hklmInstallKey = `HKLM\\Software\\${productGuid}`
const hklmUninstallKey = `HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${productGuid}`
const runKey = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const runValue = 'com.flowtask.desktop'
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const acceptanceRoot = process.env.FLOWTASK_ACCEPTANCE_ROOT || 'D:\\'
if (!fs.existsSync(acceptanceRoot)) throw new Error(`验收根目录不存在：${acceptanceRoot}`)
const workRoot = fs.mkdtempSync(path.join(acceptanceRoot, 'flowtask-v2711-'))
const tempRoot = os.tmpdir()
const outDir = path.join(root, '.dsh', 'evidence', 'v2.7.11', 'dsh-respawn-update')
const respawnerPath = path.join(root, 'scripts', 'acceptance-v2711', 'dsh-respawner.mjs')
const report = {
  startedAt: new Date().toISOString(),
  versions: { legacy: legacyVersion, target: targetVersion },
  installers: {},
  environment: {},
  scenarios: {},
  failures: []
}
const failures = report.failures
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const check = (condition, message) => {
  if (!condition) failures.push(message)
  return Boolean(condition)
}
const run = (command, args, options = {}) =>
  spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 360000,
    ...options
  })
const psQuote = (value) => `'${String(value).replaceAll("'", "''")}'`
const registryPath = (key) =>
  key.replace(/^HKCU\\/i, 'HKCU:\\').replace(/^HKLM\\/i, 'HKLM:\\')
const runPowerShell = (script, options = {}) =>
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], options)
const readRegistryString = (key, valueName) => {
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
const writeRegistryString = (key, valueName, value) => {
  const encoded = Buffer.from(value, 'utf8').toString('base64')
  const script = `$value = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psQuote(encoded)})); New-ItemProperty -LiteralPath ${psQuote(registryPath(key))} -Name ${psQuote(valueName)} -Value $value -PropertyType String -Force | Out-Null`
  return runPowerShell(script)
}
const deleteKey = (key) => run('reg', ['delete', key, '/f'])
const regQuery = (key) => run('reg', ['query', key]).status === 0
const readJson = (filePath) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}
const readVersion = (filePath) => {
  if (!fs.existsSync(filePath)) return null
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Item -LiteralPath ${psQuote(filePath)}).VersionInfo.FileVersion`
  return (runPowerShell(script).stdout ?? '').trim()
}
const listShortcuts = () => {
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
const snapshotDirectory = (directory) => {
  if (!fs.existsSync(directory)) return null
  const target = fs.mkdtempSync(path.join(tempRoot, 'flowtask-v2711-env-'))
  const copy = path.join(target, 'copy')
  fs.cpSync(directory, copy, { recursive: true })
  return { target, copy }
}
const restoreDirectorySnapshot = (directory, snapshot) => {
  fs.rmSync(directory, { recursive: true, force: true })
  if (!snapshot) return
  fs.mkdirSync(path.dirname(directory), { recursive: true })
  fs.cpSync(snapshot.copy, directory, { recursive: true })
  fs.rmSync(snapshot.target, { recursive: true, force: true })
}
const clearEnvironment = () => {
  for (const key of [hkcuInstallKey, hkcuUninstallKey, hklmInstallKey, hklmUninstallKey]) {
    deleteKey(key)
  }
  for (const shortcut of listShortcuts()) fs.rmSync(shortcut, { force: true })
  for (const hive of ['HKCU', 'HKLM']) {
    run('reg', ['delete', `${hive}\\${runKey}`, '/v', runValue, '/f'])
  }
  fs.rmSync(path.join(localAppData, 'FlowTaskInstaller', 'state'), { recursive: true, force: true })
  fs.rmSync(path.join(localAppData, 'FlowTaskInstaller', 'handoff'), { recursive: true, force: true })
  fs.rmSync(path.join(localAppData, 'flowtask-installer-stop.pid'), { force: true })
}
const runInstaller = (installerPath, args, label) => {
  const startedAt = Date.now()
  const result = spawnSync(installerPath, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 360000
  })
  return {
    label,
    status: result.status,
    durationMs: Date.now() - startedAt,
    stdout: (result.stdout ?? '').slice(-1200),
    stderr: (result.stderr ?? '').slice(-1200)
  }
}
const launchInstalled = async (exePath, dataDir, userDataDir, expectedVersion) => {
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
  child.on('error', () => undefined)
  let server = null
  for (let attempt = 0; attempt < 450; attempt += 1) {
    const candidate = readJson(path.join(dataDir, 'server.json'))
    if (candidate?.port) {
      server = candidate
      break
    }
    await sleep(200)
  }
  if (!server?.port) throw new Error('等待测试应用 server.json 超时')
  let health = null
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/health`)
      if (response.ok) {
        health = await response.json()
        if (!expectedVersion || health?.version === expectedVersion) break
      }
    } catch {
      // App is still starting.
    }
    await sleep(250)
  }
  return { child, server, health, config: readJson(path.join(dataDir, 'config.json')) }
}
const stopProcessTree = async (child) => {
  if (!child?.pid) return
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
    windowsHide: true,
    stdio: 'ignore'
  })
  await sleep(1200)
}
const createScenario = (label) => {
  clearEnvironment()
  const installDir = path.join(
    workRoot,
    `${label}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  )
  const dataDir = fs.mkdtempSync(path.join(tempRoot, `flowtask-v2711-${label}-data-`))
  const userDataDir = fs.mkdtempSync(path.join(tempRoot, `flowtask-v2711-${label}-user-`))
  return {
    label,
    installDir,
    dataDir,
    userDataDir,
    exe: path.join(installDir, '简程 FlowTask.exe'),
    bridge: path.join(installDir, 'resources', 'mcp-stdio', 'index.cjs'),
    hold: path.join(installDir, '简程 FlowTask.exe.flowtask-installer-hold')
  }
}
const cleanupScenario = (scenario) => {
  for (const target of [scenario.installDir, scenario.dataDir, scenario.userDataDir]) {
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
    } catch {
      // Best effort cleanup.
    }
  }
}
const startRespawner = async (scenario, label) => {
  const logPath = path.join(outDir, `${label}-respawn.jsonl`)
  const readyPath = path.join(outDir, `${label}-respawn.ready.json`)
  fs.rmSync(logPath, { force: true })
  fs.rmSync(readyPath, { force: true })
  const child = spawn(
    process.execPath,
    [
      respawnerPath,
      '--exe',
      scenario.exe,
      '--bridge',
      scenario.bridge,
      '--data',
      scenario.dataDir,
      '--log',
      logPath,
      '--ready',
      readyPath
    ],
    { stdio: 'ignore', windowsHide: true }
  )
  child.on('error', () => undefined)
  let ready = false
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (fs.existsSync(readyPath)) {
      ready = true
      break
    }
    await sleep(100)
  }
  return { child, logPath, readyPath, ready }
}
const readEvents = (logPath) => {
  try {
    return fs
      .readFileSync(logPath, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
for (const installer of [legacyInstaller, targetInstaller]) {
  if (!fs.existsSync(installer)) {
    process.stderr.write(`安装包不存在：${installer}\n`)
    process.exit(1)
  }
}
report.installers = {
  legacy: { path: legacyInstaller, version: readVersion(legacyInstaller) },
  target: { path: targetInstaller, version: readVersion(targetInstaller) }
}
check(
  report.installers.target.version?.includes(`${targetVersion}.0`),
  `目标安装包版本不是 ${targetVersion}.0：${report.installers.target.version}`
)

const backupDir = fs.mkdtempSync(path.join(tempRoot, 'flowtask-v2711-env-'))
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
const restoreEnvironment = () => {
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
      if (imported.status !== 0) {
        errors.push(`恢复 ${name} 注册表失败：${imported.stderr || imported.stdout}`)
      }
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
    if (value !== null && value !== undefined) {
      writeRegistryString(`${hive}\\${runKey}`, runValue, value)
    } else {
      run('reg', ['delete', `${hive}\\${runKey}`, '/v', runValue, '/f'])
    }
  }
  restoreDirectorySnapshot(path.join(localAppData, 'FlowTaskInstaller', 'state'), backup.stateDir)
  restoreDirectorySnapshot(path.join(localAppData, 'FlowTaskInstaller', 'handoff'), backup.handoffDir)
  fs.rmSync(path.join(localAppData, 'flowtask-installer-stop.pid'), { force: true })
  const restoredHkcu = readRegistryString(hkcuInstallKey, 'InstallLocation')
  const restoredHklm = readRegistryString(hklmInstallKey, 'InstallLocation')
  if ((restoredHkcu ?? null) !== (backup.originalHkcuLocation ?? null)) {
    errors.push(
      `恢复后的 HKCU 安装登记不一致：期望 ${backup.originalHkcuLocation ?? '不存在'}，实际 ${restoredHkcu ?? '不存在'}`
    )
  }
  if ((restoredHklm ?? null) !== (backup.originalHklmLocation ?? null)) {
    errors.push(
      `恢复后的 HKLM 安装登记不一致：期望 ${backup.originalHklmLocation ?? '不存在'}，实际 ${restoredHklm ?? '不存在'}`
    )
  }
  return errors
}

let respawner = null
let app = null
let holder = null
let holderReadyPath = null
let scenario = null

try {
  // Scenario A: DSH reconnect keeps trying while the installer updates.
  {
    const s = createScenario('respawn')
    scenario = s
    const result = { label: 'respawn-update-success' }
    report.scenarios.respawnUpdate = result
    const legacy = runInstaller(legacyInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'legacy-install')
    result.legacyInstall = legacy
    check(legacy.status === 0, `基线 2.7.10 安装失败：${legacy.status}`)
    check(readVersion(s.exe)?.includes(legacyVersion), `基线安装版本不是 ${legacyVersion}`)
    app = await launchInstalled(s.exe, s.dataDir, s.userDataDir, legacyVersion)
    check(app.health?.version === legacyVersion, `基线应用 /health 版本不是 ${legacyVersion}`)
    respawner = await startRespawner(s, 'respawn-success')
    result.respawnerReady = respawner.ready
    check(respawner.ready, 'DSH 兼容重连客户端未启动')
    await sleep(900)
    result.spawnsBeforeUpdate = readEvents(respawner.logPath).filter((event) => event.type === 'spawn').length
    check(result.spawnsBeforeUpdate >= 1, '更新前 MCP stdio 子进程未启动')

    const update = runInstaller(
      targetInstaller,
      [
        '/S',
        '/currentuser',
        '/update',
        `/expectedversion=${targetVersion}`,
        `/D=${s.installDir}`
      ],
      'target-update'
    )
    result.update = update
    check(update.status === 0, `保持 DSH 重连时更新失败，退出码 ${update.status}`)
    check(readVersion(s.exe)?.includes(targetVersion), `更新后版本不是 ${targetVersion}`)
    check(!fs.existsSync(s.hold), '更新成功后仍残留 .flowtask-installer-hold')
    const events = readEvents(respawner.logPath)
    result.spawnCount = events.filter((event) => event.type === 'spawn').length
    result.errorCount = events.filter((event) => event.type === 'error').length
    result.exitCount = events.filter((event) => event.type === 'exit').length
    check(result.spawnCount >= 2, 'DSH 兼容客户端没有继续尝试重连，验收无效')
    check(result.errorCount >= 1, '没有观察到可执行文件被占住后重连启动失败')
    const diagnosticPath = path.join(localAppData, 'FlowTaskInstaller', 'state', 'update-diagnostic.log')
    result.diagnosticTail = fs.existsSync(diagnosticPath)
      ? fs.readFileSync(diagnosticPath, 'utf8').split(/\r?\n/).filter(Boolean).slice(-20)
      : []
    check(
      result.diagnosticTail.some((line) => line.includes('held-app-executable')),
      '更新诊断中没有记录 held-app-executable'
    )
    await stopProcessTree(respawner.child)
    respawner = null
    await stopProcessTree(app.child)
    app = null
    app = await launchInstalled(s.exe, s.dataDir, s.userDataDir, targetVersion)
    result.updatedHealth = app.health
    check(app.health?.version === targetVersion, `更新后应用 /health 版本不是 ${targetVersion}`)
    await stopProcessTree(app.child)
    app = null
    cleanupScenario(s)
    scenario = null
  }

  // Scenario B: directory switch fails because a non-exe file is locked.
  // Rollback must restore the held executable before exiting.
  {
    const s = createScenario('rollback')
    scenario = s
    const result = { label: 'rollback-restores-held-exe' }
    report.scenarios.rollback = result
    const legacy = runInstaller(legacyInstaller, ['/S', '/currentuser', `/D=${s.installDir}`], 'legacy-install')
    result.legacyInstall = legacy
    check(legacy.status === 0, `回滚场景基线安装失败：${legacy.status}`)
    const heldFile = path.join(s.installDir, 'resources', 'app.asar')
    holderReadyPath = path.join(tempRoot, `flowtask-v2711-holder-${Date.now()}.ready`)
    fs.rmSync(holderReadyPath, { force: true })
    const holderScript = `$stream = [IO.File]::Open(${psQuote(heldFile)}, 'Open', 'Read', 'Read'); [IO.File]::WriteAllText(${psQuote(holderReadyPath)}, 'ready'); Start-Sleep -Seconds 300; $stream.Close()`
    holder = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', holderScript],
      { stdio: 'ignore', windowsHide: true }
    )
    holder.on('error', () => undefined)
    let holderReady = false
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (fs.existsSync(holderReadyPath)) {
        holderReady = true
        break
      }
      await sleep(100)
    }
    result.holderReady = holderReady
    check(holderReady, '文件占用 holder 未确认持锁')

    respawner = await startRespawner(s, 'respawn-rollback')
    result.respawnerReady = respawner.ready
    check(respawner.ready, '回滚场景 DSH 兼容重连客户端未启动')
    await sleep(900)

    const update = runInstaller(
      targetInstaller,
      [
        '/S',
        '/currentuser',
        '/update',
        `/expectedversion=${targetVersion}`,
        `/D=${s.installDir}`
      ],
      'target-update-rollback'
    )
    result.update = update
    check(update.status === 6, `文件占用时更新应退出 6，实际 ${update.status}`)
    check(readVersion(s.exe)?.includes(legacyVersion), `回滚后版本不是 ${legacyVersion}`)
    check(fs.existsSync(s.exe), '回滚后未还原被占住的 FlowTask.exe')
    check(!fs.existsSync(s.hold), '回滚后仍残留 .flowtask-installer-hold')
    check(
      !fs.existsSync(path.join(localAppData, 'FlowTaskInstaller', 'state', 'update.active')),
      '回滚后仍残留 update.active'
    )
    await stopProcessTree(respawner.child)
    respawner = null
    await stopProcessTree(holder)
    holder = null
    fs.rmSync(holderReadyPath, { force: true })
    holderReadyPath = null
    app = await launchInstalled(s.exe, s.dataDir, s.userDataDir, legacyVersion)
    result.rollbackHealth = app.health
    check(app.health?.version === legacyVersion, `回滚后应用 /health 版本不是 ${legacyVersion}`)
    await stopProcessTree(app.child)
    app = null
    cleanupScenario(s)
    scenario = null
  }
} finally {
  if (respawner) await stopProcessTree(respawner.child)
  if (holder) await stopProcessTree(holder)
  if (app) await stopProcessTree(app.child)
  if (holderReadyPath) fs.rmSync(holderReadyPath, { force: true })
  if (scenario) cleanupScenario(scenario)
  const restoreErrors = restoreEnvironment()
  report.environment.restoreErrors = restoreErrors
  report.environment.restored = restoreErrors.length === 0
  for (const error of restoreErrors) failures.push(error)
  report.finishedAt = new Date().toISOString()
  report.passed = failures.length === 0
  fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  if (!report.passed) process.exitCode = 1
}
