/**
 * Demo 模式下的 window.api 初始化
 *
 * 在 Electron 中，window.api 由 preload 脚本通过 contextBridge 注入。
 * 在 demo 模式（Web 部署）下，preload 不会执行，需要在此处手动设置。
 *
 * 此文件提供与 preload/index.ts 中 demoApi 一致的实现，
 * 所有桌面专属功能（托盘、悬浮窗、自动更新、自启动等）均为空实现，
 * 网络相关操作通过相对路径 /api 调用后端 HTTP 接口。
 */

const DEMO_API_BASE = '/api'

function showBrowserNotification(title: string, body: string): void {
  if ('Notification' in window) {
    if (Notification.permission === 'granted') {
      new Notification(title, { body })
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then((permission) => {
        if (permission === 'granted') {
          new Notification(title, { body })
        }
      })
    }
  }
  console.log(`[Notification] ${title}: ${body}`)
}

interface WindowApi {
  getVersion: () => string
  getServerPort: () => Promise<number | null>
  /** 获取内嵌服务监听地址（demo 模式由 Nginx 管理，返回 null） */
  getServerHost: () => Promise<string | null>
  /** 获取服务配置（demo 模式固定 0.0.0.0） */
  getServerConfig: () => Promise<{ host: string; exposeApi: boolean }>
  /** 更新服务配置（demo 模式不支持，返回失败） */
  setServerConfig: (partial: {
    host?: string
    exposeApi?: boolean
  }) => Promise<{ success: boolean; config: { host: string; exposeApi: boolean }; restarting?: boolean; error?: string }>
  /** 监听服务配置变更事件（demo 模式空实现） */
  onServerConfigChanged: (
    callback: (config: { host: string; exposeApi: boolean }) => void
  ) => () => void
  /** 监听服务重启完成事件（demo 模式空实现） */
  onServerConfigRestartComplete: (
    callback: (result: {
      success: boolean
      config: { host: string; exposeApi: boolean }
      error?: string
    }) => void
  ) => () => void
  /** 获取本机局域网 IPv4 地址列表（demo 模式返回空数组） */
  getLocalIpAddresses: () => Promise<string[]>

  // 托盘/窗口事件（demo 模式空实现）
  onNewTask: (callback: () => void) => () => void
  showNotification: (title: string, body: string) => void
  toggleWidget: () => void
  onNavigateTask: (callback: (taskId: string) => void) => () => void
  widgetNavigateTask: (taskId: string) => void
  widgetNotificationsMarkAllRead: () => void
  onWidgetNotificationsMarkAllRead: (callback: () => void) => () => void
  onWidgetRefresh: (callback: () => void) => () => void
  notifyTasksChanged: () => void
  onMcpTasksChanged: (callback: () => void) => () => void
  onMcpNotification: (callback: (data: {
    toolName: string
    success: boolean
    message: string
    taskId?: string
  }) => void) => () => void
  /** 操作日志写入失败事件订阅（demo 模式通过 SSE，桌面模式空实现） */
  onOperationLogError: (callback: (data: {
    message: string
    stack?: string
    taskId?: string
    operationType?: string
    timestamp: string
  }) => void) => () => void

  // 网络检测
  checkNetwork: () => Promise<boolean>
  testConnection: (url: string) => Promise<boolean>
  onNetworkStatusChange: (callback: (online: boolean) => void) => () => void
  onModeAutoSwitch: (callback: (mode: string) => void) => () => void

  // 数据库模式切换
  switchDatabaseMode: (params: {
    mode: 'local' | 'online'
    pgConfig: { host: string; port: number; username: string; password: string; database: string; ssl: boolean }
    localStrategy: 'sqlite' | 'online-pg'
    isOnline: boolean
  }) => Promise<boolean>
  testDbConnection: (config: { host: string; port: number; username: string; password: string; database: string; ssl: boolean }) => Promise<boolean>

  // 数据同步
  syncData: () => Promise<boolean>
  getSyncStatus: () => Promise<{ lastSyncTime: string | null; syncing: boolean; conflictCount: number }>
  onSyncStatusChange: (callback: (status: { lastSyncTime: string | null; syncing: boolean; conflictCount: number }) => void) => () => void
  resolveSyncConflicts: (resolutions: Record<string, 'local' | 'remote'>) => void

  // 通知设置
  updateNotificationSettings: (settings: Record<string, unknown>) => void

  // 任务到期提醒（demo 模式无主进程定时检查，监听空实现）
  onTaskDueReminder: (callback: (data: { taskId: string; title: string; endTime: string }) => void) => () => void

  // 自动更新（demo 模式禁用）
  checkUpdate: () => Promise<{ available: boolean; version?: string; error?: string }>
  downloadUpdate: () => Promise<boolean>
  installUpdate: () => void
  onUpdateAvailable: (callback: (info: { version: string }) => void) => () => void
  onUpdateNotAvailable: (callback: () => void) => () => void
  onDownloadProgress: (callback: (progress: { percent: number; bytesPerSecond: number }) => void) => () => void
  onUpdateDownloaded: (callback: (info: { version: string }) => void) => () => void
  onUpdateError: (callback: (errorMessage: string) => void) => () => void
  onNavigateToUpdate: (callback: () => void) => () => void

  // 自启动（demo 模式禁用）
  setAutoLaunch: (enabled: boolean) => Promise<boolean>
  getAutoLaunch: () => Promise<boolean>

  // AI 流式请求
  aiStreamChat: (url: string, apiKey: string, body: string) => Promise<boolean>
  onAiStreamDelta: (callback: (data: { content: string }) => void) => () => void
  onAiStreamDone: (callback: () => void) => () => void
  onAiStreamError: (callback: (data: { statusCode: number; body: string }) => void) => () => void
  cancelAiStream: () => void

  // 开发者工具
  openDevTools: () => void

  // MCP 服务
  mcpStart: (params: {
    configId: string; transport: string; host: string; port: number | null; serverPort: number
    exposedTools: string[]; rateLimit: number; logEnabled: boolean; useWhitelist: boolean
  }) => Promise<boolean>
  mcpStop: (configId: string) => Promise<boolean>
  mcpStatus: (configId: string) => Promise<{ running: boolean; startedAt: number | null; listenPort: number | null }>
  mcpGenerateConfig: (params: {
    transport: string; host: string; publicHost?: string | null; port: number | null
    exposePort?: boolean
    exposedTools: string[]; rateLimit: number; logEnabled: boolean; useWhitelist: boolean
  }) => Promise<string>
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const resp = await fetch(`${DEMO_API_BASE}${path}`, init)
    if (!resp.ok) return null
    return await resp.json()
  } catch {
    return null
  }
}

/**
 * SSE 连接管理器
 * 维护单个 EventSource 长连接，支持多事件类型监听 + 自动重连
 */
class SseManager {
  private es: EventSource | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private url: string
  private callbacks = new Map<string, Set<(event: MessageEvent) => void>>()
  private connected = false

  constructor(url: string) {
    this.url = url
  }

  on(eventType: string, callback: (event: MessageEvent) => void): void {
    if (!this.callbacks.has(eventType)) {
      this.callbacks.set(eventType, new Set())
    }
    this.callbacks.get(eventType)!.add(callback)
    if (this.es) {
      this.es.addEventListener(eventType, callback as EventListener)
    }
    this.ensureConnected()
  }

  off(eventType: string, callback: (event: MessageEvent) => void): void {
    const cbs = this.callbacks.get(eventType)
    if (!cbs) return
    cbs.delete(callback)
    if (this.es) {
      this.es.removeEventListener(eventType, callback as EventListener)
    }
  }

  private ensureConnected(): void {
    if (this.es || this.connected) return
    this.connected = true
    this.connect()
  }

  private connect(): void {
    if (this.es) return
    this.es = new EventSource(this.url)

    for (const [eventType, cbs] of this.callbacks) {
      for (const cb of cbs) {
        this.es.addEventListener(eventType, cb as EventListener)
      }
    }

    this.es.onerror = (): void => {
      this.handleDisconnect()
    }
  }

  private handleDisconnect(): void {
    if (this.es) {
      this.es.close()
      this.es = null
    }
    this.connected = false
    if (!this.reconnectTimer) {
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null
        this.ensureConnected()
      }, 3000)
    }
  }

  close(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.es) {
      this.es.close()
      this.es = null
    }
    this.connected = false
    this.callbacks.clear()
  }
}

const sseClient = new SseManager(`${DEMO_API_BASE}/events`)

export function initDemoApi(): void {
  if ((window as any).api) return // 已有 api（Electron 模式），跳过

  const api: WindowApi = {
    getVersion: () => process.env.npm_package_version ?? '0.1.0',

    getServerPort: async () => null,

    getServerHost: async () => null,
    getServerConfig: async () => ({ host: '0.0.0.0', exposeApi: true }),
    setServerConfig: async () => ({
      success: false,
      config: { host: '0.0.0.0', exposeApi: true },
      restarting: false,
      error: 'Demo 模式不支持修改服务配置'
    }),
    onServerConfigChanged: () => () => {},
    onServerConfigRestartComplete: () => () => {},
    getLocalIpAddresses: async () => [],

    // ===== 桌面专属功能：空实现 =====
    onNewTask: () => () => {},
    showNotification: (title, body) => showBrowserNotification(title, body),
    toggleWidget: () => {},
    onNavigateTask: () => () => {},
    widgetNavigateTask: () => {},
    widgetNotificationsMarkAllRead: () => {},
    onWidgetNotificationsMarkAllRead: () => () => {},
    onWidgetRefresh: () => () => {},
    notifyTasksChanged: () => {},
    onMcpTasksChanged: (callback) => {
      if ('EventSource' in window) {
        const handler = (): void => callback()
        sseClient.on('tasks-changed', handler)
        return (): void => sseClient.off('tasks-changed', handler)
      }
      return (): void => {}
    },
    onMcpNotification: (callback) => {
      if ('EventSource' in window) {
        const handler = (event: MessageEvent): void => {
          try {
            callback(JSON.parse(event.data))
          } catch {
            // ignore parse error
          }
        }
        sseClient.on('mcp-notification', handler)
        return (): void => sseClient.off('mcp-notification', handler)
      }
      return (): void => {}
    },
    onOperationLogError: (callback) => {
      if ('EventSource' in window) {
        const handler = (event: MessageEvent): void => {
          try {
            callback(JSON.parse(event.data))
          } catch {
            // ignore parse error
          }
        }
        sseClient.on('operation-log-error', handler)
        return (): void => sseClient.off('operation-log-error', handler)
      }
      return (): void => {}
    },

    // ===== 网络检测 =====
    checkNetwork: async () => {
      const data = await apiFetch<{ online: boolean }>('/network/status')
      return data?.online ?? false
    },
    testConnection: async (url) => {
      const data = await apiFetch<{ success: boolean }>('/network/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      })
      return data?.success ?? false
    },
    onNetworkStatusChange: (callback) => {
      const onlineHandler = (): void => callback(true)
      const offlineHandler = (): void => callback(false)
      window.addEventListener('online', onlineHandler)
      window.addEventListener('offline', offlineHandler)
      return (): void => {
        window.removeEventListener('online', onlineHandler)
        window.removeEventListener('offline', offlineHandler)
      }
    },
    onModeAutoSwitch: () => () => {},

    // ===== 数据库模式切换 =====
    switchDatabaseMode: async (params) => {
      const data = await apiFetch<{ success: boolean }>('/system/db-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      })
      return data?.success ?? false
    },
    testDbConnection: async (config) => {
      const data = await apiFetch<{ success: boolean }>('/system/test-db', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config)
      })
      return data?.success ?? false
    },

    // ===== 数据同步 =====
    syncData: async () => {
      const data = await apiFetch<{ success: boolean }>('/sync/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceUrl: localStorage.getItem('app-serviceUrl') || '',
          lastSyncTime: localStorage.getItem('app-lastSyncTime') || ''
        })
      })
      if (data?.success) {
        localStorage.setItem('app-lastSyncTime', new Date().toISOString())
      }
      return data?.success ?? false
    },
    getSyncStatus: async () => {
      const data = await apiFetch<{ lastSyncTime: string | null; syncing: boolean; conflictCount: number }>('/sync/status')
      return data ?? { lastSyncTime: null, syncing: false, conflictCount: 0 }
    },
    onSyncStatusChange: (callback) => {
      if ('EventSource' in window) {
        const handler = (event: MessageEvent): void => {
          try {
            callback(JSON.parse(event.data))
          } catch { /* ignore */ }
        }
        sseClient.on('sync-status-change', handler)
        return (): void => sseClient.off('sync-status-change', handler)
      }
      return (): void => {}
    },
    resolveSyncConflicts: (resolutions) => {
      fetch(`${DEMO_API_BASE}/sync/resolve-conflicts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolutions })
      }).catch(() => {})
    },

    // ===== 通知设置 =====
    updateNotificationSettings: (settings) => {
      fetch(`${DEMO_API_BASE}/settings/notifications`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings)
      }).catch(() => {})
    },

    // ===== 任务到期提醒（demo 模式无定时检查）=====
    onTaskDueReminder: () => () => {},

    // ===== 自动更新（demo 模式禁用）=====
    checkUpdate: async () => ({ available: false }),
    downloadUpdate: async () => false,
    installUpdate: () => {},
    onUpdateAvailable: () => () => {},
    onUpdateNotAvailable: () => () => {},
    onDownloadProgress: () => () => {},
    onUpdateDownloaded: () => () => {},
    onUpdateError: () => () => {},
    onNavigateToUpdate: () => () => {},

    // ===== 自启动（demo 模式禁用）=====
    setAutoLaunch: async () => false,
    getAutoLaunch: async () => false,

    // ===== AI 流式请求 =====
    aiStreamChat: async () => true,
    onAiStreamDelta: () => () => {},
    onAiStreamDone: () => () => {},
    onAiStreamError: () => () => {},
    cancelAiStream: () => {},

    // ===== 开发者工具 =====
    openDevTools: () => {},

    // ===== MCP 服务 =====
    mcpStart: async (params) => {
      const data = await apiFetch<{ success: boolean }>(`/mcp/services/${params.configId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverPort: params.serverPort })
      })
      return data?.success ?? false
    },
    mcpStop: async (configId) => {
      const data = await apiFetch<{ success: boolean }>(`/mcp/services/${configId}/stop`, {
        method: 'POST'
      })
      return data?.success ?? false
    },
    mcpStatus: async (configId) => {
      const data = await apiFetch<{ running: boolean; startedAt: number | null; listenPort: number | null }>(
        `/mcp/services/${configId}/status`
      )
      return data ?? { running: false, startedAt: null, listenPort: null }
    },
    mcpGenerateConfig: async (params) => {
      const data = await apiFetch<{ config: string }>('/mcp/generate-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      })
      return data?.config ?? ''
    }
  }

  ;(window as any).api = api
}