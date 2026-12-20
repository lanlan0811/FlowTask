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
import { sha256Hex, stableStringify } from './hash'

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

export function deliveryCommandFingerprint(command: DeliveryRunnerCommand): string {
  return sha256Hex(
    stableStringify({
      executable: path.normalize(command.executable),
      args: command.args,
      cwd: command.cwd,
      timeoutMs: command.timeoutMs,
      maxOutputBytes: command.maxOutputBytes
    })
  )
}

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
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5_000
    })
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
      resolve({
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
      })
    }

    const stop = (): void => {
      if (!settled) killProcessTree(child)
    }

    const onAbort = (): void => {
      if (settled || cancelled) return
      cancelled = true
      errorSummary = '验证被取消'
      stop()
    }

    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })

    timer = setTimeout(() => {
      if (settled) return
      timedOut = true
      errorSummary = `命令执行超时（${command.timeoutMs}ms）`
      stop()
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
      }
    })
    child.once('error', (error) => {
      spawnFailed = true
      errorSummary = error.message
      finish(null)
    })
    child.once('close', (code) => {
      finish(code)
    })
  })
}

export class DeliveryRunner {
  private readonly active = new Map<string, { runId: string; controller: AbortController }>()

  constructor(private readonly dataDir: string) {}

  run(job: Omit<RunDeliveryCommandJob, 'dataDir'>): Promise<DeliveryRunnerOutcome> {
    const controller = new AbortController()
    this.active.set(job.executionId, { runId: job.runId, controller })
    return runDeliveryCommand({ ...job, dataDir: this.dataDir }, controller.signal).finally(() => {
      this.active.delete(job.executionId)
    })
  }

  cancel(executionId: string): boolean {
    const entry = this.active.get(executionId)
    if (!entry) return false
    entry.controller.abort()
    return true
  }

  cancelRun(runId: string): number {
    let count = 0
    for (const entry of this.active.values()) {
      if (entry.runId === runId) {
        entry.controller.abort()
        count += 1
      }
    }
    return count
  }

  shutdown(): void {
    for (const entry of this.active.values()) entry.controller.abort()
  }
}
