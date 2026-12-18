import { Controller, Get, Post, Delete, Body, Param, Query } from '@nestjs/common'
import { RequestLogService, CreateRequestLogDto } from './request-log.service'
import { RequestLog } from '../../entities/request-log.entity'

@Controller('api/request-logs')
export class RequestLogController {
  constructor(private readonly service: RequestLogService) {}

  @Get()
  async getLogs(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ): Promise<{ data: RequestLog[]; total: number }> {
    const [data, total] = await this.service.findAll(
      limit ? parseInt(limit, 10) : 200,
      offset ? parseInt(offset, 10) : 0
    )
    return { data, total }
  }

  @Get(':id')
  async getLog(@Param('id') id: string): Promise<RequestLog | null> {
    return this.service.findOne(id)
  }

  @Post()
  async createLog(@Body() dto: CreateRequestLogDto): Promise<RequestLog> {
    return this.service.create(dto)
  }

  @Post(':id')
  async updateLog(
    @Param('id') id: string,
    @Body() dto: Partial<CreateRequestLogDto>
  ): Promise<{ success: boolean }> {
    await this.service.update(id, dto)
    return { success: true }
  }

  @Delete()
  async clearAll(): Promise<{ success: boolean }> {
    await this.service.clearAll()
    return { success: true }
  }
}
