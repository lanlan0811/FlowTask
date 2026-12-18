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

// ===== Electron API 实现 =====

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

const api = electronApi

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
