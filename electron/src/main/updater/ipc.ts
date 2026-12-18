/**
 * 手动检查 IPC 接口与事件通知（A3.4 实现）
 *
 * 功能：
 * 1. 注册 ipcMain.handle('update:check-for-updates') 接口
 * 2. 手动检查强制忽略 skippedVersions（用户主动检查应提示所有新版本）
 * 3. 返回结构化结果对象（hasUpdate/latestVersion/currentVersion/releaseNotes/...）
 * 4. 调用频率限制（间隔不少于 30 秒，防止用户频繁点击）
 * 5. IPC 调用超时处理（默认 30 秒）
 * 6. 错误信息友好转换
 *
 * 事件通知由 UpdateChecker.sendEvent() 推送（多窗口广播），
 * 渲染进程通过 preload 暴露的 onUpdateAvailable/onUpdateNotAvailable/onUpdateError 订阅
 */

import { ipcMain } from 'electron'
import { existsSync } from 'fs'
import { getUpdateChecker, CheckResult } from './checker'
import { LatestManifest, ManifestFetchError } from './manifest'
import {
  getDownloadManager,
  getInstallerPath,
  downloadWithRetry,
  cleanupOldDownloads,
  computeFileSha256
} from './downloader'
import { loadUpdateConfig, patchUpdateConfig } from './config'
import { isSafeInstallerVersion, validatePendingInstaller } from './installer'

/** IPC 通道名称 */
export const UPDATE_IPC_CHANNELS = {
  CHECK_FOR_UPDATES: 'update:check-for-updates',
  START_DOWNLOAD: 'update:start-download',
  CANCEL_DOWNLOAD: 'update:cancel-download',
  CLEANUP_DOWNLOAD: 'update:cleanup-download',
  GET_PENDING: 'update:get-pending'
} as const

/** 待安装更新信息（下载已通过 SHA-256 校验并持久化） */
export interface PendingUpdateInfo {
  version: string
  sha256: string
}

/** 获取待安装更新；记录非法或安装包缺失时清理记录并返回 null */
export function getPendingUpdateInfo(): PendingUpdateInfo | null {
  const record = loadUpdateConfig().pendingInstall
  if (!record) return null
  if (!isSafeInstallerVersion(record.version) || !/^[a-f0-9]{64}$/.test(record.sha256)) {
    patchUpdateConfig({ pendingInstall: null })
    return null
  }
  if (!existsSync(getInstallerPath(record.version))) {
    patchUpdateConfig({ pendingInstall: null })
    return null
  }
  return { version: record.version, sha256: record.sha256 }
}

/** 校验待安装记录与磁盘安装包（安装前调用，防止文件被替换） */
export function verifyPendingUpdateForInstall():
  | { success: true; filePath: string }
  | { success: false; error: string } {
  const record = loadUpdateConfig().pendingInstall
  if (!record) {
    return { success: false, error: '没有待安装的更新包' }
  }
  if (!isSafeInstallerVersion(record.version)) {
    return { success: false, error: '待安装版本号不合法' }
  }
  const filePath = getInstallerPath(record.version)
  const exists = existsSync(filePath)
  const result = validatePendingInstaller(
    record,
    exists,
    exists ? () => computeFileSha256(filePath) : null
  )
  if (!result.success) {
    return { success: false, error: result.error || '安装包校验失败' }
  }
  return { success: true, filePath }
}

/** 清除待安装记录 */
export function clearPendingUpdateInstall(): void {
  patchUpdateConfig({ pendingInstall: null })
}

/** 调用频率限制间隔（毫秒），间隔不少于 30 秒 */
const RATE_LIMIT_INTERVAL = 30 * 1000

/** IPC 调用超时时间（毫秒），默认 30 秒 */
const IPC_TIMEOUT = 30 * 1000

/** 上次手动检查时间戳，用于频率限制 */
let lastManualCheckTime = 0

/** 手动检查返回的结构化结果 */
export interface ManualCheckResult {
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

/** 错误返回结构 */
export interface ManualCheckError {
  /** 错误码 */
  error: string
  /** 用户可读的错误消息 */
  message: string
}

/**
 * 将 CheckResult 转换为结构化返回对象
 */
function buildManualCheckResult(result: CheckResult): ManualCheckResult | ManualCheckError {
  switch (result.kind) {
    case 'available':
    case 'incompatible': {
      // 兼容性不足时也是「有更新」，渲染进程可特殊处理
      const manifest: LatestManifest = result.manifest
      return {
        hasUpdate: true,
        latestVersion: manifest.version,
        currentVersion: result.currentVersion,
        releaseNotes: manifest.releaseNotes,
        isCritical: manifest.isCritical,
        url: manifest.url,
        sha256: manifest.sha256,
        minRequiredVersion: manifest.minRequiredVersion,
        releaseDate: manifest.releaseDate
      }
    }
    case 'not-available':
      return {
        hasUpdate: false,
        latestVersion: result.currentVersion,
        currentVersion: result.currentVersion,
        releaseNotes: '',
        isCritical: false,
        url: '',
        sha256: '',
        releaseDate: ''
      }
    case 'skipped':
      // 手动检查强制忽略 skippedVersions，正常不会走到此分支
      // 兜底处理：返回当前版本无更新
      return {
        hasUpdate: false,
        latestVersion: result.version,
        currentVersion: result.version,
        releaseNotes: '',
        isCritical: false,
        url: '',
        sha256: '',
        releaseDate: ''
      }
    case 'error': {
      const err = result.error
      const message =
        err instanceof ManifestFetchError ? err.toUserMessage() : err.message
      return {
        error: 'CHECK_FAILED',
        message
      }
    }
  }
}

/**
 * 带超时的手动检查
 * 若超过 IPC_TIMEOUT 未返回，则 reject Promise
 */
function checkWithTimeout(): Promise<CheckResult> {
  const checker = getUpdateChecker()
  if (!checker) {
    return Promise.resolve({
      kind: 'error',
      error: new Error('Updater is not initialized')
    })
  }
  return new Promise<CheckResult>((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve({
        kind: 'error',
        error: new Error('Manual check timed out')
      })
    }, IPC_TIMEOUT)

    checker
      .checkNow(true)
      .then((result) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      })
      .catch((err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({
          kind: 'error',
          error: err instanceof Error ? err : new Error(String(err))
        })
      })
  })
}

/**
 * 注册手动检查 IPC 接口
 * 必须在 app.ready 之后调用
 */
export function registerUpdaterIpc(): void {
  ipcMain.handle(UPDATE_IPC_CHANNELS.CHECK_FOR_UPDATES, async (): Promise<
    ManualCheckResult | ManualCheckError
  > => {
    const now = Date.now()

    // 频率限制：间隔不少于 30 秒
    if (now - lastManualCheckTime < RATE_LIMIT_INTERVAL) {
      const remaining = Math.ceil(
        (RATE_LIMIT_INTERVAL - (now - lastManualCheckTime)) / 1000
      )
      console.warn(
        `[Updater IPC] Rate limited, please wait ${remaining}s before next check`
      )
      return {
        error: 'RATE_LIMITED',
        message: `操作过于频繁，请 ${remaining} 秒后再试`
      }
    }

    lastManualCheckTime = now
    const result = await checkWithTimeout()
    return buildManualCheckResult(result)
  })

  ipcMain.handle(UPDATE_IPC_CHANNELS.START_DOWNLOAD, async (event, params: {
    url: string
    version: string
    expectedSha256: string
  }): Promise<{ success: boolean; error?: string }> => {
    if (!params || typeof params.url !== 'string' || !params.url.startsWith('https://')) {
      return { success: false, error: '下载地址必须为 HTTPS' }
    }
    if (!isSafeInstallerVersion(params.version)) {
      return { success: false, error: '版本号不合法' }
    }
    if (!/^[a-f0-9]{64}$/.test(params.expectedSha256 || '')) {
      return { success: false, error: '缺少合法的 SHA256 校验值' }
    }

    const savePath = getInstallerPath(params.version)
    const sender = event.sender

    // 新下载开始前清理旧安装包与待安装记录
    cleanupOldDownloads()
    patchUpdateConfig({ pendingInstall: null })

    const result = await downloadWithRetry({
      url: params.url,
      savePath,
      expectedSha256: params.expectedSha256,
      onProgress: (progress) => {
        if (!sender.isDestroyed()) {
          sender.send('download-progress', {
            bytesDownloaded: progress.bytesDownloaded,
            totalBytes: progress.totalBytes,
            percent: Math.round(progress.percent),
            speedBytesPerSecond: progress.speedBytesPerSecond,
            estimatedTimeRemaining: progress.estimatedTimeRemaining
          })
        }
      },
      maxRetries: 3,
      onRetry: (attempt, error) => {
        if (!sender.isDestroyed()) {
          sender.send('download-retry', { attempt, error })
        }
      }
    })

    if (result.success) {
      const verifiedSha256 = result.sha256 || params.expectedSha256
      if (verifiedSha256 !== params.expectedSha256) {
        const message = '下载文件校验失败：SHA256 与版本清单不一致'
        if (!sender.isDestroyed()) {
          sender.send('download-error', { error: message, version: params.version })
        }
        return { success: false, error: message }
      }
      patchUpdateConfig({
        pendingInstall: { version: params.version, sha256: verifiedSha256 }
      })
      if (!sender.isDestroyed()) {
        sender.send('download-complete', {
          filePath: result.filePath,
          sha256: verifiedSha256,
          version: params.version
        })
      }
      return { success: true }
    }

    if (!sender.isDestroyed()) {
      sender.send('download-error', { error: result.error, version: params.version })
    }
    return { success: false, error: result.error }
  })

  ipcMain.handle(UPDATE_IPC_CHANNELS.CANCEL_DOWNLOAD, () => {
    const manager = getDownloadManager()
    manager.cancel()
    patchUpdateConfig({ pendingInstall: null })
    return { success: true }
  })

  ipcMain.handle(UPDATE_IPC_CHANNELS.CLEANUP_DOWNLOAD, () => {
    cleanupOldDownloads()
    patchUpdateConfig({ pendingInstall: null })
    return { success: true }
  })

  ipcMain.handle(UPDATE_IPC_CHANNELS.GET_PENDING, (): PendingUpdateInfo | null => {
    return getPendingUpdateInfo()
  })

  console.log('[Updater IPC] Manual check IPC handler registered')
  console.log('[Updater IPC] Download IPC handlers registered')
}

/**
 * 注销手动检查 IPC 接口（应用退出前调用，可选）
 */
export function unregisterUpdaterIpc(): void {
  ipcMain.removeHandler(UPDATE_IPC_CHANNELS.CHECK_FOR_UPDATES)
  ipcMain.removeHandler(UPDATE_IPC_CHANNELS.START_DOWNLOAD)
  ipcMain.removeHandler(UPDATE_IPC_CHANNELS.CANCEL_DOWNLOAD)
  ipcMain.removeHandler(UPDATE_IPC_CHANNELS.CLEANUP_DOWNLOAD)
  ipcMain.removeHandler(UPDATE_IPC_CHANNELS.GET_PENDING)
}
