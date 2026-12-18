import 'reflect-metadata'
import { app, shell, BrowserWindow, Tray, Menu, nativeImage, ipcMain, Notification, screen } from 'electron'
import { join } from 'path'
import { spawn, ChildProcess } from 'child_process'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { networkInterfaces } from 'os'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { net } from 'electron'
import { autoUpdater } from 'electron-updater'
import { startUpdater, stopUpdater } from './updater/checker'
import { registerUpdaterIpc } from './updater/ipc'
import { getUpdateConfigService, UPDATE_CONFIG_EVENTS } from './updater/config-service'
import { cleanupOldDownloads, cleanupInstallerFile, getInstallerPath } from './updater/downloader'

// NestJS server 使用运行时 require 加载，避免 rollup 打包导致装饰器元数据丢失
// server 代码通过 tsc 独立编译到 out/server/ 目录
const { startServer, stopServer, getServerPort, getServerHost, switchListenHost, taskEventEmitter, TASK_EVENTS } = require('../server/bootstrap') as {
  startServer: (port?: number) => Promise<number>
  stopServer: () => Promise<void>
  getServerPort: () => number | null
  getServerHost: () => string | null
  switchListenHost: (port: number, host: string) => Promise<void>
  taskEventEmitter: import('events').EventEmitter
  TASK_EVENTS: {
    TASK_CREATED: string
    TASK_UPDATED: string
    MCP_NOTIFICATION: string
    OPERATION_LOG_ERROR: string
  }
}

// 服务配置：管理监听地址（127.0.0.1 / 0.0.0.0）的持久化与动态切换
const {
  loadServerConfig,
  patchServerConfig,
  resolveListenHost
} = require('../server/server-config') as {
  loadServerConfig: () => {
    host: string
    exposeApi: boolean
  }
  patchServerConfig: (patch: { host?: string; exposeApi?: boolean }) => {
    host: string
    exposeApi: boolean
  }
  resolveListenHost: (config: { host: string; exposeApi: boolean }) => string
}

// 数据库配置服务：用于模式切换时更新运行时状态
const { setDbRuntimeState, testPostgresConnection, loadRuntimeStateFromFile } = require('../server/database/db-config.service') as {
  setDbRuntimeState: (partial: {
    mode?: 'local' | 'online'
    localStrategy?: 'sqlite' | 'online-pg'
    pgConfig?: {
      host: string
      port: number
      username: string
      password: string
      database: string
      ssl?: boolean
    } | null
    isOnline?: boolean
  }) => void
  loadRuntimeStateFromFile: () => {
    mode: 'local' | 'online'
    localStrategy: 'sqlite' | 'online-pg'
    pgConfig: {
      host: string
      port: number
      username: string
      password: string
      database: string
      ssl?: boolean
    } | null
    isOnline: boolean
  } | null
  testPostgresConnection: (config: {
    host: string
    port: number
    username: string
    password: string
    database: string
    ssl?: boolean
  }) => Promise<boolean>
}

let mainWindow: BrowserWindow | null = null
let widgetWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let widgetVisible = false

// ===== 自动更新 =====
autoUpdater.autoDownload = false
autoUpdater.autoInstallOnAppQuit = true

autoUpdater.on('update-available', (info) => {
  mainWindow?.webContents.send('update-available', info)
  // 系统通知统一由渲染进程的 useNotificationStore 触发（受开关/静默时段/持久化控制）
})

autoUpdater.on('update-not-available', () => {
  mainWindow?.webContents.send('update-not-available')
})

autoUpdater.on('download-progress', (progressInfo) => {
  mainWindow?.webContents.send('download-progress', progressInfo)
})

autoUpdater.on('update-downloaded', (info) => {
  mainWindow?.webContents.send('update-downloaded', info)
})

autoUpdater.on('error', (error) => {
  console.error('[FlowTask] Auto update error:', error)
  mainWindow?.webContents.send('update-error', error?.message || 'Unknown error')
})

// ===== 网络状态检测 =====
let isOnline = false
let networkCheckTimer: ReturnType<typeof setInterval> | null = null
let serviceUrl = 'https://api.flowtask.com'

// ===== 任务到期检查 =====
let taskCheckTimer: ReturnType<typeof setInterval> | null = null
const notifiedTasks = new Set<string>() // 已通知的任务ID，防止重复提醒

// ===== 通知设置 =====
interface NotificationSettings {
  dueReminder: boolean
  reminderAdvance: '30min' | '1hour' | '1day'
  statusChange: boolean
  progressReport: boolean
  silentStart: string
  silentEnd: string
}

let notificationSettings: NotificationSettings = {
  dueReminder: true,
  reminderAdvance: '30min',
  statusChange: true,
  progressReport: false,
  silentStart: '22:00',
  silentEnd: '08:00'
}

// ===== 同步状态 =====
let lastSyncTime: string | null = null
let syncing = false
let conflictCount = 0

function createTrayIcon(): Electron.NativeImage {
  const iconPath = join(__dirname, '../../resources/icon.png')
  try {
    const icon = nativeImage.createFromPath(iconPath)
    if (!icon.isEmpty()) {
      return icon.resize({ width: 16, height: 16 })
    }
  } catch {
    // icon.png 不存在，使用代码生成
  }

  const size = 16
  const canvas: Buffer[] = []

  canvas.push(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  canvas.push(makeChunk('IHDR', ihdr))

  const rawData: number[] = []
  for (let y = 0; y < size; y++) {
    rawData.push(0)
    for (let x = 0; x < size; x++) {
      const inBounds = x >= 2 && x < size - 2 && y >= 2 && y < size - 2
      if (inBounds) {
        rawData.push(0x42, 0x85, 0xf5, 0xff)
      } else {
        rawData.push(0, 0, 0, 0)
      }
    }
  }

  const zlib = require('zlib')
  const compressed = zlib.deflateSync(Buffer.from(rawData))
  canvas.push(makeChunk('IDAT', compressed))
  canvas.push(makeChunk('IEND', Buffer.alloc(0)))

  return nativeImage.createFromBuffer(Buffer.concat(canvas))
}

function makeChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuffer = Buffer.from(type, 'ascii')
  const crcData = Buffer.concat([typeBuffer, data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(crcData), 0)
  return Buffer.concat([length, typeBuffer, data, crc])
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

// ===== 网络连通性检测 =====
// 使用可靠的公共网站检测网络连通性，而非用户配置的 serviceUrl
const NETWORK_CHECK_URL = 'https://www.baidu.com'

async function checkNetworkConnectivity(): Promise<boolean> {
  try {
    const request = net.request({
      url: NETWORK_CHECK_URL,
      method: 'HEAD'
    })
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        request.abort()
        resolve(false)
      }, 5000)

      request.on('response', () => {
        clearTimeout(timeout)
        resolve(true)
      })
      request.on('error', () => {
        clearTimeout(timeout)
        resolve(false)
      })
      request.end()
    })
  } catch {
    return false
  }
}

async function testConnectionUrl(url: string): Promise<boolean> {
  try {
    const request = net.request({
      url,
      method: 'HEAD'
    })
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        request.abort()
        resolve(false)
      }, 5000)

      request.on('response', () => {
        clearTimeout(timeout)
        resolve(true)
      })
      request.on('error', () => {
        clearTimeout(timeout)
        resolve(false)
      })
      request.end()
    })
  } catch {
    return false
  }
}

function startNetworkCheck(): void {
  if (networkCheckTimer) return
  // 每 30 秒检查一次网络连通性
  networkCheckTimer = setInterval(async () => {
    const wasOnline = isOnline
    isOnline = await checkNetworkConnectivity()

    // 同步更新数据库运行时状态
    setDbRuntimeState({ isOnline })

    if (wasOnline !== isOnline) {
      // 网络状态变化时通知渲染进程
      mainWindow?.webContents.send('network-status-change', isOnline)
      // 不再自动切换模式，由渲染进程的防抖逻辑处理
    }
  }, 30000)
}

function stopNetworkCheck(): void {
  if (networkCheckTimer) {
    clearInterval(networkCheckTimer)
    networkCheckTimer = null
  }
}

// ===== 桌面通知推送 =====
function sendDesktopNotification(title: string, body: string, taskId?: string): void {
  if (Notification.isSupported()) {
    try {
      const notification = new Notification({
        title,
        body,
        silent: false
      })

      notification.on('click', () => {
        showMainWindow()
        if (taskId) {
          mainWindow?.webContents.send('navigate-task', taskId)
        }
      })

      notification.show()
      console.log(`[Notification] 已发送: ${title}`)
    } catch (err) {
      console.error(`[Notification] 发送失败: ${title}`, err)
      // 回退到 tray 气泡通知
      fallbackTrayNotification(title, body)
    }
  } else {
    console.warn('[Notification] 当前系统不支持原生通知')
    fallbackTrayNotification(title, body)
  }
}

/** 回退到 tray 气泡通知 */
function fallbackTrayNotification(title: string, body: string): void {
  if (tray) {
    try {
      tray.displayBalloon({
        title: title ?? 'FlowTask',
        content: body ?? '',
        iconType: 'info' as const
      })
    } catch (err) {
      console.warn('[Notification] Tray 通知也失败:', err)
    }
  } else {
    console.warn('[Notification] 无 tray 可用，通知无法展示')
  }
}

// ===== 任务到期检查 =====
async function checkDueTasks(): Promise<void> {
  if (!notificationSettings.dueReminder) return

  const port = getServerPort()
  if (!port) return

  try {
    const now = new Date()
    let advanceMs: number

    switch (notificationSettings.reminderAdvance) {
      case '30min':
        advanceMs = 30 * 60 * 1000
        break
      case '1hour':
        advanceMs = 60 * 60 * 1000
        break
      case '1day':
        advanceMs = 24 * 60 * 60 * 1000
        break
      default:
        advanceMs = 30 * 60 * 1000
    }

    const checkUntil = new Date(now.getTime() + advanceMs)

    // 通过内嵌 NestJS API 查询到期任务
    const response = await fetch(
      `http://localhost:${port}/api/tasks`
    )
    if (!response.ok) return

    const responseBody = await response.json()
    
    let tasks: Array<{
      id: string
      title: string
      status: string
      endTime: string | null
    }>

    if (Array.isArray(responseBody)) {
      tasks = responseBody
    } else if (responseBody && typeof responseBody === 'object' && Array.isArray(responseBody.items)) {
      tasks = responseBody.items
    } else {
      console.warn('[FlowTask] Unexpected response format from /api/tasks')
      return
    }

    for (const task of tasks) {
      if (!task.endTime || task.status === 'completed' || task.status === 'cancelled') continue
      if (notifiedTasks.has(task.id)) continue

      const endTime = new Date(task.endTime)
      if (endTime <= checkUntil && endTime > now) {
        // 即将到期，转发事件给渲染进程，由 useNotificationStore 统一触发通知
        const timeStr = endTime.toLocaleString('zh-CN')
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('task-due-reminder', {
            taskId: task.id,
            title: task.title,
            endTime: timeStr
          })
        }
        notifiedTasks.add(task.id)
      }
    }
  } catch (error) {
    // 服务重启期间端口未就绪属预期错误，降级为 debug 日志，避免污染输出
    const isConnectionRefused =
      error instanceof Error &&
      ((error as NodeJS.ErrnoException).cause as { code?: string } | undefined)?.code === 'ECONNREFUSED'
    if (isConnectionRefused) {
      console.debug('[FlowTask] checkDueTasks: server not ready yet, skip')
    } else {
      console.error('[FlowTask] Failed to check due tasks:', error)
    }
  }
}

function startTaskDueCheck(): void {
  if (taskCheckTimer) return
  // 每分钟检查一次
  taskCheckTimer = setInterval(checkDueTasks, 60000)
  // 启动时立即检查一次
  checkDueTasks()
}

function stopTaskDueCheck(): void {
  if (taskCheckTimer) {
    clearInterval(taskCheckTimer)
    taskCheckTimer = null
  }
}

// ===== 数据同步 =====
async function performSync(): Promise<boolean> {
  if (syncing || !isOnline) return false
  // serviceUrl 未配置或为默认占位符时，跳过云端同步避免 fetch 失败
  // 本地模式的双写同步（SQLite→PostgreSQL）由用户在设置页手动触发（A5：自动转手动）
  if (!serviceUrl || serviceUrl === 'https://api.flowtask.com') {
    console.log('[FlowTask] serviceUrl 未配置或为默认占位符，跳过云端同步')
    return false
  }
  syncing = true

  try {
    const port = getServerPort()
    if (!port) return false

    // 1. 获取本地增量变更
    const since = lastSyncTime || new Date(0).toISOString()
    const localChangesResp = await fetch(
      `http://localhost:${port}/api/sync/changes?since=${encodeURIComponent(since)}`
    )
    if (!localChangesResp.ok) return false
    const localChanges = await localChangesResp.json()

    // 2. 推送本地变更到云端
    const pushResp = await fetch(`${serviceUrl}/api/sync/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(localChanges)
    })

    if (!pushResp.ok) return false
    await pushResp.json()

    // 3. 获取云端增量变更
    const remoteChangesResp = await fetch(
      `${serviceUrl}/api/sync/changes?since=${encodeURIComponent(since)}`
    )
    if (!remoteChangesResp.ok) return false
    const remoteChanges = await remoteChangesResp.json()

    // 4. 合并云端变更到本地（当前支持 tasks 和 dependencies 同步）
    if (remoteChanges.tasks?.length || remoteChanges.dependencies?.length) {
      const mergeResp = await fetch(`http://localhost:${port}/api/sync/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(remoteChanges)
      })
      if (!mergeResp.ok) return false
      const mergeResult = await mergeResp.json()
      conflictCount = mergeResult.conflicts?.length || 0
    }

    lastSyncTime = new Date().toISOString()
    mainWindow?.webContents.send('sync-status-change', {
      lastSyncTime,
      syncing: false,
      conflictCount
    })

    return true
  } catch (error) {
    console.error('[FlowTask] Sync failed:', error)
    return false
  } finally {
    syncing = false
  }
}

// ===== 窗口管理 =====

// ----- 悬浮球窗口 -----
// 窗口固定尺寸 400×500，通过 setShape 控制可见可点击区域，避免 setBounds 导致 DWM 闪烁
const WIDGET_WIDTH = 400
const WIDGET_HEIGHT = 500
// 球圆心在窗口内的坐标（球本体 60×60 在 (315, 25)，圆心 (345, 55)）
const BALL_CENTER_X = 345
const BALL_CENTER_Y = 55
// 收缩态 setShape：110×110 区域可见可点击，靠窗口右上角 (290, 0)
// 球本体 60×60 在区域内居中 (315, 25)，周围 25px 留给光环(::before)和辉光(box-shadow)完整显示
const WIDGET_SHAPE_COLLAPSED = [{ x: 290, y: 0, width: 110, height: 110 }]
// 展开态 setShape：全窗口可见可点击
const WIDGET_SHAPE_EXPANDED = [{ x: 0, y: 0, width: WIDGET_WIDTH, height: WIDGET_HEIGHT }]
// 兼容旧版本（位置文件中保存的是窗口左上角，需转换为球屏幕位置）
const LEGACY_FLOAT_BALL_SIZE = 120
const WIDGET_POSITION_FILE = 'widget-position.json'
// 位置文件版本标识：'ball-screen' 表示保存球屏幕位置（新版本）
const POSITION_VERSION_BALL_SCREEN = 'ball-screen'

interface WidgetPosition {
  x: number
  y: number
  /** 所在显示器左上角坐标标识，用于多显示器跨屏识别 */
  displayKey?: string
  /** 位置版本标识：'ball-screen'=球屏幕位置（新）；400/120=旧版本窗口左上角 */
  windowW?: string | number
}

function getWidgetPositionPath(): string {
  return join(app.getPath('userData'), WIDGET_POSITION_FILE)
}

/**
 * 加载悬浮球位置（返回球屏幕位置）
 * 兼容旧版本（保存窗口左上角）：转换为球屏幕位置
 * - 旧版本 120×120 窗口：球圆心在窗口内 (60, 60)，球屏幕位置 = 窗口左上角 + (60, 60)
 * - 旧版本 400×500 窗口：球圆心在窗口内 (345, 55)，球屏幕位置 = 窗口左上角 + (345, 55)
 * - 新版本：直接返回球屏幕位置
 */
function loadWidgetPosition(): WidgetPosition | null {
  try {
    const filePath = getWidgetPositionPath()
    if (existsSync(filePath)) {
      const content = readFileSync(filePath, 'utf-8')
      const data = JSON.parse(content)
      if (typeof data.x === 'number' && typeof data.y === 'number') {
        if (data.windowW === POSITION_VERSION_BALL_SCREEN) {
          // 新版本：直接返回球屏幕位置
          return { x: data.x, y: data.y, displayKey: data.displayKey, windowW: POSITION_VERSION_BALL_SCREEN }
        }
        if (data.windowW === LEGACY_FLOAT_BALL_SIZE) {
          // 旧版本 120×120 窗口：球圆心 (60, 60)
          return { x: data.x + 60, y: data.y + 60, displayKey: data.displayKey, windowW: POSITION_VERSION_BALL_SCREEN }
        }
        // 旧版本 400×500 窗口（windowW=400 或无 windowW）：球圆心 (345, 55)
        return { x: data.x + 345, y: data.y + 55, displayKey: data.displayKey, windowW: POSITION_VERSION_BALL_SCREEN }
      }
    }
  } catch (err) {
    console.warn('[FlowTask] Failed to load widget position:', err)
  }
  return null
}

function saveWidgetPosition(pos: WidgetPosition): void {
  try {
    const dir = app.getPath('userData')
    if (!existsSync(dir)) {
      return
    }
    writeFileSync(
      getWidgetPositionPath(),
      JSON.stringify({ ...pos, windowW: POSITION_VERSION_BALL_SCREEN }, null, 2),
      'utf-8'
    )
  } catch (err) {
    console.warn('[FlowTask] Failed to save widget position:', err)
  }
}

/** 校验球屏幕位置是否在某个显示器可视区域内 */
function isPositionInSomeDisplay(x: number, y: number): boolean {
  const displays = screen.getAllDisplays()
  return displays.some((d) => {
    const { x: dx, y: dy, width, height } = d.bounds
    // 球屏幕位置需在显示器内（留 60px 边距，确保球可见）
    return x >= dx - 60 && x <= dx + width + 60 && y >= dy - 60 && y <= dy + height + 60
  })
}

/** 计算悬浮球默认位置：主显示器右下角，球距右边 20px，距底部 100px */
function getDefaultWidgetPosition(): { x: number; y: number } {
  const primaryDisplay = screen.getPrimaryDisplay()
  const { width, height } = primaryDisplay.workAreaSize
  const { x: dx, y: dy } = primaryDisplay.workArea
  // 球屏幕位置：距右边 20px，距底部 100px（球圆心）
  return {
    x: dx + width - 20 - 30,
    y: dy + height - 100 - 30
  }
}

/**
 * 根据球屏幕位置计算窗口左上角位置
 * @param ballScreenX 球屏幕位置 X
 * @param ballScreenY 球屏幕位置 Y
 * @param ballCenterX 球圆心在窗口内的 X 坐标
 * @param ballCenterY 球圆心在窗口内的 Y 坐标
 */
function getWindowPositionFromBall(
  ballScreenX: number,
  ballScreenY: number,
  ballCenterX: number,
  ballCenterY: number
): { x: number; y: number } {
  return {
    x: ballScreenX - ballCenterX,
    y: ballScreenY - ballCenterY
  }
}

/**
 * 创建悬浮球窗口（圆形透明置顶，支持多显示器跨屏显示）
 *
 * 说明：
 * - 纯圆球形态由渲染进程 CSS 实现（border-radius:50%），窗口本身为正方形透明区域
 * - alwaysOnTop + level:'screen-saver' 确保悬浮球层级始终置顶
 * - 拖拽由渲染进程通过 mousedown + IPC move-window 实现，主进程通过 'move' 事件持久化位置
 */
function createWidgetWindow(): void {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    if (widgetVisible) {
      widgetWindow.hide()
      widgetVisible = false
    } else {
      widgetWindow.show()
      widgetVisible = true
    }
    updateTrayMenu()
    return
  }

  // 恢复上次保存的球屏幕位置，若位置无效则使用默认位置
  const savedPos = loadWidgetPosition()
  const defaultPos = getDefaultWidgetPosition()
  const ballScreenX = savedPos && isPositionInSomeDisplay(savedPos.x, savedPos.y) ? savedPos.x : defaultPos.x
  const ballScreenY = savedPos && isPositionInSomeDisplay(savedPos.x, savedPos.y) ? savedPos.y : defaultPos.y

  // 窗口位置 = 球屏幕位置 - 球圆心偏移（345, 55）
  const windowPos = getWindowPositionFromBall(
    ballScreenX,
    ballScreenY,
    BALL_CENTER_X,
    BALL_CENTER_Y
  )

  widgetWindow = new BrowserWindow({
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT,
    x: windowPos.x,
    y: windowPos.y,
    alwaysOnTop: true,
    // 置顶层级：高于普通置顶窗口，确保桌面悬浮
    type: 'toolbar',
    frame: false,
    resizable: false,
    transparent: true,
    skipTaskbar: true,
    hasShadow: false,
    icon: nativeImage.createFromPath(join(__dirname, '../../resources/icon.ico')),
    // 禁止全屏（悬浮球不应进入全屏）
    fullscreenable: false,
    // 禁用窗口默认拖拽（由渲染进程控制 -webkit-app-region: drag）
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  // 设置置顶层级（screen-saver 高于 normal/dock 等级）
  widgetWindow.setAlwaysOnTop(true, 'screen-saver')

  // Mac 平台：悬浮球显示在所有工作区（多桌面/全屏场景兼容）
  if (process.platform === 'darwin' && widgetWindow.setVisibleOnAllWorkspaces) {
    widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }

  // 初始为收缩态：setShape 限制窗口只有球区域可见可点击，其余区域不显示不接收事件
  // 这等效于鼠标穿透但无 setIgnoreMouseEvents forward 模式的光标闪烁问题
  widgetWindow.setShape(WIDGET_SHAPE_COLLAPSED)

  // 拖拽后保存位置（带去抖，避免频繁写文件）
  // 保存的是球屏幕位置 = 当前窗口左上角 + 球圆心偏移（345, 55）
  let moveSaveTimer: ReturnType<typeof setTimeout> | null = null
  widgetWindow.on('move', () => {
    if (!widgetWindow) return
    if (moveSaveTimer) clearTimeout(moveSaveTimer)
    moveSaveTimer = setTimeout(() => {
      if (!widgetWindow) return
      const [x, y] = widgetWindow.getPosition()
      // 窗口尺寸固定，球圆心偏移固定 (345, 55)
      const ballX = x + BALL_CENTER_X
      const ballY = y + BALL_CENTER_Y
      const display = screen.getDisplayMatching({ x: ballX, y: ballY, width: 60, height: 60 })
      saveWidgetPosition({
        x: ballX,
        y: ballY,
        displayKey: `${display.bounds.x},${display.bounds.y}`
      })
    }, 300)
  })

  widgetWindow.on('close', (e) => {
    e.preventDefault()
    widgetWindow?.hide()
    widgetVisible = false
    updateTrayMenu()
  })

  widgetWindow.on('closed', () => {
    widgetWindow = null
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    widgetWindow.loadURL(process.env['ELECTRON_RENDERER_URL'] + '/src/widget.html')
  } else {
    widgetWindow.loadFile(join(__dirname, '../renderer/src/widget.html'))
  }

  widgetVisible = true
  updateTrayMenu()
}

/**
 * 构建 FlowTask 通用菜单模板
 *
 * 托盘右键菜单与悬浮球右键菜单共用此模板，确保两处菜单项完全一致。
 * 包含：显示主窗口、新建任务、显示悬浮窗(状态切换)、在线/离线模式、退出。
 * 注意：不使用 checkbox 类型，避免 Windows 原生菜单为整个图标列预留空间导致左侧空白。
 */
function buildFlowTaskMenuTemplate(): Electron.MenuItemConstructorOptions[] {
  return [
    {
      label: '显示主窗口',
      click: () => {
        if (isQuitting) return
        showMainWindow()
      }
    },
    {
      label: '新建任务',
      click: () => {
        if (isQuitting) return
        showMainWindow()
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('new-task')
        }
      }
    },
    { type: 'separator' },
    {
      // 不使用 checkbox 类型（会触发 Windows 原生菜单预留整列图标位，导致左侧空白）
      // 改为普通项 + ✓ 前缀表示开启状态
      label: `${widgetVisible ? '✓ ' : ''}显示悬浮窗`,
      click: () => {
        createWidgetWindow()
      }
    },
    { type: 'separator' },
    {
      label: isOnline ? '在线模式' : '离线模式',
      enabled: false
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        if (isQuitting) return
        isQuitting = true
        // 触发统一的 before-quit 清理流程（stopServer + 销毁 tray/window）
        app.quit()
      }
    }
  ]
}

function updateTrayMenu(): void {
  if (!tray) return
  const contextMenu = Menu.buildFromTemplate(buildFlowTaskMenuTemplate())
  tray.setContextMenu(contextMenu)
}

function createTray(): void {
  const icon = createTrayIcon()
  // Mac 平台：菜单栏图标设为模板图像，随系统深浅色自动适配
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true)
  }
  tray = new Tray(icon)
  tray.setToolTip('FlowTask - 智能任务管理')

  updateTrayMenu()

  tray.on('click', () => {
    // 退出过程中不响应托盘点击，避免访问已销毁的对象
    if (isQuitting) return
    showMainWindow()
  })
}

function showMainWindow(): void {
  // 退出过程中不响应
  if (isQuitting) return
  // mainWindow 不存在或已被销毁时，重新创建
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  mainWindow.show()
  mainWindow.focus()
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    icon: nativeImage.createFromPath(join(__dirname, '../../resources/icon.ico')),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  // 抑制 DevTools 内部的无害控制台错误（Unknown VE context、Autofill、WSA 等）
  mainWindow.webContents.on('console-message', (_event, level, message) => {
    if (level === 3) { // error level
      if (message.includes('Unknown VE context') || message.includes('Autofill.enable') || message.includes('Autofill.setAddresses') || message.includes('WSALookupServiceBegin failed')) {
        return // 忽略 DevTools 内部错误和 Windows WSA 查询错误
      }
    }
  })

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      // 窗口可能已被销毁（退出流程中），需检查
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide()
      }
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// ===== 全局单实例锁 =====
const gotTheLock = app.requestSingleInstanceLock()

// 禁用 Chromium 网络变化检测（避免 Windows WSA 查询错误 10108）
app.commandLine.appendSwitch('disable-network-change-notifier')

if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })

  app.whenReady().then(async () => {
    electronApp.setAppUserModelId('com.flowtask')

    // 禁用应用菜单，避免按下 Alt 键时弹出系统菜单栏（Windows/Linux 默认行为）
    Menu.setApplicationMenu(null)

    // 启动内嵌 NestJS 服务
    // 先从持久化文件恢复 runtimeState，避免重启后数据库配置丢失
    const restoredState = loadRuntimeStateFromFile()
    if (restoredState) {
      setDbRuntimeState(restoredState)
      console.log(`[FlowTask] 已从文件恢复数据库运行时状态: mode=${restoredState.mode}, strategy=${restoredState.localStrategy}`)
    }

    try {
      const port = await startServer(3456)
      console.log(`[FlowTask] Server started on port ${port}`)
    } catch (err) {
      console.error('[FlowTask] Failed to start server:', err)
    }

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    createWindow()
    createTray()

    // 启动后自动显示悬浮球（默认显示于桌面）
    createWidgetWindow()

    // 启动网络状态检测
    isOnline = await checkNetworkConnectivity()
    // 初始化数据库运行时状态（网络连通性）
    setDbRuntimeState({ isOnline })
    startNetworkCheck()

    // 启动任务到期检查
    startTaskDueCheck()

    // 自动恢复上次运行的 MCP 服务（静默启动）
    await autoStartMcpServices()

    // 监听 NestJS 服务层的任务变更事件，通知渲染进程刷新任务列表
    taskEventEmitter.on(TASK_EVENTS.TASK_CREATED, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('mcp-tasks-changed')
      }
      // 同步通知悬浮球刷新任务数据
      forwardTaskChangeToWidget()
    })
    taskEventEmitter.on(TASK_EVENTS.TASK_UPDATED, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('mcp-tasks-changed')
      }
      // 同步通知悬浮球刷新任务数据
      forwardTaskChangeToWidget()
    })

    // 监听 MCP 工具调用通知事件，转发给渲染进程显示消息通知
    taskEventEmitter.on(TASK_EVENTS.MCP_NOTIFICATION, (data: {
      toolName: string
      success: boolean
      message: string
      taskId?: string
    }) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('mcp-notification', data)
      }
      // 同步通知悬浮窗，触发通知列表与未读数实时刷新
      // 注意：不检查 widgetVisible——悬浮窗隐藏期间 webContents 仍存活，
      // 持续接收事件可保持 store 与数据库一致，重新显示时无需补发
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        widgetWindow.webContents.send('mcp-notification', data)
      }
    })

    // 监听操作日志写入失败事件，转发给渲染进程展示告警（P0 修复）
    taskEventEmitter.on(TASK_EVENTS.OPERATION_LOG_ERROR, (data: {
      message: string
      stack?: string
      taskId?: string
      operationType?: string
      timestamp: string
    }) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('operation-log-error', data)
      }
    })

    // 启动自动更新检查器（启动后延迟 3 秒触发首次检查 + 24 小时定时检查 + 电源监听）
    startUpdater(mainWindow)
    // 注册手动检查 IPC 接口（update:check-for-updates）
    registerUpdaterIpc()

    // 清理临时目录中未完成的下载文件
    cleanupOldDownloads()
    console.log('[FlowTask] Cleaned up old downloads')

    // ===== A2: 版本号读取 IPC 接口 =====
    ipcMain.handle('app:get-version', () => {
      return app.getVersion()
    })

    // ===== A2: 配置管理 IPC 接口 =====
    const configService = getUpdateConfigService()

    ipcMain.handle('update-config:get', () => {
      return configService.getUpdateConfig()
    })

    ipcMain.handle('update-config:set', (_event, partial: Record<string, unknown>) => {
      return configService.setUpdateConfig(partial as any)
    })

    ipcMain.handle('update-config:add-skipped-version', (_event, version: string) => {
      return configService.addSkippedVersion(version)
    })

    ipcMain.handle('update-config:remove-skipped-version', (_event, version: string) => {
      return configService.removeSkippedVersion(version)
    })

    ipcMain.handle('update-config:should-check', () => {
      return configService.shouldCheckUpdate()
    })

    ipcMain.handle('update-config:reset', () => {
      return configService.resetToDefaults()
    })

    // 配置变更事件广播到渲染进程
    configService.on(UPDATE_CONFIG_EVENTS.CONFIG_CHANGED, (config) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update-config-changed', config)
      }
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        widgetWindow.webContents.send('update-config-changed', config)
      }
    })

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
      else showMainWindow()
    })
  })
}

app.on('window-all-closed', () => {
  // 托盘模式下不退出应用
})

/**
 * 应用退出清理（异步）
 *
 * 必须在退出前停止 NestJS 服务，否则：
 * 1. better-sqlite3 文件锁未释放 → 下次启动时数据库锁定报错
 * 2. HTTP 端口 3456 仍被占用 → 下次启动时 EADDRINUSE 错误
 * 3. WebSocket 连接未关闭 → 渲染进程异常
 *
 * 关键设计：
 * - isCleaningUp 标志防止重入（app.exit 会再次触发 before-quit）
 * - 立即销毁 tray 和窗口，避免异步清理期间用户操作导致 "Object has been destroyed" 错误
 * - stopServer 加 3 秒超时保护，避免 nestApp.close() 卡住导致应用永不退出
 * - 无论 stopServer 成功与否，最终都会 app.exit(0) 强制退出
 */
let isCleaningUp = false
app.on('before-quit', async (event) => {
  if (isCleaningUp) return
  isCleaningUp = true

  // 阻止默认退出，等待异步清理完成
  event.preventDefault()

  // 1. 立即销毁托盘和窗口，避免异步清理期间用户操作导致错误
  //    必须先销毁 tray，否则托盘图标会残留
  if (tray) {
    try {
      tray.destroy()
    } catch {
      // 忽略已销毁的错误
    }
    tray = null
  }
  if (widgetWindow) {
    try {
      widgetWindow.destroy()
    } catch {
      // 忽略
    }
    widgetWindow = null
  }
  if (mainWindow) {
    try {
      mainWindow.removeAllListeners()
      mainWindow.destroy()
    } catch {
      // 忽略
    }
    mainWindow = null
  }

  // 2. 同步清理：停止网络检查、任务检查、更新器、MCP 子进程
  stopNetworkCheck()
  stopTaskDueCheck()
  stopUpdater()
  stopAllMcpProcesses()

  // 3. 异步清理：停止 NestJS 服务（带 3 秒超时保护）
  //    nestApp.close() 可能因 better-sqlite3 关闭慢、WebSocket 连接未关闭等原因卡住
  //    超时后强制退出，宁可承担文件锁未释放的风险，也不能让应用卡死
  try {
    await Promise.race([
      stopServer(),
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('stopServer timeout after 3s')), 3000)
      )
    ])
    console.log('[FlowTask] NestJS server stopped before quit')
  } catch (err) {
    console.error('[FlowTask] stopServer failed or timed out, forcing exit:', err)
  }

  // 4. 强制退出（app.exit 不会再次触发 before-quit 的异步清理逻辑，因为 isCleaningUp 已为 true）
  app.exit(0)
})

// ===== IPC 接口 =====

// 托盘气泡通知 IPC 接口
ipcMain.on('show-notification', (_event, { title, body }) => {
  sendDesktopNotification(title, body)
})

// 返回内嵌服务端口号
ipcMain.handle('get-server-port', () => {
  return getServerPort()
})

// 返回内嵌服务监听地址
ipcMain.handle('get-server-host', () => {
  return getServerHost()
})

// 返回服务配置（监听地址、是否开放 API）
ipcMain.handle('server-config:get', () => {
  return loadServerConfig()
})

/**
 * 更新服务配置并按需切换监听地址
 * - 修改 exposeApi 后使用 switchListenHost 快速切换监听地址（不重启 NestJS 应用）
 * - switchListenHost 仅关闭/重开 HTTP 监听，毫秒级完成，不重建模块和数据库连接
 * - 切换失败时回滚配置并返回错误
 */
ipcMain.handle('server-config:set', async (_event, partial: {
  host?: string
  exposeApi?: boolean
}): Promise<{ success: boolean; config: { host: string; exposeApi: boolean }; error?: string }> => {
  const before = loadServerConfig()
  const newConfig = patchServerConfig(partial)
  const hostChanged = resolveListenHost(before) !== resolveListenHost(newConfig)

  // 监听地址变更：使用 switchListenHost 快速切换（毫秒级，阻塞等待即可）
  if (hostChanged) {
    const newHost = resolveListenHost(newConfig)
    const port = getServerPort() ?? 3456
    console.log(`[FlowTask] 监听地址变更：${resolveListenHost(before)} → ${newHost}，快速切换...`)
    try {
      await switchListenHost(port, newHost)
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('server-config-changed', newConfig)
      }
      return { success: true, config: newConfig }
    } catch (err) {
      // 切换失败：回滚配置
      patchServerConfig({ exposeApi: before.exposeApi, host: before.host })
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[FlowTask] 监听地址切换失败，已回滚配置:', msg)
      return { success: false, config: before, error: msg }
    }
  }

  // 仅修改配置无需切换
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('server-config-changed', newConfig)
  }
  return { success: true, config: newConfig }
})

/**
 * 获取本机局域网 IPv4 地址列表（排除回环地址）
 * 用于「开放本地服务 API」时展示外部可访问地址
 */
ipcMain.handle('get-local-ip-addresses', (): string[] => {
  const interfaces = networkInterfaces()
  const ips: string[] = []
  for (const ifaceList of Object.values(interfaces)) {
    if (!ifaceList) continue
    for (const iface of ifaceList) {
      // 仅保留 IPv4 且非回环地址
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address)
      }
    }
  }
  return ips
})

// 检查网络连通性
ipcMain.handle('check-network', async () => {
  isOnline = await checkNetworkConnectivity()
  // 同步更新数据库运行时状态
  setDbRuntimeState({ isOnline })
  return isOnline
})

// 测试指定 URL 连接
ipcMain.handle('test-connection', async (_event, url: string) => {
  return testConnectionUrl(url)
})

// ===== 数据库模式切换 IPC 接口 =====

/**
 * 切换数据库模式（双 DataSource 热切换，不重启服务）
 *
 * 通过 HTTP 调用 NestJS 的 /api/system/db-mode 端点，由 DataSourceManagerService
 * 执行热切换（含 PG 连接测试、懒加载初始化、活跃策略指针更新、runtimeState 持久化）。
 * 切换失败时 DSM 自动回滚到原策略，确保服务始终可用。
 */
ipcMain.handle('switch-database-mode', async (_event, params: {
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
  console.log(`[FlowTask] 切换数据库模式（热切换）: ${params.mode}, 本地策略: ${params.localStrategy}`)

  const port = getServerPort()
  if (!port) {
    console.error('[FlowTask] NestJS 服务未启动，无法切换数据库')
    return false
  }

  try {
    // 通过 HTTP 调用 NestJS 端点执行热切换（DSM 处理所有逻辑：连接测试、初始化、回滚、持久化）
    const resp = await fetch(`http://localhost:${port}/api/system/db-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    })

    if (!resp.ok) {
      console.error(`[FlowTask] 热切换 HTTP 请求失败: ${resp.status} ${resp.statusText}`)
      return false
    }

    const data = await resp.json() as { success: boolean }
    if (data.success) {
      console.log('[FlowTask] 数据库模式热切换完成')
    } else {
      console.error('[FlowTask] 数据库模式热切换失败（DSM 已回滚）')
    }
    return data.success
  } catch (error) {
    console.error('[FlowTask] 数据库模式热切换异常:', error)
    return false
  }
})

/**
 * 测试 PostgreSQL 数据库连接是否可用
 * 使用 pg 客户端直接发起连接测试，不依赖 NestJS 上下文
 */
ipcMain.handle('test-db-connection', async (_event, config: {
  host: string
  port: number
  username: string
  password: string
  database: string
  ssl: boolean
}): Promise<boolean> => {
  return testPostgresConnection(config)
})

// 执行数据同步
ipcMain.handle('sync-data', async () => {
  return performSync()
})

// 获取同步状态
ipcMain.handle('get-sync-status', () => {
  return {
    lastSyncTime,
    syncing,
    conflictCount
  }
})

// 更新通知设置
ipcMain.on('update-notification-settings', (_event, settings: NotificationSettings) => {
  notificationSettings = { ...notificationSettings, ...settings }
  // 清除已通知任务记录（设置变更后重新检查）
  notifiedTasks.clear()
})

// 解决同步冲突
ipcMain.on('resolve-sync-conflicts', (_event, _resolutions: Record<string, 'local' | 'remote'>) => {
  // 冲突解决后重新同步
  conflictCount = 0
  // 实际场景中需要根据 resolutions 重新合并数据
})

// ===== AI 流式请求 IPC 接口 =====

// 流式聊天请求：主进程使用 electron.net 发起请求，逐 chunk 转发给渲染进程
ipcMain.handle('ai-stream-chat', async (event, { url, apiKey, body }: {
  url: string
  apiKey: string
  body: string
}) => {
  try {
    const request = net.request({
      url,
      method: 'POST'
    })

    request.setHeader('Content-Type', 'application/json')
    request.setHeader('Authorization', `Bearer ${apiKey}`)

    let requestClosed = false
    const sender = event.sender

    request.on('response', (response) => {
      const statusCode = response.statusCode
      console.log('[AI Stream] Response received, status:', statusCode)

      if (statusCode !== 200) {
        let errorBody = ''
        response.on('data', (chunk: Buffer) => {
          errorBody += chunk.toString()
        })
        response.on('end', () => {
          if (!requestClosed && !sender.isDestroyed()) {
            sender.send('ai-stream-error', { statusCode, body: errorBody })
          }
        })
        return
      }

      let buffer = ''

      response.on('data', (chunk: Buffer) => {
        if (requestClosed) return

        buffer += chunk.toString()
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || !trimmed.startsWith('data:')) continue
          const data = trimmed.startsWith('data: ') ? trimmed.slice(6) : trimmed.slice(5)
          if (data === '[DONE]') {
            console.log('[AI Stream] Done signal received')
            if (!sender.isDestroyed()) {
              sender.send('ai-stream-done')
            }
            continue
          }

          try {
            const parsed = JSON.parse(data)
            const delta = parsed.choices?.[0]?.delta?.content
            if (delta) {
              if (!sender.isDestroyed()) {
                sender.send('ai-stream-delta', { content: delta })
              }
            }
          } catch {
            // skip malformed JSON chunks
          }
        }
      })

      response.on('end', () => {
        console.log('[AI Stream] Response ended')
        if (!requestClosed && !sender.isDestroyed()) {
          sender.send('ai-stream-done')
        }
      })

      response.on('error', (error: Error) => {
        console.error('[AI Stream] Response error:', error.message)
        if (!requestClosed && !sender.isDestroyed()) {
          sender.send('ai-stream-error', { statusCode: 0, body: error.message })
        }
      })
    })

    request.on('error', (error: Error) => {
      console.error('[AI Stream] Request error:', error.message)
      if (!requestClosed && !sender.isDestroyed()) {
        sender.send('ai-stream-error', { statusCode: 0, body: error.message })
      }
    })

    request.write(body)
    request.end()
    console.log('[AI Stream] Request sent to:', url)

    // 当渲染进程取消请求时（如组件卸载），清理请求
    ;(sender as Electron.WebContents & { once: (event: string, listener: () => void) => void }).once('ai-stream-cancel', () => {
      requestClosed = true
      request.abort()
    })

    return true
  } catch (error) {
    console.error('[AI Stream] Exception:', error)
    if (!event.sender.isDestroyed()) {
      event.sender.send('ai-stream-error', { statusCode: 0, body: (error as Error).message })
    }
    return false
  }
})

// ===== 悬浮窗 IPC 接口 =====

ipcMain.on('toggle-widget', () => {
  createWidgetWindow()
})

ipcMain.on('widget-navigate-task', (_event, taskId: string) => {
  showMainWindow()
  if (taskId === '__new_task__') {
    mainWindow?.webContents.send('new-task')
  } else {
    mainWindow?.webContents.send('navigate-task', taskId)
  }
})

ipcMain.on('tasks-changed', () => {
  // 悬浮窗隐藏期间也转发，保持 store 与数据库一致
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send('widget-refresh')
  }
})

// 悬浮球双击：打开 FlowTask 主程序窗口
ipcMain.on('widget-ball-double-click', () => {
  showMainWindow()
})

// 悬浮球右键：在悬浮球窗口上弹出与托盘右键菜单一致的原生菜单
// 仅在收缩态由渲染进程触发（展开态不发送），菜单模板与托盘菜单共用
ipcMain.on('widget-show-context-menu', () => {
  if (!widgetWindow || widgetWindow.isDestroyed()) return
  const menu = Menu.buildFromTemplate(buildFlowTaskMenuTemplate())
  menu.popup({ window: widgetWindow })
})

// 悬浮球单击：转发给渲染进程触发面板展开/收缩
// 主进程不维护面板状态，由渲染进程自行管理，主进程只做事件透传
ipcMain.on('widget-ball-single-click', () => {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send('widget-toggle-panel')
  }
})

/**
 * 悬浮球/面板拖拽：主进程接管模式
 *
 * mousedown 时渲染进程一次性发送 widget-start-drag，主进程立即启动拖拽循环：
 * 用 screen.getCursorScreenPoint() 直接读取鼠标屏幕坐标并 setPosition，
 * 全程 0 次 IPC 往返，避免 mousemove IPC 带来的 16~30ms 延迟，
 * 接近 Windows 原生窗口拖动体验。
 *
 * mouseup 时渲染进程发送 widget-end-drag 结束循环。
 */
let widgetDragging = false
let widgetDragOffsetX = 0
let widgetDragOffsetY = 0
let widgetDragPrevX = 0
let widgetDragPrevY = 0
let widgetDragTimer: NodeJS.Immediate | null = null

ipcMain.on('widget-start-drag', () => {
  if (!widgetWindow || widgetWindow.isDestroyed()) return
  // 已在拖拽中，避免重复启动
  if (widgetDragging) return

  const cursor = screen.getCursorScreenPoint()
  const [winX, winY] = widgetWindow.getPosition()
  // 鼠标相对窗口左上角的偏移，拖拽过程中保持不变
  widgetDragOffsetX = cursor.x - winX
  widgetDragOffsetY = cursor.y - winY
  widgetDragPrevX = winX
  widgetDragPrevY = winY
  widgetDragging = true

  // 用 setImmediate 驱动循环，频率接近系统定时器分辨率（~16ms / 60fps），
  // 且不会阻塞主进程事件循环（I/O、其他 IPC 仍可正常处理）
  const tick = (): void => {
    if (!widgetDragging || !widgetWindow || widgetWindow.isDestroyed()) {
      widgetDragTimer = null
      return
    }
    const cur = screen.getCursorScreenPoint()
    const newX = cur.x - widgetDragOffsetX
    const newY = cur.y - widgetDragOffsetY
    const dx = newX - widgetDragPrevX
    const dy = newY - widgetDragPrevY

    // 仅在位置变化时 setPosition，减少系统调用
    if (dx !== 0 || dy !== 0) {
      widgetWindow.setPosition(newX, newY, false)
      widgetDragPrevX = newX
      widgetDragPrevY = newY
    }
    widgetDragTimer = setImmediate(tick)
  }
  tick()
})

ipcMain.on('widget-end-drag', () => {
  widgetDragging = false
  if (widgetDragTimer) {
    clearImmediate(widgetDragTimer)
    widgetDragTimer = null
  }
})

/**
 * 获取悬浮球窗口当前位置（用于展开/收缩动画中计算球在面板内的相对位置）
 */
ipcMain.handle('get-widget-position', () => {
  if (!widgetWindow || widgetWindow.isDestroyed()) return { x: 0, y: 0 }
  const [x, y] = widgetWindow.getPosition()
  return { x, y }
})

/**
 * 悬浮球窗口形状切换：在收缩态（只球区域）与展开态（全窗口）之间切换
 *
 * 窗口尺寸始终 400×500 不变，通过 setShape 控制可见可点击区域：
 * - 收缩态：setShape(球区域) — 只球区域可见可点击，等效于鼠标穿透但无光标闪烁
 * - 展开态：setShape(全窗口) — 整个窗口可见可点击
 *
 * 不改变窗口尺寸 → 不需要 setBounds → 不需要 setOpacity 隐藏 → 无 DWM 拉伸闪烁
 *
 * 参数：
 * - expanded: true=展开态(全窗口)，false=收缩态(只球区域)
 */
function setWidgetShape(expanded: boolean): { success: boolean; x?: number; y?: number } {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    return { success: false }
  }

  try {
    widgetWindow.setShape(expanded ? WIDGET_SHAPE_EXPANDED : WIDGET_SHAPE_COLLAPSED)
    const [x, y] = widgetWindow.getPosition()
    return { success: true, x, y }
  } catch (err) {
    console.warn('[FlowTask] Failed to set widget shape:', err)
    return { success: false }
  }
}

ipcMain.handle('widget-resize', async (_event, params: {
  expanded: boolean
}): Promise<{ success: boolean; x?: number; y?: number }> => {
  return setWidgetShape(params.expanded)
})

/**
 * 强制收缩窗口（兼容旧 IPC 调用，转发到 setWidgetShape）
 */
ipcMain.handle('widget-force-shrink', async (): Promise<{ success: boolean }> => {
  return { success: setWidgetShape(false).success }
})

/**
 * 悬浮球窗口设置忽略鼠标事件（保留 IPC 兼容渲染进程旧调用，但新方案不再需要）
 * 新方案通过动态调整窗口尺寸消除透明穿透区域，无需 setIgnoreMouseEvents
 */
ipcMain.handle('widget-set-ignore-mouse', async (_event, _params: { ignore: boolean }) => {
  // 新方案无需穿透切换：收缩态窗口仅 110×110 覆盖球区域，展开态面板不透明覆盖整个窗口
  // 保留 IPC 接口避免渲染进程调用报错，但实际不执行任何操作
})

/**
 * 设置悬浮球窗口的整体不透明度
 * 用于在窗口 resize 期间临时隐藏窗口（opacity=0），避免 DWM 拉伸旧 backing surface 导致闪烁。
 * setOpacity 是 Win32 layered window alpha，DWM 立即应用，不依赖 GPU paint 时序，
 * 因此能彻底消除首次 resize 时的合成层延迟问题。
 */
ipcMain.handle('widget-set-opacity', async (_event, { opacity }: { opacity: number }) => {
  if (!widgetWindow || widgetWindow.isDestroyed()) return
  try {
    widgetWindow.setOpacity(opacity)
  } catch {
    // 部分平台不支持 setOpacity，忽略错误
  }
})

/**
 * 悬浮球请求跳转到主窗口指定路由
 * 用于悬浮球面板中的 AI 对话、头脑风暴等动作按钮，
 * 收起悬浮球后打开主窗口并导航到对应页面。
 * 若路由为 /ai-chat，额外发送 focus-ai-input 事件以聚焦输入框。
 */
ipcMain.on('widget-navigate-route', (_event, route: string) => {
  showMainWindow()
  mainWindow?.webContents.send('navigate-route', route)
  if (route === '/ai-chat') {
    // 延迟发送聚焦事件，等待路由切换和组件渲染完成
    setTimeout(() => {
      mainWindow?.webContents.send('focus-ai-input')
    }, 300)
  }
})

/**
 * 悬浮球请求打开主程序窗口
 * 用于悬浮球面板中的"打开主程序"按钮，与双击悬浮球效果一致
 */
ipcMain.on('widget-open-main', () => {
  showMainWindow()
})

/**
 * 任务变更通知悬浮球
 * 主窗口任务变更后调用，触发悬浮球刷新任务数据
 * 此接口暴露给主窗口使用，与 'tasks-changed' 互补
 */
ipcMain.on('notify-widget-refresh', () => {
  // 悬浮窗隐藏期间也转发，保持 store 与数据库一致
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send('widget-refresh')
  }
})

/**
 * 悬浮窗通知已读同步到主窗口
 * 悬浮窗点击「全部已读」后，通知主窗口更新通知状态
 */
ipcMain.on('widget-notifications-mark-all-read', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('notifications-mark-all-read')
  }
})

/**
 * 主窗口通知数据变更同步到悬浮窗
 * 主窗口执行「全部已读 / 标记单条已读 / 删除 / 清空」等操作后调用，
 * 通知悬浮窗强制重新拉取数据库，使徽标、列表、状态实时同步
 */
ipcMain.on('notify-widget-notifications-changed', () => {
  // 悬浮窗隐藏期间也转发，保持 store 与数据库一致
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send('widget-notifications-changed')
  }
})

/**
 * MCP 任务变更事件转发到悬浮球
 * 主进程监听 taskEventEmitter 的 TASK_CREATED/TASK_UPDATED 事件时，
 * 同时通知悬浮球窗口刷新任务数据
 */
function forwardTaskChangeToWidget(): void {
  // 悬浮窗隐藏期间也转发，保持 store 与数据库一致
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send('widget-refresh')
  }
}

// ===== 自动更新 IPC 接口 =====

// 检查更新
ipcMain.handle('check-update', async () => {
  try {
    const result = await autoUpdater.checkForUpdates()
    return { available: true, version: result?.updateInfo?.version }
  } catch (error) {
    return { available: false, error: (error as Error).message }
  }
})

// 下载更新
ipcMain.handle('download-update', async () => {
  try {
    await autoUpdater.downloadUpdate()
    return true
  } catch (error) {
    console.error('[FlowTask] Download update failed:', error)
    return false
  }
})

// 安装更新（退出并安装）
// 必须先异步停止 NestJS 服务再调用 quitAndInstall，避免 before-quit 异步清理阻塞安装流程
ipcMain.handle('install-update', async () => {
  if (isQuitting) return
  isQuitting = true
  isCleaningUp = true // 标记清理中，跳过 before-quit 的异步清理逻辑

  // 销毁托盘和窗口
  if (tray) {
    try { tray.destroy() } catch { /* 忽略 */ }
    tray = null
  }
  if (widgetWindow) {
    try { widgetWindow.destroy() } catch { /* 忽略 */ }
    widgetWindow = null
  }
  if (mainWindow) {
    try { mainWindow.removeAllListeners(); mainWindow.destroy() } catch { /* 忽略 */ }
    mainWindow = null
  }

  try {
    stopNetworkCheck()
    stopTaskDueCheck()
    stopUpdater()
    stopAllMcpProcesses()
    // 加 3 秒超时保护，避免 stopServer 卡住导致更新无法安装
    await Promise.race([
      stopServer(),
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('stopServer timeout after 3s')), 3000)
      )
    ])
    console.log('[FlowTask] NestJS server stopped before install update')
  } catch (err) {
    console.error('[FlowTask] Failed to stop server before install update:', err)
  }
  autoUpdater.quitAndInstall()
})

// 清理临时安装文件
ipcMain.handle('update:cleanup-installer', (_event, version: string) => {
  try {
    cleanupInstallerFile(getInstallerPath(version))
    return { success: true }
  } catch (err) {
    return { success: false, error: (err as Error).message }
  }
})

// ===== 自启动 IPC 接口 =====

// 设置开机自启
ipcMain.handle('set-auto-launch', (_event, enabled: boolean) => {
  app.setLoginItemSettings({
    openAtLogin: enabled,
    path: process.execPath
  })
  return true
})

// 获取开机自启状态
ipcMain.handle('get-auto-launch', () => {
  const settings = app.getLoginItemSettings()
  return settings.openAtLogin
})

// ===== 开发者工具 IPC 接口 =====

ipcMain.on('open-dev-tools', () => {
  if (mainWindow) {
    mainWindow.webContents.openDevTools()
  }
})

// ===== MCP 服务 IPC 接口 =====

interface McpProcessInfo {
  configId: string
  process: ChildProcess
  startedAt: number
  /** HTTP/SSE 模式实际监听端口（stdio 模式为 null） */
  listenPort: number | null
}

// 运行中的 MCP 进程映射：configId → 进程信息
const mcpProcesses = new Map<string, McpProcessInfo>()

/**
 * 解析 MCP server 脚本路径
 *
 * 路径解析策略：
 * 1. 打包模式（app.isPackaged === true）：
 *    - 优先查找 app.asar.unpacked 中的 mcp-server.js（asarUnpack 配置解包后的位置）
 *      实际路径：process.resourcesPath/app.asar.unpacked/out/mcp/mcp-server.js
 *    - 兼容回退：process.resourcesPath/app.asar/out/mcp/mcp-server.js（不推荐，外部 node 进程无法执行 asar 内文件）
 * 2. dev 模式：
 *    - __dirname 上溯查找（out/main → out → 项目根）
 *    - process.cwd() / app.getAppPath()
 *    - 环境变量 PWD / INIT_CWD 回退
 *
 * 关键：stdio 模式下 IDE 会用 `node <path>` 启动 MCP Server，
 * 外部 node 进程无法读取 asar 内的文件，必须使用 asarUnpack 解包到文件系统。
 */
function resolveMcpScriptPath(): string {
  const relativePath = join('out', 'mcp', 'mcp-server.js')

  // 打包模式：优先使用 app.asar.unpacked 中的解包文件
  // 必须使用 asarUnpack 把 out/mcp/**/* 解包到文件系统，
  // 否则外部 node 进程无法执行 asar 内的 JS 文件（stdio 模式必需）
  if (app.isPackaged) {
    const unpackedPath = join(process.resourcesPath, 'app.asar.unpacked', relativePath)
    if (existsSync(unpackedPath)) {
      return unpackedPath
    }
    // 兼容回退：直接从 app.asar 中读取（不推荐，外部 node 可能无法执行）
    const asarPath = join(process.resourcesPath, 'app.asar', relativePath)
    if (existsSync(asarPath)) {
      return asarPath
    }
  }

  // dev 模式候选路径列表（按优先级排序）
  // 注意：不能仅依赖 app.isPackaged，因为 electron-vite dev 模式下它的行为可能不符合预期
  const candidates: string[] = [
    // 1. dev 模式：__dirname 上溯一级（out/main → out → 项目根）
    join(__dirname, '..', '..', relativePath),
    // 2. dev 模式：process.cwd()（npm run dev 在 electron/ 目录下执行）
    join(process.cwd(), relativePath),
    // 3. dev 模式：app.getAppPath()（项目根目录，即 package.json 所在目录）
    join(app.getAppPath(), relativePath),
    // 4. dev 回退：环境变量 PWD / INIT_CWD
    join(process.env.PWD || '', relativePath),
    join(process.env.INIT_CWD || '', relativePath)
  ]

  // 返回第一个存在的候选路径
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate
    }
  }

  // 全部不存在时，返回默认值便于排查
  if (app.isPackaged) {
    return join(process.resourcesPath, 'app.asar.unpacked', relativePath)
  }
  return join(__dirname, '..', '..', relativePath)
}

/**
 * 启动 MCP Server 子进程
 * 由 FlowTask 主动启动，AI IDE 通过对应传输方式与之通信
 * 注意：实际使用时通常由 AI IDE 直接启动 MCP Server 进程，
 * 这里启动的进程主要用于测试和日志监控
 */
function startMcpProcess(params: {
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
}): boolean {
  // 已存在则先停止
  stopMcpProcess(params.configId)

  // MCP server 编译产物路径
  // 注意：dev 模式下 electron-vite 会将主进程打包到 Electron 二进制内部临时目录，
  // __dirname 和 app.getAppPath() 都不可靠（指向 node_modules/electron/dist/Electron.app/Contents/...），
  // 改用 process.cwd() 获取项目根目录（npm run dev 在 electron/ 目录下执行）
  // 并添加路径存在性检查与 __dirname 回退，确保各环境下均能正确定位
  const mcpScriptPath = resolveMcpScriptPath()

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    MCP_CONFIG_ID: params.configId,
    MCP_TRANSPORT: params.transport,
    MCP_SERVER_PORT: String(params.serverPort),
    MCP_EXPOSED_TOOLS: params.exposedTools.join(','),
    MCP_RATE_LIMIT: String(params.rateLimit),
    MCP_LOG_ENABLED: String(params.logEnabled),
    MCP_USE_WHITELIST: String(params.useWhitelist),
    // 让 Electron 二进制以纯 node 模式运行 MCP 脚本，避免触发 GUI 初始化导致进程退出
    ELECTRON_RUN_AS_NODE: '1'
  }

  // HTTP/SSE 模式才需要 host/port 环境变量，stdio 模式不输出避免冗余
  if (params.transport !== 'stdio') {
    env.MCP_HOST = params.host
    env.MCP_PORT = params.port !== null ? String(params.port) : ''
    // 端口持久化复用：port=null 时子进程优先尝试 lastListenPort，被占用则自动分配新端口
    env.MCP_PREFERRED_PORT = params.lastListenPort !== null ? String(params.lastListenPort) : ''
  }

  let child: ChildProcess
  try {
    child = spawn(process.execPath, [mcpScriptPath], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
  } catch (err) {
    console.error(`[FlowTask] Failed to start MCP process for ${params.configId}:`, err)
    return false
  }

  const info: McpProcessInfo = {
    configId: params.configId,
    process: child,
    startedAt: Date.now(),
    listenPort: null
  }
  mcpProcesses.set(params.configId, info)

  child.on('error', (err) => {
    console.error(`[FlowTask] MCP process error (${params.configId}):`, err)
    mcpProcesses.delete(params.configId)
  })

  child.on('exit', (code) => {
    console.log(`[FlowTask] MCP process exited (${params.configId}), code: ${code}`)
    mcpProcesses.delete(params.configId)
  })

  // stderr 输出转发到主窗口控制台（用于调试）
  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString().trim()
    if (text) {
      console.log(`[MCP ${params.configId}] ${text}`)
      // 解析实际监听端口（从日志中提取）
      const portMatch = text.match(/已监听\s+\S+:(\d+)/)
      if (portMatch) {
        const actualPort = parseInt(portMatch[1], 10)
        info.listenPort = actualPort
        // 端口持久化：将实际监听端口写回数据库 lastListenPort 字段
        // 用于下次启动时优先复用，避免端口漂移导致 IDE 配置失效
        // 仅在 port=null（自动分配模式）时写入，避免覆盖用户指定端口
        if (params.port === null) {
          updateMcpLastListenPort(params.configId, actualPort).catch(() => { /* 忽略写入失败 */ })
        }
      }
    }
  })

  // stdout 也监听一下，用于 stdio 模式调试
  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString().trim()
    if (text && process.env.NODE_ENV === 'development') {
      console.log(`[MCP ${params.configId} stdout] ${text}`)
    }
  })

  return true
}

/** 停止 MCP Server 子进程 */
function stopMcpProcess(configId: string): boolean {
  const info = mcpProcesses.get(configId)
  if (!info) return false
  try {
    info.process.kill()
  } catch {
    // 忽略 kill 错误
  }
  mcpProcesses.delete(configId)
  return true
}

/** 停止所有 MCP 进程 */
function stopAllMcpProcesses(): void {
  for (const configId of mcpProcesses.keys()) {
    stopMcpProcess(configId)
  }
}

/**
 * 程序启动时自动恢复 MCP 服务运行状态
 * 读取数据库中 lastRunning=true 的配置，自动启动这些 MCP 服务
 */
async function autoStartMcpServices(): Promise<void> {
  const port = getServerPort()
  if (!port) {
    console.warn('[FlowTask] Server port not available, skip MCP auto-start')
    return
  }

  try {
    const response = await fetch(`http://localhost:${port}/api/mcp/configs`)
    if (!response.ok) {
      console.warn('[FlowTask] Failed to fetch MCP configs for auto-start')
      return
    }

    const configs = (await response.json()) as Array<{
      id: string
      name: string
      transport: string
      host: string
      port: number | null
      lastListenPort: number | null
      exposedTools: string
      rateLimit: number
      logEnabled: boolean
      useWhitelist: boolean
      lastRunning: boolean
    }>

    const toStart = configs.filter((c) => c.lastRunning)
    if (toStart.length === 0) {
      console.log('[FlowTask] No MCP services to auto-start')
      return
    }

    console.log(`[FlowTask] Auto-starting ${toStart.length} MCP service(s)`)
    for (const config of toStart) {
      const exposedTools = JSON.parse(config.exposedTools || '[]') as string[]
      const success = startMcpProcess({
        configId: config.id,
        transport: config.transport,
        host: config.host,
        port: config.port,
        lastListenPort: config.lastListenPort,
        serverPort: port,
        exposedTools,
        rateLimit: config.rateLimit,
        logEnabled: config.logEnabled,
        useWhitelist: config.useWhitelist
      })
      if (success) {
        console.log(`[FlowTask] Auto-started MCP service: ${config.name} (${config.id})`)
      } else {
        console.warn(`[FlowTask] Failed to auto-start MCP service: ${config.name} (${config.id})`)
      }
    }
  } catch (err) {
    console.error('[FlowTask] MCP auto-start failed:', err)
  }
}

/**
 * 更新指定 MCP 配置的 lastRunning 字段
 * 用户手动启动/停止 MCP 服务时实时更新，用于程序启动时恢复运行状态
 */
async function updateMcpLastRunning(configId: string, lastRunning: boolean): Promise<void> {
  const port = getServerPort()
  if (!port) return
  try {
    await fetch(`http://localhost:${port}/api/mcp/configs/${configId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastRunning })
    })
  } catch (err) {
    console.warn(`[FlowTask] Failed to update lastRunning for ${configId}:`, err)
  }
}

/**
 * 更新 MCP 配置的 lastListenPort 字段（端口持久化复用）
 * 由 startMcpProcess 在子进程监听成功后调用，将实际端口写回数据库
 */
async function updateMcpLastListenPort(configId: string, lastListenPort: number): Promise<void> {
  const port = getServerPort()
  if (!port) return
  try {
    await fetch(`http://localhost:${port}/api/mcp/configs/${configId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastListenPort })
    })
  } catch (err) {
    console.warn(`[FlowTask] Failed to update lastListenPort for ${configId}:`, err)
  }
}

/** 获取 MCP 进程状态 */
function getMcpProcessStatus(configId: string): { running: boolean; startedAt: number | null; listenPort: number | null } {
  const info = mcpProcesses.get(configId)
  if (!info) return { running: false, startedAt: null, listenPort: null }
  return { running: true, startedAt: info.startedAt, listenPort: info.listenPort }
}

/**
 * 生成 AI IDE 配置 JSON
 * 返回 Cursor / Trae / Windsurf 等 AI IDE 配置 MCP 服务的 JSON 字符串
 * 根据传输方式生成不同格式
 *
 * 设计要点（stdio 模式）：
 * 1. command 使用 node 而非 electron.exe，避免 Chromium 内核日志污染 stdout 协议通道
 * 2. 不输出 MCP_HOST/MCP_PORT 等仅 HTTP/SSE 模式需要的环境变量
 * 3. MCP_EXPOSED_TOOLS 使用逗号分隔字符串（业界通用约定，非 JSON 数组字符串）
 */
function generateMcpConfigJson(params: {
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
}): string {
  const serverPort = getServerPort() || 3456
  // dev 模式下路径解析不可靠，统一使用 resolveMcpScriptPath（详见 startMcpProcess 注释）
  const mcpScriptPath = resolveMcpScriptPath()

  // IDE 配置中的服务名称：flowtask-{configName}
  // configName 缺省时回退为 "default"，保证向后兼容
  // 多 MCP 配置并存时，用户可通过服务名称区分不同配置
  const serviceName = `flowtask-${params.configName || 'default'}`

  // 公共环境变量（所有传输模式都需要）
  const baseEnv = {
    MCP_CONFIG_ID: params.configId || serviceName,
    MCP_TRANSPORT: params.transport,
    MCP_SERVER_PORT: String(serverPort),
    MCP_EXPOSED_TOOLS: params.exposedTools.join(','),
    MCP_RATE_LIMIT: String(params.rateLimit),
    MCP_LOG_ENABLED: String(params.logEnabled),
    MCP_USE_WHITELIST: String(params.useWhitelist)
  }

  // publicHost 存在时用于生成 IDE 配置 URL，host 仍用于服务端监听绑定
  const urlHost = params.publicHost || params.host

  let config: Record<string, unknown>

  if (params.transport === 'stdio') {
    // stdio 模式：使用 node 运行，避免 Electron/Chromium 污染 stdout
    // 仅输出 stdio 模式必需的环境变量，不输出 MCP_HOST/MCP_PORT
    config = {
      mcpServers: {
        [serviceName]: {
          command: 'node',
          args: [mcpScriptPath],
          env: baseEnv
        }
      }
    }
  } else if (params.transport === 'sse') {
    // SSE 模式：URL 形式
    // IDE 直连场景必须含端口：自动分配端口 / 非 80 端口均需显式指定
    // exposePort=false 仅适用于反向代理场景（Nginx 转发 80/443），不适用于 IDE 配置
    const port = params.port ?? 3100
    config = {
      mcpServers: {
        [serviceName]: {
          url: `http://${urlHost}:${port}/sse`,
          transport: 'sse'
        }
      }
    }
  } else {
    // HTTP 模式：URL 形式（同上，IDE 配置始终含端口）
    const port = params.port ?? 3200
    config = {
      mcpServers: {
        [serviceName]: {
          url: `http://${urlHost}:${port}/mcp`,
          transport: 'http'
        }
      }
    }
  }

  return JSON.stringify(config, null, 2)
}

// 启动 MCP 服务
ipcMain.handle('mcp-start', async (_event, params: {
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
  const success = startMcpProcess(params)
  if (success) {
    // 实时更新 lastRunning 状态，用于下次启动时自动恢复
    await updateMcpLastRunning(params.configId, true)
  }
  return success
})

// 停止 MCP 服务
ipcMain.handle('mcp-stop', async (_event, configId: string): Promise<boolean> => {
  const success = stopMcpProcess(configId)
  if (success) {
    // 实时更新 lastRunning 状态
    await updateMcpLastRunning(configId, false)
  }
  return success
})

// 查询 MCP 服务状态
ipcMain.handle('mcp-status', (_event, configId: string): { running: boolean; startedAt: number | null; listenPort: number | null } => {
  return getMcpProcessStatus(configId)
})

// 生成 AI IDE 配置 JSON
ipcMain.handle('mcp-generate-config', (_event, params: {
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
}): string => {
  return generateMcpConfigJson(params)
})

// 应用退出前清理已在统一的 before-quit 处理函数中完成（stopAllMcpProcesses + stopServer）
