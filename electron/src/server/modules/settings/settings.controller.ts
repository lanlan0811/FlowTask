import { Controller, Get, Put, Body } from '@nestjs/common'
import { SettingsService } from './settings.service'

@Controller('api/settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  /**
   * 获取通知设置
   */
  @Get('notifications')
  getNotificationSettings() {
    return this.settingsService.getNotificationSettings()
  }

  /**
   * 更新通知设置
   * 替代 IPC: update-notification-settings
   */
  @Put('notifications')
  updateNotificationSettings(@Body() settings: Record<string, unknown>) {
    return this.settingsService.updateNotificationSettings(settings)
  }
}
