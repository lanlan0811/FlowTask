import path from 'node:path'
import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  dialog,
  nativeImage,
  session,
  shell
} from 'electron'
import {
  IPC_EVENT_CHANNEL,
  IPC_OPEN_TASK_CHANNEL,
  type DomainEvent
} from '@flowtask/contracts'
import {
  FlowTaskCore,
  createCore,
  resolveDataDir,
  type ConfigStore
} from '@flowtask/core'
import { LocalApiServer } from '@flowtask/api'
import { registerIpcHandlers } from './ipc'
import { CognitiveRuntime } from './cognitive-runtime'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let core: FlowTaskCore | null = null
let api: LocalApiServer | null = null
let configStore: ConfigStore | null = null
let isQuitting = false
let isShuttingDown = false
let reminderTimer: NodeJS.Timeout | null = null
let trayDueCount = 0
let pendingOpenTaskId: string | null = null
let bridgePath = ''
let cognitiveRuntime: CognitiveRuntime | null = null

const isDev = !app.isPackaged

function resourcePath(...parts: string[]): string {
  const base = app.isPackaged
    ? path.join(process.resourcesPath, 'resources')
    : path.join(app.getAppPath(), 'resources')
  return path.join(base, ...parts)
}

function resolveBridgePath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'mcp-stdio', 'index.cjs')
  }
  return path.resolve(app.getAppPath(), '..', '..', 'packages', 'mcp-stdio', 'dist', 'index.cjs')
}

function showMainWindow(): void {
  if (!mainWindow) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function openExternalIfSafe(rawUrl: string): void {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    void shell.openExternal(url.toString()).catch(() => undefined)
  } catch {
    // 非 URL 的导航全部忽略
  }
}

function sendEvent(event: DomainEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(IPC_EVENT_CHANNEL, event)
  }
  if (event.type === 'tasks.changed') void refreshTrayDueCount()
}

function updateTrayMenu(): void {
  if (!tray) return
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示窗口', click: () => showMainWindow() },
      { label: `待到期：${trayDueCount}`, enabled: false },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
  )
}

async function refreshTrayDueCount(): Promise<void> {
  if (!core || !tray) return
  try {
    trayDueCount = core.tasks.dueCount(new Date().toISOString())
    tray.setToolTip(`简程 FlowTask · 待到期 ${trayDueCount}`)
    updateTrayMenu()
  } catch {
    // 托盘刷新失败不影响主进程
  }
}

async function checkDueReminders(): Promise<void> {
  if (!core || !configStore) return
  try {
    await refreshTrayDueCount()
    if (!configStore.get().preferences.notificationsEnabled) return
    const fired = core.notifications.fireDueNotifications(new Date())
    if (fired.length === 0 || !Notification.isSupported()) return
    for (const item of fired) {
      const notification = new Notification({
        title: '简程 FlowTask',
        body: `任务到期：${item.task.title}`
      })
      notification.on('click', () => {
        showMainWindow()
        if (!mainWindow) return
        if (mainWindow.webContents.isLoading()) {
          pendingOpenTaskId = item.task.id
        } else {
          mainWindow.webContents.send(IPC_OPEN_TASK_CHANNEL, item.task.id)
        }
      })
      notification.show()
    }
  } catch (error) {
    console.error('[flowtask] 到期提醒检查失败:', error instanceof Error ? error.message : error)
  }
}

function createTray(): void {
  if (tray) return
  const source = nativeImage.createFromPath(resourcePath('icon.png'))
  const image = source.isEmpty() ? nativeImage.createEmpty() : source.resize({ width: 16, height: 16 })
  tray = new Tray(image)
  tray.setToolTip('简程 FlowTask')
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
  updateTrayMenu()
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    backgroundColor: '#0b1020',
    title: '简程 FlowTask',
    icon: resourcePath('icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      devTools: isDev
    }
  })
  mainWindow = window

  window.once('ready-to-show', () => {
    window.show()
  })
  window.on('close', (event) => {
    if (!isQuitting && configStore?.get().preferences.closeToTray) {
      event.preventDefault()
      window.hide()
    }
  })
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })
  window.webContents.on('did-finish-load', () => {
    if (pendingOpenTaskId) {
      window.webContents.send(IPC_OPEN_TASK_CHANNEL, pendingOpenTaskId)
      pendingOpenTaskId = null
    }
  })
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error(`[flowtask] 渲染层加载失败 ${errorCode}: ${errorDescription}`)
  })
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && isDev) {
      window.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return window
}

function hardenContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      openExternalIfSafe(url)
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      if (url === contents.getURL()) return
      event.preventDefault()
      openExternalIfSafe(url)
    })
    contents.on('will-attach-webview', (event) => {
      event.preventDefault()
    })
  })
}

async function shutdown(): Promise<void> {
  if (reminderTimer) {
    clearInterval(reminderTimer)
    reminderTimer = null
  }
  cognitiveRuntime?.stop()
  cognitiveRuntime = null
  tray?.destroy()
  tray = null
  try {
    await api?.stop()
  } catch {
    // 忽略服务关闭错误
  }
  api = null
  try {
    core?.close()
  } catch {
    // 忽略数据库关闭错误
  }
  core = null
}

async function bootstrap(): Promise<void> {
  const dataDir = resolveDataDir(app.getPath('userData'))
  core = createCore({
    dataDir,
    appVersion: app.getVersion()
  })
  configStore = core.configStore
  api = new LocalApiServer(core, configStore, { version: app.getVersion() })
  try {
    await api.start()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    dialog.showErrorBox('本地服务启动失败', message)
  }
  bridgePath = resolveBridgePath()

  hardenContents()
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })
  session.defaultSession.setPermissionCheckHandler(() => false)
  Menu.setApplicationMenu(null)

  createWindow()
  registerIpcHandlers({
    core,
    api,
    configStore,
    getWindow: () => mainWindow,
    bridgePath,
    skillTemplatePath: resourcePath('skills', 'flowtask', 'SKILL.md')
  })
  createTray()
  core.onDomainEvent(sendEvent)
  cognitiveRuntime = new CognitiveRuntime(core)
  cognitiveRuntime.start()
  reminderTimer = setInterval(() => {
    void checkDueReminders()
  }, 30_000)
  void checkDueReminders()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) showMainWindow()
    else showMainWindow()
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.flowtask.desktop')
    try {
      await bootstrap()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      dialog.showErrorBox('简程 FlowTask 启动失败', message)
      app.quit()
    }
  })

  app.on('before-quit', () => {
    isQuitting = true
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('will-quit', (event) => {
    if (isShuttingDown) return
    event.preventDefault()
    isShuttingDown = true
    void shutdown().finally(() => {
      app.exit(0)
    })
  })
}
