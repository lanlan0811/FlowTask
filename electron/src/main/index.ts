import 'reflect-metadata'
import { app, shell, BrowserWindow, Tray, Menu, nativeImage, ipcMain, Notification } from 'electron'
import { join } from 'path'
import { spawn, ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { networkInterfaces } from 'os'
import { electronApp, optimizer } from '@electron-toolkit/utils'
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

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false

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

// ===== 窗口管理 =====

/**
 * 构建 FlowTask 通用菜单模板
 *
 * 包含：显示主窗口、新建任务、退出。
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

    // 启动任务到期检查
    startTaskDueCheck()

    // 自动恢复上次运行的 MCP 服务（静默启动）
    await autoStartMcpServices()

    // 监听 NestJS 服务层的任务变更事件，通知渲染进程刷新任务列表
    taskEventEmitter.on(TASK_EVENTS.TASK_CREATED, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('mcp-tasks-changed')
      }
    })
    taskEventEmitter.on(TASK_EVENTS.TASK_UPDATED, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('mcp-tasks-changed')
      }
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
  if (mainWindow) {
    try {
      mainWindow.removeAllListeners()
      mainWindow.destroy()
    } catch {
      // 忽略
    }
    mainWindow = null
  }

  // 2. 同步清理：停止任务检查、更新器、MCP 子进程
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

// 更新通知设置
ipcMain.on('update-notification-settings', (_event, settings: NotificationSettings) => {
  notificationSettings = { ...notificationSettings, ...settings }
  // 清除已通知任务记录（设置变更后重新检查）
  notifiedTasks.clear()
})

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
  if (mainWindow) {
    try { mainWindow.removeAllListeners(); mainWindow.destroy() } catch { /* 忽略 */ }
    mainWindow = null
  }

  try {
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
