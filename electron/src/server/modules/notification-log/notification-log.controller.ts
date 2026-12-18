import { Controller, Get, Post, Delete, Body, Param, Query } from '@nestjs/common'
import { NotificationLogService } from './notification-log.service'
import { CreateNotificationLogDto } from './notification-log.dto'
import { NotificationLog } from '../../entities/notification-log.entity'

@Controller('api/notification-logs')
export class NotificationLogController {
  constructor(private readonly service: NotificationLogService) {}

  @Get()
  async getLogs(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ): Promise<{ data: NotificationLog[]; total: number }> {
    const [data, total] = await this.service.findAll(
      limit ? parseInt(limit, 10) : 200,
      offset ? parseInt(offset, 10) : 0
    )
    return { data, total }
  }

  @Get(':id')
  async getLog(@Param('id') id: string): Promise<NotificationLog | null> {
    return this.service.findOne(id)
  }

  @Post()
  async createLog(@Body() dto: CreateNotificationLogDto): Promise<NotificationLog> {
    return this.service.create(dto)
  }

  @Post(':id/read')
  async markAsRead(@Param('id') id: string): Promise<{ success: boolean }> {
    await this.service.markAsRead(id)
    return { success: true }
  }

  @Post('read-all')
  async markAllAsRead(): Promise<{ success: boolean }> {
    await this.service.markAllAsRead()
    return { success: true }
  }

  @Delete(':id')
  async removeLog(@Param('id') id: string): Promise<{ success: boolean }> {
    await this.service.remove(id)
    return { success: true }
  }

  @Delete()
  async clearAll(): Promise<{ success: boolean }> {
    await this.service.clearAll()
    return { success: true }
  }
}
