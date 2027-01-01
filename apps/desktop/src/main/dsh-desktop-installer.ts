import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FlowTaskError } from '@flowtask/core'
import {
  FLOWTASK_DSH_PACKAGE,
  type DshDesktopContext,
  type DshDesktopTarget
} from './dsh-desktop-status'

const MAX_CAPTURE_BYTES = 32 * 1024
const DEFAULT_TIMEOUT_MS = 180_000
const DEFAULT_KILL_GRACE_MS = 5_000
const DSH_PLUGIN_STAGE_MARKER = '.flowtask-source-hash'

export interface DshCliProcessRequest {
  executablePath: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
  signal?: AbortSignal
}

export interface DshCliProcessResult {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  spawnFailed: boolean
}

export type DshCliRunner = (request: DshCliProcessRequest) => Promise<DshCliProcessResult>

export interface DshInstallerStatusSource {
  inspect(options?: { fresh?: boolean }): Promise<DshDesktopContext>
  invalidate(): void
}

export interface DshDesktopInstallerOptions {
  status: DshInstallerStatusSource
  pluginDirectory: string
  packageName?: string
  env?: NodeJS.ProcessEnv
  runner?: DshCliRunner
  timeoutMs?: number
  stagingRoot?: string
  stagePlugin?: (sourceDirectory: string, stagingRoot: string, packageName?: string) => Promise<string>
}

const ALLOWED_ENV_KEYS = new Set([
  'path',
  'pathext',
  'systemroot',
  'windir',
  'comspec',
  'userprofile',
  'homedrive',
  'homepath',
  'appdata',
  'localappdata',
  'temp',
  'tmp',
  'programdata',
  'programfiles',
  'programfiles(x86)',
  'commonprogramfiles',
  'commonprogramfiles(x86)',
  'number_of_processors',
  'processor_architecture',
  'os',
  'lang',
  'lc_all',
  'https_proxy',
  'http_proxy',
  'all_proxy',
  'no_proxy',
  'node_extra_ca_certs',
  'ssl_cert_file',
  'ssl_cert_dir'
])

function appendTail(current: string, chunk: string): string {
  const next = current + chunk
  return next.length > MAX_CAPTURE_BYTES ? next.slice(-MAX_CAPTURE_BYTES) : next
}

function taskkillPath(): string {
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  return path.join(systemRoot, 'System32', 'taskkill.exe')
}

function killProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    try {
      const killer = spawn(taskkillPath(), ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        shell: false,
        stdio: 'ignore'
      })
      killer.once('error', finish)
      killer.once('close', finish)
    } catch {
      finish()
    }
  })
}

/** 真实子进程运行器；Windows 上超时会终止该操作自己的进程树后再结算。 */
export const runDshCliProcess: DshCliRunner = (request) =>
  new Promise((resolve) => {
    if (request.signal?.aborted) {
      resolve({ exitCode: null, stdout: '', stderr: '', timedOut: true, spawnFailed: false })
      return
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(request.executablePath, request.args, {
        cwd: request.cwd,
        env: request.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch {
      resolve({ exitCode: null, stdout: '', stderr: '', timedOut: false, spawnFailed: true })
      return
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    const timers: { timeout?: NodeJS.Timeout; killFallback?: NodeJS.Timeout } = {}

    const finish = (result: DshCliProcessResult) => {
      if (settled) return
      settled = true
      if (timers.timeout) clearTimeout(timers.timeout)
      if (timers.killFallback) clearTimeout(timers.killFallback)
      request.signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => {
      if (settled) return
      timedOut = true
      const pid = child.pid
      const finishCancelled = () =>
        finish({ exitCode: null, stdout, stderr, timedOut: true, spawnFailed: false })
      if (pid) {
        void killProcessTree(pid).finally(finishCancelled)
        if (!settled) timers.killFallback = setTimeout(finishCancelled, DEFAULT_KILL_GRACE_MS)
      } else {
        finishCancelled()
      }
    }
    request.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout = appendTail(stdout, chunk)
    })
    child.stderr?.on('data', (chunk: string) => {
      stderr = appendTail(stderr, chunk)
    })
    child.once('error', () => {
      finish({ exitCode: null, stdout, stderr, timedOut, spawnFailed: true })
    })
    child.once('close', (exitCode) => {
      finish({ exitCode, stdout, stderr, timedOut, spawnFailed: false })
    })
    timers.timeout = setTimeout(() => {
      if (settled) return
      timedOut = true
      const pid = child.pid
      const finishTimedOut = () => {
        if (!settled) child.kill()
        finish({ exitCode: null, stdout, stderr, timedOut: true, spawnFailed: false })
      }
      if (pid) {
        void killProcessTree(pid).finally(finishTimedOut)
        if (!settled) timers.killFallback = setTimeout(finishTimedOut, DEFAULT_KILL_GRACE_MS)
      } else {
        finishTimedOut()
      }
    }, request.timeoutMs)
  })

/**
 * 构造 DSH Desktop CLI 所需的参数。全部值来自已核对的安装与插件目录，渲染层不参与。
 */
export function buildDshPluginInstallArgs(target: DshDesktopTarget, pluginDirectory: string): string[] {
  return [
    '--expose-internals',
    target.cliPath,
    'plugin',
    '--profile',
    'desktop',
    'add',
    pluginDirectory
  ]
}

/** 仅传递 DSH CLI 运行所需的系统变量，显式设置本次目标的 DSH_HOME。 */
export function buildDshCliEnvironment(
  source: NodeJS.ProcessEnv,
  target: DshDesktopTarget
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {}
  const seen = new Set<string>()
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') continue
    const lower = key.toLowerCase()
    if (!ALLOWED_ENV_KEYS.has(lower) || seen.has(lower)) continue
    seen.add(lower)
    environment[key] = value
  }
  environment.DSH_HOME = target.dshHome
  environment.ELECTRON_RUN_AS_NODE = '1'
  return environment
}

export function defaultDshPluginStagingRoot(env: NodeJS.ProcessEnv): string {
  const localAppData = env.LOCALAPPDATA?.trim()
  if (localAppData) return path.join(localAppData, 'FlowTask', 'dsh-plugin')
  if (process.platform === 'win32') {
    return path.join(os.homedir(), 'AppData', 'Local', 'FlowTask', 'dsh-plugin')
  }
  const cache = env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), '.cache')
  return path.join(cache, 'FlowTask', 'dsh-plugin')
}

async function hashPluginTree(directory: string): Promise<string> {
  const hash = createHash('sha256')
  const walk = async (current: string, relative: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true })
    entries.sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )
    for (const entry of entries) {
      const nextRelative = relative ? `${relative}/${entry.name}` : entry.name
      const fullPath = path.join(current, entry.name)
      if (entry.isSymbolicLink()) {
        throw new Error(`随包 DSH 插件包含不支持的符号链接：${nextRelative}`)
      }
      if (entry.isDirectory()) {
        hash.update(`D:${nextRelative}\0`)
        await walk(fullPath, nextRelative)
      } else if (entry.isFile()) {
        const data = await readFile(fullPath)
        hash.update(`F:${nextRelative}\0${data.byteLength}\0`)
        hash.update(data)
      }
    }
  }
  await walk(directory, '')
  return hash.digest('hex')
}

async function stagedPluginMatches(
  target: string,
  sourceHash: string,
  packageName: string
): Promise<boolean> {
  try {
    const marker = (await readFile(path.join(target, DSH_PLUGIN_STAGE_MARKER), 'utf8')).trim()
    const manifest = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8')) as {
      name?: unknown
    }
    return marker === sourceHash && manifest.name === packageName
  } catch {
    return false
  }
}

/**
 * 把随包插件复制到 FlowTask 自己管理的独立目录，再交给 DSH 官方 CLI。
 * DSH 对本地目录会写入 `link:` 依赖；直接传安装目录内的插件会让 DSH
 * 运行时绑定到 FlowTask 的安装目录，卸载/覆盖更新时形成不必要的耦合。
 * 目录按源码内容寻址，同一构建可复用；旧版本副本不会被覆盖。
 */
export async function stageDshPluginDirectory(
  sourceDirectory: string,
  stagingRoot: string,
  packageName: string = FLOWTASK_DSH_PACKAGE
): Promise<string> {
  const source = path.resolve(sourceDirectory)
  const root = path.resolve(stagingRoot)
  const manifest = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8')) as {
    name?: unknown
    version?: unknown
  }
  if (manifest.name !== packageName || typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('随包 DSH 插件清单无效')
  }
  const sourceHash = await hashPluginTree(source)
  const safeVersion = manifest.version.trim().replace(/[^0-9A-Za-z._-]/g, '_')
  const canonicalName = `${safeVersion}-${sourceHash.slice(0, 16)}`
  await mkdir(root, { recursive: true })
  const canonicalTarget = path.join(root, canonicalName)
  if (await stagedPluginMatches(canonicalTarget, sourceHash, packageName)) return canonicalTarget

  const tempParent = await mkdtemp(path.join(root, '.staging-'))
  const tempPlugin = path.join(tempParent, 'plugin')
  try {
    await cp(source, tempPlugin, { recursive: true, dereference: true })
    await writeFile(path.join(tempPlugin, DSH_PLUGIN_STAGE_MARKER), `${sourceHash}\n`, 'utf8')
    try {
      await rename(tempPlugin, canonicalTarget)
      return canonicalTarget
    } catch {
      if (await stagedPluginMatches(canonicalTarget, sourceHash, packageName)) return canonicalTarget
      const fallbackTarget = path.join(root, `${canonicalName}-${randomUUID().slice(0, 8)}`)
      await rename(tempPlugin, fallbackTarget)
      return fallbackTarget
    }
  } finally {
    await rm(tempParent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined)
  }
}

export type DshInstallFailureReason =
  | 'DSH_NOT_READY'
  | 'DSH_ALREADY_DISABLED'
  | 'DSH_INCOMPATIBLE'
  | 'DSH_SOURCE_MISSING'
  | 'DSH_RUNNING'
  | 'DSH_INSTALL_TIMEOUT'
  | 'DSH_SPAWN_FAILED'
  | 'DSH_BUSY'
  | 'DSH_INCOMPATIBLE_INSTALL'
  | 'DSH_INSTALL_FAILED'
  | 'DSH_VERIFY_FAILED'

function installError(
  reason: DshInstallFailureReason,
  message: string,
  details: Record<string, unknown> = {}
): FlowTaskError {
  return new FlowTaskError('STATE_CONFLICT', message, { reason, ...details })
}

function classifyDshFailure(stderr: string, stdout: string): DshInstallFailureReason {
  const output = `${stderr}\n${stdout}`.toLowerCase()
  if (/incompatible with dsh|incompatible-version/.test(output)) return 'DSH_INCOMPATIBLE_INSTALL'
  if (/file_lock_timeout|writer lock|locked by another|being written/.test(output)) return 'DSH_BUSY'
  return 'DSH_INSTALL_FAILED'
}

function installFailureMessage(reason: DshInstallFailureReason): string {
  switch (reason) {
    case 'DSH_INSTALL_TIMEOUT':
      return 'DSH 插件安装超时，请在确认 DSH 无其他插件操作后重试。'
    case 'DSH_SPAWN_FAILED':
      return '无法启动 DSH 的官方安装程序，请确认 DSH Desktop 仍可用。'
    case 'DSH_BUSY':
      return 'DSH 正在处理其他插件操作或配置被占用，请稍后重试。'
    case 'DSH_INCOMPATIBLE_INSTALL':
      return 'DSH 拒绝了当前插件，因为版本不兼容。请更新 FlowTask 或 DSH 后重试。'
    case 'DSH_RUNNING':
      return 'DSH 正在运行。请先完全退出 DSH，再安装或更新插件，避免占用 DSH 的更新进程。'
    case 'DSH_VERIFY_FAILED':
      return '安装命令已返回，但 DSH 尚未记录正确的插件版本和启用状态。请重新检测后再试。'
    default:
      return 'DSH 插件安装失败，请稍后重试或查看 DSH 插件管理器日志。'
  }
}

export class DshDesktopInstaller {
  private readonly status: DshInstallerStatusSource
  private readonly pluginDirectory: string
  private readonly packageName: string
  private readonly env: NodeJS.ProcessEnv
  private readonly runner: DshCliRunner
  private readonly timeoutMs: number
  private readonly stagingRoot: string
  private readonly stagePlugin: (sourceDirectory: string, stagingRoot: string, packageName?: string) => Promise<string>
  private active: Promise<DshDesktopContext> | null = null
  private activeController: AbortController | null = null

  constructor(options: DshDesktopInstallerOptions) {
    this.status = options.status
    this.pluginDirectory = path.resolve(options.pluginDirectory)
    this.packageName = options.packageName ?? FLOWTASK_DSH_PACKAGE
    this.env = options.env ?? process.env
    this.runner = options.runner ?? runDshCliProcess
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.stagingRoot = path.resolve(
      options.stagingRoot ?? defaultDshPluginStagingRoot(this.env)
    )
    this.stagePlugin = options.stagePlugin ?? stageDshPluginDirectory
  }

  /** 同一时刻只启动一个官方安装进程；重复调用共享同一结果。 */
  install(): Promise<DshDesktopContext> {
    if (this.active) return this.active
    const controller = new AbortController()
    this.activeController = controller
    const operation = this.performInstall(controller.signal)
    this.active = operation
    operation.then(
      () => {
        if (this.active === operation) this.active = null
        if (this.activeController === controller) this.activeController = null
      },
      () => {
        if (this.active === operation) this.active = null
        if (this.activeController === controller) this.activeController = null
      }
    )
    return operation
  }

  /** 应用退出或用户取消时结束自己启动的 DSH CLI，不按进程名误杀 DSH。 */
  async cancel(): Promise<void> {
    this.activeController?.abort()
    await this.active?.catch(() => undefined)
  }

  private async performInstall(signal: AbortSignal): Promise<DshDesktopContext> {
    let context = await this.status.inspect({ fresh: true })
    if (context.status.state !== 'ready' || !context.target) {
      throw installError(
        context.status.pluginState === 'incompatible'
          ? 'DSH_INCOMPATIBLE'
          : context.status.pluginState === 'source-missing'
            ? 'DSH_SOURCE_MISSING'
            : 'DSH_NOT_READY',
        context.status.reason ?? '当前无法安装 DSH 插件。'
      )
    }
    if (context.status.pluginState === 'current') return context
    if (context.status.pluginState === 'disabled') {
      throw installError(
        'DSH_ALREADY_DISABLED',
        context.status.reason ?? 'DSH 插件已安装但处于禁用状态。'
      )
    }
    if (context.status.pluginState === 'incompatible') {
      throw installError('DSH_INCOMPATIBLE', context.status.reason ?? 'DSH 与插件版本不兼容。')
    }
    if (context.status.pluginState === 'source-missing') {
      throw installError(
        'DSH_SOURCE_MISSING',
        context.status.reason ?? '当前 FlowTask 随附插件不完整。'
      )
    }
    if (context.dshRunning) {
      throw installError(
        'DSH_RUNNING',
        context.status.reason ?? installFailureMessage('DSH_RUNNING')
      )
    }
    if (!context.status.canInstall || !context.target) {
      throw installError('DSH_NOT_READY', context.status.reason ?? '当前无法安装 DSH 插件。')
    }

    const target = context.target
    let stagedPluginDirectory: string
    try {
      stagedPluginDirectory = this.packageName === FLOWTASK_DSH_PACKAGE
        ? await this.stagePlugin(this.pluginDirectory, this.stagingRoot)
        : await this.stagePlugin(this.pluginDirectory, this.stagingRoot, this.packageName)
    } catch {
      this.status.invalidate()
      throw installError(
        'DSH_INSTALL_FAILED',
        '无法准备独立的 DSH 插件副本，请检查本地数据目录权限后重试。'
      )
    }
    let result: DshCliProcessResult
    try {
      result = await this.runner({
        executablePath: target.executablePath,
        args: buildDshPluginInstallArgs(target, stagedPluginDirectory),
        cwd: target.installDir,
        env: buildDshCliEnvironment(this.env, target),
        timeoutMs: this.timeoutMs,
        signal
      })
    } catch {
      this.status.invalidate()
      throw installError('DSH_INSTALL_FAILED', installFailureMessage('DSH_INSTALL_FAILED'))
    }

    this.status.invalidate()
    if (result.timedOut) {
      throw installError('DSH_INSTALL_TIMEOUT', installFailureMessage('DSH_INSTALL_TIMEOUT'))
    }
    if (result.spawnFailed) {
      throw installError('DSH_SPAWN_FAILED', installFailureMessage('DSH_SPAWN_FAILED'))
    }
    if (result.exitCode !== 0) {
      const reason = classifyDshFailure(result.stderr, result.stdout)
      throw installError(
        reason,
        result.exitCode === null ? installFailureMessage('DSH_INSTALL_FAILED') : installFailureMessage(reason),
        { exitCode: result.exitCode }
      )
    }

    context = await this.status.inspect({ fresh: true })
    if (context.status.state !== 'ready' || context.status.pluginState !== 'current') {
      throw installError(
        'DSH_VERIFY_FAILED',
        installFailureMessage('DSH_VERIFY_FAILED'),
        { status: context.status }
      )
    }
    return context
  }
}
