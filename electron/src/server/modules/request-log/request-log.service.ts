import { Injectable } from '@nestjs/common'
import { Repository } from 'typeorm'
import { RequestLog } from '../../entities/request-log.entity'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

export interface CreateRequestLogDto {
  url: string
  method: string
  category?: string | null
  requestBody?: string | null
  status: string
  statusCode?: number | null
  response?: string | null
  duration?: number | null
  toolCalls?: string | null
  error?: string | null
  timestamp: number
}

@Injectable()
export class RequestLogService {
  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get logRepository(): Repository<RequestLog> {
    return this.dsm.getRepository(RequestLog)
  }

  async create(dto: CreateRequestLogDto): Promise<RequestLog> {
    const log = new RequestLog()
    log.timestamp = dto.timestamp
    log.url = dto.url
    log.method = dto.method
    log.category = dto.category ?? null
    log.requestBody = dto.requestBody ?? null
    log.status = dto.status
    log.statusCode = dto.statusCode ?? null
    log.response = dto.response ?? null
    log.duration = dto.duration ?? null
    log.toolCalls = dto.toolCalls ?? null
    log.error = dto.error ?? null
    return this.logRepository.save(log)
  }

  async update(id: string, dto: Partial<CreateRequestLogDto>): Promise<void> {
    const updateData: Partial<RequestLog> = {}
    if (dto.status !== undefined) updateData.status = dto.status
    if (dto.statusCode !== undefined) updateData.statusCode = dto.statusCode
    if (dto.response !== undefined) updateData.response = dto.response
    if (dto.duration !== undefined) updateData.duration = dto.duration
    if (dto.toolCalls !== undefined) updateData.toolCalls = dto.toolCalls
    if (dto.error !== undefined) updateData.error = dto.error
    if (dto.category !== undefined) updateData.category = dto.category
    await this.logRepository.update(id, updateData)
  }

  async findAll(limit = 200, offset = 0): Promise<[RequestLog[], number]> {
    return this.logRepository.findAndCount({
      order: { timestamp: 'DESC' },
      take: limit,
      skip: offset
    })
  }

  async findOne(id: string): Promise<RequestLog | null> {
    return this.logRepository.findOne({ where: { id } })
  }

  async clearAll(): Promise<void> {
    await this.logRepository.createQueryBuilder().delete().execute()
  }
}
