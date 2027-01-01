import path from 'node:path'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  dialog,
  net,
  nativeImage,
  powerMonitor,
  session,
  shell
} from 'electron'
import {
  IPC_BACKEND_STATUS_CHANNEL,
  IPC_EVENT_CHANNEL,
  IPC_OPEN_COGNITIVE_CHANNEL,
  IPC_OPEN_TASK_CHANNEL,
  IPC_UPDATER_CHANNEL,
  IPC_WINDOW_VISIBILITY_CHANNEL,
  type BackendStatus,
  type DomainEvent
} from '@flowtask/contracts'
import {
  FlowTaskCore,
  resolveDataDir,
  type ConfigStore
} from '@flowtask/core'
import { registerIpcHandlers } from './ipc'
import {
  createMobileDesktopController,
  type MobileDesktopController
} from './mobile-gateway/desktop-controller'
import { createMobileCoreClient } from './mobile-core-adapter'
import { MobileGatewayError } from './mobile-gateway/types'
import { createDshDesktopTestController } from './dsh-desktop-test-controller'
import {
  createDshDesktopController,
  type DshDesktopController
} from './dsh-desktop-controller'
import { dispatchCognitiveEscalationNotification } from './cognitive-notification'
import { UpdaterManager } from './updater'
import {
  applyInstallerStartupCleanup,
  buildUpdateInstallerArguments,
  buildUpdateInstallerSpawnOptions,
  inspectInstallerStartupState
} from './installer-state'
import { resolveAppUserModelId } from './app-identity'
import {
  createUpdateSources,
  type UpdateSources,
  type UpdaterFetch
} from './updater-core'
import { normalizeWallpaperInWorker } from './appearance/wallpaper-worker-client'
import { createVideoWallpaperProbe } from './appearance/video-wallpaper-probe'
import {
  installWallpaperProtocolHandler,
  registerWallpaperScheme
} from './appearance/wallpaper-protocol'
import {
  WallpaperService,
  resolveBuiltinWallpaperDir
} from './appearance/wallpaper-service'
import {
  BackendHost,
  createRemoteApi,
  createRemoteBridge,
  createRemoteConfigStore,
  createRemoteCore
} from './backend-host'
import { parseBackendTestFaults } from './backend-test-faults'
import { WallpaperRotationScheduler } from './appearance/wallpaper-rotation'
import { MemoryManager } from './memory-manager'
import {
  AutoStartService,
  createElectronAutoStartAdapter,
  createFileAutoStartAdapter,
  isAutoStartLaunch
} from './autostart'
import {
  instanceHeartbeatPath,
  startInstanceHeartbeat,
  waitForFreshHeartbeat
} from './instance-heartbeat'

registerWallpaperScheme()

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let core: FlowTaskCore | null = null
let configStore: ConfigStore | null = null
let backend: BackendHost | null = null
let isQuitting = false
let isShuttingDown = false
let reminderTimer: NodeJS.Timeout | null = null
let trayDueCount = 0
let pendingOpenTaskId: string | null = null
let pendingOpenCognitiveId: string | null = null
let bridgePath = ''
let updater: UpdaterManager | null = null
let wallpaperRotation: WallpaperRotationScheduler | null = null
let memoryManager: MemoryManager | null = null
let stopInstanceHeartbeat: (() => void) | null = null
let mobileController: MobileDesktopController | null = null
let dshDesktopController: DshDesktopController | null = null
let mobileInitError: string | null = null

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

function installerBaseDir(): string {
  return (
    process.env.LOCALAPPDATA?.trim() ||
    process.env.TEMP?.trim() ||
    app.getPath('temp')
  )
}

function installerStateDir(): string {
  return path.join(installerBaseDir(), 'FlowTaskInstaller', 'state')
}

function installerHandoffDir(): string {
  return path.join(installerBaseDir(), 'FlowTaskInstaller', 'handoff')
}

function resolveDshPluginPath(): string {
  if (app.isPackaged) return resourcePath('dsh-plugin')
  return path.resolve(app.getAppPath(), '..', '..', 'packages', 'dsh-brainstorm-plugin')
}

function resolveDshVisualizerPluginPath(): string {
  if (app.isPackaged) return resourcePath('dsh-visualizer-plugin')
  return path.resolve(app.getAppPath(), '..', '..', 'packages', 'dsh-visualizer-plugin')
}

function resolveWallpaperWorkerPath(): string {
  const bundled = path.join(__dirname, 'wallpaper-decode-worker.js')
  if (!app.isPackaged) return bundled
  return bundled.replace(
    `${path.sep}app.asar${path.sep}`,
    `${path.sep}app.asar.unpacked${path.sep}`
  )
}

function resolveMobileSecurityDir(): string {
  const override = !app.isPackaged ? process.env.FLOWTASK_MOBILE_SECURITY_DIR?.trim() : undefined
  return override
    ? path.resolve(override)
    : path.join(app.getPath('appData'), 'FlowTask-Mobile-Security')
}

function createWallpaperService(desktopCore: FlowTaskCore): WallpaperService {
  const testWallpaperDir = !app.isPackaged
    ? process.env.FLOWTASK_WALLPAPER_TEST_DIR?.trim()
    : undefined
  return new WallpaperService({
    builtinDir: testWallpaperDir
      ? path.resolve(testWallpaperDir)
      : resolveBuiltinWallpaperDir(app.getAppPath(), process.resourcesPath, app.isPackaged),
    dataDir: desktopCore.dataDir,
    normalize: (input) =>
      normalizeWallpaperInWorker(input, { workerPath: resolveWallpaperWorkerPath() }),
    probeVideo: createVideoWallpaperProbe()
  })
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

function sendBackendStatus(status: BackendStatus): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(IPC_BACKEND_STATUS_CHANNEL, status)
  }
}

function openCognitiveSession(sessionId: string): void {
  pendingOpenCognitiveId = sessionId
  showMainWindow()
  if (mainWindow && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send(IPC_OPEN_COGNITIVE_CHANNEL, sessionId)
    pendingOpenCognitiveId = null
  }
}

async function maybeNotifyCognitiveEscalation(event: DomainEvent): Promise<void> {
  const activeCore = core
  const activeConfigStore = configStore
  if (!activeCore || !activeConfigStore) return
  await dispatchCognitiveEscalationNotification(event, {
    notificationsEnabled: activeConfigStore.get().preferences.notificationsEnabled,
    notificationSupported: Notification.isSupported(),
    getSession: async (sessionId) => activeCore.cognitive.getSession(sessionId),
    show: (notice, onClick) => {
      const notification = new Notification({ title: notice.title, body: notice.body })
      notification.on('click', onClick)
      notification.show()
    },
    record: async (input) => activeCore.notifications.recordCognitiveEscalation(input),
    openSession: openCognitiveSession,
    reportError: (error) => {
      console.error(
        '[flowtask] 认知升级通知失败:',
        error instanceof Error ? error.message : error
      )
    }
  })
}

/**
 * 仅未打包的开发态 / E2E 可通过环境变量指向本地模拟更新源；
 * 打包后的正式应用始终使用内置的 GitHub 与 GitCode 源以及严格的 HTTPS 主机白名单。
 */
function resolveUpdateSources(): UpdateSources | undefined {
  if (app.isPackaged) return undefined
  const githubApiUrl = process.env.FLOWTASK_UPDATER_GITHUB_API?.trim()
  const gitcodeApiUrl = process.env.FLOWTASK_UPDATER_GITCODE_API?.trim()
  if (!githubApiUrl && !gitcodeApiUrl) return undefined
  try {
    return createUpdateSources({
      ...(githubApiUrl ? { github: { apiUrl: githubApiUrl } } : {}),
      ...(gitcodeApiUrl ? { gitcode: { apiUrl: gitcodeApiUrl } } : {})
    })
  } catch (error) {
    console.error('[flowtask] 更新源测试覆盖无效:', error instanceof Error ? error.message : error)
    return undefined
  }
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
    trayDueCount = await core.tasks.dueCount(new Date().toISOString())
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
    if (!configStore.get().preferences.notificationsEnabled || !Notification.isSupported()) return
    const fired = await core.notifications.fireDueNotifications(new Date())
    if (fired.length === 0) return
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

function rendererLoadFailureHtml(errorCode: number): string {
  const code = Number.isFinite(errorCode) ? Math.trunc(errorCode) : 0
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8" />',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'" />',
    '<title>简程 FlowTask - 界面加载失败</title>',
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1020;color:#e5edff;font-family:"Microsoft YaHei",system-ui,sans-serif}main{max-width:520px;padding:32px;border:1px solid #33415c;border-radius:14px;background:#141b31}h1{margin:0 0 12px;font-size:22px}p{line-height:1.7;color:#a9b8d6}button{margin-top:16px;padding:8px 16px;border-radius:8px;border:1px solid #4d76d8;background:#2451b8;color:white;font-size:14px;cursor:pointer}code{color:#9fc0ff}</style>',
    '</head><body><main>',
    '<h1>界面加载失败</h1>',
    `<p>页面资源未能加载（错误代码 <code>${code}</code>）。请先完全退出 FlowTask 后重新启动。</p>`,
    '<p>如果多次出现，请检查安装文件是否完整，或备份数据目录后重新安装应用。</p>',
    '<button type="button" onclick="window.close()">退出应用</button>',
    '</main></body></html>'
  ].join('')
}

function createWindow(options: { show?: boolean } = {}): BrowserWindow {
  const showOnReady = options.show !== false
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
    if (showOnReady) window.show()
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
  const sendVisibility = (): void => {
    if (window.isDestroyed()) return
    window.webContents.send(
      IPC_WINDOW_VISIBILITY_CHANNEL,
      window.isVisible() && !window.isMinimized()
    )
  }
  window.on('show', sendVisibility)
  window.on('hide', sendVisibility)
  window.on('minimize', sendVisibility)
  window.on('restore', sendVisibility)
  window.webContents.on('did-finish-load', () => {
    if (backend) window.webContents.send(IPC_BACKEND_STATUS_CHANNEL, backend.getStatus())
    sendVisibility()
    if (pendingOpenTaskId) {
      window.webContents.send(IPC_OPEN_TASK_CHANNEL, pendingOpenTaskId)
      pendingOpenTaskId = null
    }
    if (pendingOpenCognitiveId) {
      window.webContents.send(IPC_OPEN_COGNITIVE_CHANNEL, pendingOpenCognitiveId)
      pendingOpenCognitiveId = null
    }
  })
  let rendererLoadRetries = 0
  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (isMainFrame === false || errorCode === -3) return
      console.error(`[flowtask] 渲染层加载失败 ${errorCode}: ${errorDescription}`)
      if (rendererLoadRetries === 0) {
        // 单次自动重试；仍失败时显示本地错误页，而不是无限停在空白窗口。
        rendererLoadRetries += 1
        setTimeout(() => {
          if (!window.isDestroyed()) loadRenderer()
        }, 300)
        return
      }
      if (!window.isDestroyed()) {
        void window.loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(rendererLoadFailureHtml(errorCode))}`
        )
      }
    }
  )
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && isDev) {
      window.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  const loadRenderer = (): void => {
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
      void window.loadURL(process.env.ELECTRON_RENDERER_URL)
    } else {
      void window.loadFile(path.join(__dirname, '../renderer/index.html'))
    }
  }
  loadRenderer()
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
  updater?.stop()
  updater = null
  wallpaperRotation?.stop()
  wallpaperRotation = null
  memoryManager?.stop()
  memoryManager = null
  tray?.destroy()
  tray = null
  const shuttingMobileGateway = mobileController
  mobileController = null
  try {
    await shuttingMobileGateway?.shutdown()
  } catch {
    // 关闭阶段的移动网关清理不应阻塞应用退出
  }
  const shuttingDshInstaller = dshDesktopController
  dshDesktopController = null
  try {
    await shuttingDshInstaller?.cancel()
  } catch {
    // 结束自己启动的 DSH CLI 失败不能阻塞 FlowTask 退出
  }
  const shuttingBackend = backend
  backend = null
  try {
    await shuttingBackend?.stop()
  } catch {
    // 后台可能已经退出；shutdown 不得阻塞应用退出
  }
  core = null
  configStore = null
  stopInstanceHeartbeat?.()
  stopInstanceHeartbeat = null
}

async function bootstrap(): Promise<void> {
  // A half-finished update/uninstall must never let the database or backend
  // services start.  The installer owns recovery on its next run; the app only
  // verifies and cleans the "update completed, first launch" backup.
  if (app.isPackaged) {
    const inspection = inspectInstallerStartupState({
      stateDir: installerStateDir(),
      installDir: path.dirname(app.getPath('exe')),
      currentVersion: app.getVersion()
    })
    if (inspection.blocked) {
      dialog.showErrorBox(
        '简程 FlowTask 无法启动',
        inspection.blockedMessage ?? '检测到未完成的安装操作，请重新运行安装程序。'
      )
      isQuitting = true
      app.exit(1)
      return
    }
    if (inspection.pendingMarkerPath) {
      const cleanup = applyInstallerStartupCleanup(inspection)
      if (cleanup.error) {
        console.error('[flowtask] 清理上一版本备份失败:', cleanup.error)
      } else if (cleanup.removedBackup) {
        console.log('[flowtask] 已清理上一版本备份:', cleanup.removedBackup)
      }
    }
  }
  const dataDir = resolveDataDir(app.getPath('userData'))
  const autoStartTestFile = !app.isPackaged
    ? process.env.FLOWTASK_AUTOSTART_TEST_FILE?.trim()
    : undefined
  const autoStart = new AutoStartService({
    filePath: path.join(app.getPath('userData'), 'autostart.json'),
    adapter: autoStartTestFile
      ? createFileAutoStartAdapter(autoStartTestFile)
      : createElectronAutoStartAdapter(app),
    onError: (message, error) => {
      console.error(
        `[flowtask] ${message}:`,
        error instanceof Error ? error.message : String(error)
      )
    }
  })
  autoStart.initialize()
  const launchInTray = isAutoStartLaunch(process.argv) && autoStart.preferenceEnabled()
  const host = new BackendHost({
    entryPath: path.join(__dirname, 'backend.js'),
    dataDir,
    appVersion: app.getVersion(),
    // Startup fault injection exists only in the unpackaged dev/E2E build.
    ...(isDev
      ? { testFaults: parseBackendTestFaults(process.env.FLOWTASK_BACKEND_TEST_FAULT) }
      : {})
  })
  backend = host
  host.on('status', sendBackendStatus)
  host.start()
  core = createRemoteCore(host)
  configStore = createRemoteConfigStore(host)
  // 默认关闭的移动网关；仅在桌面设置中由用户显式开启后才生成二维码并监听私有 IPv4。
  // 设备安全状态独立于 Core 数据目录，失败时保持关闭并在设置页给出安全反馈。
  if (core) {
    const mobileCore = core
    try {
      mobileController = createMobileDesktopController({
        dataDir,
        securityDir: resolveMobileSecurityDir(),
        desktopVersion: app.getVersion(),
        serverName: `FlowTask · ${os.hostname()}`,
        core: createMobileCoreClient(mobileCore),
        audit: (event) => {
          mobileCore.mobile.recordAudit(event)
        }
      })
      mobileInitError = null
    } catch (error) {
      mobileController = null
      mobileInitError =
        error instanceof MobileGatewayError && error.code === 'DEVICE_STATE_INVALID'
          ? '设备安全状态文件损坏或被篡改，已拒绝启用移动端访问'
          : '移动端访问安全状态无法加载，已保持关闭'
      console.error('[flowtask] 移动端访问初始化失败:', mobileInitError)
    }
  }
  const remoteApi = createRemoteApi(host)
  const remoteBridge = createRemoteBridge(host)
  bridgePath = resolveBridgePath()
  const wallpaperService = createWallpaperService(core)
  installWallpaperProtocolHandler(wallpaperService)
  const rotationScheduler = new WallpaperRotationScheduler({
    statePath: path.join(dataDir, 'appearance', 'wallpaper-rotation.json'),
    getPreferences: () => configStore!.get().preferences,
    getRevision: () => configStore!.get().revision,
    getCatalog: () => wallpaperService.catalog(configStore!.get().preferences.wallpaper),
    applySelection: async (wallpaper, expectedRevision) =>
      await core!.settings.applyWallpaperRotation(wallpaper, expectedRevision),
    onError: (error) => {
      console.error(
        '[flowtask] 壁纸轮换失败:',
        error instanceof Error ? error.message : String(error)
      )
    }
  })
  wallpaperRotation = rotationScheduler
  powerMonitor.on('resume', () => {
    void rotationScheduler.refresh()
  })
  const memory = new MemoryManager({
    getAutoEnabled: () => configStore?.get().preferences.memoryAutoOptimize === true,
    getWindow: () => mainWindow,
    getVisible: () => mainWindow?.isVisible() ?? false,
    getBusy: () =>
      host.pendingCount > 0 || (host.getState()?.scheduler.queuedBackground ?? 0) > 0,
    getBackgroundPressure: () => {
      const scheduler = host.getState()?.scheduler
      if (!scheduler) return 0
      return scheduler.queuedBackground + (scheduler.activePriority === 'background' ? 1 : 0)
    },
    clearCaches: async () => {
      try {
        await host.call('maintenance.releaseMemory')
      } catch {
        // SQLite page-cache release is best effort.
      }
      try {
        await session.defaultSession.clearCodeCaches({})
      } catch {
        // 代码缓存清理失败不影响主流程
      }
    }
  })
  memoryManager = memory

  hardenContents()
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })
  session.defaultSession.setPermissionCheckHandler(() => false)
  Menu.setApplicationMenu(null)

  const updatesDir = path.join(app.getPath('userData'), 'updates')
  const installMarkerPath = !app.isPackaged
    ? process.env.FLOWTASK_UPDATER_TEST_INSTALL_MARKER?.trim()
    : undefined
  const electronFetch: UpdaterFetch = (url, init) =>
    net.fetch(url, init as Parameters<typeof net.fetch>[1]) as Promise<Response>
  const settingsStore = configStore
  updater = new UpdaterManager({
    currentVersion: app.getVersion(),
    getPreferences: () => {
      const preferences = settingsStore.get().preferences
      return {
        autoCheckUpdates: preferences.autoCheckUpdates,
        updateSource: preferences.updateSource
      }
    },
    fetchImpl: electronFetch,
    updatesDir,
    handoffDir: installerHandoffDir(),
    appProcessId: process.pid,
    sources: resolveUpdateSources(),
    isPackaged: app.isPackaged,
    onStateChange: (state) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(IPC_UPDATER_CHANNEL, state)
      }
    },
    spawnInstaller: (installerPath, handoff) => {
      if (installMarkerPath) {
        fs.writeFileSync(installMarkerPath, installerPath, 'utf8')
        fs.writeFileSync(handoff.readyFilePath, 'ready', 'utf8')
        return { exit: new Promise<number | null>(() => undefined) }
      }
      const child = spawn(
        installerPath,
        buildUpdateInstallerArguments(handoff),
        buildUpdateInstallerSpawnOptions(installerPath)
      )
      let settle: (code: number | null) => void = () => undefined
      let settled = false
      const exit = new Promise<number | null>((resolve) => {
        settle = (code) => {
          if (settled) return
          settled = true
          resolve(code)
        }
      })
      child.once('error', () => settle(-1))
      child.once('exit', (code) => settle(code))
      child.unref()
      return { exit }
    },
    quitApp: () => {
      if (installMarkerPath) return
      isQuitting = true
      app.quit()
    }
  })
  const dshPluginPath = resolveDshPluginPath()
  const dshVisualizerPluginPath = resolveDshVisualizerPluginPath()
  const dshDesktopTestController = !app.isPackaged
    ? createDshDesktopTestController(process.env.FLOWTASK_DSH_DESKTOP_TEST_MODE, dshPluginPath)
    : null
  const dshDesktop = dshDesktopTestController ?? createDshDesktopController(dshPluginPath, {
    pluginDirectories: {
      brainstorm: dshPluginPath,
      visualizer: dshVisualizerPluginPath
    }
  })
  dshDesktopController = dshDesktop
  registerIpcHandlers({
    core,
    api: remoteApi,
    configStore,
    getWindow: () => mainWindow,
    bridgePath,
    skillTemplatePath: resourcePath('skills', 'flowtask', 'SKILL.md'),
    dshPluginPath,
    getDshBridge: () => (host.bridgeEndpoint ? remoteBridge : null),
    updater,
    wallpaperService,
    wallpaperRotation: rotationScheduler,
    memoryManager: memory,
    backendHost: host,
    autoStart,
    mobile: mobileController,
    getMobileInitializationError: () => mobileInitError,
    dshDesktop
  })
  createTray()
  core.onDomainEvent(sendEvent)
  core.onDomainEvent((event) => {
    mobileController?.publishDomainEvent(event)
  })
  // 后台进程内完成 FCVM 启动恢复；主进程只消费事件并负责桌面通知。
  core.onDomainEvent((event) => {
    void maybeNotifyCognitiveEscalation(event).catch((error) => {
      console.error(
        '[flowtask] 认知升级通知失败:',
        error instanceof Error ? error.message : error
      )
    })
  })
  core.onDomainEvent((event) => {
    if (event.type === 'settings.changed') void rotationScheduler.refresh()
  })
  let hasBeenReady = false
  host.on('ready', () => {
    updater?.refreshPreferences()
    void refreshTrayDueCount()
    void checkDueReminders()
    if (hasBeenReady) {
      // 后台恢复后让当前页面重新取数；真实写入结果仍以数据库为准。
      sendEvent({
        id: `backend-ready-${Date.now()}`,
        type: 'tasks.changed',
        action: 'backend.ready',
        source: 'ui',
        createdAt: new Date().toISOString()
      })
    }
    hasBeenReady = true
  })
  host.on('failed', (message: string) => {
    console.error('[flowtask] 后台服务不可用:', message)
  })
  createWindow({ show: !launchInTray })
  rotationScheduler.start()
  memory.start()
  reminderTimer = setInterval(() => {
    void checkDueReminders()
  }, 30_000)
  void checkDueReminders()
  updater.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) showMainWindow()
    else showMainWindow()
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.whenReady().then(async () => {
    const dataDir = resolveDataDir(app.getPath('userData'))
    const responsive = await waitForFreshHeartbeat(instanceHeartbeatPath(dataDir), 3_000)
    if (!responsive) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'FlowTask 已有实例未响应',
        message: '检测到已有 FlowTask 实例仍在运行，但长时间没有响应。',
        detail:
          '请稍候片刻后重试；如果持续没有响应，请在任务管理器中结束旧的 FlowTask 进程后重新启动。为避免数据损坏，本次不会启动第二个数据库写入实例。',
        buttons: ['退出'],
        defaultId: 0,
        noLink: true
      })
    }
    app.quit()
  })
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId(resolveAppUserModelId(app.isPackaged))
    const heartbeat = instanceHeartbeatPath(resolveDataDir(app.getPath('userData')))
    stopInstanceHeartbeat = startInstanceHeartbeat(heartbeat)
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
