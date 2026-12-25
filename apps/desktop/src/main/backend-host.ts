import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { utilityProcess, type UtilityProcess } from 'electron'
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
  BackendParentMessage,
  BackendSerializedError,
  BackendSnapshot,
  CoreCallParams
} from './backend-protocol'
import { BACKEND_PROTOCOL_VERSION } from './backend-protocol'

const DEFAULT_PORT = 3456
const READY_TIMEOUT_MS = 20_000
const REQUEST_TIMEOUT_MS = 120_000
const MAX_RESTART_ATTEMPTS = 6
const MAX_PENDING_REQUESTS = 512

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  timer: NodeJS.Timeout
}

export interface BackendHostOptions {
  entryPath: string
  dataDir: string
  appVersion: string
  readyTimeoutMs?: number
  requestTimeoutMs?: number
}

/**
 * Main-process owner of the FlowTask utility process. Writes are never
 * retried automatically after dispatch, because a lost reply may still have
 * committed. Reads can be retried by the renderer after a reconnect event.
 */
export class BackendHost extends EventEmitter {
  readonly dataDir: string
  private readonly entryPath: string
  private readonly appVersion: string
  private readonly readyTimeoutMs: number
  private readonly requestTimeoutMs: number
  private child: UtilityProcess | null = null
  private nextId = 1
  private pending = new Map<number, PendingRequest>()
  private ready: Promise<void> | null = null
  private resolveReady: (() => void) | null = null
  private rejectReady: ((error: unknown) => void) | null = null
  private snapshot: BackendSnapshot | null = null
  private stopping = false
  private started = false
  private restartAttempts = 0
  private restartTimer: NodeJS.Timeout | null = null
  private stabilityTimer: NodeJS.Timeout | null = null
  private lastBackendError: string | null = null
  private initFailed = false
  private phase: BackendPhase = 'idle'
  private detail = '等待启动'
  private changedAt = new Date().toISOString()

  constructor(options: BackendHostOptions) {
    super()
    this.entryPath = options.entryPath
    this.dataDir = options.dataDir
    this.appVersion = options.appVersion
    this.readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
  }

  start(): void {
    if (this.started) return
    this.started = true
    this.stopping = false
    this.setStatus('starting-core', '正在启动 FlowTask 后台服务…')
    this.spawn()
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
      changedAt: this.changedAt
    }
  }

  private setStatus(phase: BackendPhase, detail: string): void {
    this.phase = phase
    this.detail = detail
    this.changedAt = new Date().toISOString()
    this.emit('status', this.getStatus())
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

  async waitUntilReady(): Promise<void> {
    if (!this.started) this.start()
    // 初始化失败（例如数据库文件损坏）不自动循环重启；用户下一次点“重试”会
    // 触发一次新的启动尝试，按阶段错误文案提示用户修复数据目录或数据库。
    if (this.initFailed && !this.child && !this.stopping) {
      this.restartAttempts = 0
      this.initFailed = false
      this.lastBackendError = null
      this.spawn()
    }
    if (!this.ready) {
      throw new FlowTaskError('INTERNAL_ERROR', 'FlowTask 后台服务未运行，请稍后重试')
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.lastBackendError = 'FlowTask 后台服务启动超时'
        this.setStatus('failed', 'FlowTask 后台服务启动超时，请点击“重试”后重新启动')
        reject(new FlowTaskError('INTERNAL_ERROR', 'FlowTask 后台服务启动超时，请稍后重试'))
      }, this.readyTimeoutMs)
      this.ready!.then(
        () => {
          clearTimeout(timer)
          resolve()
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        }
      )
    })
  }

  async call<T = unknown>(method: string, params?: unknown): Promise<T> {
    await this.waitUntilReady()
    return this.sendRequest<T>(method, params)
  }

  private createReadyPromise(): void {
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve
      this.rejectReady = reject
    })
    // Avoid unhandled rejection when no request is waiting during a crash.
    void this.ready.catch(() => undefined)
  }

  private spawn(): void {
    if (this.stopping || this.child) return
    this.initFailed = false
    if (this.phase !== 'starting-core') {
      this.setStatus(
        'starting-core',
        this.restartAttempts > 0 ? '正在重新启动后台服务…' : '正在启动 FlowTask 后台服务…'
      )
    }
    this.createReadyPromise()
    let child: UtilityProcess
    try {
      child = utilityProcess.fork(this.entryPath, [], {
        serviceName: 'FlowTask Backend',
        stdio: 'pipe'
      })
    } catch (error) {
      this.onSpawnFailure(error)
      return
    }
    this.child = child
    child.stdout?.on('data', (chunk: Buffer) => {
      if (process.env.FLOWTASK_DEBUG_BACKEND === '1') {
        process.stdout.write(`[flowtask-backend] ${chunk.toString()}`)
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      if (text) console.error(`[flowtask-backend] ${text}`)
    })
    child.on('message', (message: BackendChildMessage) => this.onMessage(message))
    child.on('exit', (code: number) => this.onExit(code))
    child.once('spawn', () => {
      this.post({
        kind: 'init',
        protocolVersion: BACKEND_PROTOCOL_VERSION,
        dataDir: this.dataDir,
        appVersion: this.appVersion
      })
    })
  }

  private post(message: BackendParentMessage): void {
    try {
      this.child?.postMessage(message)
    } catch {
      // exit handler will reject pending calls and schedule recovery
    }
  }

  private applySnapshot(snapshot: BackendSnapshot | null): void {
    if (!snapshot) return
    this.snapshot = snapshot
    this.emit('state', snapshot)
  }

  private onMessage(message: BackendChildMessage): void {
    if (!message || typeof message !== 'object') return
    if (message.kind === 'phase') {
      this.setStatus(message.phase, message.detail)
      return
    }
    if (message.kind === 'ready') {
      if (message.protocolVersion !== BACKEND_PROTOCOL_VERSION) {
        const error = new FlowTaskError(
          'INTERNAL_ERROR',
          'FlowTask 后台协议版本不兼容，请重新安装应用'
        )
        this.initFailed = true
        this.lastBackendError = error.message
        this.setStatus('failed', error.message)
        const rejectReady = this.rejectReady
        this.resolveReady = null
        this.rejectReady = null
        rejectReady?.(error)
        try {
          this.child?.kill()
        } catch {
          // exit handler will finalise the failed state
        }
        return
      }
      this.restartAttempts = 0
      this.lastBackendError = null
      this.applySnapshot(message.snapshot)
      const resolve = this.resolveReady
      this.resolveReady = null
      this.rejectReady = null
      resolve?.()
      this.setStatus('ready', '后台服务已就绪')
      this.emit('ready', message.snapshot)
      if (this.stabilityTimer) clearTimeout(this.stabilityTimer)
      this.stabilityTimer = setTimeout(() => {
        this.restartAttempts = 0
        this.stabilityTimer = null
      }, 10_000)
      return
    }
    if (message.kind === 'event') {
      this.applySnapshot(message.snapshot)
      this.emit('domain-event', message.event as DomainEvent)
      return
    }
    if (message.kind === 'events') {
      this.applySnapshot(message.snapshot)
      for (const event of message.events) this.emit('domain-event', event as DomainEvent)
      return
    }
    if (message.kind === 'response') {
      this.applySnapshot(message.snapshot)
      // The special id 0 is the backend's init failure notification.
      if (message.id === 0) {
        if (!message.ok) {
          this.initFailed = true
          this.lastBackendError = message.error.message
          this.setStatus('failed', message.error.message)
          const rejectReady = this.rejectReady
          this.resolveReady = null
          this.rejectReady = null
          rejectReady?.(new FlowTaskError('INTERNAL_ERROR', message.error.message))
        }
        return
      }
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.ok) pending.resolve(message.data ?? null)
      else pending.reject(this.fromSerializedError(message.error))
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

  private sendRequest<T>(method: string, params?: unknown): Promise<T> {
    const child = this.child
    if (!child || this.stopping) {
      return Promise.reject(new FlowTaskError('INTERNAL_ERROR', 'FlowTask 后台服务未运行，请稍后重试'))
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
        this.post({ kind: 'cancel', id })
        reject(new FlowTaskError('INTERNAL_ERROR', '操作等待后台响应超时，请稍后重试'))
      }, this.requestTimeoutMs)
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer
      })
      this.post({ kind: 'request', id, method, params })
    })
  }

  private onSpawnFailure(error: unknown): void {
    this.lastBackendError = error instanceof Error ? error.message : String(error)
    this.setStatus('failed', '无法启动 FlowTask 后台服务')
    this.rejectReady?.(new FlowTaskError('INTERNAL_ERROR', '无法启动 FlowTask 后台服务'))
    this.resolveReady = null
    this.rejectReady = null
    this.emit('failed', this.lastBackendError)
  }

  private onExit(code: number): void {
    this.child = null
    if (this.stabilityTimer) {
      clearTimeout(this.stabilityTimer)
      this.stabilityTimer = null
    }
    const error = new FlowTaskError(
      'INTERNAL_ERROR',
      'FlowTask 后台服务已中断，正在恢复；本次未返回的写入结果请刷新后确认'
    )
    const rejectReady = this.rejectReady
    this.resolveReady = null
    this.rejectReady = null
    rejectReady?.(error)
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
    if (this.stopping) return
    const exitMessage = `后台进程退出（代码 ${code}）`
    this.emit('exited', code)
    if (this.initFailed) {
      // Keep the actionable initialization error (for example a corrupt
      // database) instead of replacing it with the follow-up exit code.
      this.setStatus('failed', this.lastBackendError ?? exitMessage)
      this.emit('failed', this.lastBackendError)
      return
    }
    this.lastBackendError = exitMessage
    if (this.restartAttempts >= MAX_RESTART_ATTEMPTS) {
      this.setStatus(
        'failed',
        `后台服务多次启动失败（${this.lastBackendError}），请点击“重试”或检查数据目录`
      )
      this.emit('failed', this.lastBackendError)
      return
    }
    const delay = Math.min(500 * 2 ** this.restartAttempts, 10_000)
    this.restartAttempts += 1
    this.setStatus(
      'recovering',
      `后台服务已中断，正在自动恢复（第 ${this.restartAttempts}/${MAX_RESTART_ATTEMPTS} 次）…`
    )
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      this.spawn()
    }, delay)
  }

  async stop(): Promise<void> {
    this.stopping = true
    this.started = false
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.stabilityTimer) {
      clearTimeout(this.stabilityTimer)
      this.stabilityTimer = null
    }
    const child = this.child
    if (!child) return
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        child.removeListener('exit', onExit)
        resolve()
      }
      const onExit = () => finish()
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // already gone
        }
        finish()
      }, 5_000)
      child.once('exit', onExit)
      this.post({ kind: 'shutdown' })
    })
    this.child = null
    this.snapshot = null
    this.ready = null
    this.setStatus('stopped', '后台服务已停止')
  }

  async restart(): Promise<void> {
    await this.stop()
    this.restartAttempts = 0
    this.lastBackendError = null
    this.stopping = false
    this.started = true
    this.spawn()
  }

  /**
   * User-triggered recovery. Safe to call from the renderer: it keeps the
   * single-instance/single-writer rule and clears the backoff budget.
   */
  async retry(): Promise<BackendStatus> {
    if (this.stopping) return this.getStatus()
    if (this.child) {
      await this.restart()
      return this.getStatus()
    }
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    this.restartAttempts = 0
    this.initFailed = false
    this.lastBackendError = null
    this.stopping = false
    this.started = true
    this.setStatus('starting-core', '正在重新启动后台服务…')
    this.spawn()
    return this.getStatus()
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
  'deliveryGate'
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
