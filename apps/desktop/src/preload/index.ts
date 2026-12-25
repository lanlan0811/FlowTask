import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC_BACKEND_STATUS_CHANNEL,
  IPC_DOMAINS,
  IPC_EVENT_CHANNEL,
  IPC_INVOKE_CHANNEL,
  IPC_MEMORY_CHANNEL,
  IPC_OPEN_COGNITIVE_CHANNEL,
  IPC_OPEN_TASK_CHANNEL,
  IPC_UPDATER_CHANNEL,
  IPC_WINDOW_VISIBILITY_CHANNEL,
  type DomainEvent,
  type BackendStatus,
  type FlowTaskApi,
  type MemoryOptimizationEvent,
  type UpdaterState
} from '@flowtask/contracts'
import { createConcurrencyLimiter } from './ipc-limiter'

interface IpcSuccess {
  ok: true
  data: unknown
}

interface IpcFailure {
  ok: false
  error: { code: string; message: string; details?: unknown }
}

type IpcEnvelope = IpcSuccess | IpcFailure

const MAX_IN_FLIGHT_IPC = 8
const limitIpc = createConcurrencyLimiter(MAX_IN_FLIGHT_IPC)

async function invoke(method: string, input?: unknown): Promise<unknown> {
  return limitIpc(async () => {
    const envelope = (await ipcRenderer.invoke(IPC_INVOKE_CHANNEL, {
      method,
      input: input ?? {}
    })) as IpcEnvelope
    if (!envelope.ok) {
      const error = new Error(envelope.error.message)
      ;(error as Error & { code?: string; details?: unknown }).code = envelope.error.code
      ;(error as Error & { code?: string; details?: unknown }).details = envelope.error.details
      throw error
    }
    return envelope.data
  })
}

const api: Record<string, unknown> = {}
for (const [domain, methods] of Object.entries(IPC_DOMAINS)) {
  const group: Record<string, (input?: unknown) => Promise<unknown>> = {}
  for (const method of methods) {
    group[method] = (input?: unknown) => invoke(`${domain}.${method}`, input)
  }
  api[domain] = group
}
api.events = {
  on(callback: (event: DomainEvent) => void): void {
    ipcRenderer.on(IPC_EVENT_CHANNEL, (_event, payload) => {
      callback(payload as DomainEvent)
    })
  },
  onOpenTask(callback: (taskId: string) => void): void {
    ipcRenderer.on(IPC_OPEN_TASK_CHANNEL, (_event, taskId) => {
      if (typeof taskId === 'string') callback(taskId)
    })
  },
  onOpenCognitive(callback: (sessionId: string) => void): void {
    ipcRenderer.on(IPC_OPEN_COGNITIVE_CHANNEL, (_event, sessionId) => {
      if (typeof sessionId === 'string') callback(sessionId)
    })
  },
  onUpdaterState(callback: (state: UpdaterState) => void): void {
    ipcRenderer.on(IPC_UPDATER_CHANNEL, (_event, state) => {
      if (state && typeof state === 'object') callback(state as UpdaterState)
    })
  },
  onMemoryOptimize(callback: (event: MemoryOptimizationEvent) => void): void {
    ipcRenderer.on(IPC_MEMORY_CHANNEL, (_event, payload) => {
      if (payload && typeof payload === 'object') callback(payload)
    })
  },
  onBackendStatus(callback: (status: BackendStatus) => void): () => void {
    const listener = (_event: IpcRendererEvent, payload: unknown): void => {
      if (payload && typeof payload === 'object') callback(payload as BackendStatus)
    }
    ipcRenderer.on(IPC_BACKEND_STATUS_CHANNEL, listener)
    return () => ipcRenderer.removeListener(IPC_BACKEND_STATUS_CHANNEL, listener)
  },
  onWindowVisibility(callback: (visible: boolean) => void): void {
    ipcRenderer.on(IPC_WINDOW_VISIBILITY_CHANNEL, (_event, visible) => {
      if (typeof visible === 'boolean') callback(visible)
    })
  }
}

const isMainFrame =
  (process as NodeJS.Process & { isMainFrame?: boolean }).isMainFrame !== false
if (isMainFrame) {
  contextBridge.exposeInMainWorld('flowtask', api as unknown as FlowTaskApi)
}
