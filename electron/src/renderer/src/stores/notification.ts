import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import {
  fetchNotificationLogs,
  createNotificationLog,
  markNotificationRead,
  markAllNotificationsRead,
  removeNotificationLog,
  clearNotificationLogs
} from '@/api/notification-log'
import {
  fetchNotificationSettings,
  updateNotificationSettings,
  type NotificationSettings
} from '@/api/settings'

/**
 * 通知类型
 * - info: 一般信息（蓝色）
 * - success: 成功（绿色）
 * - warning: 警告（橙色）
 * - error: 错误（红色）
 */
export type NotificationType = 'info' | 'success' | 'warning' | 'error'

/**
 * 通知来源
 * - mcp: MCP 工具调用
 * - task: 任务状态变更
 * - system: 系统通知（同步、网络等）
 * - ai: AI 操作
 */
export type NotificationSource = 'mcp' | 'task' | 'system' | 'ai'

/**
 * 任务操作类型（仅 source='task' 时使用，用于按创建/修改/验证分别控制开关）
 */
export type TaskAction = 'create' | 'update' | 'verify'

/**
 * 通知项接口
 */
export interface AppNotification {
  /** 通知唯一 ID */
  id: string
  /** 数据库中的记录 ID（持久化后才有值） */
  dbId?: string
  /** 通知类型 */
  type: NotificationType
  /** 通知标题 */
  title: string
  /** 通知正文内容 */
  message: string
  /** 通知来源 */
  source: NotificationSource
  /** 任务操作类型（仅 source='task' 时有意义） */
  taskAction?: TaskAction
  /** 时间戳（毫秒） */
  timestamp: number
  /** 是否已读 */
  read: boolean
  /** 关联的任务 ID（可选，用于点击跳转） */
  taskId?: string
}

/** 最大保留通知数量，超出后自动滚动删除最早的 */
const MAX_NOTIFICATIONS = 200

/** 通知自动消失时间（毫秒），0 表示不自动消失 */
const DEFAULT_AUTO_DISMISS = 4000

/** 默认通知设置（与后端 DEFAULT_SETTINGS 保持一致） */
const DEFAULT_SETTINGS: NotificationSettings = {
  taskCreate: true,
  taskUpdate: true,
  taskVerify: true,
  system: true,
  silentEnabled: true,
  silentStart: '22:00',
  silentEnd: '08:00'
}

/** 生成唯一 ID */
function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8)
}

/**
 * 判断当前时间是否处于静默时段
 * @param silentStart 静默开始（HH:MM）
 * @param silentEnd 静默结束（HH:MM）
 */
function isInSilentPeriod(silentStart: string, silentEnd: string): boolean {
  if (!silentStart || !silentEnd || silentStart === silentEnd) return false
  const now = new Date()
  const currentMinutes = now.getHours() * 60 + now.getMinutes()

  const parseTime = (t: string): number => {
    const [h, m] = t.split(':').map((n) => Number(n) || 0)
    return h * 60 + m
  }

  const startMinutes = parseTime(silentStart)
  const endMinutes = parseTime(silentEnd)

  if (startMinutes <= endMinutes) {
    // 同一天内：如 09:00 - 18:00
    return currentMinutes >= startMinutes && currentMinutes < endMinutes
  } else {
    // 跨天：如 22:00 - 08:00
    return currentMinutes >= startMinutes || currentMinutes < endMinutes
  }
}

/**
 * 触发操作系统原生通知
 * 优先通过 window.api.showNotification（Electron IPC 或 Demo API）
 * 失败时回退到浏览器 Notification API
 * 受静默时段控制：静默开关开启且处于静默时段时不触发系统弹窗
 */
function triggerNativeNotification(
  notification: AppNotification,
  silentEnabled: boolean,
  silentStart: string,
  silentEnd: string
): void {
  // 静默开关关闭时不进入静默逻辑；开启且处于静默时段内才跳过原生通知
  if (silentEnabled && isInSilentPeriod(silentStart, silentEnd)) {
    console.log('[Notification] 当前处于静默时段，跳过原生通知')
    return
  }

  const title = `FlowTask · ${notification.title}`
  const body = notification.message

  try {
    const api = (window as unknown as { api?: { showNotification?: (title: string, body: string) => void } }).api
    if (api?.showNotification) {
      api.showNotification(title, body)
      console.log(`[Notification] 已触发原生通知: ${title}`)
    } else {
      console.warn('[Notification] window.api.showNotification 不可用，回退到浏览器通知')
      fallbackBrowserNotification(title, body)
    }
  } catch (e) {
    console.warn('[Notification] 原生通知触发失败:', e)
    fallbackBrowserNotification(title, body)
  }
}

/** 回退到浏览器 Notification API */
function fallbackBrowserNotification(title: string, body: string): void {
  if (!('Notification' in window)) {
    console.warn('[Notification] 浏览器不支持 Notification API')
    return
  }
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

export const useNotificationStore = defineStore('notification', () => {
  // ===== State =====
  const notifications = ref<AppNotification[]>([])
  /** 当前显示的 Toast 通知（短暂提示） */
  const toasts = ref<AppNotification[]>([])
  /** 是否已从数据库加载过历史记录 */
  const loaded = ref(false)

  /**
   * 同步占位锁：防止 addNotification 的 async/await 竞态条件
   * key: `${title}|${message}|${source}`
   * value: 正在处理中的 notification.id
   * 在 await createNotificationLog 期间，并发相同内容调用会先检查此 Map，命中则跳过
   */
  const inFlightDedup = new Map<string, string>()

  // ===== 通知设置 State =====
  /** 通知设置（从后端加载，初始为默认值） */
  const settings = ref<NotificationSettings>({ ...DEFAULT_SETTINGS })
  /** 是否已从后端加载过设置 */
  const settingsLoaded = ref(false)

  // ===== Getters =====
  /** 未读通知数量 */
  const unreadCount = computed(() => notifications.value.filter(n => !n.read).length)

  /** 全部通知数量 */
  const totalCount = computed(() => notifications.value.length)

  /** 当前是否处于静默时段（供 UI 展示状态）。静默开关关闭时恒为 false */
  const isCurrentlySilent = computed(() =>
    settings.value.silentEnabled
      ? isInSilentPeriod(settings.value.silentStart, settings.value.silentEnd)
      : false
  )

  // ===== Actions =====

  /**
   * 从数据库加载历史通知
   * @param force 是否强制重新加载（忽略 loaded 守卫，重新拉取数据库）
   */
  async function loadNotifications(force: boolean = false): Promise<void> {
    if (loaded.value && !force) return
    try {
      const result = await fetchNotificationLogs(200, 0)
      const list: AppNotification[] = result.data.map((item) => ({
        id: item.id,
        dbId: item.id,
        type: item.type as NotificationType,
        title: item.title,
        message: item.message,
        source: item.source as NotificationSource,
        timestamp: item.timestamp,
        read: item.read,
        taskId: item.taskId || undefined
      }))
      if (force) {
        // 强制刷新时一次性替换整个数组，避免清空→填充导致 UI 闪烁
        notifications.value = list
      } else {
        notifications.value.push(...list)
      }
      loaded.value = true
    } catch {
      // 加载失败静默处理
    }
  }

  /**
   * 从后端加载通知设置
   */
  async function loadSettings(): Promise<void> {
    try {
      const result = await fetchNotificationSettings()
      settings.value = { ...DEFAULT_SETTINGS, ...result }
      settingsLoaded.value = true
    } catch {
      // 加载失败保留默认值
      settingsLoaded.value = false
    }
  }

  /**
   * 更新通知设置（增量合并后持久化到后端）
   * @param partial 需要更新的字段
   */
  async function updateSettings(partial: Partial<NotificationSettings>): Promise<void> {
    try {
      const result = await updateNotificationSettings(partial)
      settings.value = result
    } catch {
      // 保存失败时仅更新本地状态，下次启动会从后端重新加载
      settings.value = { ...settings.value, ...partial }
    }
  }

  /**
   * 判断该通知是否被设置开关屏蔽
   * @returns true 表示被屏蔽（不应发送），false 表示允许发送
   */
  function isBlockedBySettings(source: NotificationSource, taskAction?: TaskAction): boolean {
    const s = settings.value
    if (source === 'system') return !s.system
    if (source === 'task') {
      if (taskAction === 'create') return !s.taskCreate
      if (taskAction === 'verify') return !s.taskVerify
      // taskAction === 'update' 或未指定均按修改任务处理
      return !s.taskUpdate
    }
    // mcp / ai 不受通知设置控制
    return false
  }

  /**
   * 添加一条通知
   * @param params.taskAction 任务操作类型（仅 source='task' 时使用，用于按创建/修改/验证分别控制）
   */
  async function addNotification(
    params: {
      type: NotificationType
      title: string
      message: string
      source: NotificationSource
      taskAction?: TaskAction
      taskId?: string
    },
    autoDismiss: number = DEFAULT_AUTO_DISMISS
  ): Promise<string> {
    // 通知设置过滤：被关闭的类型整体跳过（不写库、不显示 Toast、不触发原生通知）
    if (isBlockedBySettings(params.source, params.taskAction)) {
      console.log(`[Notification] 通知已被设置屏蔽（source=${params.source}, taskAction=${params.taskAction ?? '-'}），跳过`)
      return ''
    }

    // 去重兜底：5 秒内相同内容（title+message+source）的通知视为重复，直接返回已有通知 ID
    // 防御性措施，避免任何残留的多监听器叠加场景导致"一条消息显示多次"
    // 注意：去重窗口从 2s 延长到 5s，覆盖 markAllAsRead 触发 HTTP API 占用网络队列导致的竞态窗口
    const DEDUP_WINDOW = 5000
    const now = Date.now()

    // 关键修复：使用 Map 同步占位锁，防止 async/await 竞态条件
    // 在 await createNotificationLog 期间，并发的相同内容调用会通过数组去重检查（因为 notification 还未加入数组）
    // 通过 inFlightDedup Map 立即标记"正在处理中"，避免竞态
    const dedupKey = `${params.title}|${params.message}|${params.source}`
    const inFlight = inFlightDedup.get(dedupKey)
    if (inFlight) {
      console.log(`[Notification] 检测到正在处理中的相同通知（title=${params.title}），跳过本次添加`)
      return inFlight
    }

    const existing = notifications.value.find(
      (n) =>
        n.title === params.title &&
        n.message === params.message &&
        n.source === params.source &&
        now - n.timestamp < DEDUP_WINDOW
    )
    if (existing) {
      console.log(`[Notification] 检测到重复通知（title=${params.title}），跳过本次添加`)
      return existing.id
    }

    const notification: AppNotification = {
      id: generateId(),
      type: params.type,
      title: params.title,
      message: params.message,
      source: params.source,
      taskAction: params.taskAction,
      timestamp: now,
      read: false,
      taskId: params.taskId
    }

    // 关键修复：在 await 之前立即占位，防止竞态条件
    // 之前的实现：unshift 在 await createNotificationLog 之后，导致并发调用通过去重检查
    // 现在的实现：先加入数组占位，await 成功后更新 id（保持对象引用）
    inFlightDedup.set(dedupKey, notification.id)
    notifications.value.unshift(notification)

    // 超过上限时移除最早的
    if (notifications.value.length > MAX_NOTIFICATIONS) {
      notifications.value = notifications.value.slice(0, MAX_NOTIFICATIONS)
    }

    // 保存到数据库，获取 UUID
    try {
      const dbLog = await createNotificationLog({
        type: params.type,
        title: params.title,
        message: params.message,
        source: params.source,
        timestamp: notification.timestamp,
        taskId: params.taskId || null
      })
      notification.id = dbLog.id
      notification.dbId = dbLog.id
    } catch {
      // 数据库保存失败，仅保留本地通知（id 保持为本地生成的临时值）
    } finally {
      // 无论成功失败，都清理占位锁
      inFlightDedup.delete(dedupKey)
    }

    // 通知悬浮窗刷新：主窗口产生新通知后，悬浮窗需重新拉取数据库，
    // 同步未读数徽标、通知列表、未读状态。
    // 必须放在 createNotificationLog 之后，确保悬浮窗拉取时数据库已是最新状态。
    // 覆盖所有产生通知的入口（notifyMcpCall/notifySystem/notifyTaskCreate 等），
    // 修复"全部已读后悬浮窗收不到后续消息"的核心漏洞。
    window.api?.notifyWidgetNotificationsChanged?.()

    // 同时添加到 Toast 列表（用于页面顶部短暂显示）
    // 关键修复：Toast 也需要去重检查，避免重复 Toast 显示
    const existingToast = toasts.value.find(
      (t) =>
        t.title === params.title &&
        t.message === params.message &&
        t.source === params.source &&
        now - t.timestamp < DEDUP_WINDOW
    )
    if (!existingToast) {
      toasts.value.push(notification)
    } else {
      console.log(`[Notification] Toast 已存在相同内容（title=${params.title}），跳过 Toast 添加`)
    }

    // 设置自动消失
    if (autoDismiss > 0) {
      setTimeout(() => {
        dismissToast(notification.id)
      }, autoDismiss)
    }

    // 触发操作系统原生通知（受静默时段控制）
    triggerNativeNotification(
      notification,
      settings.value.silentEnabled,
      settings.value.silentStart,
      settings.value.silentEnd
    )

    return notification.id
  }

  /**
   * 添加 MCP 工具调用通知
   */
  function notifyMcpCall(
    toolName: string,
    success: boolean,
    message?: string
  ): Promise<string> {
    const type: NotificationType = success ? 'success' : 'error'
    const title = success ? `工具调用成功：${toolName}` : `工具调用失败：${toolName}`
    return addNotification({
      type,
      title,
      message: message || (success ? '操作已完成' : '调用过程中发生错误'),
      source: 'mcp'
    })
  }

  /**
   * 添加任务状态变更通知（修改任务）
   * @param action 任务操作类型，默认 'update'（修改任务）
   */
  function notifyTaskChange(
    taskTitle: string,
    oldStatus: string,
    newStatus: string,
    taskId?: string,
    action: TaskAction = 'update'
  ): Promise<string> {
    const statusMap: Record<string, string> = {
      pending: '待开始',
      in_progress: '进行中',
      completed: '已完成',
      cancelled: '已取消'
    }
    const oldText = statusMap[oldStatus] || oldStatus
    const newText = statusMap[newStatus] || newStatus

    let type: NotificationType = 'info'
    if (newStatus === 'completed') type = 'success'
    else if (newStatus === 'cancelled') type = 'warning'
    else if (newStatus === 'in_progress') type = 'info'

    return addNotification({
      type,
      title: `任务状态变更：${taskTitle}`,
      message: `${oldText} → ${newText}`,
      source: 'task',
      taskAction: action,
      taskId
    })
  }

  /**
   * 添加任务创建通知
   */
  function notifyTaskCreate(taskTitle: string, taskId?: string): Promise<string> {
    return addNotification({
      type: 'success',
      title: '任务已创建',
      message: `「${taskTitle}」已创建`,
      source: 'task',
      taskAction: 'create',
      taskId
    })
  }

  /**
   * 添加系统通知
   */
  function notifySystem(
    title: string,
    message: string,
    type: NotificationType = 'info'
  ): Promise<string> {
    return addNotification({
      type,
      title,
      message,
      source: 'system'
    })
  }

  /**
   * 标记单条通知为已读
   */
  function markAsRead(id: string): void {
    const notification = notifications.value.find(n => n.id === id)
    if (notification) {
      notification.read = true
      // 异步更新数据库
      if (notification.dbId) {
        markNotificationRead(notification.dbId).catch(() => {})
      }
    }
  }

  /**
   * 标记所有通知为已读
   */
  function markAllAsRead(): void {
    notifications.value.forEach(n => {
      n.read = true
    })
    // 异步更新数据库
    markAllNotificationsRead().catch(() => {})
  }

  /**
   * 移除一条通知
   */
  function removeNotification(id: string): void {
    const idx = notifications.value.findIndex(n => n.id === id)
    if (idx >= 0) {
      const notification = notifications.value[idx]
      notifications.value.splice(idx, 1)
      // 异步删除数据库记录
      if (notification.dbId) {
        removeNotificationLog(notification.dbId).catch(() => {})
      }
    }
  }

  /**
   * 清空所有通知
   */
  function clearAll(): void {
    notifications.value = []
    toasts.value = []
    // 异步清空数据库
    clearNotificationLogs().catch(() => {})
  }

  /**
   * 移除一个 Toast（页面顶部短暂提示）
   */
  function dismissToast(id: string): void {
    const idx = toasts.value.findIndex(t => t.id === id)
    if (idx >= 0) {
      toasts.value.splice(idx, 1)
    }
  }

  /**
   * 移除所有 Toast
   */
  function dismissAllToasts(): void {
    toasts.value = []
  }

  return {
    // State
    notifications,
    toasts,
    loaded,
    settings,
    settingsLoaded,
    // Getters
    unreadCount,
    totalCount,
    isCurrentlySilent,
    // Actions
    loadNotifications,
    loadSettings,
    updateSettings,
    addNotification,
    notifyMcpCall,
    notifyTaskChange,
    notifyTaskCreate,
    notifySystem,
    markAsRead,
    markAllAsRead,
    removeNotification,
    clearAll,
    dismissToast,
    dismissAllToasts
  }
})
