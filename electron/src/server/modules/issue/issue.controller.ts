import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  UseInterceptors
} from '@nestjs/common'
import { IssueService } from './issue.service'
import { IssueAcceptanceService } from './issue-acceptance.service'
import { IssueVerifyLogService } from './issue-verify-log.service'
import { Issue } from '../../entities/issue.entity'
import { AIWhitelistGuard } from '../../common/guards/ai-whitelist.guard'
import { AIOperationLogInterceptor } from '../../common/interceptors/ai-operation-log.interceptor'
import {
  CreateIssueDto,
  UpdateIssueDto,
  UpdateIssueStatusDto,
  VerifyIssueDto,
  QueryIssueDto
} from './issue.dto'

@Controller('api')
@UseGuards(AIWhitelistGuard)
@UseInterceptors(AIOperationLogInterceptor)
export class IssueController {
  constructor(
    private readonly issueService: IssueService,
    private readonly issueAcceptanceService: IssueAcceptanceService,
    private readonly verifyLogService: IssueVerifyLogService
  ) {}

  // ===== 问题 CRUD =====

  /**
   * 创建问题（支持自动生成和手动创建）
   */
  @Post('issues')
  async create(@Body() dto: CreateIssueDto): Promise<Issue> {
    return this.issueService.create(dto)
  }

  /**
   * 列表查询：支持 taskId、status、severity 筛选，按优先级排序
   */
  @Get('issues')
  async findAll(@Query() query: QueryIssueDto): Promise<{
    items: Issue[]
    total: number
    page: number
    pageSize: number
  }> {
    return this.issueService.findAll(query)
  }

  /**
   * 获取问题详情
   */
  @Get('issues/:id')
  async findOne(@Param('id') id: string): Promise<Issue> {
    return this.issueService.findOne(id)
  }

  /**
   * 更新问题
   */
  @Put('issues/:id')
  async update(@Param('id') id: string, @Body() dto: UpdateIssueDto): Promise<Issue> {
    return this.issueService.update(id, dto)
  }

  /**
   * 删除问题
   */
  @Delete('issues/:id')
  async remove(@Param('id') id: string): Promise<{ success: boolean }> {
    await this.issueService.remove(id)
    return { success: true }
  }

  // ===== 状态流转 =====

  /**
   * 状态变更：严格校验 pending → fixing → verified → completed 流转规则
   */
  @Patch('issues/:id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateIssueStatusDto
  ): Promise<Issue> {
    return this.issueService.updateStatus(id, dto)
  }

  // ===== 验收判定 =====

  /**
   * 提交问题修复结果，对照验收标准判定
   * - 致命/严重级别问题强制人工验收
   * - 修复失败时自动补充新上下文到问题描述
   */
  @Post('issues/:id/verify')
  async verify(@Param('id') id: string, @Body() dto: VerifyIssueDto): Promise<Issue> {
    return this.issueService.verify(id, dto)
  }

  // ===== 任务关联查询 =====

  /**
   * 获取任务下的所有问题（按严重级别排序）
   */
  @Get('tasks/:taskId/issues')
  async findByTaskId(@Param('taskId') taskId: string): Promise<Issue[]> {
    return this.issueService.findByTaskId(taskId)
  }

  // ===== 任务验收联动接口 =====

  /**
   * 任务验收未通过 → 自动生成结构化问题清单
   * 调用 AI 根据任务信息和验收说明生成问题列表
   */
  @Post('tasks/:taskId/generate-issues')
  async generateIssuesOnTaskRejected(
    @Param('taskId') taskId: string,
    @Body() body: { rejectionNotes: string; aiApiKey?: string; aiBaseUrl?: string }
  ): Promise<{ issues: Issue[]; count: number }> {
    const issues = await this.issueAcceptanceService.generateIssuesOnTaskRejected(
      taskId,
      body.rejectionNotes,
      body.aiApiKey,
      body.aiBaseUrl
    )
    return { issues, count: issues.length }
  }

  /**
   * 检查并触发任务重新验收
   * 当任务下所有问题状态为 verified 时，自动将任务状态回退为 in_progress
   */
  @Post('tasks/:taskId/check-reacceptance')
  async checkAndTriggerReacceptance(
    @Param('taskId') taskId: string
  ): Promise<{ triggered: boolean; message: string }> {
    const triggered = await this.issueAcceptanceService.checkAndTriggerTaskReacceptance(taskId)
    return {
      triggered,
      message: triggered
        ? '所有问题已修复，任务状态已回退为 in_progress，可重新验收任务'
        : '仍有未通过验收的问题，暂不触发重新验收'
    }
  }

  /**
   * 获取任务的问题统计（用于任务详情视图同步）
   */
  @Get('tasks/:taskId/issue-stats')
  async getTaskIssueStats(@Param('taskId') taskId: string) {
    return this.issueAcceptanceService.getTaskIssueStats(taskId)
  }

  /**
   * 追加上下文到问题（修复失败时调用）
   */
  @Post('issues/:id/append-context')
  async appendContext(
    @Param('id') id: string,
    @Body() body: { content: string; source?: string }
  ): Promise<Issue> {
    return this.issueAcceptanceService.appendContextOnFailure(
      id,
      body.content,
      body.source || 'unknown'
    )
  }

  // ===== 混合验收模式接口 =====

  /**
   * AI 自验（高效模式）
   * Vibe Coding 根据问题验收标准自查后上报结果
   * - 自验通过：非核心问题状态变为 verified，核心问题等待人工复核
   * - 自验未通过：状态回退到 fixing，追加上下文
   */
  @Post('issues/:id/self-check')
  async aiSelfCheck(
    @Param('id') id: string,
    @Body() body: { passed: boolean; notes?: string; contextAppend?: string }
  ) {
    const result = await this.verifyLogService.aiSelfCheck(
      id,
      body.passed,
      body.notes,
      body.contextAppend
    )
    return {
      issue: result.issue,
      log: result.log,
      needsManualVerify: result.needsManualVerify,
      message: result.needsManualVerify
        ? 'AI 自验通过，但核心问题需要人工复核'
        : body.passed
          ? 'AI 自验通过'
          : 'AI 自验未通过，状态已回退'
    }
  }

  /**
   * 用户抽查
   * 用户查询 AI 自验记录后，标记抽查结果（确认/打回）
   */
  @Post('issues/:id/spot-check')
  async userSpotCheck(
    @Param('id') id: string,
    @Body() body: { passed: boolean; verifier: string; notes?: string }
  ) {
    const result = await this.verifyLogService.userSpotCheck(
      id,
      body.passed,
      body.verifier,
      body.notes
    )
    return {
      issue: result.issue,
      log: result.log,
      message: body.passed ? '用户抽查通过' : '用户抽查未通过，状态已回退'
    }
  }

  /**
   * 核心问题人工验收（可信模式）
   * fatal、serious 级别问题强制人工验收
   */
  @Post('issues/:id/manual-verify')
  async manualVerify(
    @Param('id') id: string,
    @Body() body: { passed: boolean; verifier: string; notes?: string }
  ) {
    const result = await this.verifyLogService.manualVerify(
      id,
      body.passed,
      body.verifier,
      body.notes
    )
    return {
      issue: result.issue,
      log: result.log,
      message: body.passed ? '人工验收通过' : '人工验收未通过，状态已回退'
    }
  }

  /**
   * 查询验收记录列表（供用户抽查）
   * 支持按 taskId、issueId、method、passed、时间范围筛选
   */
  @Get('issue-verify-logs')
  async findVerifyLogs(
    @Query('taskId') taskId?: string,
    @Query('issueId') issueId?: string,
    @Query('method') method?: 'ai_self' | 'user_spot' | 'user_manual',
    @Query('passed') passed?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ) {
    return this.verifyLogService.findVerifyLogs({
      taskId,
      issueId,
      method,
      passed: passed !== undefined ? passed === 'true' : undefined,
      startTime: startTime ? new Date(startTime) : undefined,
      endTime: endTime ? new Date(endTime) : undefined,
      limit: limit ? parseInt(limit, 10) : 50,
      offset: offset ? parseInt(offset, 10) : 0
    })
  }

  /**
   * 获取混合验收配置
   * 返回需要人工验收的严重级别
   */
  @Get('issue-verify-config')
  async getVerifyConfig() {
    return {
      manualVerifySeverities: this.verifyLogService.getManualVerifySeverities(),
      description: '这些严重级别的问题需要人工验收确认'
    }
  }

  /**
   * 更新混合验收配置
   * 更新需要人工验收的严重级别，立即生效并持久化到配置文件
   * 注意：若设置了环境变量 AI_MANUAL_VERIFY_SEVERITIES，则环境变量优先级更高，
   * 此接口的更新在环境变量移除后才会生效。
   */
  @Put('issue-verify-config')
  async updateVerifyConfig(@Body() body: { manualVerifySeverities: string[] }) {
    const manualVerifySeverities = this.verifyLogService.setManualVerifySeverities(
      body.manualVerifySeverities
    )
    return {
      manualVerifySeverities,
      message: '混合验收配置已更新，立即生效',
      description: '这些严重级别的问题需要人工验收确认'
    }
  }
}
