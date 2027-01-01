/**
 * FlowTask 后台入口。
 *
 * 这个进程独占 FlowTaskCore/SQLite、本地 API 与画布桥。Electron 主进程只做
 * UI 和系统集成，通过 parentPort 收发有界的 RPC 消息，因此大批 MCP 写入不会
 * 阻塞 BrowserWindow 所在的主事件循环。
 */
import { createCore, FlowTaskError } from '@flowtask/core'
import { CanvasBridgeServer, LocalApiServer } from '@flowtask/api'
import { ERROR_CODES } from '@flowtask/contracts'
import type { BackendPhase, SettingsView, WriteContext } from '@flowtask/contracts'
import { CognitiveRuntime } from './cognitive-runtime'
import type {
  BackendChildMessage,
  BackendGenerationFault,
  BackendParentMessage,
  BackendSerializedError,
  BackendSnapshot,
  BridgeCallParams,
  CoreCallParams
} from './backend-protocol'
import { BACKEND_PROTOCOL_VERSION, CORE_SERVICE_NAMES } from './backend-protocol'
import { BackendScheduler } from './backend-scheduler'
import { DomainEventCoalescer } from './backend-events'
import {
  acquireBackendInstanceLock,
  BackendInstanceLockError,
  type BackendInstanceLock
} from './backend-instance-lock'

interface ParentPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: BackendChildMessage): void
}

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
if (!parentPort) throw new Error('FlowTask 后台入口只能由 Electron utilityProcess 启动')

const CORE_SERVICES = new Set<string>(CORE_SERVICE_NAMES)

let core: ReturnType<typeof createCore> | null = null
let api: LocalApiServer | null = null
let bridge: CanvasBridgeServer | null = null
let cognitiveRuntime: CognitiveRuntime | null = null
let apiError: string | null = null
let bridgeError: string | null = null
let initialized = false
let shuttingDown = false
let shutdownStarted = false
let shutdownIgnored = false
let instanceLock: BackendInstanceLock | null = null
let initTask: Promise<void> | null = null
let cleanupTask: Promise<void> | null = null
let portChangeTask: Promise<void> | null = null
let activeFault: BackendGenerationFault | null = null
const startupAbort = new AbortController()
const inFlightRequests = new Map<number, AbortController>()
const scheduler = new BackendScheduler({
  maxQueue: 256,
  slowThresholdMs: 200,
  onSlow: (call) => {
    console.warn(
      `[flowtask-backend] 慢调用 ${call.label}（${call.priority}，${call.durationMs}ms）`
    )
  }
})
const eventCoalescer = new DomainEventCoalescer((events) => {
  const current = safeSnapshot()
  if (current) send({ kind: 'events', events, snapshot: current })
}, 20)

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function serializedError(error: unknown): BackendSerializedError {
  if (error instanceof Error) {
    const candidate = error as Error & { code?: unknown; details?: unknown }
    const rawCode = typeof candidate.code === 'string' ? candidate.code : 'INTERNAL_ERROR'
    const known = (ERROR_CODES as readonly string[]).includes(rawCode)
    return {
      // 非业务错误（如 fs 的 EISDIR）不能把内部路径/系统错误原文暴露到界面
      code: known ? rawCode : 'INTERNAL_ERROR',
      message: known ? error.message : '操作失败，请稍后重试',
      ...(candidate.details === undefined ? {} : { details: candidate.details })
    }
  }
  return { code: 'INTERNAL_ERROR', message: String(error) }
}

function snapshot(): BackendSnapshot {
  if (!core) throw new Error('后台尚未初始化')
  return {
    config: core.configStore.get(),
    api: {
      running: Boolean(api?.isRunning),
      port: api?.port ?? null,
      error: apiError
    },
    bridge: {
      endpoint: bridge?.endpoint ?? null,
      error: bridgeError
    },
    scheduler: scheduler.stats()
  }
}

function safeSnapshot(): BackendSnapshot | null {
  try {
    return snapshot()
  } catch {
    return null
  }
}

function send(message: BackendChildMessage): void {
  parentPort?.postMessage(message)
}

const API_START_TIMEOUT_MS = 10_000
const BRIDGE_START_TIMEOUT_MS = 8_000

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('后台启动已取消')
}

function createStageDeadline(ms: number, message: string): {
  signal: AbortSignal
  dispose: () => void
} {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(message)), ms)
  timer.unref?.()
  return {
    signal: controller.signal,
    dispose: () => clearTimeout(timer)
  }
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError(signal))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function sendPhase(phase: BackendPhase, detail: string): void {
  send({ kind: 'phase', phase, detail })
}

function createLocalApi(): LocalApiServer {
  return new LocalApiServer(core!, core!.configStore, {
    version: process.env.FLOWTASK_APP_VERSION ?? '',
    backgroundGate: {
      acquire: (label, signal) => scheduler.acquire('background', label, signal)
    }
  })
}

async function changePort(input: { port?: unknown; wc?: unknown }): Promise<SettingsView> {
  if (!core) throw new Error('后台尚未初始化')
  if (
    !Number.isInteger(input.port) ||
    (input.port as number) < 1024 ||
    (input.port as number) > 65535 ||
    !input.wc ||
    typeof input.wc !== 'object'
  ) {
    throw new FlowTaskError('VALIDATION_FAILED', '端口必须是 1024–65535 的整数')
  }
  if (portChangeTask) {
    throw new FlowTaskError('STATE_CONFLICT', '端口正在切换，请等待当前操作完成')
  }
  const port = input.port as number
  const wc = input.wc as WriteContext
  const task = (async () => {
    const previousPort = core!.configStore.get().port
    const previous = api
    if (port === previousPort && previous?.isRunning) return

    const candidate = createLocalApi()
    try {
      await candidate.start(startupAbort.signal, {
        port,
        exact: true,
        publishRuntime: false
      })
    } catch (error) {
      await candidate.stop().catch(() => undefined)
      throw error
    }
    try {
      // Commit only after the requested port is actually listening. The old
      // listener keeps serving if binding or the config write fails.
      core!.settings.setPort(port, wc)
    } catch (error) {
      await candidate.stop().catch(() => undefined)
      throw error
    }

    api = candidate
    apiError = null
    try {
      await previous?.stop()
    } catch (error) {
      console.error('[flowtask-backend] 关闭旧本地 API 失败:', messageOf(error))
    }
    try {
      candidate.publishRuntime()
    } catch (error) {
      apiError = messageOf(error)
      throw new FlowTaskError(
        'STATE_CONFLICT',
        `端口 ${port} 已开始监听，但运行记录写入失败`,
        { reason: 'RUNTIME_PUBLISH_FAILED', actualPort: candidate.port }
      )
    }
  })()
  portChangeTask = task
  try {
    await task
  } finally {
    if (portChangeTask === task) portChangeTask = null
  }
  return core.settings.view({ actualPort: api?.port ?? null, serverRunning: Boolean(api?.isRunning) })
}

async function startServices(signal: AbortSignal): Promise<void> {
  if (!core) return
  api = createLocalApi()
  sendPhase('starting-api', '正在启动本地 API / MCP 服务…')
  const apiDeadline = createStageDeadline(API_START_TIMEOUT_MS, '本地 API 启动超时')
  try {
    await api.start(AbortSignal.any([signal, apiDeadline.signal]))
    apiError = null
  } catch (error) {
    if (signal.aborted) throw abortError(signal)
    apiError = messageOf(error)
    console.error('[flowtask-backend] 本地 API 启动失败:', apiError)
  } finally {
    apiDeadline.dispose()
  }
  if (signal.aborted) throw abortError(signal)
  const dataDir = core.dataDir
  sendPhase('starting-bridge', '正在启动画布桥与认知运行时…')
  bridge = new CanvasBridgeServer({
    core,
    appVersion: process.env.FLOWTASK_APP_VERSION ?? '',
    discoveryPath: `${dataDir}/canvas-bridge.json`
  })
  const bridgeDeadline = createStageDeadline(BRIDGE_START_TIMEOUT_MS, '画布桥启动超时')
  try {
    await bridge.start(AbortSignal.any([signal, bridgeDeadline.signal]))
    bridgeError = null
  } catch (error) {
    if (signal.aborted) throw abortError(signal)
    bridgeError = messageOf(error)
    bridge = null
    console.error('[flowtask-backend] 画布桥启动失败:', bridgeError)
  } finally {
    bridgeDeadline.dispose()
  }
  if (signal.aborted) throw abortError(signal)
}

async function initialize(
  dataDir: string,
  appVersion: string,
  signal: AbortSignal,
  fault: BackendGenerationFault | null
): Promise<void> {
  if (initialized) throw new Error('后台重复初始化被拒绝')
  sendPhase('starting-core', '正在打开数据目录与数据库…')
  instanceLock = await acquireBackendInstanceLock(dataDir)
  if (signal.aborted) throw abortError(signal)
  if (fault?.exitAfterMs !== undefined) {
    // Deliberately emulate an abrupt process failure in an E2E-only build.
    setTimeout(() => process.exit(fault.exitCode ?? 17), fault.exitAfterMs)
  }
  if (fault?.delayCoreMs) await waitAbortable(fault.delayCoreMs, signal)
  if (signal.aborted) throw abortError(signal)
  core = createCore({ dataDir, appVersion })
  if (signal.aborted) throw abortError(signal)
  await startServices(signal)
  if (signal.aborted) throw abortError(signal)
  core.onDomainEvent((event) => eventCoalescer.push(event))
  cognitiveRuntime = new CognitiveRuntime(core, {
    scheduleBackground: (label, run) => {
      void scheduler.schedule('background', label, run).catch((error) => {
        console.error(
          '[flowtask-backend] 认知任务调度失败:',
          error instanceof Error ? error.message : String(error)
        )
      })
    }
  })
  cognitiveRuntime.start()
  if (signal.aborted) throw abortError(signal)
  initialized = true
}

function invokeCore(params: CoreCallParams): unknown {
  if (!core) throw new Error('后台尚未初始化')
  if (
    !params ||
    typeof params !== 'object' ||
    !CORE_SERVICES.has(params.service) ||
    typeof params.method !== 'string' ||
    params.method.startsWith('_') ||
    !Array.isArray(params.args)
  ) {
    throw new Error('无效的后台服务调用')
  }
  const service = (core as unknown as Record<string, unknown>)[params.service]
  if (!service || typeof service !== 'object' || Array.isArray(service)) {
    throw new Error('后台服务不存在')
  }
  const signature = Object.prototype.hasOwnProperty.call(service, params.method)
    ? (service as Record<string, unknown>)[params.method]
    : Object.getOwnPropertyDescriptor(Object.getPrototypeOf(service), params.method)?.value
  if (typeof signature !== 'function') {
    throw new Error('后台服务方法不存在')
  }
  return (service as Record<string, (...args: unknown[]) => unknown>)[params.method]!(...params.args)
}

function invokeBridge(params: BridgeCallParams): unknown {
  if (!params || typeof params !== 'object' || !Array.isArray(params.args)) {
    throw new Error('无效的画布桥调用')
  }
  if (params.method === 'listClients') return bridge?.listClients() ?? []
  if (!bridge) throw new Error('FlowTask 画布桥尚未运行')
  if (params.method === 'createPairingCode') return bridge.createPairingCode()
  if (params.method === 'revokeClient') return bridge.revokeClient(String(params.args[0]))
  throw new Error('画布桥方法不存在')
}

async function handleRequest(id: number, method: string, params: unknown): Promise<void> {
  try {
    if (!core) throw new Error('后台尚未初始化')
    let data: unknown
    if (method === 'core.call') data = await invokeCore(params as CoreCallParams)
    else if (method === 'bridge.call') data = invokeBridge(params as BridgeCallParams)
    else if (method === 'api.start') {
      if (!api) throw new Error('本地 API 服务不存在')
      try {
        await api.start(startupAbort.signal)
        apiError = null
      } catch (error) {
        apiError = messageOf(error)
        throw error
      }
    } else if (method === 'api.stop') {
      await api?.stop()
    } else if (method === 'api.setPort') {
      data = await changePort((params ?? {}) as { port?: unknown; wc?: unknown })
    } else if (method === 'maintenance.releaseMemory') {
      // better-sqlite3 keeps page cache memory until asked to shrink. This is
      // safe between transactions and does not close the database.
      core.sqlite.pragma('shrink_memory')
      data = true
    } else if (method === 'ping') {
      data = true
    } else {
      throw new Error('未知的后台方法')
    }
    send({ kind: 'response', id, ok: true, data: data ?? null, snapshot: snapshot() })
  } catch (error) {
    send({
      kind: 'response',
      id,
      ok: false,
      error: serializedError(error),
      snapshot: safeSnapshot()
    })
  }
}

async function cleanupResources(): Promise<void> {
  if (cleanupTask) return cleanupTask
  cleanupTask = (async () => {
    startupAbort.abort(new Error('后台正在关闭'))
    try {
      cognitiveRuntime?.stop()
    } catch (error) {
      console.error('[flowtask-backend] 停止认知运行时失败:', messageOf(error))
    }
    cognitiveRuntime = null
    try {
      await api?.stop()
    } catch (error) {
      console.error('[flowtask-backend] 停止本地 API 失败:', messageOf(error))
    }
    api = null
    try {
      await bridge?.stop()
    } catch (error) {
      console.error('[flowtask-backend] 停止画布桥失败:', messageOf(error))
    }
    bridge = null
    try {
      core?.close()
    } catch (error) {
      console.error('[flowtask-backend] 关闭数据库失败:', messageOf(error))
    }
    core = null
    // The single-writer endpoint is released last: only after SQLite is closed.
    try {
      await instanceLock?.release()
    } catch (error) {
      console.error('[flowtask-backend] 释放后台实例锁失败:', messageOf(error))
    }
    instanceLock = null
  })()
  return cleanupTask
}

async function finishShutdown(): Promise<void> {
  if (shutdownStarted) return
  shutdownStarted = true
  startupAbort.abort(new Error('后台正在关闭'))
  for (const controller of inFlightRequests.values()) controller.abort()
  inFlightRequests.clear()
  eventCoalescer.flushNow()
  await initTask?.catch(() => undefined)
  await cleanupResources()
  send({ kind: 'shutdown-complete' })
}

function requestShutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  if (activeFault?.ignoreShutdownMs && !shutdownIgnored) {
    shutdownIgnored = true
    // E2E fault only: make the old process unresponsive to graceful shutdown
    // so the parent must prove that kill + exit really completed.
    setTimeout(() => {
      void finishShutdown().finally(() => {
        setTimeout(() => process.exit(0), 20)
      })
    }, activeFault.ignoreShutdownMs)
    return
  }
  void finishShutdown().finally(() => {
    setTimeout(() => process.exit(0), 20)
  })
}

function sendInitFailure(error: unknown): void {
  const publicMessage =
    error instanceof BackendInstanceLockError
      ? error.message
      : 'FlowTask 后台初始化失败，请检查数据目录或数据库文件后重试'
  send({
    kind: 'response',
    id: 0,
    ok: false,
    // Internal paths/system errors remain in the main-process diagnostics.
    error: { code: 'INTERNAL_ERROR', message: publicMessage },
    snapshot: null
  })
}

function startInitialization(message: Extract<BackendParentMessage, { kind: 'init' }>): void {
  if (initTask) {
    sendInitFailure(new Error('后台重复初始化被拒绝'))
    setImmediate(() => process.exit(1))
    return
  }
  activeFault = message.fault ?? null
  const attempt = initialize(message.dataDir, message.appVersion, startupAbort.signal, activeFault)
  initTask = attempt.then(
    () => {
      if (shuttingDown) return
      send({
        kind: 'ready',
        protocolVersion: BACKEND_PROTOCOL_VERSION,
        snapshot: snapshot(),
        pid: process.pid
      })
    },
    async (error) => {
      await cleanupResources()
      console.error('[flowtask-backend] 初始化失败:', messageOf(error))
      if (shuttingDown) return
      process.exitCode = 1
      sendInitFailure(error)
      setImmediate(() => process.exit(1))
    }
  )
}

parentPort.on('message', (event) => {
  const message = event.data as BackendParentMessage
  if (!message || typeof message !== 'object') return
  if (message.kind === 'init') {
    if (message.protocolVersion !== BACKEND_PROTOCOL_VERSION) {
      send({
        kind: 'response',
        id: 0,
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: '后台协议版本不兼容，请重新安装应用' },
        snapshot: null
      })
      setImmediate(() => process.exit(1))
      return
    }
    // The env is read before the asynchronous service start so the app version
    // used by Core/API is identical to the main process version.
    process.env.FLOWTASK_APP_VERSION = message.appVersion
    startInitialization(message)
    return
  }
  if (message.kind === 'request') {
    const controller = new AbortController()
    inFlightRequests.set(message.id, controller)
    void scheduler
      .schedule(
        'interactive',
        `${message.method}#${message.id}`,
        () => handleRequest(message.id, message.method, message.params),
        controller.signal
      )
      .catch((error) => {
        // A cancelled queued request no longer has a receiver in the parent.
        if (controller.signal.aborted) return
        send({
          kind: 'response',
          id: message.id,
          ok: false,
          error: serializedError(error),
          snapshot: safeSnapshot()
        })
      })
      .finally(() => {
        if (inFlightRequests.get(message.id) === controller) {
          inFlightRequests.delete(message.id)
        }
      })
    return
  }
  if (message.kind === 'cancel') {
    inFlightRequests.get(message.id)?.abort()
    return
  }
  if (message.kind === 'shutdown') {
    requestShutdown()
  }
})
