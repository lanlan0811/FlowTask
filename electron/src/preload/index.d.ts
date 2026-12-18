import { ElectronAPI } from '@electron-toolkit/preload'

interface SyncStatus {
  lastSyncTime: string | null
  syncing: boolean
  conflictCount: number
}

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

/** PostgreSQL 连接配置 */
interface PgConfig {
  host: string
  port: number
  username: string
  password: string
  database: string
  ssl: boolean
}

/** 数据库模式切换参数 */
interface SwitchDatabaseModeParams {
  mode: 'local' | 'online'
  pgConfig: PgConfig
  localStrategy: 'sqlite' | 'online-pg'
  isOnline: boolean
}

interface Api {
  getVersion: () => string
  getServerPort: () => Promise<number | null>
  /** 获取内嵌服务监听地址（'127.0.0.1' / '0.0.0.0'） */
  getServerHost: () => Promise<string | null>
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
  toggleWidget: () => void
  onNavigateTask: (callback: (taskId: string) => void) => () => void
  widgetNavigateTask: (taskId: string) => void
  /** 悬浮球：请求跳转到主窗口指定路由（AI 对话、头脑风暴等） */
  widgetNavigateRoute: (route: string) => void
  /** 主窗口：监听悬浮窗路由跳转事件 */
  onNavigateRoute: (callback: (route: string) => void) => () => void
  /** AIChatView：监听聚焦输入框事件（悬浮球跳转 AI 对话时触发） */
  onFocusAiInput: (callback: () => void) => () => void
  onWidgetRefresh: (callback: () => void) => () => void
  notifyTasksChanged: () => void

  // 悬浮球 IPC 通道
  /** 通知主进程悬浮球被双击（用于打开主程序窗口） */
  widgetBallDoubleClick: () => void
  /** 通知主进程在悬浮球窗口弹出右键菜单（仅收缩态调用，菜单与托盘右键菜单一致） */
  widgetShowContextMenu: () => void
  /** 通知主进程悬浮球被单击（主进程透传给渲染进程触发面板展开/收缩） */
  widgetBallSingleClick: () => void
  /** 监听主进程的面板展开/收缩事件 */
  onWidgetTogglePanel: (callback: () => void) => () => void
  /** 请求改变悬浮球窗口尺寸（面板展开/收缩时调用）
   *  expanded=true 切换到展开态(400×500)，expanded=false 切换到收缩态(110×110)
   *  以球屏幕位置为锚点，保持球在屏幕上的位置不变
   */
  widgetResize: (params: {
    expanded: boolean
  }) => Promise<{ success: boolean; x?: number; y?: number }>
  /** 设置窗口忽略鼠标事件（true=透明区域穿透到下层窗口, false=正常接收） */
  widgetSetIgnoreMouseEvents: (ignore: boolean) => Promise<void>
  /** 设置窗口整体不透明度（0=完全透明，1=完全不透明）。用于 resize 期间临时隐藏窗口避免闪烁 */
  widgetSetOpacity: (opacity: number) => Promise<void>
  /** 强制缩小窗口到球大小（独立收缩路径，确保收缩可靠） */
  widgetForceShrink: () => Promise<{ success: boolean }>
  /** 悬浮球：开始拖拽（主进程接管，无 IPC 往返，接近原生窗口拖动体验） */
  widgetStartDrag: () => void
  /** 悬浮球：结束拖拽（通知主进程停止拖拽循环） */
  widgetEndDrag: () => void
  /** 悬浮球：获取当前窗口位置（用于动画计算球在展开面板中的相对位置） */
  getWidgetPosition: () => Promise<{ x: number; y: number }>
  /** 请求打开主程序窗口 */
  widgetOpenMain: () => void
  /** 通知悬浮球刷新任务数据 */
  notifyWidgetRefresh: () => void
  /** 悬浮窗：通知主窗口已全部标记已读 */
  widgetNotificationsMarkAllRead: () => void
  /** 主窗口：监听悬浮窗通知已读同步事件 */
  onWidgetNotificationsMarkAllRead: (callback: () => void) => () => void
  /** 主窗口：通知悬浮窗通知数据已变更（已读/删除/清空等操作后调用） */
  notifyWidgetNotificationsChanged: () => void
  /** 悬浮窗：监听主窗口通知数据变更事件，返回取消监听函数 */
  onWidgetNotificationsChanged: (callback: () => void) => () => void

  // 双模式切换 & 网络检测
  checkNetwork: () => Promise<boolean>
  testConnection: (url: string) => Promise<boolean>
  onNetworkStatusChange: (callback: (online: boolean) => void) => () => void
  onModeAutoSwitch: (callback: (mode: string) => void) => () => void

  // 数据库模式切换（动态数据源）
  switchDatabaseMode: (params: SwitchDatabaseModeParams) => Promise<boolean>
  testDbConnection: (config: PgConfig) => Promise<boolean>

  // 数据同步
  syncData: () => Promise<boolean>
  getSyncStatus: () => Promise<SyncStatus>
  onSyncStatusChange: (callback: (status: SyncStatus) => void) => () => void
  resolveSyncConflicts: (resolutions: Record<string, 'local' | 'remote'>) => void

  // 通知设置
  updateNotificationSettings: (settings: Record<string, unknown>) => void

  // 任务到期提醒（由主进程定时检查后转发，渲染进程统一通过消息通知中心处理）
  onTaskDueReminder: (callback: (data: { taskId: string; title: string; endTime: string }) => void) => () => void

  // 自动更新
  checkUpdate: () => Promise<UpdateCheckResult>
  downloadUpdate: () => Promise<boolean>
  installUpdate: () => Promise<void>
  /** 清理指定版本的安装文件 */
  cleanupInstaller: (version: string) => Promise<{ success: boolean; error?: string }>
  /** 手动检查更新（A3.4）：调用 update:check-for-updates IPC，强制忽略 skippedVersions */
  checkForUpdates: () => Promise<ManualCheckResult | ManualCheckError>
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
  /** 操作日志写入失败事件订阅（demo 模式 SSE / Electron 模式 IPC） */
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

  // AI 流式请求
  aiStreamChat: (url: string, apiKey: string, body: string) => Promise<boolean>
  onAiStreamDelta: (callback: (data: { content: string }) => void) => () => void
  onAiStreamDone: (callback: () => void) => () => void
  onAiStreamError: (callback: (data: { statusCode: number; body: string }) => void) => () => void
  cancelAiStream: () => void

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
