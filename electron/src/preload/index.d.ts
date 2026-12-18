import { ElectronAPI } from '@electron-toolkit/preload'

interface UpdateCheckResult {
  available: boolean
  version?: string
  error?: string
}

interface UpdateInfo {
  version: string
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
  /** 错误消息（字符串形式或对象形式） */
  message: string
  /** 错误码（可选） */
  code?: string
  /** 是否为自动检查触发（可选） */
  autoCheck?: boolean
}

interface DownloadProgress {
  percent: number
  bytesPerSecond: number
}

interface McpStartParams {
  configId: string
  transport: string
  host: string
  port: number | null
  /** 上次实际监听端口（仅 port=null 时生效，子进程优先尝试此端口，被占用则自动分配） */
  lastListenPort: number | null
  serverPort: number
  exposedTools: string[]
  rateLimit: number
  logEnabled: boolean
  useWhitelist: boolean
}

interface McpStatus {
  running: boolean
  startedAt: number | null
  /** HTTP/SSE 模式实际监听端口（stdio 模式为 null） */
  listenPort: number | null
}

interface Api {
  getVersion: () => string
  getServerPort: () => Promise<number | null>
  /** 获取内嵌服务监听地址（'127.0.0.1' / '0.0.0.0'） */
  getServerHost: () => Promise<string | null>
  /** 获取本地 API 访问令牌 */
  getApiToken: () => Promise<string>
  /** 重置本地 API 访问令牌（同时停止运行中的 MCP 服务） */
  regenerateApiToken: () => Promise<{ success: boolean; token?: string; error?: string }>
  /** 订阅 API 令牌变更事件 */
  onApiTokenChanged: (callback: (token: string) => void) => () => void
  /** 获取服务配置（监听地址、是否开放 API） */
  getServerConfig: () => Promise<{ host: string; exposeApi: boolean }>
  /** 更新服务配置（主进程按需重启服务，失败时回滚配置） */
  setServerConfig: (partial: {
    host?: string
    exposeApi?: boolean
  }) => Promise<{ success: boolean; config: { host: string; exposeApi: boolean }; restarting?: boolean; error?: string }>
  /** 监听服务配置变更事件（主进程重启服务后广播） */
  onServerConfigChanged: (
    callback: (config: { host: string; exposeApi: boolean }) => void
  ) => () => void
  /** 监听服务重启完成事件（非阻塞重启完成后广播，含成功/失败状态） */
  onServerConfigRestartComplete: (
    callback: (result: {
      success: boolean
      config: { host: string; exposeApi: boolean }
      error?: string
    }) => void
  ) => () => void
  /** 获取本机局域网 IPv4 地址列表（排除回环地址） */
  getLocalIpAddresses: () => Promise<string[]>
  onNewTask: (callback: () => void) => () => void
  showNotification: (title: string, body: string) => void
  // 通知设置
  updateNotificationSettings: (settings: Record<string, unknown>) => void

  // 任务到期提醒（由主进程定时检查后转发，渲染进程统一通过消息通知中心处理）
  onTaskDueReminder: (callback: (data: { taskId: string; title: string; endTime: string }) => void) => () => void

  // 自动更新
  /** 手动检查更新（A3.4）：调用 update:check-for-updates IPC，强制忽略 skippedVersions */
  checkForUpdates: () => Promise<ManualCheckResult | ManualCheckError>
  /** 获取已下载并校验通过、等待安装的更新 */
  getPendingUpdate: () => Promise<{ version: string; sha256: string } | null>
  /** 安装已下载并通过校验的更新包（Windows 安装后退出应用） */
  installDownloadedUpdate: () => Promise<{ success: boolean; error?: string }>
  /** 订阅 update-available 事件（兼容新旧 payload：旧格式 {version}，新格式 {manifest, currentVersion, incompatible}） */
  onUpdateAvailable: (callback: (info: UpdateAvailablePayload | UpdateInfo) => void) => () => void
  /** 订阅 update-not-available 事件（兼容新旧 payload：旧格式无参数，新格式 {currentVersion}） */
  onUpdateNotAvailable: (callback: (info?: UpdateNotAvailablePayload) => void) => () => void
  onDownloadProgress: (callback: (progress: DownloadProgress) => void) => () => void
  onUpdateDownloaded: (callback: (info: UpdateInfo) => void) => () => void
  /** 订阅 update-error 事件（兼容新旧 payload：旧格式 string，新格式 {message, autoCheck}） */
  onUpdateError: (callback: (error: UpdateErrorPayload | string) => void) => () => void
  onNavigateToUpdate: (callback: () => void) => () => void

  // A5: 自定义下载
  /** 开始下载安装包 */
  startDownload: (params: {
    url: string
    version: string
    expectedSha256: string
  }) => Promise<{ success: boolean; error?: string }>
  /** 取消下载 */
  cancelDownload: () => Promise<{ success: boolean }>
  /** 订阅下载进度事件 */
  onDownloadProgress: (callback: (progress: {
    bytesDownloaded: number
    totalBytes: number
    percent: number
    speedBytesPerSecond: number
    estimatedTimeRemaining: number
  }) => void) => () => void
  /** 订阅下载重试事件 */
  onDownloadRetry: (callback: (data: { attempt: number; error: string }) => void) => () => void
  /** 订阅下载完成事件 */
  onDownloadComplete: (callback: (data: { filePath?: string; sha256?: string; version: string }) => void) => () => void
  /** 订阅下载错误事件 */
  onDownloadError: (callback: (data: { error?: string; version: string }) => void) => () => void

  // A2: 版本号读取与配置管理
  /** 获取应用版本号 */
  getAppVersion: () => string
  /** 获取更新配置 */
  getUpdateConfig: () => Promise<Record<string, unknown>>
  /** 更新配置（部分更新） */
  setUpdateConfig: (partial: Record<string, unknown>) => Promise<Record<string, unknown>>
  /** 添加跳过的版本 */
  addSkippedVersion: (version: string) => Promise<Record<string, unknown>>
  /** 移除跳过的版本 */
  removeSkippedVersion: (version: string) => Promise<Record<string, unknown>>
  /** 判断是否应检查更新 */
  shouldCheckUpdate: () => Promise<boolean>
  /** 重置配置为默认值 */
  resetUpdateConfig: () => Promise<Record<string, unknown>>
  /** 订阅配置变更事件 */
  onUpdateConfigChanged: (callback: (config: Record<string, unknown>) => void) => () => void
  onMcpTasksChanged: (callback: () => void) => () => void
  onMcpNotification: (callback: (data: McpNotificationData) => void) => () => void
  /** 操作日志写入失败事件订阅 */
  onOperationLogError: (callback: (data: {
    message: string
    stack?: string
    taskId?: string
    operationType?: string
    timestamp: string
  }) => void) => () => void

  // 自启动
  setAutoLaunch: (enabled: boolean) => Promise<boolean>
  getAutoLaunch: () => Promise<boolean>

  // 开发者工具
  openDevTools: () => void

  // MCP 服务
  mcpStart: (params: McpStartParams) => Promise<boolean>
  mcpStop: (configId: string) => Promise<boolean>
  mcpStatus: (configId: string) => Promise<McpStatus>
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
    /** 配置 ID（用于 IDE 配置中的服务标识） */
    configId?: string
    /** 配置名称（用于 IDE 配置中的服务名称：flowtask-{configName}） */
    configName?: string
  }) => Promise<string>
}

declare global {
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

  interface Window {
    electron: ElectronAPI
    api: Api
  }
}
