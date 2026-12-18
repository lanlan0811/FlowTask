import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  UseInterceptors
} from '@nestjs/common'
import { AcceptanceCriteriaService } from './acceptance-criteria.service'
import {
  CreateAcceptanceCriterionDto,
  UpdateAcceptanceCriterionDto,
  BatchSaveAcceptanceCriteriaDto
} from './acceptance-criteria.dto'
import { AIWhitelistGuard } from '../../common/guards/ai-whitelist.guard'
import { AIOperationLogInterceptor } from '../../common/interceptors/ai-operation-log.interceptor'

@Controller('api')
@UseGuards(AIWhitelistGuard)
@UseInterceptors(AIOperationLogInterceptor)
export class AcceptanceCriteriaController {
  constructor(private readonly service: AcceptanceCriteriaService) {}

  /**
   * 列出某任务的全部验收标准
   * 路径：GET /api/tasks/:taskId/acceptance-criteria
   */
  @Get('tasks/:taskId/acceptance-criteria')
  async list(@Param('taskId') taskId: string) {
    return this.service.listByTask(taskId)
  }

  /**
   * 创建单条验收标准
   * 路径：POST /api/tasks/:taskId/acceptance-criteria
   */
  @Post('tasks/:taskId/acceptance-criteria')
  async create(
    @Param('taskId') taskId: string,
    @Body() dto: CreateAcceptanceCriterionDto
  ) {
    return this.service.create(taskId, dto)
  }

  /**
   * 批量添加验收标准（增量追加，不清空现有）
   * 路径：POST /api/tasks/:taskId/acceptance-criteria/batch
   */
  @Post('tasks/:taskId/acceptance-criteria/batch')
  async batchAdd(
    @Param('taskId') taskId: string,
    @Body() dto: BatchSaveAcceptanceCriteriaDto
  ) {
    return this.service.batchAdd(taskId, dto)
  }

  /**
   * 批量保存验收标准（全量替换）
   * 路径：PUT /api/tasks/:taskId/acceptance-criteria
   */
  @Put('tasks/:taskId/acceptance-criteria')
  async batchSave(
    @Param('taskId') taskId: string,
    @Body() dto: BatchSaveAcceptanceCriteriaDto
  ) {
    return this.service.batchSave(taskId, dto)
  }

  /**
   * 更新单条验收标准
   * 路径：PUT /api/acceptance-criteria/:id
   */
  @Put('acceptance-criteria/:id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateAcceptanceCriterionDto
  ) {
    return this.service.update(id, dto)
  }

  /**
   * 删除单条验收标准
   * 路径：DELETE /api/acceptance-criteria/:id
   */
  @Delete('acceptance-criteria/:id')
  async remove(@Param('id') id: string) {
    await this.service.remove(id)
    return { success: true }
  }

  /**
   * 获取某任务的验收标准统计
   * 路径：GET /api/tasks/:taskId/acceptance-criteria/stats
   */
  @Get('tasks/:taskId/acceptance-criteria/stats')
  async stats(@Param('taskId') taskId: string) {
    return this.service.getStats(taskId)
  }
}
