import { Controller, Get, Post, Delete, Body, Param, Query } from '@nestjs/common'
import { AIOperationLogService } from './ai-log.service'
import { AIOperationLog } from '../../entities/ai-operation-log.entity'
import { AISnapshot } from '../../entities/ai-snapshot.entity'

interface CreateLogDto {
  operationType: string
  targetType: string
  targetId: string
  beforeData?: string | null
  afterData?: string | null
  description?: string | null
}

@Controller('api/ai-logs')
export class AILogController {
  constructor(private readonly logService: AIOperationLogService) {}

  // 查询日志列表（支持按时间/方法/路径/任务ID筛选）
  @Get()
  async getLogs(
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('method') method?: string,
    @Query('path') path?: string,
    @Query('taskId') taskId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ): Promise<{ data: AIOperationLog[]; total: number }> {
    const [data, total] = await this.logService.findAll({
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      method: method || undefined,
      path: path || undefined,
      taskId: taskId || undefined,
      limit: limit ? parseInt(limit, 10) : 50,
      offset: offset ? parseInt(offset, 10) : 0
    })
    return { data, total }
  }

  @Get(':id')
  async getLog(@Param('id') id: string): Promise<AIOperationLog | null> {
    return this.logService.findOne(id)
  }

  @Post()
  async createLog(@Body() dto: CreateLogDto): Promise<AIOperationLog> {
    const log = await this.logService.log({
      operationType: dto.operationType,
      targetType: dto.targetType,
      targetId: dto.targetId,
      beforeData: dto.beforeData ?? null,
      afterData: dto.afterData ?? null,
      description: dto.description ?? null
    })
    // 如果有 beforeData，自动保存快照
    if (dto.beforeData && dto.targetId) {
      await this.logService.saveSnapshot(log.id, dto.targetId)
    }
    return log
  }

  @Post(':id/rollback')
  async rollback(@Param('id') id: string): Promise<AIOperationLog> {
    return this.logService.rollback(id)
  }

  @Post(':id/undo')
  async undo(@Param('id') id: string): Promise<AIOperationLog> {
    return this.logService.undo(id)
  }

  @Delete()
  async clearAll(): Promise<{ success: boolean }> {
    await this.logService.clearAll()
    return { success: true }
  }
}

// 快照查询控制器
@Controller('api/ai-snapshots')
export class AISnapshotController {
  constructor(private readonly logService: AIOperationLogService) {}

  // 查询快照列表（不含 snapshotData 字段，避免数据量过大）
  @Get()
  async getSnapshots(
    @Query('taskId') taskId?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ): Promise<{ data: Partial<AISnapshot>[]; total: number }> {
    const [data, total] = await this.logService.findSnapshots({
      taskId: taskId || undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      limit: limit ? parseInt(limit, 10) : 50,
      offset: offset ? parseInt(offset, 10) : 0
    })
    return { data, total }
  }

  // 查询快照详情（含完整 snapshotData）
  @Get(':id')
  async getSnapshot(@Param('id') id: string): Promise<AISnapshot | null> {
    return this.logService.findOneSnapshot(id)
  }

  // 回滚到指定快照
  @Post(':id/rollback')
  async rollback(@Param('id') id: string): Promise<AIOperationLog> {
    return this.logService.rollbackSnapshot(id)
  }
}
