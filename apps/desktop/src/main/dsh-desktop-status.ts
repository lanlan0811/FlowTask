import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { readFile, stat } from 'node:fs/promises'
import semver from 'semver'
import type {
  DshDesktopPluginState,
  DshDesktopState,
  DshDesktopStatus
} from '@flowtask/contracts'

const execFileAsync = promisify(execFile)

export const FLOWTASK_DSH_PACKAGE = 'flowtask-brainstorm-dsh'
const DESKTOP_PROFILE = 'desktop'
const DEFAULT_CACHE_TTL_MS = 10_000
const MAX_PROBE_OUTPUT_BYTES = 2 * 1024 * 1024

export interface DshDesktopProcessRecord {
  pid: number
  executablePath: string | null
  commandLine: string | null
}

export interface DshDesktopSystemSnapshot {
  processes: DshDesktopProcessRecord[]
  installations: string[]
}

export interface DshDesktopProbe {
  snapshot(): Promise<DshDesktopSystemSnapshot>
}

export interface DshDesktopTarget {
  installDir: string
  executablePath: string
  runtimeDir: string
  hostEntryPath: string
  cliPath: string
  desktopVersion: string
  profileDir: string
  dshHome: string
  source: 'running' | 'installed'
}

export interface DshDesktopContext {
  status: DshDesktopStatus
  /** 仅主进程使用；绝不通过 IPC 返回给渲染层。 */
  target: DshDesktopTarget | null
  /** DSH 正在运行时不启动另一个 DSH 可执行进程去安装插件。 */
  dshRunning?: boolean
}

interface ValidatedInstall {
  installDir: string
  executablePath: string
  runtimeDir: string
  hostEntryPath: string
  cliPath: string
  desktopVersion: string
}

interface BundledPluginManifest {
  name: string
  version: string
  enginesDsh: string | null
}

interface ProfileManifest {
  dependencies: Record<string, string>
  bundles: string[]
}

export interface DshDesktopStatusServiceOptions {
  pluginDirectory: string
  probe?: DshDesktopProbe
  homeDir?: string
  env?: NodeJS.ProcessEnv
  now?: () => number
  cacheTtlMs?: number
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function comparablePath(value: string): string {
  const resolved = path.resolve(value).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isPathInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function isPathInsideOrEqual(child: string, parent: string): boolean {
  return pathsEqual(child, parent) || isPathInside(child, parent)
}

function localDependencyDirectory(spec: string, profileDir: string): string | null {
  const match = /^(?:link|file):(.+)$/i.exec(spec.trim())
  if (!match) return null
  const value = match[1]?.trim().replace(/^["']|["']$/g, '') ?? ''
  if (!value) return null
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(profileDir, value)
}

/** 本地目录依赖是否仍指向 FlowTask 安装目录，而不是独立副本。 */
export function dshPluginDependencyIsCoupled(
  spec: string,
  pluginDirectory: string,
  profileDir: string
): boolean {
  const dependency = localDependencyDirectory(spec, profileDir)
  if (!dependency) return false
  const pluginRoot = path.resolve(pluginDirectory)
  return isPathInsideOrEqual(dependency, pluginRoot)
}

/**
 * Windows 的 CommandLine 是一个字符串；这里按 CommandLineToArgvW 的常用规则拆分，
 * 支持引号、空格、Unicode 和反斜杠转义，避免把一个含空格的安装路径拆错。
 */
export function parseWindowsCommandLine(commandLine: string): string[] {
  const args: string[] = []
  let current = ''
  let hasToken = false
  let inQuotes = false

  for (let index = 0; index < commandLine.length; ) {
    const character = commandLine[index]
    if (character === '\\') {
      let backslashes = 0
      while (commandLine[index] === '\\') {
        backslashes += 1
        index += 1
      }
      if (commandLine[index] === '"') {
        current += '\\'.repeat(Math.floor(backslashes / 2))
        if (backslashes % 2 === 1) {
          current += '"'
          hasToken = true
          index += 1
        } else if (inQuotes && commandLine[index + 1] === '"') {
          current += '"'
          hasToken = true
          index += 2
        } else {
          inQuotes = !inQuotes
          hasToken = true
          index += 1
        }
      } else {
        current += '\\'.repeat(backslashes)
        hasToken = true
      }
      continue
    }
    if (character === '"') {
      hasToken = true
      if (inQuotes && commandLine[index + 1] === '"') {
        current += '"'
        index += 2
      } else {
        inQuotes = !inQuotes
        index += 1
      }
      continue
    }
    if (!inQuotes && character && /\s/.test(character)) {
      if (hasToken) {
        args.push(current)
        current = ''
        hasToken = false
      }
      index += 1
      continue
    }
    current += character ?? ''
    hasToken = true
    index += 1
  }
  if (hasToken) args.push(current)
  return args
}

/** 解析默认 Windows 进程/卸载登记探针的 JSON 输出。 */
export function parseDshDesktopProbeOutput(output: string): DshDesktopSystemSnapshot {
  const parsed = asRecord(JSON.parse(output.replace(/^\uFEFF/, '').trim()))
  if (!parsed) throw new Error('DSH probe returned an invalid object')
  const processValues = Array.isArray(parsed.processes)
    ? parsed.processes
    : parsed.processes
      ? [parsed.processes]
      : []
  const processes: DshDesktopProcessRecord[] = []
  for (const item of processValues) {
    const row = asRecord(item)
    if (!row) continue
    const pid = typeof row.ProcessId === 'number' ? row.ProcessId : Number(row.ProcessId)
    if (!Number.isInteger(pid) || pid <= 0) continue
    processes.push({
      pid,
      executablePath: asNonEmptyString(row.ExecutablePath),
      commandLine: asNonEmptyString(row.CommandLine)
    })
  }
  const installationValues = Array.isArray(parsed.installations)
    ? parsed.installations
    : parsed.installations
      ? [parsed.installations]
      : []
  const installations = installationValues
    .map((item) => asNonEmptyString(item))
    .filter((item): item is string => item !== null)
  return { processes, installations }
}

/** 解析 WMIC `/format:list` 输出；字段值保留其全部等号和引号。 */
export function parseWmicProcessList(output: string): DshDesktopProcessRecord[] {
  const processes: DshDesktopProcessRecord[] = []
  let current: Partial<DshDesktopProcessRecord> = {}
  const flush = () => {
    if (
      typeof current.pid === 'number' &&
      Number.isInteger(current.pid) &&
      current.pid > 0 &&
      (current.commandLine !== undefined || current.executablePath !== undefined)
    ) {
      processes.push({
        pid: current.pid,
        commandLine: current.commandLine ?? null,
        executablePath: current.executablePath ?? null
      })
    }
    current = {}
  }
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    if (!line) {
      flush()
      continue
    }
    const separator = line.indexOf('=')
    if (separator < 0) continue
    const key = line.slice(0, separator).toLowerCase()
    const value = line.slice(separator + 1)
    if (key === 'commandline') current.commandLine = value || null
    else if (key === 'executablepath') current.executablePath = value || null
    else if (key === 'processid') {
      const pid = Number(value)
      if (Number.isInteger(pid) && pid > 0) current.pid = pid
    }
  }
  flush()
  return processes
}

const WINDOWS_PROBE_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$processes = @(Get-CimInstance Win32_Process -Filter "Name = 'DeepSeek Harness.exe'" | Select-Object ProcessId, ExecutablePath, CommandLine)
$installations = @()
foreach ($root in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
  $installations += @(Get-ItemProperty -Path $root | Where-Object { $_.DisplayName -eq 'DeepSeek Harness' -and $_.InstallLocation } | Select-Object -ExpandProperty InstallLocation)
}
@{ processes = $processes; installations = $installations } | ConvertTo-Json -Depth 4 -Compress
`

export class WindowsDshDesktopProbe implements DshDesktopProbe {
  async snapshot(): Promise<DshDesktopSystemSnapshot> {
    const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
    // WMIC 的启动与查询成本远低于 Windows PowerShell；只要它给出了带 Host 的进程表，
    // 就不必再启动 PowerShell 和 WMI。输出含非 UTF-8 字节、无 Host 或 WMIC 不可用时，
    // 仍回退到完整且支持 Unicode 的 PowerShell 探针。
    try {
      const wmic = path.join(systemRoot, 'System32', 'wbem', 'WMIC.exe')
      const fast = await execFileAsync(
        wmic,
        [
          'process',
          'where',
          "name='DeepSeek Harness.exe'",
          'get',
          'ProcessId,ExecutablePath,CommandLine',
          '/format:list'
        ],
        {
          encoding: 'buffer',
          windowsHide: true,
          timeout: 5_000,
          maxBuffer: MAX_PROBE_OUTPUT_BYTES
        }
      )
      const text = Buffer.isBuffer(fast.stdout)
        ? fast.stdout.toString('utf8')
        : String(fast.stdout ?? '')
      if (!text.includes('\uFFFD')) {
        const processes = parseWmicProcessList(text)
        if (processes.some((item) => item.commandLine && isHostProcessCommand(item.commandLine))) {
          return { processes, installations: [] }
        }
      }
    } catch {
      // WMIC 已从较新的 Windows 移除，或当前策略禁止它；继续用 PowerShell。
    }
    const powershell = path.join(
      systemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    const result = await execFileAsync(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROBE_SCRIPT],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: MAX_PROBE_OUTPUT_BYTES
      }
    )
    return parseDshDesktopProbeOutput(result.stdout)
  }
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

async function validateInstall(executablePath: string): Promise<ValidatedInstall | null> {
  if (!executablePath || !path.isAbsolute(executablePath)) return null
  if (path.basename(executablePath).toLowerCase() !== 'deepseek harness.exe') return null
  const installDir = path.dirname(executablePath)
  if (!(await isFile(executablePath))) return null
  const runtimeDir = path.join(installDir, 'resources', 'app.asar', 'dsh')
  const hostEntryPath = path.join(
    runtimeDir,
    'node_modules',
    '@deepseek-ai',
    'dsh-desktop-host',
    'lib',
    'index.js'
  )
  const cliPath = path.join(
    runtimeDir,
    'node_modules',
    '@deepseek-ai',
    'dsh-desktop-host',
    'lib',
    'cli.js'
  )
  const dshManifestPath = path.join(
    runtimeDir,
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'package.json'
  )
  if (!(await isFile(cliPath)) || !(await isFile(hostEntryPath))) return null
  try {
    const manifest = asRecord(JSON.parse(await readFile(dshManifestPath, 'utf8')))
    if (!manifest || manifest.name !== '@deepseek-ai/dsh') return null
    const desktopVersion = asNonEmptyString(manifest.version)
    if (!desktopVersion || !semver.valid(desktopVersion)) return null
    return {
      installDir,
      executablePath,
      runtimeDir,
      hostEntryPath,
      cliPath,
      desktopVersion
    }
  } catch {
    return null
  }
}

function profileHomeFromDir(profileDir: string): { profileDir: string; dshHome: string } | null {
  if (path.basename(profileDir).toLowerCase() !== DESKTOP_PROFILE) return null
  if (path.basename(path.dirname(profileDir)).toLowerCase() !== 'profiles') return null
  return { profileDir: path.resolve(profileDir), dshHome: path.resolve(path.dirname(profileDir), '..') }
}

function pathsEqual(left: string, right: string): boolean {
  return comparablePath(left) === comparablePath(right)
}

function isHostProcessCommand(commandLine: string): boolean {
  return /dsh-desktop-host[\\/]lib[\\/]index\.js/i.test(commandLine)
}

async function targetFromHostProcess(
  record: DshDesktopProcessRecord
): Promise<DshDesktopTarget | 'invalid' | null> {
  if (!record.commandLine || !isHostProcessCommand(record.commandLine)) return null
  if (!record.executablePath) return 'invalid'
  const install = await validateInstall(record.executablePath)
  if (!install) return 'invalid'
  const args = parseWindowsCommandLine(record.commandLine)
  const hostIndex = args.findIndex((argument) => {
    try {
      return pathsEqual(argument, install.hostEntryPath)
    } catch {
      return false
    }
  })
  if (hostIndex < 0) return 'invalid'
  const runtimeDir = args[hostIndex + 1]
  const profileDir = args[hostIndex + 2]
  if (!runtimeDir || !profileDir || !pathsEqual(runtimeDir, install.runtimeDir)) return 'invalid'
  const profile = profileHomeFromDir(profileDir)
  if (!profile) return 'invalid'
  if (profile.dshHome && !isPathInside(profile.profileDir, profile.dshHome)) return 'invalid'
  return {
    installDir: install.installDir,
    executablePath: install.executablePath,
    runtimeDir: install.runtimeDir,
    hostEntryPath: install.hostEntryPath,
    cliPath: install.cliPath,
    desktopVersion: install.desktopVersion,
    profileDir: profile.profileDir,
    dshHome: profile.dshHome,
    source: 'running'
  }
}

function resolveDefaultDshHome(options: DshDesktopStatusServiceOptions): string {
  const override = asNonEmptyString(options.env?.DSH_HOME)
  if (override) return path.resolve(override)
  return path.join(path.resolve(options.homeDir ?? os.homedir()), '.dsh')
}

export async function pluginManifestFromDirectory(
  directory: string,
  packageName: string
): Promise<BundledPluginManifest | null> {
  try {
    const row = asRecord(JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8')))
    if (!row || row.name !== packageName) return null
    const version = asNonEmptyString(row.version)
    if (!version || !semver.valid(version)) return null
    const engines = asRecord(row.engines)
    return { name: row.name, version, enginesDsh: asNonEmptyString(engines?.dsh) }
  } catch {
    return null
  }
}

async function pluginManifestFrom(directory: string): Promise<BundledPluginManifest | null> {
  return pluginManifestFromDirectory(directory, FLOWTASK_DSH_PACKAGE)
}

async function readProfileManifest(profileDir: string): Promise<ProfileManifest | 'missing' | 'invalid'> {
  let text: string
  try {
    text = await readFile(path.join(profileDir, 'package.json'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'
    return 'invalid'
  }
  try {
    const row = asRecord(JSON.parse(text))
    if (!row) return 'invalid'
    const dsh = asRecord(row.dsh)
    const profile = asRecord(dsh?.profile)
    const dependencies = asRecord(row.dependencies)
    const bundles = asStringArray(profile?.bundles)
    const normalizedDependencies: Record<string, string> = {}
    if (dependencies) {
      for (const [name, value] of Object.entries(dependencies)) {
        if (typeof value === 'string') normalizedDependencies[name] = value
      }
    }
    return { dependencies: normalizedDependencies, bundles }
  } catch {
    return 'invalid'
  }
}

export async function installedPluginVersion(
  profileDir: string,
  packageName: string
): Promise<string | null> {
  try {
    const manifest = asRecord(
      JSON.parse(
        await readFile(
          path.join(profileDir, 'node_modules', packageName, 'package.json'),
          'utf8'
        )
      )
    )
    if (!manifest || manifest.name !== packageName) return null
    const version = asNonEmptyString(manifest.version)
    return version && semver.valid(version) ? version : null
  } catch {
    return null
  }
}

async function installedVersionOf(profileDir: string): Promise<string | null> {
  return installedPluginVersion(profileDir, FLOWTASK_DSH_PACKAGE)
}

function statusWithoutPlugin(
  state: Exclude<DshDesktopState, 'ready'>,
  desktopVersion: string | null,
  reason: string
): DshDesktopContext {
  return {
    status: {
      state,
      desktopVersion,
      installedVersion: null,
      pluginState: null,
      canInstall: false,
      reason
    },
    target: null
  }
}

function compatible(desktopVersion: string, enginesDsh: string | null): boolean {
  if (!enginesDsh) return true
  try {
    return semver.satisfies(desktopVersion, enginesDsh, { includePrerelease: true })
  } catch {
    return false
  }
}

function pluginReason(pluginState: DshDesktopPluginState | null, desktopVersion: string, enginesDsh: string | null, installedVersion: string | null): string | null {
  switch (pluginState) {
    case 'missing':
      return '尚未安装到 DSH。'
    case 'current':
      return '已安装并启用。'
    case 'outdated':
      return `已安装 ${installedVersion ?? '旧版本'}，可更新到当前 FlowTask 随附版本。`
    case 'disabled':
      return '已安装，但未在 DSH 中启用；请在 DSH 的插件页启用。'
    case 'broken':
      return 'DSH 中的插件安装不完整，可尝试修复安装。'
    case 'incompatible':
      return `当前 DSH ${desktopVersion} 不满足插件要求的 ${enginesDsh ?? '版本范围'}。请更新插件或升级 DSH。`
    case 'source-missing':
      return '当前 FlowTask 随附的插件不完整，无法安装。请重新安装 FlowTask。'
    default:
      return null
  }
}

export interface BundledPluginInspection {
  version: string | null
  installedVersion: string | null
  pluginState: DshDesktopPluginState | null
  canInstall: boolean
  reason: string | null
  enginesDsh: string | null
  compatible: boolean
}

/** 在已经解析出的 DSH Desktop 目标上检查一个随包插件，不重复探测进程。 */
export async function inspectPluginAtTarget(options: {
  target: DshDesktopTarget
  pluginDirectory: string
  packageName: string
  dshRunning: boolean
}): Promise<BundledPluginInspection> {
  const profile = await readProfileManifest(options.target.profileDir)
  if (profile === 'missing' || profile === 'invalid') {
    return {
      version: null,
      installedVersion: null,
      pluginState: null,
      canInstall: false,
      reason: profile === 'missing'
        ? '请先启动一次 DSH Desktop，初始化桌面配置后重试。'
        : 'DSH Desktop 的 profile 清单无法读取，请检查 DSH 或稍后重试。',
      enginesDsh: null,
      compatible: false
    }
  }
  const bundled = await pluginManifestFromDirectory(options.pluginDirectory, options.packageName)
  const installedVersion = await installedPluginVersion(options.target.profileDir, options.packageName)
  if (!bundled) {
    return {
      version: null,
      installedVersion,
      pluginState: 'source-missing',
      canInstall: false,
      reason: pluginReason('source-missing', options.target.desktopVersion, null, installedVersion),
      enginesDsh: null,
      compatible: false
    }
  }
  const dependency = Object.prototype.hasOwnProperty.call(profile.dependencies, options.packageName)
  const enabled = profile.bundles.includes(options.packageName)
  let pluginState: DshDesktopPluginState
  if (!dependency && !enabled && installedVersion === null) pluginState = 'missing'
  else if (!dependency || installedVersion === null) pluginState = 'broken'
  else if (!enabled) pluginState = 'disabled'
  else if (installedVersion !== bundled.version) pluginState = 'outdated'
  else pluginState = 'current'
  const dependencySpec = profile.dependencies[options.packageName]
  const coupledToInstall =
    pluginState === 'current' &&
    dependencySpec !== undefined &&
    dshPluginDependencyIsCoupled(dependencySpec, options.pluginDirectory, options.target.profileDir)
  if (coupledToInstall) pluginState = 'outdated'
  const isCompatible = compatible(options.target.desktopVersion, bundled.enginesDsh)
  if (!isCompatible) pluginState = 'incompatible'
  const installable =
    pluginState === 'missing' || pluginState === 'outdated' || pluginState === 'broken'
  return {
    version: bundled.version,
    installedVersion,
    pluginState,
    canInstall: installable && !options.dshRunning,
    reason: installable && options.dshRunning
      ? '请先完全退出 DSH，再安装或更新插件，避免安装进程占用 DSH 更新。'
      : coupledToInstall
        ? 'DSH 插件当前链接到 FlowTask 安装目录；请重新安装以改用 FlowTask 管理的独立副本。'
        : pluginReason(pluginState, options.target.desktopVersion, bundled.enginesDsh, installedVersion),
    enginesDsh: bundled.enginesDsh,
    compatible: isCompatible
  }
}

export class DshDesktopStatusService {
  private readonly probe: DshDesktopProbe
  private readonly now: () => number
  private readonly cacheTtlMs: number
  private cache: { at: number; context: DshDesktopContext } | null = null
  private pending: Promise<DshDesktopContext> | null = null

  constructor(private readonly options: DshDesktopStatusServiceOptions) {
    this.probe = options.probe ?? new WindowsDshDesktopProbe()
    this.now = options.now ?? (() => Date.now())
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  }

  invalidate(): void {
    this.cache = null
  }

  async inspect(options: { fresh?: boolean } = {}): Promise<DshDesktopContext> {
    if (!options.fresh && this.cache && this.now() - this.cache.at < this.cacheTtlMs) {
      return this.cache.context
    }
    if (this.pending) return this.pending
    this.pending = this.resolve()
    try {
      const context = await this.pending
      this.cache = { at: this.now(), context }
      return context
    } finally {
      this.pending = null
    }
  }

  private async resolve(): Promise<DshDesktopContext> {
    if (process.platform !== 'win32') {
      return statusWithoutPlugin('unsupported', null, '一键安装仅支持 Windows 上的 DSH Desktop。')
    }
    let snapshot: DshDesktopSystemSnapshot
    try {
      snapshot = await this.probe.snapshot()
    } catch {
      return statusWithoutPlugin('error', null, '暂时无法读取 DSH Desktop 状态，请重试。')
    }

    const hostCandidates: DshDesktopTarget[] = []
    let invalidHost = false
    for (const record of snapshot.processes) {
      if (!record.commandLine || !isHostProcessCommand(record.commandLine)) {
        continue
      }
      const parsed = await targetFromHostProcess(record)
      if (parsed === 'invalid') invalidHost = true
      else if (parsed) hostCandidates.push(parsed)
    }
    const uniqueHosts = new Map<string, DshDesktopTarget>()
    for (const candidate of hostCandidates) {
      uniqueHosts.set(`${comparablePath(candidate.installDir)}|${comparablePath(candidate.profileDir)}`, candidate)
    }
    let target: DshDesktopTarget | null = null
    if (uniqueHosts.size > 1) {
      const preferredProfile = path.join(
        resolveDefaultDshHome(this.options),
        'profiles',
        DESKTOP_PROFILE
      )
      const matching = [...uniqueHosts.values()].filter((candidate) =>
        pathsEqual(candidate.profileDir, preferredProfile)
      )
      if (matching.length === 1) target = matching[0] ?? null
      else {
        return statusWithoutPlugin('ambiguous', null, '检测到多个 DSH Desktop 目标，请只保留一个正在使用的实例后重试。')
      }
    } else if (uniqueHosts.size === 1) {
      target = [...uniqueHosts.values()][0] ?? null
    } else if (invalidHost) {
      return statusWithoutPlugin('unsupported', null, '当前 DSH Desktop 的启动结构不受支持，请更新 DSH 或改用 DSH 自身的插件页。')
    }
    if (target && invalidHost) {
      return statusWithoutPlugin('unsupported', target.desktopVersion, '检测到无法识别的 DSH Desktop 实例，请更新 DSH 或改用 DSH 自身的插件页。')
    }

    if (!target) {
      const installDirs = new Map<string, string>()
      for (const installDir of snapshot.installations) {
        if (!installDir) continue
        const resolved = path.resolve(installDir)
        installDirs.set(comparablePath(resolved), resolved)
      }
      if (installDirs.size === 0) {
        return statusWithoutPlugin('not-found', null, '未检测到可用的 DSH Desktop 安装。')
      }
      if (installDirs.size > 1) {
        return statusWithoutPlugin('ambiguous', null, '检测到多套 DSH Desktop 安装，请只保留一个正在使用的实例后重试。')
      }
      const onlyDir = [...installDirs.values()][0]
      if (!onlyDir) return statusWithoutPlugin('not-found', null, '未检测到可用的 DSH Desktop 安装。')
      const executablePath = path.join(onlyDir, 'DeepSeek Harness.exe')
      const install = await validateInstall(executablePath)
      if (!install) {
        return statusWithoutPlugin('unsupported', null, '当前 DSH Desktop 的安装结构不受支持，请更新 DSH 或改用 DSH 自身的插件页。')
      }
      const defaultProfile = path.join(resolveDefaultDshHome(this.options), 'profiles', DESKTOP_PROFILE)
      target = {
        installDir: install.installDir,
        executablePath: install.executablePath,
        runtimeDir: install.runtimeDir,
        hostEntryPath: install.hostEntryPath,
        cliPath: install.cliPath,
        desktopVersion: install.desktopVersion,
        profileDir: defaultProfile,
        dshHome: path.dirname(path.dirname(defaultProfile)),
        source: 'installed'
      }
    }

    const profile = await readProfileManifest(target.profileDir)
    if (profile === 'missing') {
      return {
        status: {
          state: 'uninitialized',
          desktopVersion: target.desktopVersion,
          installedVersion: null,
          pluginState: null,
          canInstall: false,
          reason: '请先启动一次 DSH Desktop，初始化桌面配置后重试。'
        },
        target: null
      }
    }
    if (profile === 'invalid') {
      return statusWithoutPlugin('error', target.desktopVersion, 'DSH Desktop 的 profile 清单无法读取，请检查 DSH 或稍后重试。')
    }

    const bundled = await pluginManifestFrom(this.options.pluginDirectory)
    if (!bundled) {
      const installedVersion = await installedVersionOf(target.profileDir)
      return {
        status: {
          state: 'ready',
          desktopVersion: target.desktopVersion,
          installedVersion,
          pluginState: 'source-missing',
          canInstall: false,
          reason: pluginReason('source-missing', target.desktopVersion, null, installedVersion)
        },
        target
      }
    }

    const dependency = Object.prototype.hasOwnProperty.call(profile.dependencies, FLOWTASK_DSH_PACKAGE)
    const enabled = profile.bundles.includes(FLOWTASK_DSH_PACKAGE)
    const installedVersion = await installedVersionOf(target.profileDir)
    let pluginState: DshDesktopPluginState
    if (!dependency && !enabled && installedVersion === null) {
      pluginState = 'missing'
    } else if (!dependency || installedVersion === null) {
      pluginState = 'broken'
    } else if (!enabled) {
      pluginState = 'disabled'
    } else if (installedVersion !== bundled.version) {
      pluginState = 'outdated'
    } else {
      pluginState = 'current'
    }
    const dependencySpec = profile.dependencies[FLOWTASK_DSH_PACKAGE]
    const coupledToInstall =
      pluginState === 'current' &&
      dependencySpec !== undefined &&
      dshPluginDependencyIsCoupled(dependencySpec, this.options.pluginDirectory, target.profileDir)
    if (coupledToInstall) pluginState = 'outdated'
    if (!compatible(target.desktopVersion, bundled.enginesDsh)) {
      pluginState = 'incompatible'
    }

    const installable =
      pluginState === 'missing' || pluginState === 'outdated' || pluginState === 'broken'
    const dshRunning = snapshot.processes.length > 0
    return {
      status: {
        state: 'ready',
        desktopVersion: target.desktopVersion,
        installedVersion,
        pluginState,
        canInstall: installable && !dshRunning,
        reason:
          installable && dshRunning
            ? '请先完全退出 DSH，再安装或更新插件，避免安装进程占用 DSH 更新。'
            : coupledToInstall
              ? 'DSH 插件当前链接到 FlowTask 安装目录；请重新安装以改用 FlowTask 管理的独立副本。'
              : pluginReason(pluginState, target.desktopVersion, bundled.enginesDsh, installedVersion)
      },
      target,
      dshRunning
    }
  }
}
