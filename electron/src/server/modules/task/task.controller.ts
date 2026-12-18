import { Controller, Get, Post, Put, Delete, Body, Param, Query, Headers, UseGuards, UseInterceptors } from '@nestjs/common'
import { TaskService } from './task.service'
import { Task } from '../../entities/task.entity'
import { TaskDependency } from '../../entities/task-dependency.entity'
import { AIWhitelistGuard } from '../../common/guards/ai-whitelist.guard'
import { AIOperationLogInterceptor } from '../../common/interceptors/ai-operation-log.interceptor'

@Controller('api')
@UseGuards(AIWhitelistGuard)
@UseInterceptors(AIOperationLogInterceptor)
export class TaskController {
  constructor(private readonly taskService: TaskService) {}

  // ===== Task endpoints =====

  @Get('tasks')
  async getTasks(
    @Query('parentId') parentId?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('keyword') keyword?: string,
    @Query('tag') tag?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string
  ): Promise<{ items: Task[]; total: number; page: number; pageSize: number }> {
    return this.taskService.findAll({
      parentId,
      status,
      priority,
      keyword,
      tag,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined
    })
  }

  // 执行流程规划：获取下一个待执行任务（混合策略递归查找）
  // 注意：必须放在 @Get('tasks/:id') 之前，否则 'next' 会被当作 :id 参数
  @Get('tasks/next')
  async getNextTask(
    @Query('rootTaskId') rootTaskId?: string,
    @Query('includePath') includePath?: string
  ) {
    const include = includePath === 'true'
    return this.taskService.findNextTask(rootTaskId || '', include)
  }

  @Get('tasks/:id')
  async getTask(@Param('id') id: string): Promise<Task> {
    return this.taskService.findOne(id)
  }

  @Get('tasks/:id/tree')
  async getTaskTree(@Param('id') id: string): Promise<Task> {
    return this.taskService.getTaskTree(id)
  }

  // 导出项目（根任务及其所有子任务、验收标准）为 JSON 格式
  // 注意：必须放在 @Get('tasks/:id') 之前，避免 'export' 被当作 :id 参数
  @Get('tasks/:id/export')
  async exportProject(@Param('id') id: string) {
    return this.taskService.exportProject(id)
  }

  // 导入项目（追加导入，生成新项目）
  @Post('tasks/import')
  async importProject(@Body() body: unknown): Promise<{ success: boolean; projectId: string; taskCount: number }> {
    return this.taskService.importProject(body)
  }

  @Post('tasks')
  async createTask(
    @Body() taskData: Partial<Task>,
    @Headers('x-mcp-source') mcpSource?: string
  ): Promise<Task> {
    return this.taskService.create(taskData, { source: mcpSource === 'true' ? 'mcp' : 'manual' })
  }

  @Put('tasks/:id')
  async updateTask(
    @Param('id') id: string,
    @Body() taskData: Partial<Task>,
    @Headers('x-mcp-source') mcpSource?: string
  ): Promise<Task> {
    return this.taskService.update(id, taskData, { source: mcpSource === 'true' ? 'mcp' : 'manual' })
  }

  @Delete('tasks/:id')
  async deleteTask(@Param('id') id: string): Promise<{ success: boolean }> {
    await this.taskService.remove(id)
    return { success: true }
  }

  // ===== 批量操作 =====

  // 批量修改优先级
  @Post('tasks/batch/priority')
  async batchUpdatePriority(
    @Body() body: { taskIds: string[]; priority: string }
  ): Promise<{ success: boolean; count: number }> {
    return this.taskService.batchUpdatePriority(body.taskIds, body.priority)
  }

  // 批量修改状态
  @Post('tasks/batch/status')
  async batchUpdateStatus(
    @Body() body: { taskIds: string[]; status: string }
  ): Promise<{ success: boolean; count: number }> {
    return this.taskService.batchUpdateStatus(body.taskIds, body.status)
  }

  // 批量删除（含二次确认）
  @Post('tasks/batch/delete')
  async batchDelete(
    @Body() body: { taskIds: string[]; confirm: boolean }
  ): Promise<{ success?: boolean; count: number; needConfirm?: boolean }> {
    return this.taskService.batchDelete(body.taskIds, body.confirm)
  }

  // 批量调整标签
  @Post('tasks/batch/tags')
  async batchUpdateTags(
    @Body() body: { taskIds: string[]; tags: string[]; mode: 'replace' | 'add' | 'remove' }
  ): Promise<{ success: boolean; count: number }> {
    return this.taskService.batchUpdateTags(body.taskIds, body.tags, body.mode)
  }

  // 批量移动任务（修改 parentId）
  @Post('tasks/batch/move')
  async batchMove(
    @Body() body: { taskIds: string[]; parentId: string | null }
  ): Promise<{ success: boolean; count: number }> {
    return this.taskService.batchMove(body.taskIds, body.parentId)
  }

  @Get('tasks/:id/progress')
  async getTaskProgress(
    @Param('id') id: string
  ): Promise<{ id: string; progress: number; weightedProgress: number; children: unknown[] }> {
    return this.taskService.getProgress(id)
  }

  @Put('tasks/:id/progress')
  async updateTaskProgress(
    @Param('id') id: string,
    @Body() body: { progress: number },
    @Headers('x-mcp-source') mcpSource?: string
  ): Promise<Task> {
    return this.taskService.update(id, { progress: body.progress }, { source: mcpSource === 'true' ? 'mcp' : 'manual' })
  }

  // 修改任务执行流程：更新子任务执行顺序（executionOrder）和阻塞深入标记（blockDeep）
  // 注意：该端点不加入 AI 白名单，AI 不能直接调用；MCP 工具不带 AI 请求头，可正常调用
  @Put('tasks/:id/execution-flow')
  async updateExecutionFlow(
    @Param('id') id: string,
    @Body() body: { executionOrder?: string[] | null; blockDeep?: boolean }
  ): Promise<Task> {
    return this.taskService.updateExecutionFlow(id, body)
  }

  // 提交任务验收（专用端点）
  // 区分 accept/accept_reject 两种日志类型，避免 update 方法通过 status 变化推断导致的日志类型混淆
  // MCP submit_acceptance 工具应调用此端点，而非 PUT tasks/:id
  @Post('tasks/:id/acceptance')
  async submitAcceptance(
    @Param('id') id: string,
    @Body() body: {
      passed: boolean
      notes?: string
      criteriaCheckResult?: Array<{
        criterionId: string
        actualStatus: 'passed' | 'rejected' | 'pending'
        evidence?: string
      }>
      acceptanceMode?: 'ai_self' | 'user_spot' | 'user_manual'
    },
    @Headers('x-mcp-source') mcpSource?: string
  ): Promise<Task> {
    return this.taskService.submitAcceptance(id, body.passed, body.notes, {
      source: mcpSource === 'true' ? 'mcp' : 'manual',
      criteriaCheckResult: body.criteriaCheckResult,
      acceptanceMode: body.acceptanceMode
    })
  }



  // ===== Dependency endpoints =====

  @Get('tasks/:id/dependencies')
  async getDependencies(@Param('id') id: string): Promise<TaskDependency[]> {
    return this.taskService.findDependencies(id)
  }

  @Get('tasks/:id/dependents')
  async getDependents(@Param('id') id: string): Promise<TaskDependency[]> {
    return this.taskService.findDependents(id)
  }

  @Post('tasks/:id/dependencies')
  async addDependency(
    @Param('id') id: string,
    @Body() body: { dependsOnTaskId: string }
  ): Promise<TaskDependency> {
    return this.taskService.createDependency(id, body.dependsOnTaskId)
  }

  @Delete('dependencies/:id')
  async deleteDependency(@Param('id') id: string): Promise<{ success: boolean }> {
    await this.taskService.deleteDependency(id)
    return { success: true }
  }

  @Get('tasks/:id/children')
  async getTaskChildren(@Param('id') id: string): Promise<Task[]> {
    return this.taskService.findChildren(id)
  }
}
