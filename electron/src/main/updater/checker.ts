/**
 * 自动更新检查触发器（A3.3 核心实现）
 *
 * 功能：
 * 1. 启动时延迟 3 秒触发首次自动检查
 * 2. 定时检查（默认 24 小时间隔，可配置）
 * 3. 电源状态监听（suspend/resume），唤醒后重新计算检查时间
 * 4. 检查流程编排：shouldCheckUpdate → fetchLatestManifest → compareVersions
 *    → shouldSkipVersion → isCompatible → 更新 lastCheckTime → 推送事件
 * 5. 错误处理：静默失败，连续失败超过 3 次时提示用户检查网络
 */

import { app, BrowserWindow, powerMonitor } from 'electron'
import { fetchLatestManifest, LatestManifest, ManifestFetchError } from './manifest'
import {
  compareVersions,
  isCompatible,
  shouldSkipVersion
} from './version'
import {
  loadUpdateConfig,
  patchUpdateConfig,
  shouldCheckUpdate,
  timeUntilNextCheck
} from './config'

/** 检查结果类型 */
export type CheckResult =
  | { kind: 'available'; manifest: LatestManifest; currentVersion: string }
  | { kind: 'not-available'; currentVersion: string }
  | { kind: 'skipped'; version: string }
  | { kind: 'incompatible'; manifest: LatestManifest; currentVersion: string }
  | { kind: 'error'; error: Error }

/** 事件名称常量（与渲染进程约定） */
export const UPDATE_EVENTS = {
  AVAILABLE: 'update-available',
  NOT_AVAILABLE: 'update-not-available',
  ERROR: 'update-error',
  CHECK_FAILED: 'update-check-failed'
} as const

/** 启动后首次检查延迟（毫秒） */
const INITIAL_CHECK_DELAY = 3000

/** 连续失败阈值，超过此值时提示用户检查网络 */
const CONSECUTIVE_FAILURE_THRESHOLD = 3

/** 获取当前应用版本 */
function getCurrentVersion(): string {
  return app.getVersion()
}

/**
 * 自动更新检查器
 *
 * 使用方式：
 * ```ts
 * const checker = new UpdateChecker(mainWindow)
 * checker.start()  // 启动自动检查
 * // ...
 * checker.stop()   // 停止检查（应用退出前调用）
 * ```
 */
export class UpdateChecker {
  private mainWindow: BrowserWindow | null = null
  private initialTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimer: ReturnType<typeof setTimeout> | null = null
  private isChecking = false
  private consecutiveFailures = 0
  private hasNotifiedNetworkError = false
  private powerListenersAttached = false

  constructor(mainWindow: BrowserWindow | null = null) {
    this.mainWindow = mainWindow
  }

  /** 更新主窗口引用（窗口重建时调用） */
  setMainWindow(window: BrowserWindow | null): void {
    this.mainWindow = window
  }

  /**
   * 启动自动检查
   * - 注册电源事件监听
   * - 延迟 3 秒触发首次检查（仅 enableAutoCheck=true 时）
   * - 启动定时器
   */
  start(): void {
    const config = loadUpdateConfig()

    if (!config.enableAutoCheck) {
      console.log('[Updater] Auto check disabled, skip startup')
      return
    }

    // 注册电源事件监听
    this.setupPowerMonitor()

    // 启动后延迟 3 秒触发首次检查
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null
      void this.performAutoCheck()
    }, INITIAL_CHECK_DELAY)

    console.log(`[Updater] Auto check started, initial delay=${INITIAL_CHECK_DELAY}ms`)
  }

  /**
   * 停止自动检查
   * - 清除所有定时器
   * - 移除电源事件监听
   */
  stop(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer)
      this.initialTimer = null
    }
    if (this.intervalTimer) {
      clearTimeout(this.intervalTimer)
      this.intervalTimer = null
    }
    this.teardownPowerMonitor()
    this.isChecking = false
    console.log('[Updater] Auto check stopped')
  }

  /**
   * 手动触发检查（A3.4 调用入口）
   * 不受 enableAutoCheck 限制，强制执行检查
   * @param force 是否强制检查（true=忽略 skippedVersions，返回所有新版本）
   * @returns 检查结果
   */
  async checkNow(force: boolean = true): Promise<CheckResult> {
    // 手动检查重置连续失败计数
    this.consecutiveFailures = 0
    this.hasNotifiedNetworkError = false
    return this.performCheck(false, force)
  }

  /**
   * 执行自动检查流程
   * - 检查 shouldCheckUpdate 是否满足间隔要求
   * - 不满足则跳过，重设下次定时器
   */
  private async performAutoCheck(): Promise<void> {
    if (this.isChecking) {
      console.log('[Updater] Check already in progress, skip')
      return
    }

    const config = loadUpdateConfig()
    if (!shouldCheckUpdate(config)) {
      const remaining = timeUntilNextCheck(config)
      console.log(
        `[Updater] Skip auto check, last check at ${config.lastCheckTime}, next in ${Math.ceil(remaining / 1000)}s`
      )
      this.scheduleNextCheck()
      return
    }

    await this.performCheck(true)
    this.scheduleNextCheck()
  }

  /**
   * 执行检查流程（自动/手动共用）
   * @param isAutoCheck 是否为自动检查（影响错误处理策略）
   * @param force 是否强制检查（true=忽略 skippedVersions，手动检查默认 true）
   */
  private async performCheck(isAutoCheck: boolean, force: boolean = false): Promise<CheckResult> {
    if (this.isChecking) {
      return { kind: 'error', error: new Error('Check already in progress') }
    }

    this.isChecking = true
    const config = loadUpdateConfig()
    const currentVersion = getCurrentVersion()

    try {
      // 校验 manifestUrl 是否已配置
      if (!config.manifestUrl) {
        throw new Error('Manifest URL is not configured')
      }

      console.log(
        `[Updater] Checking for updates (current=${currentVersion}, auto=${isAutoCheck}, force=${force})`
      )

      // 1. 拉取版本清单
      const manifest = await fetchLatestManifest(config.manifestUrl)

      // 2. 比对版本
      const comparison = compareVersions(manifest.version, currentVersion)
      const hasNewVersion = comparison > 0

      // 3. 更新 lastCheckTime
      patchUpdateConfig({ lastCheckTime: new Date().toISOString() })

      if (!hasNewVersion) {
        // 无新版本
        console.log(`[Updater] No update available (current=${currentVersion})`)
        this.consecutiveFailures = 0
        this.hasNotifiedNetworkError = false
        this.sendEvent(UPDATE_EVENTS.NOT_AVAILABLE, { currentVersion })
        return { kind: 'not-available', currentVersion }
      }

      // 4. 检查是否跳过（手动强制检查时忽略 skippedVersions）
      if (!force && shouldSkipVersion(manifest.version, config.skippedVersions)) {
        console.log(
          `[Updater] Update skipped by user (version=${manifest.version})`
        )
        this.consecutiveFailures = 0
        this.hasNotifiedNetworkError = false
        return { kind: 'skipped', version: manifest.version }
      }

      // 5. 检查兼容性
      if (!isCompatible(currentVersion, manifest.minRequiredVersion)) {
        console.log(
          `[Updater] Current version ${currentVersion} is below minRequiredVersion ${manifest.minRequiredVersion}`
        )
        this.consecutiveFailures = 0
        this.hasNotifiedNetworkError = false
        // 兼容性不足也是「有更新」的一种，渲染进程可特殊处理
        this.sendEvent(UPDATE_EVENTS.AVAILABLE, {
          manifest,
          currentVersion,
          incompatible: true
        })
        return { kind: 'incompatible', manifest, currentVersion }
      }

      // 6. 推送「有新版本」事件
      console.log(
        `[Updater] Update available: ${manifest.version} (current=${currentVersion}, critical=${manifest.isCritical})`
      )
      this.consecutiveFailures = 0
      this.hasNotifiedNetworkError = false
      this.sendEvent(UPDATE_EVENTS.AVAILABLE, {
        manifest,
        currentVersion
      })
      return { kind: 'available', manifest, currentVersion }
    } catch (err) {
      // 错误处理
      const error = err instanceof Error ? err : new Error(String(err))
      const userMessage =
        err instanceof ManifestFetchError ? err.toUserMessage() : error.message

      console.error('[Updater] Check failed:', error.message)

      // 更新 lastCheckTime（即使失败也记录，避免立即重试）
      patchUpdateConfig({ lastCheckTime: new Date().toISOString() })

      if (isAutoCheck) {
        // 自动检查：静默失败
        this.consecutiveFailures++
        this.sendEvent(UPDATE_EVENTS.ERROR, {
          message: userMessage,
          autoCheck: true
        })

        // 连续失败超过阈值，提示用户检查网络
        if (
          this.consecutiveFailures >= CONSECUTIVE_FAILURE_THRESHOLD &&
          !this.hasNotifiedNetworkError
        ) {
          console.warn(
            `[Updater] Consecutive failures reached ${this.consecutiveFailures}, notify user`
          )
          this.sendEvent(UPDATE_EVENTS.CHECK_FAILED, {
            consecutiveFailures: this.consecutiveFailures,
            message: '检查更新连续失败，请检查网络连接'
          })
          this.hasNotifiedNetworkError = true
        }
      } else {
        // 手动检查：直接推送错误事件
        this.sendEvent(UPDATE_EVENTS.ERROR, {
          message: userMessage,
          autoCheck: false
        })
      }

      return { kind: 'error', error }
    } finally {
      this.isChecking = false
    }
  }

  /**
   * 调度下次定时检查
   * 使用 setTimeout 递归调用，便于动态调整检查时间
   */
  private scheduleNextCheck(): void {
    if (this.intervalTimer) {
      clearTimeout(this.intervalTimer)
      this.intervalTimer = null
    }

    const config = loadUpdateConfig()
    if (!config.enableAutoCheck) {
      console.log('[Updater] Auto check disabled, skip scheduling next check')
      return
    }

    const delay = timeUntilNextCheck(config)
    if (delay === Infinity) {
      return
    }

    console.log(
      `[Updater] Next check scheduled in ${Math.ceil(delay / 1000)}s (${new Date(Date.now() + delay).toISOString()})`
    )

    this.intervalTimer = setTimeout(() => {
      this.intervalTimer = null
      void this.performAutoCheck()
    }, delay)
  }

  /**
   * 注册电源事件监听
   * - suspend: 系统休眠时清除定时器
   * - resume: 系统唤醒后重新计算检查时间
   */
  private setupPowerMonitor(): void {
    if (this.powerListenersAttached) return
    this.powerListenersAttached = true

    powerMonitor.on('suspend', this.handlePowerSuspend)
    powerMonitor.on('resume', this.handlePowerResume)

    console.log('[Updater] Power monitor listeners attached')
  }

  /**
   * 移除电源事件监听
   */
  private teardownPowerMonitor(): void {
    if (!this.powerListenersAttached) return
    this.powerListenersAttached = false

    powerMonitor.off('suspend', this.handlePowerSuspend)
    powerMonitor.off('resume', this.handlePowerResume)

    console.log('[Updater] Power monitor listeners detached')
  }

  /** 系统休眠：清除定时器，避免休眠期间定时器累积 */
  private handlePowerSuspend = (): void => {
    console.log('[Updater] System suspending, clearing timers')
    if (this.intervalTimer) {
      clearTimeout(this.intervalTimer)
      this.intervalTimer = null
    }
  }

  /** 系统唤醒：重新计算检查时间，立即触发检查（如果距上次检查超过间隔） */
  private handlePowerResume = (): void => {
    console.log('[Updater] System resumed, recalculating next check')
    // 唤醒后立即检查是否需要更新（避免休眠期间定时器累积导致唤醒后频繁检查）
    void this.performAutoCheck()
  }

  /**
   * 向渲染进程推送事件（多窗口广播）
   * 遍历所有打开的窗口，确保每个窗口都收到事件
   */
  private sendEvent(channel: string, data: unknown): void {
    // 优先推送给主窗口
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, data)
    }
    // 广播到所有其他窗口（如悬浮窗、widget 等）
    for (const win of BrowserWindow.getAllWindows()) {
      // 跳过主窗口（已推送）和已销毁窗口
      if (win === this.mainWindow) continue
      if (win.isDestroyed()) continue
      try {
        win.webContents.send(channel, data)
      } catch (err) {
        console.warn(`[Updater] Failed to send event to window ${win.id}:`, err)
      }
    }
  }
}

/**
 * 创建全局单例 UpdateChecker
 * 在 main/index.ts 中调用 startUpdater(mainWindow) 启动
 */
let globalChecker: UpdateChecker | null = null

export function startUpdater(mainWindow: BrowserWindow | null): UpdateChecker {
  if (!globalChecker) {
    globalChecker = new UpdateChecker(mainWindow)
    globalChecker.start()
  } else {
    globalChecker.setMainWindow(mainWindow)
  }
  return globalChecker
}

export function stopUpdater(): void {
  if (globalChecker) {
    globalChecker.stop()
    globalChecker = null
  }
}

/** 获取全局 UpdateChecker 实例（A3.4 手动检查 IPC 调用） */
export function getUpdateChecker(): UpdateChecker | null {
  return globalChecker
}
