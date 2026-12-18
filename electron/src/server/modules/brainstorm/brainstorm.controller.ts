import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  UseInterceptors
} from '@nestjs/common'
import { BrainstormService } from './brainstorm.service'
import {
  CreateBrainstormDto,
  UpdateBrainstormDto,
  QueryBrainstormDto,
  ForkBrainstormDto
} from './brainstorm.dto'
import { AIWhitelistGuard } from '../../common/guards/ai-whitelist.guard'
import { AIOperationLogInterceptor } from '../../common/interceptors/ai-operation-log.interceptor'

@Controller('api')
@UseGuards(AIWhitelistGuard)
@UseInterceptors(AIOperationLogInterceptor)
export class BrainstormController {
  constructor(private readonly service: BrainstormService) {}

  /**
   * 创建头脑风暴
   * 路径：POST /api/brainstorms
   */
  @Post('brainstorms')
  async create(@Body() dto: CreateBrainstormDto) {
    return this.service.create(dto)
  }

  /**
   * 获取详情
   * 路径：GET /api/brainstorms/:id
   */
  @Get('brainstorms/:id')
  async findOne(@Param('id') id: string) {
    return this.service.findOne(id)
  }

  /**
   * 列表查询
   * 路径：GET /api/brainstorms
   */
  @Get('brainstorms')
  async list(@Query() query: QueryBrainstormDto) {
    return this.service.list(query)
  }

  /**
   * 更新
   * 路径：PUT /api/brainstorms/:id
   */
  @Put('brainstorms/:id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateBrainstormDto
  ) {
    return this.service.update(id, dto)
  }

  /**
   * 删除
   * 路径：DELETE /api/brainstorms/:id
   */
  @Delete('brainstorms/:id')
  async remove(@Param('id') id: string) {
    await this.service.remove(id)
    return { success: true }
  }

  /**
   * 衍生新版本
   * 路径：POST /api/brainstorms/:id/fork
   */
  @Post('brainstorms/:id/fork')
  async fork(
    @Param('id') id: string,
    @Body() dto: ForkBrainstormDto
  ) {
    return this.service.fork(id, dto)
  }

  /**
   * 更新节点树
   * 路径：PUT /api/brainstorms/:id/node-tree
   */
  @Put('brainstorms/:id/node-tree')
  async updateNodeTree(
    @Param('id') id: string,
    @Body() body: { nodeTree: unknown[] }
  ) {
    return this.service.updateNodeTree(id, body.nodeTree as any)
  }

  /**
   * 追加 AI 历史记录
   * 路径：POST /api/brainstorms/:id/ai-history
   */
  @Post('brainstorms/:id/ai-history')
  async appendAIHistory(
    @Param('id') id: string,
    @Body() body: { history: unknown }
  ) {
    return this.service.appendAIHistory(id, body.history as any)
  }

  /**
   * 保存最终方案
   * 路径：PUT /api/brainstorms/:id/final-scheme
   */
  @Put('brainstorms/:id/final-scheme')
  async saveFinalScheme(
    @Param('id') id: string,
    @Body() body: { scheme: unknown }
  ) {
    return this.service.saveFinalScheme(id, body.scheme as any)
  }

  /**
   * 更新映射的任务 ID 列表
   * 路径：PUT /api/brainstorms/:id/mapped-tasks
   */
  @Put('brainstorms/:id/mapped-tasks')
  async updateMappedTaskIds(
    @Param('id') id: string,
    @Body() body: { taskIds: string[] }
  ) {
    return this.service.updateMappedTaskIds(id, body.taskIds)
  }

  /**
   * 按任务查询关联风暴
   * 路径：GET /api/tasks/:taskId/brainstorms
   */
  @Get('tasks/:taskId/brainstorms')
  async listByTask(@Param('taskId') taskId: string) {
    return this.service.listByTask(taskId)
  }
}
