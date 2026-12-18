import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

/** MCP 工具调用通知数据 */
interface McpNotificationData {
  /** 工具名称（如 create_task） */
  toolName: string
  /** 调用是否成功 */
  success: boolean
  /** 通知消息内容 */
  message: string
  /** 关联的任务 ID（可选） */
  taskId?: string
}

/** 手动检查更新返回的结构化结果（A3.4） */
interface ManualCheckResult {
  /** 是否有新版本 */
  hasUpdate: boolean
  /** 最新版本号 */
  latestVersion: string
  /** 当前版本号 */
  currentVersion: string
  /** 更新说明 */
  releaseNotes: string
  /** 是否关键更新 */
  isCritical: boolean
  /** 下载地址 */
  url: string
  /** SHA256 哈希 */
  sha256: string
  /** 最低兼容版本（可选） */
  minRequiredVersion?: string
  /** 发布时间 */
  releaseDate: string
}

/** 手动检查更新错误返回 */
interface ManualCheckError {
  /** 错误码（如 CHECK_FAILED / RATE_LIMITED） */
  error: string
  /** 用户可读的错误消息 */
  message: string
}

/** update-available 事件 payload（兼容新旧两种格式） */
interface UpdateAvailablePayload {
  /** 最新版本号 */
  version?: string
  /** 完整的版本清单（新格式，由 UpdateChecker 推送） */
  manifest?: {
    version: string
    releaseDate: string
    url: string
    sha256: string
    releaseNotes: string
    isCritical: boolean
    minRequiredVersion?: string
  }
  /** 当前版本号（新格式） */
  currentVersion?: string
  /** 是否兼容性不足（新格式，true=当前版本低于 minRequiredVersion） */
  incompatible?: boolean
}

/** update-not-available 事件 payload */
interface UpdateNotAvailablePayload {
  /** 当前版本号 */
  currentVersion?: string
}

/** update-error 事件 payload */
interface UpdateErrorPayload {
  /** 错误消息 */
  message: string
  /** 错误码（可选） */
  code?: string
  /** 是否为自动检查触发（可选） */
  autoCheck?: boolean
}

/**
 * 判断是否为 demo 模式
 *
 * demo 模式下渲染进程通过 HTTP API 替代 IPC 调用
 * 通过 Vite 构建时注入的 import.meta.env.VITE_DEMO_MODE 判断
 */
const IS_DEMO_MODE = Boolean(
  (import.meta as any).env?.VITE_DEMO_MODE === 'true' || process.env.DEMO_MODE === 'true'
)

/**
 * 获取 API 基础地址
 * demo 模式下使用相对路径（由 Nginx 反代或同源访问）
 */
function getApiBase(): string {
  // demo 模式下前端与 API 同源，使用相对路径
  return '/api'
}

/**
 * 浏览器通知降级实现
 * 替代 Electron 的 Notification API
 */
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
  // 同时在控制台输出，便于调试
  console.log(`[Notification] ${title}: ${body}`)
}

// ===== demo 模式实现（基于 HTTP API）=====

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
    // 无监听器时可选择断开（此处保留连接，由 close() 统一清理）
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

const sseClient = new SseManager(`${getApiBase()}/events`)

const demoApi = {
  getVersion: (): string => {
    return process.env.npm_package_version ?? '0.1.0'
  },

  getServerPort: async (): Promise<number | null> => {
    // demo 模式下端口固定，返回 null 让 store 使用默认值
    return null
  },

  getServerHost: async (): Promise<string | null> => {
    // demo 模式由 Nginx 管理监听地址，返回 null
    return null
  },

  getServerConfig: async (): Promise<{ host: string; exposeApi: boolean }> => {
    // demo 模式不支持动态切换监听地址
    return { host: '0.0.0.0', exposeApi: true }
  },

  setServerConfig: async (_partial: {
    host?: string
    exposeApi?: boolean
  }): Promise<{ success: boolean; config: { host: string; exposeApi: boolean }; restarting?: boolean; error?: string }> => {
    // demo 模式不支持修改服务配置
    return { success: false, config: { host: '0.0.0.0', exposeApi: true }, error: 'Demo 模式不支持修改服务配置' }
  },

  onServerConfigChanged: (_callback: (config: { host: string; exposeApi: boolean }) => void): (() => void) => {
    // demo 模式无服务配置变更事件
    return (): void => {}
  },

  onServerConfigRestartComplete: (_callback: (result: {
    success: boolean
    config: { host: string; exposeApi: boolean }
    error?: string
  }) => void): (() => void) => {
    // demo 模式无服务重启事件
    return (): void => {}
  },

  getLocalIpAddresses: async (): Promise<string[]> => {
    // demo 模式下无法获取客户端局域网 IP（由 Nginx 管理访问），返回空数组
    return []
  },

  // 悬浮球：设置窗口忽略鼠标事件（透明区域穿透/阻挡）
  widgetSetIgnoreMouseEvents: async (_ignore: boolean): Promise<void> => {
    // demo 模式无悬浮窗
  },

  // 悬浮球：强制缩小窗口到球大小
  widgetForceShrink: async (): Promise<{ success: boolean }> => {
    return { success: false }
  },

  // ===== 桌面专属功能（demo 模式空实现）=====

  onNewTask: (_callback: () => void): (() => void) => {
    // demo 模式无托盘菜单，空实现
    return (): void => {}
  },

  showNotification: (title: string, body: string): void => {
    showBrowserNotification(title, body)
  },

  // 悬浮窗：demo 模式禁用
  toggleWidget: (): void => {
    // demo 模式无悬浮窗
  },

  onNavigateTask: (_callback: (taskId: string) => void): (() => void) => {
    // demo 模式无托盘导航
    return (): void => {}
  },

  widgetNavigateTask: (_taskId: string): void => {
    // demo 模式无悬浮窗
  },

  widgetNavigateRoute: (_route: string): void => {
    // demo 模式无悬浮窗
  },

  onNavigateRoute: (_callback: (route: string) => void): (() => void) => {
    // demo 模式无路由跳转
    return (): void => {}
  },

  onFocusAiInput: (_callback: () => void): (() => void) => {
    // demo 模式无 AI 聚焦
    return (): void => {}
  },

  onWidgetRefresh: (_callback: () => void): (() => void) => {
    // demo 模式无悬浮窗
    return (): void => {}
  },

  notifyTasksChanged: (): void => {
    // demo 模式无悬浮窗
  },

  // 通知同步：demo 模式无悬浮窗，空实现保持接口一致
  widgetNotificationsMarkAllRead: (): void => {
    // demo 模式无悬浮窗
  },
  onWidgetNotificationsMarkAllRead: (_callback: () => void): (() => void) => {
    // demo 模式无悬浮窗
    return (): void => {}
  },
  notifyWidgetNotificationsChanged: (): void => {
    // demo 模式无悬浮窗
  },
  onWidgetNotificationsChanged: (_callback: () => void): (() => void) => {
    return (): void => {}
  },

  // 悬浮球相关：demo 模式空实现
  widgetBallDoubleClick: (): void => {
    // demo 模式无悬浮球
  },

  widgetShowContextMenu: (): void => {
    // demo 模式无悬浮球
  },

  widgetBallSingleClick: (): void => {
    // demo 模式无悬浮球
  },

  onWidgetTogglePanel: (_callback: () => void): (() => void) => {
    return (): void => {}
  },

  widgetResize: async (_params: {
    expanded: boolean
  }): Promise<{ success: boolean; x?: number; y?: number }> => {
    return { success: false }
  },

  widgetOpenMain: (): void => {
    // demo 模式无主窗口
  },

  notifyWidgetRefresh: (): void => {
    // demo 模式无悬浮球
  },

  // ===== 网络检测 =====

  onMcpTasksChanged: (callback: () => void): (() => void) => {
    // demo 模式通过 SSE 监听任务变更（共享连接，自动重连）
    // 返回取消监听函数，供组件卸载时清理
    if ('EventSource' in window) {
      const handler = (): void => callback()
      sseClient.on('tasks-changed', handler)
      return (): void => sseClient.off('tasks-changed', handler)
    }
    return (): void => {}
  },
  onMcpNotification: (callback: (data: McpNotificationData) => void): (() => void) => {
    // demo 模式通过 SSE 监听 MCP 工具调用通知（共享连接，自动重连）
    // 返回取消监听函数，供组件卸载时清理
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
  onOperationLogError: (callback: (data: {
    message: string
    stack?: string
    taskId?: string
    operationType?: string
    timestamp: string
  }) => void): (() => void) => {
    // demo 模式通过 SSE 监听操作日志写入失败事件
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

  checkNetwork: async (): Promise<boolean> => {
    try {
      const resp = await fetch(`${getApiBase()}/network/status`)
      const data = await resp.json()
      return data.online
    } catch {
      return false
    }
  },

  testConnection: async (url: string): Promise<boolean> => {
    try {
      const resp = await fetch(`${getApiBase()}/network/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      })
      const data = await resp.json()
      return data.success
    } catch {
      return false
    }
  },

  onNetworkStatusChange: (callback: (online: boolean) => void): (() => void) => {
    // demo 模式使用浏览器原生事件
    const onlineHandler = (): void => callback(true)
    const offlineHandler = (): void => callback(false)
    window.addEventListener('online', onlineHandler)
    window.addEventListener('offline', offlineHandler)
    return (): void => {
      window.removeEventListener('online', onlineHandler)
      window.removeEventListener('offline', offlineHandler)
    }
  },

  onModeAutoSwitch: (_callback: (mode: string) => void): (() => void) => {
    // demo 模式始终在线，无自动切换
    return (): void => {}
  },

  // ===== 数据库模式切换 =====

  switchDatabaseMode: async (params: {
    mode: 'local' | 'online'
    pgConfig: {
      host: string
      port: number
      username: string
      password: string
      database: string
      ssl: boolean
    }
    localStrategy: 'sqlite' | 'online-pg'
    isOnline: boolean
  }): Promise<boolean> => {
    try {
      const resp = await fetch(`${getApiBase()}/system/db-mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      })
      const data = await resp.json()
      return data.success
    } catch {
      return false
    }
  },

  testDbConnection: async (config: {
    host: string
    port: number
    username: string
    password: string
    database: string
    ssl: boolean
  }): Promise<boolean> => {
    try {
      const resp = await fetch(`${getApiBase()}/system/test-db`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config)
      })
      const data = await resp.json()
      return data.success
    } catch {
      return false
    }
  },

  // ===== 数据同步 =====

  syncData: async (): Promise<boolean> => {
    try {
      const serviceUrl = localStorage.getItem('app-serviceUrl') || ''
      const lastSyncTime = localStorage.getItem('app-lastSyncTime') || ''
      const resp = await fetch(`${getApiBase()}/sync/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceUrl, lastSyncTime })
      })
      const data = await resp.json()
      if (data.success) {
        localStorage.setItem('app-lastSyncTime', new Date().toISOString())
      }
      return data.success
    } catch {
      return false
    }
  },

  getSyncStatus: async (): Promise<{ lastSyncTime: string | null; syncing: boolean; conflictCount: number }> => {
    try {
      const resp = await fetch(`${getApiBase()}/sync/status`)
      return await resp.json()
    } catch {
      return { lastSyncTime: null, syncing: false, conflictCount: 0 }
    }
  },

  onSyncStatusChange: (callback: (status: { lastSyncTime: string | null; syncing: boolean; conflictCount: number }) => void): (() => void) => {
    // demo 模式通过 SSE 监听同步状态（共享连接，自动重连）
    // 返回取消监听函数，供组件卸载时清理
    if ('EventSource' in window) {
      const handler = (event: MessageEvent): void => {
        try {
          const data = JSON.parse(event.data)
          callback(data)
        } catch {
          // ignore
        }
      }
      sseClient.on('sync-status-change', handler)
      return (): void => sseClient.off('sync-status-change', handler)
    }
    return (): void => {}
  },

  resolveSyncConflicts: async (resolutions: Record<string, 'local' | 'remote'>): Promise<void> => {
    try {
      await fetch(`${getApiBase()}/sync/resolve-conflicts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolutions })
      })
    } catch {
      // ignore
    }
  },

  // ===== 通知设置 =====

  updateNotificationSettings: async (settings: Record<string, unknown>): Promise<void> => {
    try {
      await fetch(`${getApiBase()}/settings/notifications`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings)
      })
    } catch {
      // ignore
    }
  },

  // ===== 任务到期提醒（demo 模式无定时检查，监听空实现）=====

  onTaskDueReminder: (_callback: (data: { taskId: string; title: string; endTime: string }) => void): (() => void) => {
    // demo 模式无主进程定时检查，不会触发此事件
    return (): void => {}
  },

  // ===== 自动更新（demo 模式禁用）=====

  checkUpdate: async (): Promise<{ available: boolean; version?: string; error?: string }> => {
    return { available: false }
  },

  // 手动检查更新（A3.4）：demo 模式禁用，返回未启用错误
  checkForUpdates: async (): Promise<ManualCheckResult | ManualCheckError> => {
    return { error: 'NOT_SUPPORTED', message: 'Demo 模式不支持手动检查更新' }
  },

  // ===== A2: 版本号读取（demo 模式）=====
  getAppVersion: (): string => {
    return process.env.npm_package_version ?? '0.1.0'
  },

  // ===== A2: 配置管理（demo 模式）=====
  getUpdateConfig: async (): Promise<Record<string, unknown>> => {
    try {
      const resp = await fetch(`${getApiBase()}/settings/update-config`)
      return await resp.json()
    } catch {
      return {}
    }
  },

  setUpdateConfig: async (partial: Record<string, unknown>): Promise<Record<string, unknown>> => {
    try {
      const resp = await fetch(`${getApiBase()}/settings/update-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial)
      })
      return await resp.json()
    } catch {
      return {}
    }
  },

  addSkippedVersion: async (version: string): Promise<Record<string, unknown>> => {
    try {
      const resp = await fetch(`${getApiBase()}/settings/update-config/skip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version })
      })
      return await resp.json()
    } catch {
      return {}
    }
  },

  removeSkippedVersion: async (version: string): Promise<Record<string, unknown>> => {
    try {
      const resp = await fetch(`${getApiBase()}/settings/update-config/skip`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version })
      })
      return await resp.json()
    } catch {
      return {}
    }
  },

  shouldCheckUpdate: async (): Promise<boolean> => {
    try {
      const resp = await fetch(`${getApiBase()}/settings/update-config/should-check`)
      const data = await resp.json()
      return data.shouldCheck
    } catch {
      return false
    }
  },

  resetUpdateConfig: async (): Promise<Record<string, unknown>> => {
    try {
      const resp = await fetch(`${getApiBase()}/settings/update-config/reset`, {
        method: 'POST'
      })
      return await resp.json()
    } catch {
      return {}
    }
  },

  onUpdateConfigChanged: (_callback: (config: Record<string, unknown>) => void): (() => void) => {
    // demo 模式无更新配置变更通知
    return (): void => {}
  },

  downloadUpdate: async (): Promise<boolean> => {
    return false
  },

  installUpdate: async (): Promise<void> => {
    // demo 模式无自动更新
  },

  cleanupInstaller: async (_version: string): Promise<{ success: boolean; error?: string }> => {
    return { success: false, error: 'Demo 模式不支持清理安装文件' }
  },

  onUpdateAvailable: (_callback: (info: UpdateAvailablePayload | { version: string }) => void): (() => void) => {
    // demo 模式无自动更新
    return (): void => {}
  },

  onUpdateNotAvailable: (_callback: (info?: UpdateNotAvailablePayload) => void): (() => void) => {
    // demo 模式无自动更新
    return (): void => {}
  },

  onDownloadProgress: (_callback: (progress: {
    bytesDownloaded: number
    totalBytes: number
    percent: number
    speedBytesPerSecond: number
    estimatedTimeRemaining: number
  }) => void): (() => void) => {
    // demo 模式无自动更新
    return (): void => {}
  },

  onUpdateDownloaded: (_callback: (info: { version: string }) => void): (() => void) => {
    // demo 模式无自动更新
    return (): void => {}
  },

  onUpdateError: (_callback: (error: UpdateErrorPayload | string) => void): (() => void) => {
    // demo 模式无自动更新
    return (): void => {}
  },

  onNavigateToUpdate: (_callback: () => void): (() => void) => {
    // demo 模式无自动更新
    return (): void => {}
  },

  // ===== A5: 自定义下载 IPC（demo 模式禁用）=====

  startDownload: async (_params: {
    url: string
    version: string
    expectedSha256: string
  }): Promise<{ success: boolean; error?: string }> => {
    return { success: false, error: 'Demo 模式不支持下载' }
  },

  cancelDownload: async (): Promise<{ success: boolean }> => {
    return { success: false }
  },

  onDownloadRetry: (_callback: (data: { attempt: number; error: string }) => void): (() => void) => {
    return (): void => {}
  },

  onDownloadComplete: (_callback: (data: {
    filePath?: string
    sha256?: string
    version: string
  }) => void): (() => void) => {
    return (): void => {}
  },

  onDownloadError: (_callback: (data: { error?: string; version: string }) => void): (() => void) => {
    return (): void => {}
  },

  // ===== 自启动（demo 模式禁用）=====

  setAutoLaunch: async (_enabled: boolean): Promise<boolean> => {
    return false
  },

  getAutoLaunch: async (): Promise<boolean> => {
    return false
  },

  // ===== AI 流式请求（demo 模式使用 fetch SSE）=====

  aiStreamChat: async (_url: string, _apiKey: string, _body: string): Promise<boolean> => {
    // demo 模式下由渲染进程直接使用 fetch SSE 实现，此处不处理
    // 渲染进程 stores/ai.ts 已有 SSE 实现
    return true
  },

  onAiStreamDelta: (_callback: (data: { content: string }) => void): (() => void) => {
    // demo 模式下由渲染进程直接处理 SSE，返回空清理函数
    return () => {}
  },

  onAiStreamDone: (_callback: () => void): (() => void) => {
    return () => {}
  },

  onAiStreamError: (_callback: (data: { statusCode: number; body: string }) => void): (() => void) => {
    return () => {}
  },

  cancelAiStream: (): void => {
    // demo 模式由渲染进程自行管理 AbortController
  },

  // ===== 开发者工具（demo 模式空实现）=====

  openDevTools: (): void => {
    // demo 模式用户自行 F12
  },

  // ===== MCP 服务 =====

  mcpStart: async (params: {
    configId: string
    transport: string
    host: string
    port: number | null
    lastListenPort: number | null
    serverPort: number
    exposedTools: string[]
    rateLimit: number
    logEnabled: boolean
    useWhitelist: boolean
  }): Promise<boolean> => {
    try {
      const resp = await fetch(`${getApiBase()}/mcp/services/${params.configId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverPort: params.serverPort })
      })
      const data = await resp.json()
      return data.success
    } catch {
      return false
    }
  },

  mcpStop: async (configId: string): Promise<boolean> => {
    try {
      const resp = await fetch(`${getApiBase()}/mcp/services/${configId}/stop`, {
        method: 'POST'
      })
      const data = await resp.json()
      return data.success
    } catch {
      return false
    }
  },

  mcpStatus: async (configId: string): Promise<{ running: boolean; startedAt: number | null; listenPort: number | null }> => {
    try {
      const resp = await fetch(`${getApiBase()}/mcp/services/${configId}/status`)
      return await resp.json()
    } catch {
      return { running: false, startedAt: null, listenPort: null }
    }
  },

  mcpGenerateConfig: async (params: {
    transport: string
    host: string
    publicHost?: string | null
    port: number | null
    exposePort?: boolean
    exposedTools: string[]
    rateLimit: number
    logEnabled: boolean
    useWhitelist: boolean
    configId?: string
    configName?: string
  }): Promise<string> => {
    try {
      const resp = await fetch(`${getApiBase()}/mcp/generate-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      })
      const data = await resp.json()
      return data.config || ''
    } catch {
      return ''
    }
  }
}

// ===== Electron 模式实现（原逻辑保持不变）=====

const electronApi = {
  getVersion: (): string => {
    return process.env.npm_package_version ?? '0.1.0'
  },
  getServerPort: (): Promise<number | null> => {
    return ipcRenderer.invoke('get-server-port')
  },
  getServerHost: (): Promise<string | null> => {
    return ipcRenderer.invoke('get-server-host')
  },
  getServerConfig: (): Promise<{ host: string; exposeApi: boolean }> => {
    return ipcRenderer.invoke('server-config:get')
  },
  setServerConfig: (partial: {
    host?: string
    exposeApi?: boolean
  }): Promise<{ success: boolean; config: { host: string; exposeApi: boolean }; restarting?: boolean; error?: string }> => {
    return ipcRenderer.invoke('server-config:set', partial)
  },
  onServerConfigChanged: (callback: (config: { host: string; exposeApi: boolean }) => void): (() => void) => {
    const handler = (_event: unknown, config: { host: string; exposeApi: boolean }): void => callback(config)
    ipcRenderer.on('server-config-changed', handler)
    return (): void => {
      ipcRenderer.removeListener('server-config-changed', handler)
    }
  },
  onServerConfigRestartComplete: (callback: (result: {
    success: boolean
    config: { host: string; exposeApi: boolean }
    error?: string
  }) => void): (() => void) => {
    const handler = (_event: unknown, result: {
      success: boolean
      config: { host: string; exposeApi: boolean }
      error?: string
    }): void => callback(result)
    ipcRenderer.on('server-config-restart-complete', handler)
    return (): void => {
      ipcRenderer.removeListener('server-config-restart-complete', handler)
    }
  },
  getLocalIpAddresses: (): Promise<string[]> => {
    return ipcRenderer.invoke('get-local-ip-addresses')
  },
  onNewTask: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('new-task', handler)
    return (): void => {
      ipcRenderer.removeListener('new-task', handler)
    }
  },
  showNotification: (title: string, body: string): void => {
    ipcRenderer.send('show-notification', { title, body })
  },
  // 悬浮窗：显示/隐藏
  toggleWidget: (): void => {
    ipcRenderer.send('toggle-widget')
  },
  // 主窗口：监听悬浮窗点击任务后的导航事件
  onNavigateTask: (callback: (taskId: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, taskId: string): void => callback(taskId)
    ipcRenderer.on('navigate-task', handler)
    return (): void => {
      ipcRenderer.removeListener('navigate-task', handler)
    }
  },
  // 悬浮窗：点击任务后通知主窗口
  widgetNavigateTask: (taskId: string): void => {
    ipcRenderer.send('widget-navigate-task', taskId)
  },
  // 悬浮窗：请求跳转到主窗口指定路由（AI 对话、头脑风暴等）
  widgetNavigateRoute: (route: string): void => {
    ipcRenderer.send('widget-navigate-route', route)
  },
  // 主窗口：监听悬浮窗路由跳转事件
  onNavigateRoute: (callback: (route: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, route: string): void => callback(route)
    ipcRenderer.on('navigate-route', handler)
    return (): void => {
      ipcRenderer.removeListener('navigate-route', handler)
    }
  },
  // AIChatView：监听聚焦输入框事件（悬浮球跳转 AI 对话时触发）
  onFocusAiInput: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('focus-ai-input', handler)
    return (): void => {
      ipcRenderer.removeListener('focus-ai-input', handler)
    }
  },
  // 悬浮窗：监听刷新事件
  onWidgetRefresh: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('widget-refresh', handler)
    return (): void => {
      ipcRenderer.removeListener('widget-refresh', handler)
    }
  },
  // 主窗口：任务变更后通知悬浮窗刷新
  notifyTasksChanged: (): void => {
    ipcRenderer.send('tasks-changed')
  },
  // 悬浮窗：通知主窗口已全部标记已读
  widgetNotificationsMarkAllRead: (): void => {
    ipcRenderer.send('widget-notifications-mark-all-read')
  },
  // 主窗口：监听悬浮窗通知已读同步事件
  onWidgetNotificationsMarkAllRead: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('notifications-mark-all-read', handler)
    return (): void => {
      ipcRenderer.removeListener('notifications-mark-all-read', handler)
    }
  },
  // 主窗口：通知悬浮窗通知数据已变更（已读/删除/清空等操作后调用）
  // 悬浮窗收到后强制重新拉取数据库，使徽标、列表、状态实时同步
  notifyWidgetNotificationsChanged: (): void => {
    ipcRenderer.send('notify-widget-notifications-changed')
  },
  // 悬浮窗：监听主窗口通知数据变更事件
  onWidgetNotificationsChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('widget-notifications-changed', handler)
    return (): void => {
      ipcRenderer.removeListener('widget-notifications-changed', handler)
    }
  },
  // 悬浮球：通知主进程双击事件（用于打开主程序窗口）
  widgetBallDoubleClick: (): void => {
    ipcRenderer.send('widget-ball-double-click')
  },
  // 悬浮球：通知主进程弹出右键菜单（仅收缩态调用，菜单与托盘右键菜单一致）
  widgetShowContextMenu: (): void => {
    ipcRenderer.send('widget-show-context-menu')
  },
  // 悬浮球：通知主进程单击事件（主进程透传给渲染进程触发面板展开/收缩）
  widgetBallSingleClick: (): void => {
    ipcRenderer.send('widget-ball-single-click')
  },
  // 悬浮球：监听面板展开/收缩事件（主进程透传）
  onWidgetTogglePanel: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('widget-toggle-panel', handler)
    return (): void => {
      ipcRenderer.removeListener('widget-toggle-panel', handler)
    }
  },
  // 悬浮球：请求改变窗口尺寸（面板展开/收缩时调用）
  // expanded=true 切换到展开态(400×500)，expanded=false 切换到收缩态(110×110)
  // 以球屏幕位置为锚点，保持球在屏幕上的位置不变
  widgetResize: (params: {
    expanded: boolean
  }): Promise<{ success: boolean; x?: number; y?: number }> => {
    return ipcRenderer.invoke('widget-resize', params)
  },
  // 悬浮球：设置窗口忽略鼠标事件（透明区域穿透/阻挡）
  widgetSetIgnoreMouseEvents: (ignore: boolean): Promise<void> => {
    return ipcRenderer.invoke('widget-set-ignore-mouse', { ignore })
  },
  // 悬浮球：设置窗口整体不透明度（0=完全透明，1=完全不透明）
  // 用于窗口 resize 期间临时隐藏窗口，避免 DWM 拉伸旧 backing surface 导致闪烁
  widgetSetOpacity: (opacity: number): Promise<void> => {
    return ipcRenderer.invoke('widget-set-opacity', { opacity })
  },
  // 悬浮球：开始拖拽（主进程接管，用 screen.getCursorScreenPoint() 持续 setPosition，无 IPC 往返）
  widgetStartDrag: (): void => {
    ipcRenderer.send('widget-start-drag')
  },
  // 悬浮球：结束拖拽（通知主进程停止拖拽循环）
  widgetEndDrag: (): void => {
    ipcRenderer.send('widget-end-drag')
  },
  // 悬浮球：获取当前窗口位置（用于动画计算球在展开面板中的相对位置）
  getWidgetPosition: (): Promise<{ x: number; y: number }> => {
    return ipcRenderer.invoke('get-widget-position')
  },
  // 悬浮球：强制缩小窗口到球大小（独立于 widget-resize 的简化路径，确保收缩可靠）
  widgetForceShrink: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('widget-force-shrink')
  },
  // 悬浮球：请求打开主程序窗口
  widgetOpenMain: (): void => {
    ipcRenderer.send('widget-open-main')
  },
  // 主窗口：通知悬浮球刷新任务数据（与 notifyTasksChanged 等效，语义更明确）
  notifyWidgetRefresh: (): void => {
    ipcRenderer.send('notify-widget-refresh')
  },
  // 主窗口：监听 MCP 任务变更后自动刷新任务列表
  onMcpTasksChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('mcp-tasks-changed', handler)
    return (): void => {
      ipcRenderer.removeListener('mcp-tasks-changed', handler)
    }
  },
  // 主窗口：监听 MCP 工具调用通知，显示消息通知
  onMcpNotification: (callback: (data: McpNotificationData) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: McpNotificationData): void => callback(data)
    ipcRenderer.on('mcp-notification', handler)
    return (): void => {
      ipcRenderer.removeListener('mcp-notification', handler)
    }
  },
  // 主窗口：监听操作日志写入失败事件，展示告警（P0 修复）
  onOperationLogError: (callback: (data: {
    message: string
    stack?: string
    taskId?: string
    operationType?: string
    timestamp: string
  }) => void): (() => void) => {
    const handler = (_event: unknown, data: {
      message: string
      stack?: string
      taskId?: string
      operationType?: string
      timestamp: string
    }): void => callback(data)
    ipcRenderer.on('operation-log-error', handler)
    return (): void => {
      ipcRenderer.removeListener('operation-log-error', handler)
    }
  },

  // ===== 双模式切换 & 网络检测 =====
  checkNetwork: (): Promise<boolean> => {
    return ipcRenderer.invoke('check-network')
  },
  testConnection: (url: string): Promise<boolean> => {
    return ipcRenderer.invoke('test-connection', url)
  },
  onNetworkStatusChange: (callback: (online: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, online: boolean): void => callback(online)
    ipcRenderer.on('network-status-change', handler)
    return (): void => {
      ipcRenderer.removeListener('network-status-change', handler)
    }
  },
  onModeAutoSwitch: (callback: (mode: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, mode: string): void => callback(mode)
    ipcRenderer.on('mode-auto-switch', handler)
    return (): void => {
      ipcRenderer.removeListener('mode-auto-switch', handler)
    }
  },

  // ===== 数据库模式切换（动态数据源） =====
  switchDatabaseMode: (params: {
    mode: 'local' | 'online'
    pgConfig: {
      host: string
      port: number
      username: string
      password: string
      database: string
      ssl: boolean
    }
    localStrategy: 'sqlite' | 'online-pg'
    isOnline: boolean
  }): Promise<boolean> => {
    return ipcRenderer.invoke('switch-database-mode', params)
  },
  testDbConnection: (config: {
    host: string
    port: number
    username: string
    password: string
    database: string
    ssl: boolean
  }): Promise<boolean> => {
    return ipcRenderer.invoke('test-db-connection', config)
  },

  // ===== 数据同步 =====
  syncData: (): Promise<boolean> => {
    return ipcRenderer.invoke('sync-data')
  },
  getSyncStatus: (): Promise<{ lastSyncTime: string | null; syncing: boolean; conflictCount: number }> => {
    return ipcRenderer.invoke('get-sync-status')
  },
  onSyncStatusChange: (callback: (status: { lastSyncTime: string | null; syncing: boolean; conflictCount: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: { lastSyncTime: string | null; syncing: boolean; conflictCount: number }): void => callback(status)
    ipcRenderer.on('sync-status-change', handler)
    return (): void => {
      ipcRenderer.removeListener('sync-status-change', handler)
    }
  },
  resolveSyncConflicts: (resolutions: Record<string, 'local' | 'remote'>): void => {
    ipcRenderer.send('resolve-sync-conflicts', resolutions)
  },

  // ===== 通知设置 =====
  updateNotificationSettings: (settings: Record<string, unknown>): void => {
    ipcRenderer.send('update-notification-settings', settings)
  },

  // ===== 任务到期提醒 =====
  onTaskDueReminder: (callback: (data: { taskId: string; title: string; endTime: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { taskId: string; title: string; endTime: string }): void => callback(data)
    ipcRenderer.on('task-due-reminder', handler)
    return (): void => {
      ipcRenderer.removeListener('task-due-reminder', handler)
    }
  },

  // ===== 自动更新 =====
  checkUpdate: (): Promise<{ available: boolean; version?: string; error?: string }> => {
    return ipcRenderer.invoke('check-update')
  },
  // 手动检查更新（A3.4）：调用 update:check-for-updates IPC，强制忽略 skippedVersions
  checkForUpdates: (): Promise<ManualCheckResult | ManualCheckError> => {
    return ipcRenderer.invoke('update:check-for-updates')
  },

  // ===== A2: 版本号读取 =====
  getAppVersion: (): string => {
    return process.env.npm_package_version ?? '0.1.0'
  },

  // ===== A2: 配置管理（Electron 模式，IPC 调用）=====
  getUpdateConfig: (): Promise<Record<string, unknown>> => {
    return ipcRenderer.invoke('update-config:get')
  },

  setUpdateConfig: (partial: Record<string, unknown>): Promise<Record<string, unknown>> => {
    return ipcRenderer.invoke('update-config:set', partial)
  },

  addSkippedVersion: (version: string): Promise<Record<string, unknown>> => {
    return ipcRenderer.invoke('update-config:add-skipped-version', version)
  },

  removeSkippedVersion: (version: string): Promise<Record<string, unknown>> => {
    return ipcRenderer.invoke('update-config:remove-skipped-version', version)
  },

  shouldCheckUpdate: (): Promise<boolean> => {
    return ipcRenderer.invoke('update-config:should-check')
  },

  resetUpdateConfig: (): Promise<Record<string, unknown>> => {
    return ipcRenderer.invoke('update-config:reset')
  },

  onUpdateConfigChanged: (callback: (config: Record<string, unknown>) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, config: Record<string, unknown>): void => callback(config)
    ipcRenderer.on('update-config-changed', handler)
    return (): void => {
      ipcRenderer.removeListener('update-config-changed', handler)
    }
  },
  downloadUpdate: (): Promise<boolean> => {
    return ipcRenderer.invoke('download-update')
  },
  installUpdate: (): Promise<void> => {
    return ipcRenderer.invoke('install-update')
  },
  cleanupInstaller: (version: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('update:cleanup-installer', version)
  },
  // 订阅 update-available 事件（兼容新旧 payload：旧格式 {version}，新格式 {manifest, currentVersion, incompatible}）
  onUpdateAvailable: (callback: (info: UpdateAvailablePayload | { version: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: UpdateAvailablePayload | { version: string }): void => callback(info)
    ipcRenderer.on('update-available', handler)
    return (): void => {
      ipcRenderer.removeListener('update-available', handler)
    }
  },
  // 订阅 update-not-available 事件（兼容新旧 payload：旧格式无参数，新格式 {currentVersion}）
  onUpdateNotAvailable: (callback: (info?: UpdateNotAvailablePayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info?: UpdateNotAvailablePayload): void => callback(info)
    ipcRenderer.on('update-not-available', handler)
    return (): void => {
      ipcRenderer.removeListener('update-not-available', handler)
    }
  },
  onDownloadProgress: (callback: (progress: {
    bytesDownloaded: number
    totalBytes: number
    percent: number
    speedBytesPerSecond: number
    estimatedTimeRemaining: number
  }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: {
      bytesDownloaded: number
      totalBytes: number
      percent: number
      speedBytesPerSecond: number
      estimatedTimeRemaining: number
    }): void => callback(progress)
    ipcRenderer.on('download-progress', handler)
    return (): void => {
      ipcRenderer.removeListener('download-progress', handler)
    }
  },
  onUpdateDownloaded: (callback: (info: { version: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { version: string }): void => callback(info)
    ipcRenderer.on('update-downloaded', handler)
    return (): void => {
      ipcRenderer.removeListener('update-downloaded', handler)
    }
  },
  // 订阅 update-error 事件（兼容新旧 payload：旧格式 string，新格式 {message, autoCheck}）
  onUpdateError: (callback: (error: UpdateErrorPayload | string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, error: UpdateErrorPayload | string): void => callback(error)
    ipcRenderer.on('update-error', handler)
    return (): void => {
      ipcRenderer.removeListener('update-error', handler)
    }
  },
  onNavigateToUpdate: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('navigate-to-update', handler)
    return (): void => {
      ipcRenderer.removeListener('navigate-to-update', handler)
    }
  },

  // ===== A5: 自定义下载 IPC =====
  startDownload: (params: {
    url: string
    version: string
    expectedSha256: string
  }): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('update:start-download', params)
  },
  cancelDownload: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('update:cancel-download')
  },
  onDownloadRetry: (callback: (data: { attempt: number; error: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { attempt: number; error: string }): void => callback(data)
    ipcRenderer.on('download-retry', handler)
    return () => ipcRenderer.removeListener('download-retry', handler)
  },
  onDownloadComplete: (callback: (data: {
    filePath?: string
    sha256?: string
    version: string
  }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: {
      filePath?: string
      sha256?: string
      version: string
    }): void => callback(data)
    ipcRenderer.on('download-complete', handler)
    return () => ipcRenderer.removeListener('download-complete', handler)
  },
  onDownloadError: (callback: (data: { error?: string; version: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { error?: string; version: string }): void => callback(data)
    ipcRenderer.on('download-error', handler)
    return () => ipcRenderer.removeListener('download-error', handler)
  },

  // ===== 自启动 =====
  setAutoLaunch: (enabled: boolean): Promise<boolean> => {
    return ipcRenderer.invoke('set-auto-launch', enabled)
  },
  getAutoLaunch: (): Promise<boolean> => {
    return ipcRenderer.invoke('get-auto-launch')
  },

  // ===== AI 流式请求 =====
  aiStreamChat: (url: string, apiKey: string, body: string): Promise<boolean> => {
    return ipcRenderer.invoke('ai-stream-chat', { url, apiKey, body })
  },
  onAiStreamDelta: (callback: (data: { content: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { content: string }): void => callback(data)
    ipcRenderer.on('ai-stream-delta', handler)
    return () => ipcRenderer.removeListener('ai-stream-delta', handler)
  },
  onAiStreamDone: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('ai-stream-done', handler)
    return () => ipcRenderer.removeListener('ai-stream-done', handler)
  },
  onAiStreamError: (callback: (data: { statusCode: number; body: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { statusCode: number; body: string }): void => callback(data)
    ipcRenderer.on('ai-stream-error', handler)
    return () => ipcRenderer.removeListener('ai-stream-error', handler)
  },
  cancelAiStream: (): void => {
    ipcRenderer.send('ai-stream-cancel')
  },

  // ===== 开发者工具 =====
  openDevTools: (): void => {
    ipcRenderer.send('open-dev-tools')
  },

  // ===== MCP 服务 =====
  mcpStart: (params: {
    configId: string
    transport: string
    host: string
    port: number | null
    lastListenPort: number | null
    serverPort: number
    exposedTools: string[]
    rateLimit: number
    logEnabled: boolean
    useWhitelist: boolean
  }): Promise<boolean> => {
    return ipcRenderer.invoke('mcp-start', params)
  },
  mcpStop: (configId: string): Promise<boolean> => {
    return ipcRenderer.invoke('mcp-stop', configId)
  },
  mcpStatus: (configId: string): Promise<{ running: boolean; startedAt: number | null; listenPort: number | null }> => {
    return ipcRenderer.invoke('mcp-status', configId)
  },
  mcpGenerateConfig: (params: {
    transport: string
    host: string
    publicHost?: string | null
    port: number | null
    exposePort?: boolean
    exposedTools: string[]
    rateLimit: number
    logEnabled: boolean
    useWhitelist: boolean
    configId?: string
    configName?: string
  }): Promise<string> => {
    return ipcRenderer.invoke('mcp-generate-config', params)
  }
}

// 根据运行模式选择 API 实现
const api = IS_DEMO_MODE ? demoApi : electronApi

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore
  window.electron = electronAPI
  // @ts-ignore
  window.api = api
}
