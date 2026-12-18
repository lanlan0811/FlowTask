import { Injectable, Logger } from '@nestjs/common'
import { Repository } from 'typeorm'
import { Issue, IssueSeverity } from '../../entities/issue.entity'
import { Task } from '../../entities/task.entity'
import { IssueService } from './issue.service'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

/**
 * AI 生成的问题清单项结构
 */
export interface GeneratedIssueItem {
  title: string
  description: string
  severity: IssueSeverity
  // 改为数组结构
  acceptanceCriteria: Array<{
    content: string
    status?: 'pending' | 'passed' | 'failed'
    notes?: string
  }>
}

/**
 * AI 生成问题清单的原始响应结构
 */
interface AIIssueListResponse {
  issues?: GeneratedIssueItem[]
}

/**
 * 任务验收联动服务
 * 实现「任务级 → 问题级」双层验收闭环
 */
@Injectable()
export class IssueAcceptanceService {
  private readonly logger = new Logger(IssueAcceptanceService.name)

  constructor(
    private readonly dsm: DataSourceManagerService,
    private issueService: IssueService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get issueRepository(): Repository<Issue> {
    return this.dsm.getRepository(Issue)
  }
  private get taskRepository(): Repository<Task> {
    return this.dsm.getRepository(Task)
  }

  /**
   * 场景1：任务验收未通过 → 自动生成结构化问题清单
   * @param taskId 关联任务 ID
   * @param rejectionNotes 验收未通过的说明
   * @param aiApiKey AI API Key（用于调用 AI 生成问题清单）
   * @param aiBaseUrl AI 服务基础 URL（默认走本地 /api/ai/chat/completions）
   * @returns 生成的问题列表
   */
  async generateIssuesOnTaskRejected(
    taskId: string,
    rejectionNotes: string,
    aiApiKey?: string,
    aiBaseUrl?: string
  ): Promise<Issue[]> {
    this.logger.log(`任务 ${taskId} 验收未通过，开始生成问题清单`)

    // 获取任务详情
    const task = await this.taskRepository.findOne({ where: { id: taskId } })
    if (!task) {
      throw new Error(`Task with id "${taskId}" not found`)
    }

    // 调用 AI 生成结构化问题清单
    const generatedIssues = await this.callAIToGenerateIssues(task, rejectionNotes, aiApiKey, aiBaseUrl)

    if (!generatedIssues || generatedIssues.length === 0) {
      this.logger.warn(`AI 未生成任何问题清单，任务 ID: ${taskId}`)
      // 回退：根据验收说明生成一个默认问题
      const fallbackIssue: GeneratedIssueItem = {
        title: `任务验收未通过：${rejectionNotes.slice(0, 50)}`,
        description: `任务「${task.title}」验收未通过。\n\n验收说明：\n${rejectionNotes}\n\n任务描述：\n${task.description || ''}`,
        severity: 'serious',
        acceptanceCriteria: [
          { content: '根据验收说明完成所有未通过项的修复，并确保符合任务验收标准。' }
        ]
      }
      return this.issueService.autoGenerateFromTaskAcceptance(taskId, [fallbackIssue])
    }

    return this.issueService.autoGenerateFromTaskAcceptance(taskId, generatedIssues)
  }

  /**
   * 调用 AI 生成结构化问题清单
   */
  private async callAIToGenerateIssues(
    task: Task,
    rejectionNotes: string,
    aiApiKey?: string,
    aiBaseUrl?: string
  ): Promise<GeneratedIssueItem[]> {
    if (!aiApiKey) {
      this.logger.warn('未提供 AI API Key，跳过 AI 生成问题清单')
      return []
    }

    const baseUrl = aiBaseUrl || 'http://127.0.0.1:3001'
    const systemPrompt = `你是一个严格的项目验收专家。根据任务信息和验收未通过的说明，生成结构化的问题清单。

要求：
1. 每个问题必须包含：title（简要描述）、description（完整上下文）、severity（fatal/serious/normal/suggestion）、acceptanceCriteria（验收标准数组，每项含 content、可选 status 和 notes）
2. severity 取值：fatal（致命，阻断核心流程）、serious（严重，影响核心功能）、normal（一般，影响次要功能）、suggestion（建议，改进性建议）
3. 问题清单应该具体、可执行、可验证
4. 返回严格的 JSON 格式：{"issues": [...]}`

    const userPrompt = `任务信息：
- 标题：${task.title}
- 描述：${task.description || '(无)'}
- 验收标准：${(task as unknown as { acceptanceCriteria?: string }).acceptanceCriteria || '(无)'}
- 当前进度：${task.progress}%

验收未通过说明：
${rejectionNotes}

请生成结构化问题清单（JSON 格式）。`

    try {
      const response = await fetch(`${baseUrl}/api/ai/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          apiKey: aiApiKey,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      })

      if (!response.ok) {
        throw new Error(`AI 服务返回错误: ${response.status}`)
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
      const content = data.choices?.[0]?.message?.content || ''

      // 从 AI 响应中提取 JSON
      const jsonMatch = content.match(/\{[\s\S]*\}/)
      if (!jsonMatch) {
        this.logger.warn(`AI 响应未包含有效 JSON: ${content.slice(0, 200)}`)
        return []
      }

      const parsed = JSON.parse(jsonMatch[0]) as AIIssueListResponse
      return parsed.issues || []
    } catch (err) {
      this.logger.error(`调用 AI 生成问题清单失败: ${(err as Error).message}`)
      return []
    }
  }

  /**
   * 场景2：问题全量验证通过 → 触发关联任务重新验收
   * 当某任务下所有问题状态变为 verified 时触发
   * @param taskId 关联任务 ID
   * @returns 是否触发了重新验收
   */
  async checkAndTriggerTaskReacceptance(taskId: string): Promise<boolean> {
    const allAccepted = await this.issueService.areAllIssuesAccepted(taskId)
    if (!allAccepted) {
      return false
    }

    const task = await this.taskRepository.findOne({ where: { id: taskId } })
    if (!task) {
      return false
    }

    // 任务状态回退为 in_progress，等待重新验收
    if (task.status !== 'completed') {
      task.status = 'in_progress'
      await this.taskRepository.save(task)
      this.logger.log(`任务 ${taskId} 所有问题已修复，状态回退为 in_progress 等待重新验收`)
    }

    return true
  }

  /**
   * 场景3：问题状态变更 → 同步任务视图
   * 返回任务的最新问题统计
   */
  async getTaskIssueStats(taskId: string): Promise<{
    total: number
    pending: number
    fixing: number
    verified: number
    completed: number
    accepted: number
    fatalCount: number
    seriousCount: number
  }> {
    const issues = await this.issueRepository.find({ where: { taskId } })

    return {
      total: issues.length,
      pending: issues.filter((i) => i.status === 'pending').length,
      fixing: issues.filter((i) => i.status === 'fixing').length,
      verified: issues.filter((i) => i.status === 'verified').length,
      completed: issues.filter((i) => i.status === 'completed').length,
      accepted: issues.filter((i) => i.accepted).length,
      fatalCount: issues.filter((i) => i.severity === 'fatal').length,
      seriousCount: issues.filter((i) => i.severity === 'serious').length
    }
  }

  /**
   * 场景4：问题修复失败时追加上下文
   * 在 IssueService.verify 内部已实现，此处提供对外接口
   */
  async appendContextOnFailure(issueId: string, contextContent: string, source: string = 'unknown'): Promise<Issue> {
    const issue = await this.issueRepository.findOne({ where: { id: issueId } })
    if (!issue) {
      throw new Error(`Issue with id "${issueId}" not found`)
    }

    issue.appendContextEntry({
      timestamp: new Date().toISOString(),
      source,
      content: contextContent
    })

    return this.issueRepository.save(issue)
  }
}
