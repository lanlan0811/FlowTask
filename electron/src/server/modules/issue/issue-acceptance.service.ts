import { Injectable, Logger } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource, Repository } from 'typeorm'
import { Issue } from '../../entities/issue.entity'
import { Task } from '../../entities/task.entity'
import { IssueService } from './issue.service'

/**
 * 任务验收联动服务
 * 实现「任务级 → 问题级」双层验收闭环
 */
@Injectable()
export class IssueAcceptanceService {
  private readonly logger = new Logger(IssueAcceptanceService.name)

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private issueService: IssueService
  ) {}

  /** 问题仓储 */
  private get issueRepository(): Repository<Issue> {
    return this.dataSource.getRepository(Issue)
  }
  private get taskRepository(): Repository<Task> {
    return this.dataSource.getRepository(Task)
  }

  /**
   * 场景2：问题全量验证通过 → 触发关联任务重新验收
   * 当任务下所有问题均通过验收（verified/completed 且 accepted=true）时触发
   * 无问题清单的任务不触发，避免误把任务改为 in_progress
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
