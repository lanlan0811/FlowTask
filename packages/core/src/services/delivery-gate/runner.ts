import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  DELIVERY_MAX_OUTPUT_BYTES,
  DELIVERY_MAX_TIMEOUT_MS,
  type DeliveryRunnerCommand
} from '@flowtask/contracts'
import { FlowTaskError } from '../../errors'
import { sha256Hex } from './hash'
import { commandFingerprint } from './policy'

const SAFE_ENV_KEYS = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
  'LC_ALL',
  'OS',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE'
])

const SAFE_ENV_KEYS_UPPER = new Set([...SAFE_ENV_KEYS].map((key) => key.toUpperCase()))

function minimalEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (!SAFE_ENV_KEYS_UPPER.has(key.toUpperCase())) continue
    env[key] = value
  }
  return env
}

export interface PreparedCommand {
  executable: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
  maxOutputBytes: number
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

export function prepareRunnerCommand(
  command: DeliveryRunnerCommand,
  workspaceRoot: string,
  platform: NodeJS.Platform = process.platform
): { ok: true; value: PreparedCommand } | { ok: false; error: string } {
  try {
    if (command.timeoutMs < 1_000 || command.timeoutMs > DELIVERY_MAX_TIMEOUT_MS) {
      return { ok: false, error: 'timeoutMs 超出允许范围' }
    }
    if (command.maxOutputBytes < 4_096 || command.maxOutputBytes > DELIVERY_MAX_OUTPUT_BYTES) {
      return { ok: false, error: 'maxOutputBytes 超出允许范围' }
    }
    if (!path.isAbsolute(command.executable)) return { ok: false, error: '可执行文件必须是绝对路径' }
    let root: string
    let executable: string
    let executableStat: fs.Stats
    let cwd: string
    try {
    root = fs.realpathSync.native(workspaceRoot)
    executable = fs.realpathSync.native(command.executable)
      executableStat = fs.statSync(executable)
    cwd = fs.realpathSync.native(path.resolve(root, command.cwd))
    } catch (error) {
      return { ok: false, error: `命令路径不可访问：${error instanceof Error ? error.message : String(error)}` }
    }
    if (!fs.statSync(root).isDirectory()) return { ok: false, error: '绑定的工作区不是目录' }
    if (!isInside(root, cwd)) return { ok: false, error: 'Runner cwd 已逃逸绑定工作区' }
    if (!fs.statSync(cwd).isDirectory()) return { ok: false, error: 'Runner cwd 不是目录' }
    if (!executableStat.isFile()) return { ok: false, error: 'Runner 可执行文件不是常规文件' }
    if (platform === 'win32') {
      const ext = path.extname(command.executable).toLowerCase()
      if (ext !== '.exe' && ext !== '.com') {
        return { ok: false, error: 'Windows 下只允许直接执行 .exe/.com，禁止依赖 shell 的脚本入口' }
      }
    } else if ((executableStat.mode & 0o111) === 0) {
      return { ok: false, error: 'Runner 可执行文件没有执行权限' }
    }
    if (command.args.some((arg) => arg.includes('\0'))) return { ok: false, error: '命令参数包含空字符' }
    return {
      ok: true,
      value: {
        executable,
        args: [...command.args],
        cwd,
        env: minimalEnvironment(),
        timeoutMs: command.timeoutMs,
        maxOutputBytes: command.maxOutputBytes
      }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export const deliveryCommandFingerprint = commandFingerprint

export interface DeliveryRunnerOutcome {
  status: 'exited' | 'timed_out' | 'cancelled' | 'spawn_failed' | 'output_limit'
  exitCode: number | null
  timedOut: boolean
  cancelled: boolean
  stdoutHash: string
  stderrHash: string
  stdoutBytes: number
  stderrBytes: number
  stdoutTruncated: boolean
  stderrTruncated: boolean
  outputLocation: string | null
  environment: Record<string, unknown>
  errorSummary: string | null
  startedAt: string
  completedAt: string
}

export interface RunDeliveryCommandJob {
  beforeStart?: () => boolean
  runId: string
  executionId: string
  command: DeliveryRunnerCommand
  workspaceRoot: string
  dataDir: string
  now?: () => Date
}

function validLogPart(value: string): boolean {
  return /^[0-9a-f-]{20,64}$/i.test(value)
}

export function runnerLogDirectory(dataDir: string, runId: string, executionId: string): string {
  if (!validLogPart(runId) || !validLogPart(executionId)) {
    throw new FlowTaskError('VALIDATION_FAILED', '执行日志标识无效')
  }
  const base = path.resolve(dataDir, 'delivery-gate-logs')
  const directory = path.resolve(base, runId, executionId)
  if (!isInside(base, directory)) throw new FlowTaskError('VALIDATION_FAILED', '执行日志路径无效')
  return directory
}

function killProcessTree(child: ReturnType<typeof spawn>): void {
  if (!child.pid) {
    child.kill()
    return
  }
  if (process.platform === 'win32') {
    // Windows 的 taskkill /T 依赖“父进程仍存在”的进程树；主进程若已退出，
    // 脱离进程组但继承了 stdio 的后代仍可能存活。Win32_Process 保留
    // ParentProcessId，可在此按原始父子链收集后代并补杀。
    const descendants = windowsDescendantPids(child.pid)
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5_000
    })
    for (const pid of descendants.reverse()) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // 后代可能已被 taskkill 清理或已自行退出
      }
    }
    try {
      child.kill()
    } catch {
      // 进程可能已退出
    }
    return
  }
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    try {
      child.kill('SIGKILL')
    } catch {
      // 进程可能已退出
    }
  }
}

function windowsDescendantPids(rootPid: number): number[] {
  if (process.platform !== 'win32' || rootPid <= 0) return []
  const script =
    "$ErrorActionPreference='SilentlyContinue'; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress"
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 6_000,
    maxBuffer: 4 * 1024 * 1024
  })
  if (result.status !== 0 || !result.stdout) return []
  try {
    const parsed = JSON.parse(result.stdout.replace(/^\uFEFF/, '')) as unknown
    const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{
      ProcessId?: unknown
      ParentProcessId?: unknown
    }>
    const children = new Map<number, number[]>()
    for (const row of rows) {
      const processId = Number(row.ProcessId)
      const parentId = Number(row.ParentProcessId)
      if (!Number.isInteger(processId) || !Number.isInteger(parentId) || processId <= 0) continue
      const list = children.get(parentId) ?? []
      list.push(processId)
      children.set(parentId, list)
    }
    const descendants: number[] = []
    const queue = [...(children.get(rootPid) ?? [])]
    const visited = new Set<number>([rootPid])
    while (queue.length > 0) {
      const pid = queue.shift()!
      if (visited.has(pid)) continue
      visited.add(pid)
      descendants.push(pid)
      queue.push(...(children.get(pid) ?? []))
    }
    return descendants
  } catch {
    return []
  }
}

function appendLimited(
  chunks: Buffer[],
  bytes: number,
  buffer: Buffer,
  maxBytes: number
): { bytes: number; exceeded: boolean } {
  const next = bytes + buffer.length
  if (bytes < maxBytes) {
    chunks.push(buffer.subarray(0, Math.min(buffer.length, maxBytes - bytes)))
  }
  return { bytes: next, exceeded: next > maxBytes }
}

function writeOutputLogs(
  job: RunDeliveryCommandJob,
  stdoutChunks: Buffer[],
  stderrChunks: Buffer[]
): string | null {
  try {
    const directory = runnerLogDirectory(job.dataDir, job.runId, job.executionId)
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(directory, 'stdout.log'), Buffer.concat(stdoutChunks), { mode: 0o600 })
    fs.writeFileSync(path.join(directory, 'stderr.log'), Buffer.concat(stderrChunks), { mode: 0o600 })
    return path.posix.join('delivery-gate-logs', job.runId, job.executionId)
  } catch {
    return null
  }
}

export async function runDeliveryCommand(
  job: RunDeliveryCommandJob,
  signal?: AbortSignal
): Promise<DeliveryRunnerOutcome> {
  const now = job.now ?? (() => new Date())
  const startedAt = now().toISOString()
  const prepared = prepareRunnerCommand(job.command, job.workspaceRoot)
  const baseEnvironment: Record<string, unknown> = {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    runner: 'flowtask-delivery-runner/1',
    checkKey: job.command.checkKey,
    cwd: job.command.cwd
  }
  if (!prepared.ok) {
    const completedAt = now().toISOString()
    return {
      status: 'spawn_failed',
      exitCode: null,
      timedOut: false,
      cancelled: false,
      stdoutHash: sha256Hex(''),
      stderrHash: sha256Hex(''),
      stdoutBytes: 0,
      stderrBytes: 0,
      stdoutTruncated: false,
      stderrTruncated: false,
      outputLocation: null,
      environment: baseEnvironment,
      errorSummary: prepared.error,
      startedAt,
      completedAt
    }
  }

  const command = prepared.value
  return await new Promise<DeliveryRunnerOutcome>((resolve) => {
    let settled = false
    let timedOut = false
    let cancelled = false
    let spawnFailed = false
    let outputLimit = false
    let errorSummary: string | null = null
    let stdoutBytes = 0
    let stderrBytes = 0
    let stdoutExceeded = false
    let stderrExceeded = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null
    let mainExitCode: number | null = null
    const stdoutHash = createHash('sha256')
    const stderrHash = createHash('sha256')
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    let child: ReturnType<typeof spawn>

    try {
      child = spawn(command.executable, command.args, {
        shell: false,
        cwd: command.cwd,
        env: command.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32'
      })
    } catch (error) {
      const completedAt = now().toISOString()
      resolve({
        status: 'spawn_failed',
        exitCode: null,
        timedOut: false,
        cancelled: false,
        stdoutHash: sha256Hex(''),
        stderrHash: sha256Hex(''),
        stdoutBytes: 0,
        stderrBytes: 0,
        stdoutTruncated: false,
        stderrTruncated: false,
        outputLocation: null,
        environment: baseEnvironment,
        errorSummary: error instanceof Error ? error.message : String(error),
        startedAt,
        completedAt
      })
      return
    }

    const finish = (exitCode: number | null): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (fallbackTimer) clearTimeout(fallbackTimer)
      signal?.removeEventListener('abort', onAbort)
      const outputLocation = writeOutputLogs(job, stdoutChunks, stderrChunks)
      const status = spawnFailed
        ? 'spawn_failed'
        : outputLimit
          ? 'output_limit'
          : timedOut
            ? 'timed_out'
            : cancelled
              ? 'cancelled'
              : 'exited'
      const outcome: DeliveryRunnerOutcome = {
        status,
        exitCode,
        timedOut,
        cancelled,
        stdoutHash: stdoutHash.digest('hex'),
        stderrHash: stderrHash.digest('hex'),
        stdoutBytes,
        stderrBytes,
        stdoutTruncated: stdoutExceeded,
        stderrTruncated: stderrExceeded,
        outputLocation,
        environment: baseEnvironment,
        errorSummary,
        startedAt,
        completedAt: now().toISOString()
      }
      child.stdout?.removeAllListeners('data')
      child.stderr?.removeAllListeners('data')
      child.stdout?.destroy()
      child.stderr?.destroy()
      resolve(outcome)
    }

    const stop = (): void => {
      if (!settled) killProcessTree(child)
    }

    const armFallback = (): void => {
      if (fallbackTimer || settled) return
      // 即使后代仍持有管道或进程清理失败，超时/取消也必须尽快落成非通过终态，
      // 不能让 Promise 永久悬挂。正常 close 会先到达并清除本定时器。
      fallbackTimer = setTimeout(() => {
        if (!settled) finish(mainExitCode)
      }, 750)
    }

    const onAbort = (): void => {
      if (settled || cancelled) return
      cancelled = true
      errorSummary = '验证被取消'
      stop()
      armFallback()
    }

    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })

    timer = setTimeout(() => {
      if (settled) return
      timedOut = true
      errorSummary = `命令执行超时（${command.timeoutMs}ms）`
      stop()
      armFallback()
    }, command.timeoutMs)

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutHash.update(chunk)
      const appended = appendLimited(stdoutChunks, stdoutBytes, chunk, command.maxOutputBytes)
      stdoutBytes = appended.bytes
      if (appended.exceeded && !outputLimit) {
        stdoutExceeded = true
        outputLimit = true
        errorSummary = '标准输出超过配置上限'
        stop()
        armFallback()
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrHash.update(chunk)
      const appended = appendLimited(stderrChunks, stderrBytes, chunk, command.maxOutputBytes)
      stderrBytes = appended.bytes
      if (appended.exceeded && !outputLimit) {
        stderrExceeded = true
        outputLimit = true
        errorSummary = '标准错误输出超过配置上限'
        stop()
        armFallback()
      }
    })
    child.once('error', (error) => {
      spawnFailed = true
      errorSummary = error.message
      finish(null)
    })
    child.once('exit', (code) => {
      mainExitCode = code
    })
    child.once('close', (code) => {
      finish(code)
    })
  })
}

function cancelledBeforeStart(
  job: Omit<RunDeliveryCommandJob, 'dataDir'>,
  errorSummary: string
): DeliveryRunnerOutcome {
  const now = new Date().toISOString()
  return {
    status: 'cancelled',
    exitCode: null,
    timedOut: false,
    cancelled: true,
    stdoutHash: sha256Hex(''),
    stderrHash: sha256Hex(''),
    stdoutBytes: 0,
    stderrBytes: 0,
    stdoutTruncated: false,
    stderrTruncated: false,
    outputLocation: null,
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      runner: 'flowtask-delivery-runner/1',
      checkKey: job.command.checkKey,
      cwd: job.command.cwd
    },
    errorSummary,
    startedAt: now,
    completedAt: now
  }
}

interface PendingRunnerJob {
  job: Omit<RunDeliveryCommandJob, 'dataDir'>
  controller: AbortController
  resolve: (outcome: DeliveryRunnerOutcome) => void
  reject: (error: unknown) => void
}

export class DeliveryRunner {
  private readonly active = new Map<string, { runId: string; controller: AbortController }>()
  private readonly queue: PendingRunnerJob[] = []
  private disposed = false

  constructor(private readonly dataDir: string) {}

  run(job: Omit<RunDeliveryCommandJob, 'dataDir'>): Promise<DeliveryRunnerOutcome> {
    if (this.disposed) {
      return Promise.resolve(cancelledBeforeStart(job, '交付门禁执行器已关闭'))
    }
    return new Promise<DeliveryRunnerOutcome>((resolve, reject) => {
      this.queue.push({ job, controller: new AbortController(), resolve, reject })
      this.pump()
    })
  }

  /**
   * 全局默认并发 1：同一实例中所有 run/根任务共享一个队列，一个命令
   * 结束后才启动下一条，避免多个 Runner 同时改写共享工作区。
   */
  private pump(): void {
    if (this.disposed || this.active.size > 0) return
    while (this.queue.length > 0) {
      const item = this.queue.shift()!
      if (item.controller.signal.aborted) {
        item.resolve(cancelledBeforeStart(item.job, '验证在排队期间被取消'))
        continue
      }
      try {
        if (item.job.beforeStart && !item.job.beforeStart()) {
          item.resolve(cancelledBeforeStart(item.job, '执行前快照已失效，未启动命令'))
          continue
        }
      } catch (error) {
        item.reject(error)
        continue
      }
      this.active.set(item.job.executionId, {
        runId: item.job.runId,
        controller: item.controller
      })
      void runDeliveryCommand(
        { ...item.job, dataDir: this.dataDir },
        item.controller.signal
      )
        .then(item.resolve, item.reject)
        .finally(() => {
          this.active.delete(item.job.executionId)
          this.pump()
        })
      return
    }
  }

  cancel(executionId: string): boolean {
    const active = this.active.get(executionId)
    if (active) {
      active.controller.abort()
      return true
    }
    const queued = this.queue.find((item) => item.job.executionId === executionId)
    if (queued) {
      queued.controller.abort()
      return true
    }
    return false
  }

  cancelRun(runId: string): number {
    let count = 0
    for (const entry of this.active.values()) {
      if (entry.runId === runId) {
        entry.controller.abort()
        count += 1
      }
    }
    for (const queued of this.queue) {
      if (queued.job.runId === runId) {
        queued.controller.abort()
        count += 1
      }
    }
    return count
  }

  shutdown(): void {
    this.disposed = true
    for (const entry of this.active.values()) entry.controller.abort()
    const queued = this.queue.splice(0)
    for (const item of queued) {
      item.resolve(cancelledBeforeStart(item.job, '应用正在关闭，验证未开始'))
    }
  }
}
