import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import type {
  UpdaterDownload,
  UpdaterState,
  UpdateSourcePreference
} from '@flowtask/contracts'
import {
  UpdaterCoreError,
  checkForUpdate,
  downloadUpdate,
  installerFileName,
  pruneUpdateDirectory,
  verifyInstallerFile,
  type DownloadedInstaller,
  type UpdateCheckResult,
  type UpdatePlan,
  type UpdaterFetch,
  type UpdateSources
} from './updater-core'
import {
  cleanupHandoffDirectory,
  createInstallerHandoff,
  describeInstallerExitCode,
  isReadyFilePresent,
  removeReadyFile,
  resolveInstallerHandoffDir,
  type InstallerHandoff
} from './installer-state'

const DEFAULT_STARTUP_DELAY_MS = 8_000
const DEFAULT_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
const PROGRESS_EMIT_INTERVAL_MS = 120

export interface UpdaterManagerOptions {
  currentVersion: string
  getPreferences: () => {
    autoCheckUpdates: boolean
    updateSource: UpdateSourcePreference
  }
  fetchImpl: UpdaterFetch
  updatesDir: string
  sources?: UpdateSources
  isPackaged: boolean
  onStateChange: (state: UpdaterState) => void
  /**
   * Starts the downloaded installer. Returning an exit promise lets the app
   * observe an installer that aborts before signalling readiness (for example
   * a cancelled UAC prompt). A legacy `void` return keeps the pre-handshake
   * behaviour; packaged builds always return a launch handle.
   */
  spawnInstaller: (
    installerPath: string,
    handoff: InstallerHandoff
  ) => InstallerLaunch | void
  quitApp: () => void
  handoffDir?: string
  appProcessId?: number
  handoffPollIntervalMs?: number
  now?: () => Date
  startupDelayMs?: number
  checkIntervalMs?: number
  probeTimeoutMs?: number
}

export interface InstallerLaunch {
  exit?: Promise<number | null>
}

export class UpdaterManager {
  private state: UpdaterState
  private plan: UpdatePlan | null = null
  private downloaded: DownloadedInstaller | null = null
  private checking: Promise<UpdaterState> | null = null
  private downloading = false
  private started = false
  private scheduled = false
  private startupTimer: NodeJS.Timeout | null = null
  private intervalTimer: NodeJS.Timeout | null = null
  private lastProgressEmitAt = 0

  constructor(private readonly options: UpdaterManagerOptions) {
    const preferences = options.getPreferences()
    this.state = {
      phase: 'idle',
      currentVersion: options.currentVersion,
      preference: preferences.updateSource,
      autoCheck: preferences.autoCheckUpdates,
      checkedAt: null,
      probes: [],
      update: null,
      download: null,
      error: null
    }
  }

  start(): void {
    if (this.started) return
    this.started = true
    void pruneUpdateDirectory(this.options.updatesDir)
    cleanupHandoffDirectory(this.handoffDirectory())
    this.syncPreferenceFields()
    this.syncSchedule()
  }

  stop(): void {
    this.started = false
    this.clearTimers()
    this.scheduled = false
  }

  refreshPreferences(): void {
    const previousPreference = this.state.preference
    this.syncPreferenceFields()
    if (previousPreference !== this.state.preference) {
      if (
        this.state.phase === 'available' ||
        this.state.phase === 'up-to-date' ||
        this.state.phase === 'error'
      ) {
        this.plan = null
        this.downloaded = null
        this.state = {
          ...this.state,
          phase: 'idle',
          probes: [],
          update: null,
          download: null,
          error: null
        }
      }
    }
    this.syncSchedule()
    this.emit()
  }

  getState(): UpdaterState {
    return { ...this.state }
  }

  async check(trigger: 'manual' | 'auto' = 'manual'): Promise<UpdaterState> {
    if (this.checking) return this.checking
    if (trigger === 'auto' && !this.options.getPreferences().autoCheckUpdates) {
      return this.getState()
    }
    if (
      this.state.phase === 'downloading' ||
      this.state.phase === 'downloaded' ||
      this.state.phase === 'installing'
    ) {
      return this.getState()
    }
    this.checking = this.runCheck().finally(() => {
      this.checking = null
    })
    return this.checking
  }

  async download(): Promise<UpdaterState> {
    if (this.downloading) return this.getState()
    if (this.state.phase === 'downloaded') return this.getState()
    if (this.state.phase === 'downloading') return this.getState()
    const plan = this.plan
    if (!plan || !this.state.update) {
      throw new UpdaterCoreError('STATE_CONFLICT', '当前没有可下载的更新')
    }
    if (this.state.phase !== 'available' && this.state.phase !== 'error') {
      throw new UpdaterCoreError('STATE_CONFLICT', '当前状态不允许下载更新')
    }
    this.downloading = true
    this.downloaded = null
    const primary = plan.candidates[0]!
    this.state = {
      ...this.state,
      phase: 'downloading',
      error: null,
      download: {
        source: primary.source,
        receivedBytes: 0,
        totalBytes: primary.installerSize,
        percent: 0
      }
    }
    this.emit()
    try {
      const result = await downloadUpdate(plan, {
        directory: this.options.updatesDir,
        fetchImpl: this.options.fetchImpl,
        onProgress: (progress) => this.handleProgress(progress.source, progress.receivedBytes, progress.totalBytes, plan)
      })
      this.downloaded = result
      const update = this.state.update
        ? {
            ...this.state.update,
            source: result.source,
            sizeBytes: result.sizeBytes
          }
        : null
      this.state = {
        ...this.state,
        phase: 'downloaded',
        update,
        error: null,
        download: {
          source: result.source,
          receivedBytes: result.sizeBytes,
          totalBytes: result.sizeBytes,
          percent: 100
        }
      }
      this.emit()
    } catch (error) {
      this.downloaded = null
      this.state = {
        ...this.state,
        phase: 'error',
        download: null,
        error: {
          code: error instanceof UpdaterCoreError ? error.code : 'DOWNLOAD_FAILED',
          message: error instanceof UpdaterCoreError ? error.message : '下载更新失败'
        }
      }
      this.emit()
    } finally {
      this.downloading = false
    }
    return this.getState()
  }

  async install(): Promise<UpdaterState> {
    if (this.state.phase !== 'downloaded' || !this.downloaded || !this.plan) {
      throw new UpdaterCoreError('STATE_CONFLICT', '当前没有已下载并校验完成的更新')
    }
    const fileName = installerFileName(this.plan.version)
    if (this.downloaded.fileName !== fileName) {
      throw new UpdaterCoreError('STATE_CONFLICT', '更新安装包状态异常')
    }
    const verified = await verifyInstallerFile(
      this.options.updatesDir,
      fileName,
      this.plan.sha256
    )
    if (!verified) {
      await pruneUpdateDirectory(this.options.updatesDir)
      this.downloaded = null
      this.state = {
        ...this.state,
        phase: 'error',
        download: null,
        error: {
          code: 'CHECKSUM_MISMATCH',
          message: '安装包校验失败，已删除文件，请重新下载'
        }
      }
      this.emit()
      throw new UpdaterCoreError('CHECKSUM_MISMATCH', '安装包校验失败，已删除文件，请重新下载')
    }
    const installerPath = path.join(this.options.updatesDir, fileName)
    const handoffDir = this.handoffDirectory()
    let handoff: InstallerHandoff
    try {
      fs.mkdirSync(handoffDir, { recursive: true })
      cleanupHandoffDirectory(handoffDir)
      handoff = createInstallerHandoff({
        expectedVersion: this.plan.version,
        appProcessId: this.options.appProcessId ?? process.pid,
        handoffDir
      })
    } catch {
      this.state = {
        ...this.state,
        phase: 'downloaded',
        error: { code: 'INSTALL_FAILED', message: '无法准备更新交接信息，请重试或重新下载' }
      }
      this.emit()
      throw new UpdaterCoreError('INSTALL_FAILED', '无法准备更新交接信息，请重试或重新下载')
    }
    let launch: InstallerLaunch | void
    try {
      launch = this.options.spawnInstaller(installerPath, handoff)
    } catch {
      this.state = {
        ...this.state,
        phase: 'downloaded',
        error: { code: 'INSTALL_FAILED', message: '无法启动安装向导' }
      }
      this.emit()
      throw new UpdaterCoreError('INSTALL_FAILED', '无法启动安装向导')
    }
    this.state = { ...this.state, phase: 'installing', error: null }
    this.emit()

    // Wait until the installer confirms it validated the existing install and
    // completed any elevation. Only then is it safe for the app to quit; a
    // cancelled UAC prompt or a failed pre-check leaves the app running.
    if (!launch) {
      this.handoffToInstaller()
      return this.getState()
    }
    const outcome = await this.waitForInstallerHandoff(handoff, launch)
    removeReadyFile(handoff.readyFilePath)
    if (outcome.ready) {
      this.handoffToInstaller()
      return this.getState()
    }
    this.state = {
      ...this.state,
      phase: 'downloaded',
      error: {
        code: 'INSTALL_ABORTED',
        message: describeInstallerExitCode(outcome.exitCode)
      }
    }
    this.emit()
    return this.getState()
  }

  private handoffDirectory(): string {
    return (
      this.options.handoffDir ??
      resolveInstallerHandoffDir(process.env.LOCALAPPDATA, os.tmpdir())
    )
  }

  private handoffToInstaller(): void {
    setImmediate(() => {
      try {
        this.options.quitApp()
      } catch {
        // 退出失败不影响安装向导
      }
    })
  }

  private waitForInstallerHandoff(
    handoff: InstallerHandoff,
    launch: InstallerLaunch
  ): Promise<{ ready: boolean; exitCode: number | null }> {
    const interval = Math.max(10, this.options.handoffPollIntervalMs ?? 100)
    return new Promise((resolve) => {
      let settled = false
      let exitObserved = false
      let exitCode: number | null = null
      let timer: NodeJS.Timeout | null = null
      const finish = (value: { ready: boolean; exitCode: number | null }): void => {
        if (settled) return
        settled = true
        if (timer) clearInterval(timer)
        timer = null
        resolve(value)
      }
      const check = (): void => {
        if (settled) return
        if (isReadyFilePresent(handoff.readyFilePath)) {
          finish({ ready: true, exitCode: null })
          return
        }
        if (exitObserved) finish({ ready: false, exitCode })
      }
      timer = setInterval(check, interval)
      const exitPromise = launch.exit
      if (exitPromise) {
        void exitPromise.then(
          (code) => {
            exitObserved = true
            exitCode = code
            check()
          },
          () => {
            exitObserved = true
            exitCode = null
            check()
          }
        )
      }
      check()
    })
  }

  private async runCheck(): Promise<UpdaterState> {
    this.syncPreferenceFields()
    this.plan = null
    this.downloaded = null
    this.state = {
      ...this.state,
      phase: 'checking',
      probes: [],
      update: null,
      download: null,
      error: null
    }
    this.emit()
    let result: UpdateCheckResult
    try {
      result = await checkForUpdate({
        currentVersion: this.options.currentVersion,
        preference: this.options.getPreferences().updateSource,
        fetchImpl: this.options.fetchImpl,
        sources: this.options.sources,
        timeoutMs: this.options.probeTimeoutMs
      })
    } catch {
      result = {
        probes: [],
        plan: null,
        error: { code: 'CHECK_FAILED', message: '检查更新失败，请稍后重试' }
      }
    }
    const checkedAt = (this.options.now ?? (() => new Date()))().toISOString()
    if (result.error) {
      this.plan = null
      this.state = {
        ...this.state,
        phase: 'error',
        checkedAt,
        probes: result.probes,
        update: null,
        download: null,
        error: result.error
      }
    } else if (result.plan) {
      this.plan = result.plan
      this.state = {
        ...this.state,
        phase: 'available',
        checkedAt,
        probes: result.probes,
        update: result.plan.release,
        download: null,
        error: null
      }
    } else {
      this.plan = null
      this.state = {
        ...this.state,
        phase: 'up-to-date',
        checkedAt,
        probes: result.probes,
        update: null,
        download: null,
        error: null
      }
    }
    this.emit()
    return this.getState()
  }

  private handleProgress(
    source: UpdatePlan['candidates'][number]['source'],
    receivedBytes: number,
    totalBytes: number | null,
    plan: UpdatePlan
  ): void {
    const candidate = plan.candidates.find((item) => item.source === source)
    const total = totalBytes ?? candidate?.installerSize ?? null
    const percent =
      total !== null && total > 0
        ? Math.min(100, Math.floor((receivedBytes / total) * 100))
        : null
    const download: UpdaterDownload = { source, receivedBytes, totalBytes: total, percent }
    this.state = { ...this.state, download }
    const now = Date.now()
    if (now - this.lastProgressEmitAt >= PROGRESS_EMIT_INTERVAL_MS || percent === 100) {
      this.lastProgressEmitAt = now
      this.emit()
    }
  }

  private syncPreferenceFields(): void {
    const preferences = this.options.getPreferences()
    this.state = {
      ...this.state,
      currentVersion: this.options.currentVersion,
      preference: preferences.updateSource,
      autoCheck: preferences.autoCheckUpdates
    }
  }

  private syncSchedule(): void {
    const enabled = this.started && this.options.isPackaged && this.options.getPreferences().autoCheckUpdates
    if (enabled && !this.scheduled) {
      this.scheduled = true
      this.startupTimer = setTimeout(() => {
        void this.check('auto')
      }, this.options.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS)
      this.intervalTimer = setInterval(() => {
        void this.check('auto')
      }, this.options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS)
    } else if (!enabled && this.scheduled) {
      this.scheduled = false
      this.clearTimers()
    }
  }

  private clearTimers(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer)
      this.intervalTimer = null
    }
  }

  private emit(): void {
    try {
      this.options.onStateChange(this.getState())
    } catch {
      // 渲染层通知失败不影响更新流程
    }
  }
}
