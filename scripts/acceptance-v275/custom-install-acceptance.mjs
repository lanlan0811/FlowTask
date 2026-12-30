// FlowTask v2.7.5 real Windows acceptance for custom installation directories:
//  1) Real WPF UI automation: select custom install, verify invalid path blocks
//     install, enter a valid custom directory, complete installation, verify files,
//     registry, /health and data retention, then uninstall via the registered entry;
//  2) All-users silent custom path regression (/S /allusers /D=<custom>).
// The script backs up and restores HKCU/HKLM registration, shortcuts, autostart
// values and installer state around both scenarios.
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
const version = '2.7.5'
const installer = path.resolve(
  process.argv[2] || path.join(root, 'apps', 'desktop', 'release', `FlowTask-${version}-x64.exe`)
)
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const tempRoot = os.tmpdir()
const acceptanceRoot = process.env.FLOWTASK_ACCEPTANCE_ROOT || 'D:\\'
if (!fs.existsSync(acceptanceRoot)) throw new Error(`验收根目录不存在：${acceptanceRoot}`)
const workRoot = fs.mkdtempSync(path.join(acceptanceRoot, 'flowtask-v275-custom-'))
const outDir = path.join(root, '.dsh', 'evidence', 'v2.7.5', 'custom-install')
const report = {
  startedAt: new Date().toISOString(),
  version,
  installer: {},
  scenarios: {},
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
function regQuery(key) {
  return run('reg', ['query', key]).status === 0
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
  const target = fs.mkdtempSync(path.join(tempRoot, 'flowtask-v275-custom-env-'))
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
async function runMonitored(command, args) {
  const beforeTemp = new Set(tempUninstallDirs())
  const startedAt = Date.now()
  const child = spawnSync(command, args, { windowsHide: true, timeout: 300000 })
  await sleep(3000)
  return {
    exitCode: child.status,
    durationMs: Date.now() - startedAt,
    remainingTempDirs: tempUninstallDirs().filter((name) => !beforeTemp.has(name))
  }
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
  return { server, health, config: readJson(path.join(dataDir, 'config.json')) }
}
async function launchInstalled(exePath, dataDir, userDataDir) {
  if (!fs.existsSync(exePath)) throw new Error(`已安装程序不存在：${exePath}`)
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
  const ready = await waitForHealth(dataDir, version)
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
      'x-flowtask-client': 'custom-install-acceptance-v275'
    },
    body: JSON.stringify({ title, description: 'custom-install-acceptance-v275' })
  })
  const body = await response.json()
  return { status: response.status, body }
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
  const dataDir = fs.mkdtempSync(path.join(tempRoot, `flowtask-v275-custom-${label}-data-`))
  const userDataDir = fs.mkdtempSync(path.join(tempRoot, `flowtask-v275-custom-${label}-user-`))
  return {
    label,
    installDir,
    installParent,
    dataDir,
    userDataDir,
    installedExe: path.join(installDir, '简程 FlowTask.exe'),
    frontend: path.join(installDir, 'resources', 'FlowTaskUninstall.exe'),
    engine: path.join(installDir, 'resources', 'FlowTaskUninstallEngine.exe'),
    dataMarker: path.join(dataDir, 'retention-marker.txt'),
    userMarker: path.join(userDataDir, 'retention-marker.txt')
  }
}
function cleanupScenario(scenario) {
  for (const target of [scenario.installDir, scenario.dataDir, scenario.userDataDir]) {
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
    } catch {
      // Best-effort cleanup of isolated test folders.
    }
  }
  try {
    for (const name of fs.readdirSync(scenario.installParent)) {
      if (name.startsWith('FlowTaskUpdate') || name.startsWith('FlowTaskUninstall-')) {
        fs.rmSync(path.join(scenario.installParent, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
      }
    }
  } catch {
    // Parent directory may already be gone.
  }
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
if (!fs.existsSync(installer)) {
  process.stderr.write(`安装包不存在：${installer}\n`)
  process.exit(1)
}
report.installer = {
  path: installer,
  bytes: fs.statSync(installer).size,
  sha256: sha256File(installer),
  versionInfo: readVersionInfo(installer)
}
check(
  JSON.stringify(report.installer.versionInfo).includes(`${version}.0`),
  `2.7.5 安装包 PE 版本不是 ${version}.0`
)

// Backup current environment.
const backupDir = fs.mkdtempSync(path.join(tempRoot, 'flowtask-v275-custom-backup-'))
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
  return errors
}

let currentScenario = null
try {
  // Scenario 1: real WPF UI custom install + invalid path validation.
  {
    const s = createScenario('wpf-custom')
    currentScenario = s
    const result = {}
    try {
      fs.writeFileSync(s.dataMarker, 'keep\n', 'utf8')
      fs.writeFileSync(s.userMarker, 'keep\n', 'utf8')
      const ui = run(
        'powershell.exe',
        [
          '-NoProfile',
          '-STA',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(root, 'scripts', 'acceptance-v275', 'wpf-custom-install.ps1'),
          installer,
          s.installDir,
          'C:\\Windows'
        ],
        { timeout: 360000 }
      )
      const outputLines = (ui.stdout ?? '').trim().split(/\r?\n/).filter(Boolean)
      let uiResult = null
      try {
        uiResult = JSON.parse(outputLines[outputLines.length - 1] ?? 'null')
      } catch {
        // Output may contain only a failure line.
      }
      result.ui = uiResult
      result.uiExitCode = ui.status
      result.uiStderr = (ui.stderr ?? '').slice(-1200)
      check(ui.status === 0 && uiResult !== null, `WPF 自定义安装 UI 自动化失败：${ui.stderr || ui.stdout}`)
      check(uiResult?.invalidDisabled === true, '非法自定义路径未禁用安装按钮')
      check(uiResult?.invalidErrorVisible === true, '非法自定义路径未显示内联错误')
      check(uiResult?.validEnabled === true, '合法自定义路径未恢复安装按钮')
      check(uiResult?.validErrorCleared === true, '合法自定义路径未清除错误提示')
      check(uiResult?.completed === true, 'WPF 自定义安装未到达完成状态')
      check(uiResult?.finished === true, 'WPF 自定义安装完成后窗口未正常退出')
      result.installedVersion = readVersionInfo(s.installedExe)
      result.location = readRegistryString(hkcuInstallKey, 'InstallLocation')
      result.displayVersion = readRegistryString(hkcuUninstallKey, 'DisplayVersion')
      result.uninstallString = readRegistryString(hkcuUninstallKey, 'UninstallString')
      result.quietUninstallString = readRegistryString(hkcuUninstallKey, 'QuietUninstallString')
      check(JSON.stringify(result.installedVersion).includes(version), 'WPF 自定义安装版本不是 2.7.5')
      check(
        (result.location ?? '').toLowerCase() === path.resolve(s.installDir).toLowerCase(),
        `WPF 自定义安装登记位置不正确：${result.location}`
      )
      check(result.displayVersion === version, `WPF 自定义安装卸载登记版本不是 ${version}：${result.displayVersion}`)
      check(
        typeof result.uninstallString === 'string' &&
          result.uninstallString.toLowerCase().includes('resources\\flowtaskuninstall.exe'),
        `WPF 自定义安装 UninstallString 未指向前端：${result.uninstallString}`
      )
      check(fs.existsSync(s.installedExe) && fs.existsSync(s.frontend) && fs.existsSync(s.engine), 'WPF 自定义安装缺少程序/卸载前端/恢复入口')
      const launched = await launchInstalled(s.installedExe, s.dataDir, s.userDataDir)
      try {
        result.health = launched.health
        check(launched.health?.version === version, `WPF 自定义安装 /health 版本不是 ${version}`)
        const created = await createTask(launched.server.port, launched.config?.apiToken, 'v2.7.5 自定义安装数据保留验证')
        check(created.status === 200 || created.status === 201, `WPF 自定义安装创建任务失败：HTTP ${created.status}`)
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
      const command = splitUninstallCommand(result.quietUninstallString)
      const uninstall = await runMonitored(command.executable, command.args)
      result.uninstall = uninstall
      check(uninstall.exitCode === 0, `WPF 自定义安装后静默卸载退出码不是 0：${uninstall.exitCode}`)
      check(!fs.existsSync(s.installDir), 'WPF 自定义安装后卸载未移除安装目录')
      check(!regQuery(hkcuInstallKey) && !regQuery(hkcuUninstallKey), 'WPF 自定义安装后卸载未清理登记')
      check(uninstall.remainingTempDirs.length === 0, `WPF 自定义安装后卸载残留临时目录：${uninstall.remainingTempDirs.join(', ')}`)
      check(fs.existsSync(path.join(s.dataDir, 'flowtask-v2.db')), 'WPF 自定义安装后卸载丢失数据库')
      check(fs.existsSync(s.dataMarker) && fs.existsSync(s.userMarker), 'WPF 自定义安装后卸载丢失数据保留标记')
      const configAfter = readJson(path.join(s.dataDir, 'config.json'))
      check(
        configAfter?.preferences?.autoCheckUpdates === false && configAfter?.preferences?.updateSource === 'gitcode',
        'WPF 自定义安装后卸载丢失设置'
      )
      check(readInstallerState('uninstall.active') === null, 'WPF 自定义安装后卸载残留 uninstall.active')
    } finally {
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.wpfCustomInstall = result
  }

  // Scenario 2: all-users silent custom path.
  {
    const s = createScenario('allusers-custom')
    currentScenario = s
    const result = {}
    try {
      fs.writeFileSync(s.dataMarker, 'keep\n', 'utf8')
      const install = run(installer, ['/S', '/allusers', `/D=${s.installDir}`], { timeout: 300000 })
      result.installExitCode = install.status
      result.installStderr = (install.stderr ?? '').slice(-1000)
      check(install.status === 0, `所有用户自定义路径安装退出码不是 0：${install.status}`)
      result.installedVersion = readVersionInfo(s.installedExe)
      result.location = readRegistryString(hklmInstallKey, 'InstallLocation')
      result.displayVersion = readRegistryString(hklmUninstallKey, 'DisplayVersion')
      result.quiet = readRegistryString(hklmUninstallKey, 'QuietUninstallString')
      check(JSON.stringify(result.installedVersion).includes(version), '所有用户自定义路径安装版本不是 2.7.5')
      check(
        (result.location ?? '').toLowerCase() === path.resolve(s.installDir).toLowerCase(),
        `所有用户自定义路径登记位置不正确：${result.location}`
      )
      check(result.displayVersion === version, `所有用户自定义路径登记版本不是 ${version}：${result.displayVersion}`)
      check(
        typeof result.quiet === 'string' &&
          result.quiet.toLowerCase().includes('resources\\flowtaskuninstall.exe') &&
          /\/allusers\b/i.test(result.quiet) &&
          /\/S\b/i.test(result.quiet),
        `所有用户自定义路径静默卸载入口不正确：${result.quiet}`
      )
      check(fs.existsSync(s.installedExe) && fs.existsSync(s.frontend) && fs.existsSync(s.engine), '所有用户自定义路径安装缺少程序/卸载前端/恢复入口')
      const launched = await launchInstalled(s.installedExe, s.dataDir, s.userDataDir)
      try {
        result.health = launched.health
        check(launched.health?.version === version, `所有用户自定义路径 /health 版本不是 ${version}`)
      } finally {
        await stopInstalled(launched.child)
      }
      const command = splitUninstallCommand(result.quiet)
      const uninstall = await runMonitored(command.executable, command.args)
      result.uninstall = uninstall
      check(uninstall.exitCode === 0, `所有用户自定义路径静默卸载退出码不是 0：${uninstall.exitCode}`)
      check(!fs.existsSync(s.installDir), '所有用户自定义路径卸载未移除安装目录')
      check(!regQuery(hklmInstallKey) && !regQuery(hklmUninstallKey), '所有用户自定义路径卸载未清理 HKLM 登记')
      check(uninstall.remainingTempDirs.length === 0, `所有用户自定义路径卸载残留临时目录：${uninstall.remainingTempDirs.join(', ')}`)
      check(fs.existsSync(s.dataMarker), '所有用户自定义路径卸载丢失数据保留标记')
    } finally {
      cleanupScenario(s)
      currentScenario = null
    }
    report.scenarios.allUsersCustomPath = result
  }
} catch (error) {
  failures.push(`自定义安装验收异常：${error instanceof Error ? error.stack || error.message : String(error)}`)
} finally {
  try {
    if (currentScenario) cleanupScenario(currentScenario)
    await sleep(1000)
    const restoreErrors = restoreEnvironment()
    if (restoreErrors.length > 0) {
      failures.push(...restoreErrors)
      report.restoreErrors = restoreErrors
    } else {
      report.environmentRestored = true
    }
    fs.rmSync(workRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
    if ((report.restoreErrors ?? []).length === 0) fs.rmSync(backupDir, { recursive: true, force: true })
  } catch (error) {
    report.cleanupWarnings = report.cleanupWarnings ?? []
    report.cleanupWarnings.push(`收尾处理失败：${error instanceof Error ? error.message : String(error)}`)
  }
  report.finishedAt = new Date().toISOString()
  report.passed = failures.length === 0
  fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stdout.write(`${report.passed ? 'PASS' : 'FAIL'} custom install acceptance report: ${path.join(outDir, 'report.json')}\n`)
  if (!report.passed) for (const failure of failures) process.stderr.write(`- ${failure}\n`)
  process.exitCode = report.passed ? 0 : 1
}
