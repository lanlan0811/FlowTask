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
  /** 获取本地 API 访问令牌（用于渲染进程请求头 x-flowtask-token） */
  getApiToken: (): Promise<string> => {
    return ipcRenderer.invoke('api-token:get')
  },
  /** 重置本地 API 访问令牌（主进程会同时停止运行中的 MCP 服务） */
  regenerateApiToken: (): Promise<{ success: boolean; token?: string; error?: string }> => {
    return ipcRenderer.invoke('api-token:regenerate')
  },
  onApiTokenChanged: (callback: (token: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, token: string): void => callback(token)
    ipcRenderer.on('api-token-changed', handler)
    return (): void => {
      ipcRenderer.removeListener('api-token-changed', handler)
    }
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
  // 手动检查更新（A3.4）：调用 update:check-for-updates IPC，强制忽略 skippedVersions
  checkForUpdates: (): Promise<ManualCheckResult | ManualCheckError> => {
    return ipcRenderer.invoke('update:check-for-updates')
  },
  /** 获取已下载并通过校验、等待安装的更新信息 */
  getPendingUpdate: (): Promise<{ version: string; sha256: string } | null> => {
    return ipcRenderer.invoke('update:get-pending')
  },
  /** 安装已下载并校验通过的更新包（Windows） */
  installDownloadedUpdate: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('update:install-downloaded')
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
