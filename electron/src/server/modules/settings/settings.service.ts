import { Injectable, Logger } from '@nestjs/common'
import { getDataDir } from '../../paths'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'

const CONFIG_FILE_NAME = 'notification-settings.json'

/**
 * 通知设置
 * - taskCreate: 创建任务消息通知开关
 * - taskUpdate: 修改任务消息通知开关
 * - taskVerify: 验证任务消息通知开关
 * - system: 系统通知开关
 * - silentEnabled: 静默时段开关（关闭时禁止设置静默时间，不触发静默逻辑）
 * - silentStart / silentEnd: 静默时段（HH:MM），该时段内不触发系统通知
 */
export interface NotificationSettings {
  taskCreate: boolean
  taskUpdate: boolean
  taskVerify: boolean
  system: boolean
  silentEnabled: boolean
  silentStart: string
  silentEnd: string
}

const DEFAULT_SETTINGS: NotificationSettings = {
  taskCreate: true,
  taskUpdate: true,
  taskVerify: true,
  system: true,
  silentEnabled: true,
  silentStart: '22:00',
  silentEnd: '08:00'
}

/**
 * 通知设置服务
 *
 * 持久化到数据目录下的 JSON 文件，重启后不丢失。
 * 通过 /api/settings/notifications 接口对外提供读写能力。
 */
@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name)
  private cachedSettings: NotificationSettings | null = null

  private getConfigPath(): string {
    return join(getDataDir(), CONFIG_FILE_NAME)
  }

  /**
   * 获取通知设置（合并默认值，忽略历史遗留字段）
   */
  getNotificationSettings(): NotificationSettings {
    if (this.cachedSettings) return this.cachedSettings

    try {
      const configPath = this.getConfigPath()
      if (existsSync(configPath)) {
        const content = readFileSync(configPath, 'utf-8')
        const data = JSON.parse(content)
        // 仅提取已知字段，历史遗留字段（如 dueReminder/reminderAdvance/statusChange/progressReport）自然丢弃
        const settings: NotificationSettings = {
          taskCreate: typeof data.taskCreate === 'boolean' ? data.taskCreate : DEFAULT_SETTINGS.taskCreate,
          taskUpdate: typeof data.taskUpdate === 'boolean' ? data.taskUpdate : DEFAULT_SETTINGS.taskUpdate,
          taskVerify: typeof data.taskVerify === 'boolean' ? data.taskVerify : DEFAULT_SETTINGS.taskVerify,
          system: typeof data.system === 'boolean' ? data.system : DEFAULT_SETTINGS.system,
          silentEnabled: typeof data.silentEnabled === 'boolean' ? data.silentEnabled : DEFAULT_SETTINGS.silentEnabled,
          silentStart: typeof data.silentStart === 'string' ? data.silentStart : DEFAULT_SETTINGS.silentStart,
          silentEnd: typeof data.silentEnd === 'string' ? data.silentEnd : DEFAULT_SETTINGS.silentEnd
        }
        this.cachedSettings = settings
        return settings
      }
    } catch (err) {
      this.logger.warn(`读取通知设置失败: ${err}`)
    }

    const fallback: NotificationSettings = { ...DEFAULT_SETTINGS }
    this.cachedSettings = fallback
    return fallback
  }

  /**
   * 更新通知设置（增量合并后持久化）
   */
  updateNotificationSettings(settings: Partial<NotificationSettings>): NotificationSettings {
    const current = this.getNotificationSettings()
    const updated: NotificationSettings = { ...current, ...settings }
    this.cachedSettings = updated

    try {
      const configDir = getDataDir()
      if (!existsSync(configDir)) {
        mkdirSync(configDir, { recursive: true })
      }
      writeFileSync(this.getConfigPath(), JSON.stringify(updated, null, 2), 'utf-8')
    } catch (err) {
      this.logger.error(`保存通知设置失败: ${err}`)
    }

    return updated
  }
}
