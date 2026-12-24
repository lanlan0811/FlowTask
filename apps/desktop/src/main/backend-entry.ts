/**
 * FlowTask 后台入口。
 *
 * 这个进程独占 FlowTaskCore/SQLite、本地 API 与画布桥。Electron 主进程只做
 * UI 和系统集成，通过 parentPort 收发有界的 RPC 消息，因此大批 MCP 写入不会
 * 阻塞 BrowserWindow 所在的主事件循环。
 */
import { createCore } from '@flowtask/core'
import { CanvasBridgeServer, LocalApiServer } from '@flowtask/api'
import { ERROR_CODES } from '@flowtask/contracts'
import { CognitiveRuntime } from './cognitive-runtime'
import type {
  BackendChildMessage,
  BackendParentMessage,
  BackendSerializedError,
  BackendSnapshot,
  BridgeCallParams,
  CoreCallParams
} from './backend-protocol'

interface ParentPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: BackendChildMessage): void
}

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
if (!parentPort) throw new Error('FlowTask 后台入口只能由 Electron utilityProcess 启动')

const CORE_SERVICES = new Set([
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
])

let core: ReturnType<typeof createCore> | null = null
let api: LocalApiServer | null = null
let bridge: CanvasBridgeServer | null = null
let cognitiveRuntime: CognitiveRuntime | null = null
let apiError: string | null = null
let bridgeError: string | null = null
let initialized = false
let shuttingDown = false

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
    }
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

async function startServices(): Promise<void> {
  if (!core) return
  api = new LocalApiServer(core, core.configStore, { version: process.env.FLOWTASK_APP_VERSION ?? '' })
  try {
    await api.start()
    apiError = null
  } catch (error) {
    apiError = messageOf(error)
    console.error('[flowtask-backend] 本地 API 启动失败:', apiError)
  }
  const dataDir = core.dataDir
  bridge = new CanvasBridgeServer({
    core,
    appVersion: process.env.FLOWTASK_APP_VERSION ?? '',
    discoveryPath: `${dataDir}/canvas-bridge.json`
  })
  try {
    await bridge.start()
    bridgeError = null
  } catch (error) {
    bridgeError = messageOf(error)
    bridge = null
    console.error('[flowtask-backend] 画布桥启动失败:', bridgeError)
  }
}

async function initialize(dataDir: string, appVersion: string): Promise<void> {
  if (initialized) throw new Error('后台重复初始化被拒绝')
  core = createCore({ dataDir, appVersion })
  await startServices()
  core.onDomainEvent((event) => {
    const current = safeSnapshot()
    if (current) send({ kind: 'event', event, snapshot: current })
  })
  cognitiveRuntime = new CognitiveRuntime(core)
  cognitiveRuntime.start()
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
        await api.start()
        apiError = null
      } catch (error) {
        apiError = messageOf(error)
        throw error
      }
    } else if (method === 'api.stop') {
      await api?.stop()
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

async function shutdown(): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  try {
    cognitiveRuntime?.stop()
    cognitiveRuntime = null
    await api?.stop().catch(() => undefined)
    api = null
    await bridge?.stop().catch(() => undefined)
    bridge = null
    core?.close()
    core = null
  } finally {
    send({ kind: 'shutdown-complete' })
  }
}

parentPort.on('message', (event) => {
  const message = event.data as BackendParentMessage
  if (!message || typeof message !== 'object') return
  if (message.kind === 'init') {
    // The env is read before the asynchronous service start so the app version
    // used by Core/API is identical to the main process version.
    process.env.FLOWTASK_APP_VERSION = message.appVersion
    void initialize(message.dataDir, message.appVersion).then(
      () => send({ kind: 'ready', snapshot: snapshot(), pid: process.pid }),
      (error) => {
        console.error('[flowtask-backend] 初始化失败:', messageOf(error))
        process.exitCode = 1
        send({
          kind: 'response',
          id: 0,
          ok: false,
          // 详细原因只进主进程日志；界面显示可操作提示而不是内部路径/系统错误。
          error: {
            code: 'INTERNAL_ERROR',
            message: 'FlowTask 后台初始化失败，请检查数据目录或数据库文件后重试'
          },
          snapshot: null
        })
        setImmediate(() => process.exit(1))
      }
    )
    return
  }
  if (message.kind === 'request') {
    void handleRequest(message.id, message.method, message.params)
    return
  }
  if (message.kind === 'shutdown') {
    void shutdown().finally(() => {
      setTimeout(() => process.exit(0), 20)
    })
  }
})
