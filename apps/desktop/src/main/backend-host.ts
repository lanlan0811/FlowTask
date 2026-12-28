import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { utilityProcess } from 'electron'
import {
  AppConfigSchema,
  CANVAS_BRIDGE_PROTOCOL_VERSION,
  DEFAULT_PREFERENCES,
  type AppConfig,
  type BackendPhase,
  type BackendStatus,
  type DomainEvent
} from '@flowtask/contracts'
import { FlowTaskError, type ConfigStore, type FlowTaskCore } from '@flowtask/core'
import type { CanvasBridgeServer, LocalApiServer } from '@flowtask/api'
import type {
  BackendChildMessage,
  BackendGenerationFault,
  BackendParentMessage,
  BackendSerializedError,
  BackendSnapshot,
  CoreCallParams
} from './backend-protocol'
import { BACKEND_PROTOCOL_VERSION } from './backend-protocol'
import { BackendRuntimeLog, boundedErrorText } from './backend-runtime-log'

const DEFAULT_PORT = 3456
const READY_TIMEOUT_MS = 20_000
const REQUEST_TIMEOUT_MS = 120_000
const MAX_RESTART_ATTEMPTS = 6
const MAX_PENDING_REQUESTS = 512

/**
 * All startup deadlines live here. Stage internals clean up before their
 * parent-side limit, and the stages plus cleanup grace fit inside the overall
 * limit, so the parent never reports a timeout while its own stage budgets
 * still allow the child to finish.
 */
export const BACKEND_STARTUP_TIMING = Object.freeze({
  overallMs: 80_000,
  stages: Object.freeze({
    'starting-core': 45_000,
    'starting-api': 15_000,
    'starting-bridge': 13_000
  }),
  stabilityMs: 10_000,
  shutdownGraceMs: 3_000,
  killConfirmMs: 5_000
})

const STAGE_LABEL: Record<'starting-core' | 'starting-api' | 'starting-bridge', string> = {
  'starting-core': '打开数据目录与数据库',
  'starting-api': '启动本地 API / MCP 服务',
  'starting-bridge': '启动画布桥与认知运行时'
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  timer: NodeJS.Timeout
  generation: number
}

interface ReadyWaiter {
  resolve: () => void
  reject: (error: unknown) => void
  timer: NodeJS.Timeout
}

interface BackendGeneration {
  id: number
  child: BackendChildProcess
  pid: number | null
  fault: BackendGenerationFault | undefined
  ready: boolean
  exited: boolean
  exitCode: number | null
  exitPromise: Promise<number>
  resolveExit: (code: number) => void
  stopRequested: boolean
  phase: BackendPhase
  phaseStartedAt: number
  startedAt: number
  stageTimer: NodeJS.Timeout | null
  overallTimer: NodeJS.Timeout | null
  stabilityTimer: NodeJS.Timeout | null
}

/** The narrow process surface the lifecycle needs; tests provide a fake. */
export interface BackendChildProcess {
  readonly pid?: number
  postMessage(message: BackendParentMessage): void
  kill(): void
  onMessage(listener: (message: BackendChildMessage) => void): void
  onSpawn(listener: () => void): void
  onExit(listener: (code: number) => void): void
  onStderr?(listener: (text: string) => void): void
}

export type BackendProcessFactory = (entryPath: string) => BackendChildProcess

export interface BackendHostOptions {
  entryPath: string
  dataDir: string
  appVersion: string
  readyTimeoutMs?: number
  requestTimeoutMs?: number
  processFactory?: BackendProcessFactory
  testFaults?: BackendGenerationFault[]
  runtimeLog?: BackendRuntimeLog
}

function defaultProcessFactory(entryPath: string): BackendChildProcess {
  const child = utilityProcess.fork(entryPath, [], {
    serviceName: 'FlowTask Backend',
    stdio: 'pipe'
  })
  const stderrListeners: Array<(text: string) => void> = []
  child.stdout?.on('data', (chunk: Buffer) => {
    if (process.env.FLOWTASK_DEBUG_BACKEND === '1') {
      process.stdout.write(`[flowtask-backend] ${chunk.toString()}`)
    }
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString().trim()
    if (!text) return
    console.error(`[flowtask-backend] ${text}`)
    for (const listener of stderrListeners) listener(text)
  })
  return {
    get pid() {
      return child.pid
    },
    postMessage(message) {
      child.postMessage(message)
    },
    kill() {
      child.kill()
    },
    onMessage(listener) {
      child.on('message', (message: BackendChildMessage) => listener(message))
    },
    onSpawn(listener) {
      child.once('spawn', listener)
    },
    onExit(listener) {
      child.on('exit', (code: number) => listener(code))
    },
    onStderr(listener) {
      stderrListeners.push(listener)
    }
  }
}

/**
 * Main-process owner of the FlowTask utility process. Exactly one generation
 * can own the database at a time: old timers/listeners are scoped to their
 * generation and can never mutate a replacement. Writes are never retried
 * automatically after dispatch, because a lost reply may still have committed.
 */
export class BackendHost extends EventEmitter {
  readonly dataDir: string
  private readonly entryPath: string
  private readonly appVersion: string
  private readonly readyTimeoutMs: number
  private readonly requestTimeoutMs: number
  private readonly processFactory: BackendProcessFactory
  private readonly testFaults: BackendGenerationFault[]
  private readonly runtimeLog: BackendRuntimeLog
  private generation: BackendGeneration | null = null
  private nextGeneration = 0
  private lastKnownGeneration = 0
  private lastKnownPid: number | null = null
  private nextId = 1
  private pending = new Map<number, PendingRequest>()
  private waiters = new Set<ReadyWaiter>()
  private snapshot: BackendSnapshot | null = null
  private stopping = false
  private started = false
  private restartAttempts = 0
  private retryTimer: NodeJS.Timeout | null = null
  private lastBackendError: string | null = null
  private phase: BackendPhase = 'idle'
  private detail = '等待启动'
  private changedAt = new Date().toISOString()
  private revision = 0
  private commandTail: Promise<void> = Promise.resolve()
  private pendingRetry: Promise<BackendStatus> | null = null

  constructor(options: BackendHostOptions) {
    super()
    this.entryPath = options.entryPath
    this.dataDir = options.dataDir
    this.appVersion = options.appVersion
    this.readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    this.processFactory = options.processFactory ?? defaultProcessFactory
    this.testFaults = options.testFaults ?? []
    this.runtimeLog = options.runtimeLog ?? new BackendRuntimeLog(options.dataDir)
  }

  start(): void {
    if (this.started || this.stopping || this.phase === 'blocked') return
    this.started = true
    this.lastBackendError = null
    this.publishStatus('starting-core', '正在启动 FlowTask 后台服务…')
    this.runtimeLog.write('host.start', {
      appVersion: this.appVersion,
      ...(this.testFaults.length > 0 ? { testFaults: this.testFaults } : {})
    })
    void this.enqueue(async () => {
      if (!this.started || this.stopping || this.generation) return
      this.spawnGeneration('initial')
    }).catch((error) => {
      this.runtimeLog.write('host.start_error', {
        message: boundedErrorText(error instanceof Error ? error.message : String(error))
      })
    })
  }

  getState(): BackendSnapshot | null {
    return this.snapshot
  }

  getStatus(): BackendStatus {
    return {
      phase: this.phase,
      detail: this.detail,
      attempt: this.restartAttempts,
      maxAttempts: MAX_RESTART_ATTEMPTS,
      lastError: this.lastBackendError,
      changedAt: this.changedAt,
      revision: this.revision,
      generation: this.lastKnownGeneration,
      pid: this.lastKnownPid
    }
  }

  private publishStatus(phase: BackendPhase, detail: string): BackendStatus {
    this.phase = phase
    this.detail = detail
    this.changedAt = new Date().toISOString()
    this.revision += 1
    const status = this.getStatus()
    this.emit('status', status)
    this.notifyWaiters(status)
    return status
  }

  private notifyWaiters(status: BackendStatus): void {
    if (status.phase === 'ready') {
      for (const waiter of [...this.waiters]) waiter.resolve()
      return
    }
    if (status.phase === 'failed' || status.phase === 'blocked' || status.phase === 'stopped') {
      const error = new FlowTaskError(
        'INTERNAL_ERROR',
        status.lastError ?? status.detail ?? 'FlowTask 后台服务未运行，请稍后重试'
      )
      for (const waiter of [...this.waiters]) waiter.reject(error)
    }
  }

  get pendingCount(): number {
    return this.pending.size
  }

  getConfig(): AppConfig {
    if (this.snapshot) return this.snapshot.config
    try {
      const raw = JSON.parse(
        fs.readFileSync(path.join(this.dataDir, 'config.json'), 'utf8')
      ) as unknown
      const parsed = AppConfigSchema.safeParse(raw)
      if (parsed.success) return parsed.data
    } catch {
      // 后台首次启动会创建配置；窗口加载早于它时使用只读的保守默认值。
    }
    return {
      apiToken: '',
      port: DEFAULT_PORT,
      revision: 0,
      preferences: DEFAULT_PREFERENCES
    }
  }

  get apiRunning(): boolean {
    return Boolean(this.snapshot?.api.running)
  }

  get apiPort(): number | null {
    return this.snapshot?.api.port ?? null
  }

  get bridgeEndpoint(): string | null {
    return this.snapshot?.bridge.endpoint ?? null
  }

  get lastError(): string | null {
    return this.lastBackendError ?? this.snapshot?.api.error ?? null
  }

  /**
   * A readiness wait has a deadline for its caller only. It never writes host
   * status or lastError: several callers can independently wait on the same
   * attempt, and they cannot declare the service failed for one another.
   */
  waitUntilReady(): Promise<void> {
    if (!this.started && !this.stopping && this.phase !== 'blocked') this.start()
    if (this.phase === 'ready' && this.generation?.ready) return Promise.resolve()
    if (this.phase === 'failed' || this.phase === 'blocked' || this.phase === 'stopped') {
      return Promise.reject(
        new FlowTaskError(
          'INTERNAL_ERROR',
          this.lastBackendError ?? 'FlowTask 后台服务未运行，请稍后重试'
        )
      )
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: ReadyWaiter = {
        resolve: () => {
          clearTimeout(waiter.timer)
          this.waiters.delete(waiter)
          resolve()
        },
        reject: (error) => {
          clearTimeout(waiter.timer)
          this.waiters.delete(waiter)
          reject(error)
        },
        timer: setTimeout(() => {
          this.waiters.delete(waiter)
          this.runtimeLog.write('wait.timeout', {
            generation: this.lastKnownGeneration,
            pid: this.lastKnownPid,
            phase: this.phase
          })
          reject(new FlowTaskError('INTERNAL_ERROR', 'FlowTask 后台服务启动超时，请稍后重试'))
        }, this.readyTimeoutMs)
      }
      this.waiters.add(waiter)
    })
  }

  async call<T = unknown>(method: string, params?: unknown): Promise<T> {
    await this.waitUntilReady()
    const generation = this.generation
    if (!generation || generation.exited || !generation.ready || generation.stopRequested) {
      throw new FlowTaskError('INTERNAL_ERROR', 'FlowTask 后台服务未运行，请稍后重试')
    }
    return this.sendRequest<T>(generation, method, params)
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.commandTail.then(task, task)
    this.commandTail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private waitForExit(generation: BackendGeneration, timeoutMs: number): Promise<boolean> {
    if (generation.exited) return Promise.resolve(true)
    return new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (exited: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(exited)
      }
      const timer = setTimeout(() => finish(false), timeoutMs)
      generation.exitPromise.then(() => finish(true))
    })
  }

  /** Clear timers that belong only to this generation. */
  private clearGenerationTimers(generation: BackendGeneration): void {
    if (generation.stageTimer) clearTimeout(generation.stageTimer)
    if (generation.overallTimer) clearTimeout(generation.overallTimer)
    if (generation.stabilityTimer) clearTimeout(generation.stabilityTimer)
    generation.stageTimer = null
    generation.overallTimer = null
    generation.stabilityTimer = null
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }

  private spawnGeneration(reason: 'initial' | 'recovery' | 'manual'): void {
    if (this.stopping || this.generation || this.phase === 'blocked') return
    const id = this.nextGeneration + 1
    let child: BackendChildProcess
    try {
      child = this.processFactory(this.entryPath)
    } catch (error) {
      this.lastBackendError = error instanceof Error ? error.message : String(error)
      this.runtimeLog.write('backend.spawn_error', {
        generation: id,
        message: boundedErrorText(this.lastBackendError)
      })
      this.publishStatus('failed', '无法启动 FlowTask 后台服务')
      this.emit('failed', this.lastBackendError)
      return
    }

    this.nextGeneration = id
    this.lastKnownGeneration = id
    this.lastKnownPid = child.pid ?? null
    this.lastBackendError = null
    let resolveExit!: (code: number) => void
    const exitPromise = new Promise<number>((resolve) => {
      resolveExit = resolve
    })
    const generation: BackendGeneration = {
      id,
      child,
      pid: child.pid ?? null,
      fault: this.testFaults.find((fault) => fault.generation === id),
      ready: false,
      exited: false,
      exitCode: null,
      exitPromise,
      resolveExit,
      stopRequested: false,
      phase: 'starting-core',
      phaseStartedAt: Date.now(),
      startedAt: Date.now(),
      stageTimer: null,
      overallTimer: null,
      stabilityTimer: null
    }
    this.generation = generation
    this.snapshot = null

    child.onMessage((message) => this.onMessage(generation, message))
    child.onSpawn(() => this.onSpawn(generation))
    child.onExit((code) => this.onExit(generation, code))
    child.onStderr?.((text) => {
      this.runtimeLog.write('backend.stderr', {
        generation: generation.id,
        text: boundedErrorText(text)
      })
    })

    this.publishStatus(
      'starting-core',
      reason === 'manual'
        ? '正在重新启动后台服务…'
        : reason === 'recovery'
          ? '正在恢复后台服务…'
          : '正在启动 FlowTask 后台服务…'
    )
    this.runtimeLog.write('backend.spawn', {
      generation: id,
      pid: generation.pid,
      reason,
      ...(generation.fault ? { fault: generation.fault } : {})
    })

    generation.overallTimer = setTimeout(() => {
      this.onStartupTimeout(
        generation,
        `FlowTask 后台服务启动超时（总时长超过 ${Math.round(BACKEND_STARTUP_TIMING.overallMs / 1000)} 秒）`
      )
    }, BACKEND_STARTUP_TIMING.overallMs)
    this.armStageWatchdog(generation, 'starting-core')
  }

  private armStageWatchdog(
    generation: BackendGeneration,
    phase: 'starting-core' | 'starting-api' | 'starting-bridge'
  ): void {
    if (generation.stageTimer) clearTimeout(generation.stageTimer)
    const limit = BACKEND_STARTUP_TIMING.stages[phase]
    generation.stageTimer = setTimeout(() => {
      this.onStartupTimeout(
        generation,
        `FlowTask 后台服务启动超时（${STAGE_LABEL[phase]}超过 ${Math.round(limit / 1000)} 秒）`
      )
    }, limit)
  }

  private onSpawn(generation: BackendGeneration): void {
    if (this.generation !== generation || generation.exited || generation.stopRequested) return
    generation.pid = generation.child.pid ?? generation.pid
    if (generation.pid !== null) this.lastKnownPid = generation.pid
    const message: BackendParentMessage = {
      kind: 'init',
      protocolVersion: BACKEND_PROTOCOL_VERSION,
      dataDir: this.dataDir,
      appVersion: this.appVersion,
      ...(generation.fault ? { fault: generation.fault } : {})
    }
    this.post(generation, message)
  }

  private post(generation: BackendGeneration, message: BackendParentMessage): void {
    if (this.generation !== generation || generation.exited) return
    try {
      generation.child.postMessage(message)
    } catch {
      // The exit handler owns recovery; a missing reply is never retried here.
    }
  }

  private applySnapshot(generation: BackendGeneration, snapshot: BackendSnapshot | null): void {
    if (!snapshot || this.generation !== generation || generation.exited) return
    this.snapshot = snapshot
    this.emit('state', snapshot)
  }

  private onMessage(generation: BackendGeneration, message: BackendChildMessage): void {
    if (this.generation !== generation || generation.exited || generation.stopRequested) return
    if (!message || typeof message !== 'object') return
    if (message.kind === 'phase') {
      if (
        generation.ready ||
        (message.phase !== 'starting-core' &&
          message.phase !== 'starting-api' &&
          message.phase !== 'starting-bridge')
      ) {
        return
      }
      const elapsed = Date.now() - generation.phaseStartedAt
      generation.phase = message.phase
      generation.phaseStartedAt = Date.now()
      this.armStageWatchdog(generation, message.phase)
      this.runtimeLog.write('backend.phase', {
        generation: generation.id,
        phase: message.phase,
        elapsedMs: elapsed
      })
      this.publishStatus(message.phase, message.detail)
      return
    }
    if (message.kind === 'ready') {
      if (message.protocolVersion !== BACKEND_PROTOCOL_VERSION) {
        this.failInitialization(
          generation,
          'FlowTask 后台协议版本不兼容，请重新安装应用'
        )
        return
      }
      if (generation.ready) return
      generation.ready = true
      generation.phase = 'ready'
      generation.pid = message.pid
      this.lastKnownPid = message.pid
      this.clearGenerationTimers(generation)
      this.applySnapshot(generation, message.snapshot)
      this.lastBackendError = null
      this.runtimeLog.write('backend.ready', {
        generation: generation.id,
        pid: message.pid,
        elapsedMs: Date.now() - generation.startedAt
      })
      this.publishStatus('ready', '后台服务已就绪')
      this.emit('ready', message.snapshot)
      generation.stabilityTimer = setTimeout(() => {
        if (this.generation !== generation || generation.exited || !generation.ready) return
        generation.stabilityTimer = null
        if (this.restartAttempts !== 0) {
          this.restartAttempts = 0
          this.publishStatus('ready', '后台服务已就绪')
        }
      }, BACKEND_STARTUP_TIMING.stabilityMs)
      return
    }
    if (message.kind === 'event') {
      this.applySnapshot(generation, message.snapshot)
      this.emit('domain-event', message.event as DomainEvent)
      return
    }
    if (message.kind === 'events') {
      this.applySnapshot(generation, message.snapshot)
      for (const event of message.events) this.emit('domain-event', event as DomainEvent)
      return
    }
    if (message.kind === 'response') {
      this.applySnapshot(generation, message.snapshot)
      // The special id 0 is the backend's init failure notification.
      if (message.id === 0) {
        if (!message.ok) this.failInitialization(generation, message.error.message)
        return
      }
      const pending = this.pending.get(message.id)
      if (!pending || pending.generation !== generation.id) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.ok) pending.resolve(message.data ?? null)
      else pending.reject(this.fromSerializedError(message.error))
    }
  }

  private failInitialization(generation: BackendGeneration, detail: string): void {
    if (this.generation !== generation || generation.exited) return
    this.clearGenerationTimers(generation)
    this.lastBackendError = detail
    generation.stopRequested = true
    this.runtimeLog.write('backend.init_failed', {
      generation: generation.id,
      message: boundedErrorText(detail)
    })
    this.publishStatus('failed', detail)
    this.emit('failed', detail)
    try {
      generation.child.kill()
    } catch {
      // Exit handler will clear the generation; no automatic restart is allowed.
    }
  }

  private fromSerializedError(error: BackendSerializedError): FlowTaskError {
    const code =
      error.code === 'INTERNAL_ERROR' || error.code === 'VALIDATION_FAILED'
        ? error.code
        : // Core error codes are already FlowTask codes; unknown transport
          // codes must not leak because the IPC error envelope is whitelisted.
          (error.code as 'INTERNAL_ERROR')
    return new FlowTaskError(code, error.message, error.details)
  }

  private sendRequest<T>(
    generation: BackendGeneration,
    method: string,
    params?: unknown
  ): Promise<T> {
    if (
      this.generation !== generation ||
      generation.exited ||
      !generation.ready ||
      generation.stopRequested
    ) {
      return Promise.reject(
        new FlowTaskError('INTERNAL_ERROR', 'FlowTask 后台服务未运行，请稍后重试')
      )
    }
    if (this.pending.size >= MAX_PENDING_REQUESTS) {
      return Promise.reject(
        new FlowTaskError('RATE_LIMITED', 'FlowTask 后台请求积压过多，请稍后重试')
      )
    }
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        this.post(generation, { kind: 'cancel', id })
        reject(new FlowTaskError('INTERNAL_ERROR', '操作等待后台响应超时，请稍后重试'))
      }, this.requestTimeoutMs)
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        generation: generation.id
      })
      this.post(generation, { kind: 'request', id, method, params })
    })
  }

  private rejectPendingFor(generation: BackendGeneration, error: FlowTaskError): void {
    for (const [id, pending] of [...this.pending]) {
      if (pending.generation !== generation.id) continue
      this.pending.delete(id)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }

  private onExit(generation: BackendGeneration, code: number): void {
    if (generation.exited) return
    generation.exited = true
    generation.exitCode = code
    generation.resolveExit(code)
    this.clearGenerationTimers(generation)
    const error = new FlowTaskError(
      'INTERNAL_ERROR',
      'FlowTask 后台服务已中断，正在恢复；本次未返回的写入结果请刷新后确认'
    )
    // Reject only calls that were dispatched to this generation, even if a
    // defensive check ever observes an exit outside the active generation.
    this.rejectPendingFor(generation, error)
    if (this.generation !== generation) return

    this.generation = null
    this.snapshot = null
    this.runtimeLog.write('backend.exit', {
      generation: generation.id,
      pid: generation.pid,
      code,
      expected: generation.stopRequested
    })

    if (generation.stopRequested) return
    if (this.stopping) return

    this.emit('exited', code)
    const exitMessage = `后台进程退出（代码 ${code}）`
    this.lastBackendError = exitMessage
    this.beginAutomaticRecovery(exitMessage)
  }

  private beginAutomaticRecovery(reason: string): void {
    if (this.stopping || this.phase === 'blocked') return
    if (this.restartAttempts >= MAX_RESTART_ATTEMPTS) {
      const detail = `后台服务多次启动失败（${reason}），请点击“重试”或检查数据目录`
      this.lastBackendError = reason
      this.runtimeLog.write('backend.recovery_exhausted', {
        generation: this.lastKnownGeneration,
        attempts: this.restartAttempts,
        reason: boundedErrorText(reason)
      })
      this.publishStatus('failed', detail)
      this.emit('failed', reason)
      return
    }
    this.restartAttempts += 1
    const delay = Math.min(500 * 2 ** (this.restartAttempts - 1), 10_000)
    this.lastBackendError = reason
    this.runtimeLog.write('backend.recovery_scheduled', {
      generation: this.lastKnownGeneration,
      attempt: this.restartAttempts,
      delayMs: delay,
      reason: boundedErrorText(reason)
    })
    this.publishStatus(
      'recovering',
      `后台服务已中断，正在自动恢复（第 ${this.restartAttempts}/${MAX_RESTART_ATTEMPTS} 次）…`
    )
    this.clearRetryTimer()
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.enqueue(async () => {
        if (this.stopping || !this.started || this.generation || this.phase === 'blocked') return
        this.spawnGeneration('recovery')
      }).catch((error) => {
        this.runtimeLog.write('backend.recovery_error', {
          message: boundedErrorText(error instanceof Error ? error.message : String(error))
        })
      })
    }, delay)
  }

  private onStartupTimeout(generation: BackendGeneration, reason: string): void {
    if (
      this.generation !== generation ||
      generation.exited ||
      generation.ready ||
      generation.stopRequested
    ) {
      return
    }
    this.clearGenerationTimers(generation)
    generation.stopRequested = true
    this.lastBackendError = reason
    this.runtimeLog.write('backend.startup_timeout', {
      generation: generation.id,
      pid: generation.pid,
      phase: generation.phase,
      reason
    })
    this.publishStatus('recovering', `${reason}，正在安全停止旧后台进程并恢复…`)
    void this.enqueue(async () => {
      if (this.generation !== generation) return
      const exited = await this.terminateGeneration(generation)
      if (!exited) {
        this.blockGeneration(
          generation,
          '启动超时后无法确认旧后台进程已经退出；为防止两个数据库写入者同时运行，FlowTask 不会启动新后台。请彻底退出应用后重新启动。'
        )
        return
      }
      if (this.stopping) return
      this.beginAutomaticRecovery(reason)
    }).catch((error) => {
      this.runtimeLog.write('backend.timeout_handler_error', {
        generation: generation.id,
        message: boundedErrorText(error instanceof Error ? error.message : String(error))
      })
    })
  }

  /**
   * Request graceful shutdown, then force-kill after the grace period, but
   * never resolve true without an actual exit event. A timeout is not proof
   * that the previous writer is gone.
   */
  private async terminateGeneration(generation: BackendGeneration): Promise<boolean> {
    generation.stopRequested = true
    this.clearGenerationTimers(generation)
    if (generation.exited) return true
    this.runtimeLog.write('backend.stop_requested', {
      generation: generation.id,
      pid: generation.pid
    })
    this.post(generation, { kind: 'shutdown' })
    if (await this.waitForExit(generation, BACKEND_STARTUP_TIMING.shutdownGraceMs)) {
      return true
    }
    this.runtimeLog.write('backend.force_kill', {
      generation: generation.id,
      pid: generation.pid
    })
    try {
      generation.child.kill()
    } catch (error) {
      this.runtimeLog.write('backend.force_kill_error', {
        generation: generation.id,
        message: boundedErrorText(error instanceof Error ? error.message : String(error))
      })
      return generation.exited
    }
    return this.waitForExit(generation, BACKEND_STARTUP_TIMING.killConfirmMs)
  }

  private blockGeneration(generation: BackendGeneration, detail: string): void {
    if (this.generation !== generation) return
    generation.stopRequested = true
    this.clearGenerationTimers(generation)
    this.lastBackendError = detail
    this.runtimeLog.write('backend.blocked', {
      generation: generation.id,
      pid: generation.pid,
      reason: detail
    })
    this.publishStatus('blocked', detail)
    this.emit('failed', detail)
  }

  async stop(): Promise<void> {
    if (this.stopping) {
      await this.commandTail
      return
    }
    this.stopping = true
    this.started = false
    this.clearRetryTimer()
    await this.enqueue(async () => {
      const generation = this.generation
      if (generation) {
        const exited = await this.terminateGeneration(generation)
        if (!exited) {
          this.blockGeneration(
            generation,
            '无法确认旧后台进程已经退出；为防止两个数据库写入者同时运行，FlowTask 不会启动新后台。请彻底退出应用后重新启动。'
          )
          return
        }
      }
      this.snapshot = null
      this.publishStatus('stopped', '后台服务已停止')
    })
  }

  async restart(): Promise<void> {
    await this.retry()
  }

  /**
   * User-triggered recovery. Concurrent callers share one serialized operation,
   * and no new process is spawned until an existing one has actually exited.
   */
  retry(): Promise<BackendStatus> {
    if (this.pendingRetry) return this.pendingRetry
    if (this.stopping || this.phase === 'stopped' || this.phase === 'blocked') {
      return Promise.resolve(this.getStatus())
    }
    this.runtimeLog.write('backend.retry_requested', {
      generation: this.lastKnownGeneration,
      phase: this.phase
    })
    const operation = this.enqueue(async () => {
      if (this.stopping || this.phase === 'blocked' || this.phase === 'stopped') {
        return this.getStatus()
      }
      this.clearRetryTimer()
      const generation = this.generation
      if (generation) {
        this.restartAttempts = 0
        this.publishStatus('restarting', '正在安全重启后台服务…')
        const exited = await this.terminateGeneration(generation)
        if (!exited) {
          this.blockGeneration(
            generation,
            '无法确认旧后台进程已经退出；为防止两个数据库写入者同时运行，FlowTask 不会启动新后台。请彻底退出应用后重新启动。'
          )
          return this.getStatus()
        }
        if (this.stopping) return this.getStatus()
      }
      this.restartAttempts = 0
      this.lastBackendError = null
      this.stopping = false
      this.started = true
      this.spawnGeneration('manual')
      return this.getStatus()
    })
    this.pendingRetry = operation
    const clear = (): void => {
      if (this.pendingRetry === operation) this.pendingRetry = null
    }
    operation.then(clear, clear)
    return operation
  }
}

const CORE_SERVICES = [
  'tasks',
  'acceptance',
  'issues',
  'evidence',
  'git',
  'brainstorms',
  'templates',
  'logs',
  'settings',
  'notifications',
  'cognitive',
  'deliveryGate',
  'mobile'
] as const

function serviceProxy(host: BackendHost, service: string): Record<string, (...args: unknown[]) => Promise<unknown>> {
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property !== 'string' || property === 'then') return undefined
        return (...args: unknown[]) =>
          host.call('core.call', {
            service,
            method: property,
            args
          } satisfies CoreCallParams)
      }
    }
  )
}

/** A thenable RPC façade used by the existing IPC handlers without changing
 * their business logic. All state remains in the single backend process. */
export function createRemoteCore(host: BackendHost): FlowTaskCore {
  const services = Object.fromEntries(
    CORE_SERVICES.map((service) => [service, serviceProxy(host, service)])
  )
  const configStore = {
    get: () => host.getConfig()
  } as unknown as ConfigStore
  return {
    dataDir: host.dataDir,
    configStore,
    ...services,
    onDomainEvent(listener: (event: DomainEvent) => void) {
      host.on('domain-event', listener)
      return () => host.off('domain-event', listener)
    }
  } as unknown as FlowTaskCore
}

export function createRemoteConfigStore(host: BackendHost): ConfigStore {
  return {
    get: () => host.getConfig()
  } as unknown as ConfigStore
}

export function createRemoteApi(host: BackendHost): LocalApiServer {
  return {
    get isRunning() {
      return host.apiRunning
    },
    get port() {
      return host.apiPort
    },
    start: async () => {
      await host.call('api.start')
      return host.apiPort ?? host.getConfig().port
    },
    stop: async () => {
      await host.call('api.stop')
    }
  } as unknown as LocalApiServer
}

export function createRemoteBridge(host: BackendHost): CanvasBridgeServer {
  const call = (method: string, args: unknown[] = []) =>
    host.call('bridge.call', { method, args })
  return {
    get endpoint() {
      return host.bridgeEndpoint
    },
    get protocolVersion() {
      return CANVAS_BRIDGE_PROTOCOL_VERSION
    },
    listClients: () => call('listClients') as never,
    createPairingCode: () => call('createPairingCode') as never,
    revokeClient: (clientId: string) => call('revokeClient', [clientId]) as never
  } as unknown as CanvasBridgeServer
}
