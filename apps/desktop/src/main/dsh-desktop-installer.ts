import { spawn } from 'node:child_process'
import path from 'node:path'
import { FlowTaskError } from '@flowtask/core'
import type { DshDesktopContext, DshDesktopStatusService, DshDesktopTarget } from './dsh-desktop-status'

const MAX_CAPTURE_BYTES = 32 * 1024
const DEFAULT_TIMEOUT_MS = 180_000
const DEFAULT_KILL_GRACE_MS = 5_000

export interface DshCliProcessRequest {
  executablePath: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
}

export interface DshCliProcessResult {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  spawnFailed: boolean
}

export type DshCliRunner = (request: DshCliProcessRequest) => Promise<DshCliProcessResult>

export interface DshDesktopInstallerOptions {
  status: DshDesktopStatusService
  pluginDirectory: string
  env?: NodeJS.ProcessEnv
  runner?: DshCliRunner
  timeoutMs?: number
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
      resolve(result)
    }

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

export type DshInstallFailureReason =
  | 'DSH_NOT_READY'
  | 'DSH_ALREADY_DISABLED'
  | 'DSH_INCOMPATIBLE'
  | 'DSH_SOURCE_MISSING'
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
    case 'DSH_VERIFY_FAILED':
      return '安装命令已返回，但 DSH 尚未记录正确的插件版本和启用状态。请重新检测后再试。'
    default:
      return 'DSH 插件安装失败，请稍后重试或查看 DSH 插件管理器日志。'
  }
}

export class DshDesktopInstaller {
  private readonly status: DshDesktopStatusService
  private readonly pluginDirectory: string
  private readonly env: NodeJS.ProcessEnv
  private readonly runner: DshCliRunner
  private readonly timeoutMs: number
  private active: Promise<DshDesktopContext> | null = null

  constructor(options: DshDesktopInstallerOptions) {
    this.status = options.status
    this.pluginDirectory = path.resolve(options.pluginDirectory)
    this.env = options.env ?? process.env
    this.runner = options.runner ?? runDshCliProcess
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  /** 同一时刻只启动一个官方安装进程；重复调用共享同一结果。 */
  install(): Promise<DshDesktopContext> {
    if (this.active) return this.active
    const operation = this.performInstall()
    this.active = operation
    operation.then(
      () => {
        if (this.active === operation) this.active = null
      },
      () => {
        if (this.active === operation) this.active = null
      }
    )
    return operation
  }

  private async performInstall(): Promise<DshDesktopContext> {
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
    if (!context.status.canInstall || !context.target) {
      throw installError('DSH_NOT_READY', context.status.reason ?? '当前无法安装 DSH 插件。')
    }

    const target = context.target
    let result: DshCliProcessResult
    try {
      result = await this.runner({
        executablePath: target.executablePath,
        args: buildDshPluginInstallArgs(target, this.pluginDirectory),
        cwd: target.installDir,
        env: buildDshCliEnvironment(this.env, target),
        timeoutMs: this.timeoutMs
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
