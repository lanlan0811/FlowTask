import path from 'node:path'
import type {
  AppPreferences,
  BackupResult,
  SettingsView,
  UpdatePreferencesInput,
  WallpaperSelection,
  WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import type { ConfigStore } from '../config-store'
import { createBackup, listBackups } from '../db/connection'
import { FlowTaskError } from '../errors'
import type { LogsService } from './logs'

export interface SettingsViewOverrides {
  actualPort?: number | null
  serverRunning?: boolean
}

export class SettingsService {
  constructor(
    private readonly ctx: CoreContext,
    private readonly configStore: ConfigStore,
    private readonly logs: LogsService,
    private readonly appVersion: string
  ) {}

  view(overrides: SettingsViewOverrides = {}): SettingsView {
    const config = this.configStore.get()
    const runtime = this.configStore.readServerRuntime()
    return {
      apiToken: config.apiToken,
      configuredPort: config.port,
      actualPort: overrides.actualPort !== undefined ? overrides.actualPort : (runtime?.port ?? null),
      serverRunning:
        overrides.serverRunning !== undefined ? overrides.serverRunning : runtime !== null,
      dataDir: this.ctx.dataDir,
      dbPath: path.join(this.ctx.dataDir, 'flowtask-v2.db'),
      preferences: config.preferences,
      version: this.appVersion,
      backups: listBackups(this.ctx.backupsDir)
    }
  }

  updatePreferences(input: UpdatePreferencesInput, wc: WriteContext): SettingsView {
    const current = this.configStore.get()
    const patch: Partial<AppPreferences> = {}
    if (input.theme !== undefined) patch.theme = input.theme
    if (input.notificationsEnabled !== undefined) {
      patch.notificationsEnabled = input.notificationsEnabled
    }
    if (input.closeToTray !== undefined) patch.closeToTray = input.closeToTray
    if (input.autoCheckUpdates !== undefined) patch.autoCheckUpdates = input.autoCheckUpdates
    if (input.updateSource !== undefined) patch.updateSource = input.updateSource
    if (input.fcvmAutoTriggerOnMcp !== undefined) {
      patch.fcvmAutoTriggerOnMcp = input.fcvmAutoTriggerOnMcp
    }
    if (input.colorPalette !== undefined) patch.colorPalette = input.colorPalette
    if (input.glassEnabled !== undefined) patch.glassEnabled = input.glassEnabled
    if (input.glassBlurPx !== undefined) patch.glassBlurPx = input.glassBlurPx
    if (input.wallpaper !== undefined) patch.wallpaper = input.wallpaper
    if (input.wallpaperFit !== undefined) patch.wallpaperFit = input.wallpaperFit
    if (input.wallpaperRotation !== undefined) {
      const times = [...input.wallpaperRotation.dailyTimes].sort()
      patch.wallpaperRotation = { ...input.wallpaperRotation, dailyTimes: times }
    }
    if (input.memoryAutoOptimize !== undefined) {
      patch.memoryAutoOptimize = input.memoryAutoOptimize
    }
    if (Object.keys(patch).length === 0) {
      throw new FlowTaskError('VALIDATION_FAILED', '至少需要修改一个偏好')
    }
    const before = { ...current.preferences }
    const updated = this.configStore.updatePreferences(patch)
    this.logs.writeSettingsAudit(
      'settings.preferences',
      '更新界面偏好',
      before,
      { ...updated.preferences },
      wc
    )
    this.ctx.emitEvent('settings.changed', 'settings.preferences', wc.source, 'config')
    return this.view()
  }

  /**
   * 定时轮换只改当前选择，不产生每次切换一条的审计噪声；轮换配置本身仍走
   * updatePreferences 并正常审计。调用方只有在与当前配置比较确认有效时才写。
   */
  applyWallpaperRotation(
    selection: WallpaperSelection,
    expectedRevision: number
  ): AppPreferences | null {
    const updated = this.configStore.updatePreferencesIfRevision(
      { wallpaper: selection },
      expectedRevision
    )
    if (!updated) return null
    this.ctx.emitEvent('settings.changed', 'settings.wallpaper.rotation', 'ui', 'config')
    return updated.preferences
  }

  rotateToken(wc: WriteContext): SettingsView {
    this.configStore.rotateToken()
    this.logs.writeSettingsAudit(
      'settings.token.rotate',
      '轮换本地 API 令牌（旧令牌立即失效）',
      null,
      null,
      wc
    )
    this.ctx.emitEvent('settings.changed', 'settings.token.rotate', wc.source, 'config')
    return this.view()
  }

  setPort(port: number, wc: WriteContext): SettingsView {
    const current = this.configStore.get()
    if (current.port === port) return this.view()
    this.configStore.setPort(port)
    this.logs.writeSettingsAudit(
      'settings.port',
      `修改本地服务端口 ${current.port} → ${port}`,
      { port: current.port },
      { port },
      wc
    )
    this.ctx.emitEvent('settings.changed', 'settings.port', wc.source, 'config')
    return this.view()
  }

  backupNow(wc: WriteContext): BackupResult {
    const result = createBackup(this.ctx.sqlite, this.ctx.backupsDir, { now: this.ctx.nowDate() })
    this.logs.writeSettingsAudit(
      'settings.backup',
      '立即备份数据库',
      null,
      result,
      wc
    )
    this.ctx.emitEvent('settings.changed', 'settings.backup', wc.source, 'config')
    return result
  }
}
