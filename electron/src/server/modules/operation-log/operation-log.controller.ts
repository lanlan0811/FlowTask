import { Controller, Get, Post, Body, Param, Query, Headers } from '@nestjs/common'
import { OperationLogService, HealthCheckResult } from './operation-log.service'
import { OperationLog } from '../../entities/operation-log.entity'
import { Task } from '../../entities/task.entity'
import { RollbackDto } from './operation-log.dto'

/**
 * 操作日志控制器
 *
 * 提供操作日志的查询与历史回滚接口：
 * - GET    /api/operation-logs          分页查询日志（支持 taskId/source/operationType/时间范围筛选）
 * - GET    /api/operation-logs/health   健康检查（表存在性 + 最近写入能力）
 * - GET    /api/operation-logs/:id      获取单条日志详情
 * - POST   /api/operation-logs/:id/rollback  回滚任务至指定历史版本
 * - GET    /api/tasks/:id/history       获取任务变更历史列表
 */
@Controller('api')
export class OperationLogController {
  constructor(private readonly operationLogService: OperationLogService) {}

  // ===== 操作日志查询接口 =====

  /**
   * 健康检查：验证 operation_logs 表存在性 + 最近写入能力
   * 前端可定时探测此端点，写入异常时展示告警
   */
  @Get('operation-logs/health')
  async healthCheck(): Promise<HealthCheckResult> {
    return this.operationLogService.healthCheck()
  }

  /**
   * 分页查询操作日志
   * 支持参数：taskId、source、operationType、startTime、endTime、page、pageSize
   */
  @Get('operation-logs')
  async getLogs(
    @Query('taskId') taskId?: string,
    @Query('source') source?: string,
    @Query('operationType') operationType?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string
  ): Promise<{ items: OperationLog[]; total: number; page: number; pageSize: number }> {
    return this.operationLogService.findAll({
      taskId: taskId || undefined,
      source: source || undefined,
      operationType: operationType || undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined
    })
  }

  /**
   * 获取单条日志详情
   */
  @Get('operation-logs/:id')
  async getLog(@Param('id') id: string): Promise<OperationLog> {
    return this.operationLogService.findOne(id)
  }

  /**
   * 回滚任务至指定历史版本
   * 核心字段（title/parentId/acceptanceCriteria/executionOrder）变更需通过 requireConfirm=true 二次确认
   * 回滚前自动创建当前状态快照，可再回滚回去
   */
  @Post('operation-logs/:id/rollback')
  async rollback(
    @Param('id') id: string,
    @Body() body: RollbackDto = {},
    @Headers('x-operator') operator?: string
  ): Promise<Task> {
    return this.operationLogService.rollback(id, {
      requireConfirm: body.requireConfirm,
      operator: operator ?? body.operator ?? null
    })
  }

  // ===== 任务变更历史接口 =====

  /**
   * 获取任务变更历史列表
   * 返回该任务的所有操作日志（按时间倒序）
   */
  @Get('tasks/:id/history')
  async getTaskHistory(@Param('id') id: string): Promise<OperationLog[]> {
    return this.operationLogService.getTaskHistory(id)
  }
}
