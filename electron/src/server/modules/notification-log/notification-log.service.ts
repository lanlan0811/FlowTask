import { Injectable } from '@nestjs/common'
import { Repository } from 'typeorm'
import { NotificationLog } from '../../entities/notification-log.entity'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

export interface CreateNotificationLogDto {
  type: string
  title: string
  message: string
  source: string
  timestamp?: number
  read?: boolean
  taskId?: string | null
}

@Injectable()
export class NotificationLogService {
  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get logRepository(): Repository<NotificationLog> {
    return this.dsm.getRepository(NotificationLog)
  }

  async create(dto: CreateNotificationLogDto): Promise<NotificationLog> {
    const log = new NotificationLog()
    log.type = dto.type
    log.title = dto.title
    log.message = dto.message
    log.source = dto.source
    log.timestamp = dto.timestamp ?? Date.now()
    log.read = dto.read ?? false
    log.taskId = dto.taskId ?? null
    return this.logRepository.save(log)
  }

  async findAll(limit = 200, offset = 0): Promise<[NotificationLog[], number]> {
    return this.logRepository.findAndCount({
      order: { timestamp: 'DESC' },
      take: limit,
      skip: offset
    })
  }

  async findOne(id: string): Promise<NotificationLog | null> {
    return this.logRepository.findOne({ where: { id } })
  }

  async markAsRead(id: string): Promise<void> {
    await this.logRepository.update(id, { read: true })
  }

  async markAllAsRead(): Promise<void> {
    await this.logRepository.createQueryBuilder()
      .update(NotificationLog)
      .set({ read: true })
      .execute()
  }

  async remove(id: string): Promise<void> {
    await this.logRepository.delete(id)
  }

  async clearAll(): Promise<void> {
    await this.logRepository.clear()
  }
}
