import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource, Repository } from 'typeorm'
import { Issue, IssueSeverity, IssueStatus, IssueAcceptanceMode, IssueContextEntry } from '../../entities/issue.entity'
import { IssueAcceptanceCriterion } from '../../entities/issue-acceptance-criterion.entity'
import { Task } from '../../entities/task.entity'
import { CreateIssueDto, UpdateIssueDto, UpdateIssueStatusDto, VerifyIssueDto, QueryIssueDto } from './issue.dto'
import { OperationLogService } from '../operation-log/operation-log.service'
import { areAllIssuesAccepted as areAllIssuesAcceptedList } from './issue-status.util'

// 严重级别排序权重（数值越小优先级越高）
const SEVERITY_ORDER: Record<IssueSeverity, number> = {
  fatal: 0,
  serious: 1,
  normal: 2,
  suggestion: 3
}

// 合法状态流转规则：from -> [to, to, ...]
const STATUS_TRANSITIONS: Record<IssueStatus, IssueStatus[]> = {
  pending: ['fixing'],
  fixing: ['verified', 'pending'], // 允许回退到待修复
  verified: ['completed', 'fixing'], // 允许回退到修复中（重新修复）
  completed: ['fixing'] // 允许重新打开
}

@Injectable()
export class IssueService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly operationLogService: OperationLogService
  ) {}

  /** 问题仓储 */
  private get issueRepository(): Repository<Issue> {
    return this.dataSource.getRepository(Issue)
  }
  private get taskRepository(): Repository<Task> {
    return this.dataSource.getRepository(Task)
  }

  // ===== 问题 CRUD =====

  /**
   * 创建问题（支持自动生成和手动创建）
   */
  async create(dto: CreateIssueDto): Promise<Issue> {
    if (!dto.taskId) {
      throw new BadRequestException('taskId 不能为空')
    }
    if (!dto.title) {
      throw new BadRequestException('title 不能为空')
    }
    // 校验收数组：必须是非空数组，且每项 content 必填
    if (!Array.isArray(dto.acceptanceCriteria) || dto.acceptanceCriteria.length === 0) {
      throw new BadRequestException('acceptanceCriteria 必须是非空数组，且每项含 content')
    }
    for (const item of dto.acceptanceCriteria) {
      if (!item.content || typeof item.content !== 'string') {
        throw new BadRequestException('acceptanceCriteria 每项必须含 content 字段')
      }
    }

    // 兼容旧字段：将数组第一项 content 存入旧的 text 字段
    const legacyCriteriaText = dto.acceptanceCriteria[0].content

    return this.dataSource.transaction(async (manager) => {
      const issueRepo = manager.getRepository(Issue)
      const criterionRepo = manager.getRepository(IssueAcceptanceCriterion)

      const issue = issueRepo.create({
        taskId: dto.taskId,
        title: dto.title,
        description: dto.description || '',
        severity: dto.severity || 'normal',
        status: 'pending',
        acceptanceCriteria: legacyCriteriaText, // 兼容旧字段
        acceptanceMode: dto.acceptanceMode || 'ai_self',
        accepted: false,
        contextHistory: null,
        order: dto.order ?? this.getDefaultOrder(dto.severity || 'normal'),
        fixedAt: null
      })
      const savedIssue = await issueRepo.save(issue)

      const criteriaRecords = dto.acceptanceCriteria.map((item, idx) =>
        criterionRepo.create({
          issueId: savedIssue.id,
          content: item.content,
          status: item.status || 'pending',
          notes: item.notes || null,
          order: idx
        })
      )
      await criterionRepo.save(criteriaRecords)

      const reloaded = await issueRepo.findOne({
        where: { id: savedIssue.id },
        relations: { acceptanceCriteriaList: true }
      })
      if (!reloaded) {
        throw new Error(`Issue 重载失败：id=${savedIssue.id}`)
      }
      return reloaded
    })
  }

  /**
   * 默认排序值：根据严重级别自动设置
   */
  private getDefaultOrder(severity: IssueSeverity): number {
    return SEVERITY_ORDER[severity] ?? 2
  }

  /**
   * 递归收集主任务及其所有子孙任务的 ID（广度优先）
   * @param mainTaskId 主任务 ID
   * @returns 包含主任务自身及其所有后代任务的 ID 数组
   */
  private async collectTaskIdsRecursive(mainTaskId: string): Promise<string[]> {
    const result: string[] = [mainTaskId]
    const queue: string[] = [mainTaskId]
    while (queue.length > 0) {
      const parentId = queue.shift()!
      const children = await this.taskRepository.find({
        where: { parentId },
        select: { id: true }
      })
      for (const child of children) {
        result.push(child.id)
        queue.push(child.id)
      }
    }
    return result
  }

  /**
   * 列表查询：支持 taskId、mainTaskId、status、severity 筛选，按优先级排序
   */
  async findAll(query: QueryIssueDto): Promise<{ items: Issue[]; total: number; page: number; pageSize: number }> {
    const qb = this.issueRepository.createQueryBuilder('issue')

    if (query.taskId) {
      qb.andWhere('issue.taskId = :taskId', { taskId: query.taskId })
    }

    // 按主任务筛选：查找该主任务及其所有子孙任务的 ID，再筛选 issue.taskId
    if (query.mainTaskId) {
      const taskIds = await this.collectTaskIdsRecursive(query.mainTaskId)
      if (taskIds.length === 0) {
        // 没有匹配的任务，返回空结果
        return { items: [], total: 0, page: query.page || 1, pageSize: query.pageSize || 50 }
      }
      qb.andWhere('issue.taskId IN (:...taskIds)', { taskIds })
    }

    if (query.status) {
      qb.andWhere('issue.status = :status', { status: query.status })
    }
    if (query.severity) {
      qb.andWhere('issue.severity = :severity', { severity: query.severity })
    }

    // 排序：默认按严重级别（fatal > serious > normal > suggestion）
    const sortBy = query.sortBy || 'severity'
    const order = query.order || 'ASC'

    if (sortBy === 'severity') {
      // 使用 CASE WHEN 实现按严重级别优先级排序
      qb.addSelect(
        `CASE issue.severity
          WHEN 'fatal' THEN 0
          WHEN 'serious' THEN 1
          WHEN 'normal' THEN 2
          WHEN 'suggestion' THEN 3
          ELSE 4
        END`,
        'severity_order'
      )
      qb.orderBy('severity_order', order)
      qb.addOrderBy('issue.createdAt', 'ASC')
    } else {
      qb.orderBy(`issue.${sortBy}`, order)
    }

    // 分页
    const page = query.page && query.page > 0 ? query.page : 1
    const pageSize = query.pageSize && query.pageSize > 0 ? query.pageSize : 50
    qb.skip((page - 1) * pageSize).take(pageSize)

    const [items, total] = await qb.getManyAndCount()
    return { items, total, page, pageSize }
  }

  /**
   * 获取问题详情
   */
  async findOne(id: string): Promise<Issue> {
    const issue = await this.issueRepository.findOne({
      where: { id },
      relations: { acceptanceCriteriaList: true }
    })
    if (!issue) {
      throw new NotFoundException(`Issue with id "${id}" not found`)
    }
    return issue
  }

  /**
   * 更新问题
   */
  async update(id: string, dto: UpdateIssueDto): Promise<Issue> {
    const issue = await this.findOne(id)
    const beforeSnapshot = OperationLogService.toSnapshot(issue)
    const { acceptanceCriteria } = dto

    const savedIssue = await this.dataSource.transaction(async (manager) => {
      const issueRepo = manager.getRepository(Issue)
      const criterionRepo = manager.getRepository(IssueAcceptanceCriterion)

      if (dto.title !== undefined) issue.title = dto.title
      if (dto.description !== undefined) issue.description = dto.description
      if (dto.severity !== undefined) issue.severity = dto.severity
      if (dto.order !== undefined) issue.order = dto.order

      if (acceptanceCriteria !== undefined) {
        await criterionRepo.delete({ issueId: id })
        const criteriaRecords = acceptanceCriteria.map((item, idx) =>
          criterionRepo.create({
            issueId: id,
            content: item.content,
            status: item.status || 'pending',
            notes: item.notes || null,
            order: idx
          })
        )
        await criterionRepo.save(criteriaRecords)
        // 兼容旧字段：同步保存首条标准文本
        issue.acceptanceCriteria = acceptanceCriteria[0]?.content ?? null
      }

      const saved = await issueRepo.save(issue)
      const reloaded = await issueRepo.findOne({
        where: { id: saved.id },
        relations: { acceptanceCriteriaList: true }
      })
      return reloaded ?? saved
    })

    await this.operationLogService.logOperation({
      taskId: issue.taskId,
      operationType: 'issue_change',
      before: beforeSnapshot,
      after: OperationLogService.toSnapshot(savedIssue),
      description: `更新问题「${issue.title}」`
    })
    return savedIssue
  }

  /**
   * 删除问题
   */
  async remove(id: string): Promise<void> {
    const issue = await this.findOne(id)
    const beforeSnapshot = OperationLogService.toSnapshot(issue)

    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(IssueAcceptanceCriterion).delete({ issueId: id })
      await manager.getRepository(Issue).delete(id)
    })

    await this.operationLogService.logOperation({
      taskId: issue.taskId,
      operationType: 'issue_change',
      before: beforeSnapshot,
      description: `删除问题「${issue.title}」`
    })
  }

  // ===== 状态流转 =====

  /**
   * 状态变更：严格校验流转规则 pending → fixing → verified → completed
   */
  async updateStatus(id: string, dto: UpdateIssueStatusDto): Promise<Issue> {
    const issue = await this.findOne(id)
    const currentStatus = issue.status
    const targetStatus = dto.status
    const beforeSnapshot = OperationLogService.toSnapshot(issue)

    // 校验状态流转合法性
    const allowedTargets = STATUS_TRANSITIONS[currentStatus] || []
    if (!allowedTargets.includes(targetStatus)) {
      throw new BadRequestException(
        `非法状态流转：${currentStatus} → ${targetStatus}。合法目标状态：${allowedTargets.join(', ')}`
      )
    }

    issue.status = targetStatus

    // 进入 verified 时记录修复完成时间
    if (targetStatus === 'verified') {
      issue.fixedAt = new Date()
    }

    // 回退到 fixing/ pending 时清除修复时间
    if (targetStatus === 'fixing' || targetStatus === 'pending') {
      issue.fixedAt = null
    }

    const savedIssue = await this.issueRepository.save(issue)
    await this.operationLogService.logOperation({
      taskId: issue.taskId,
      operationType: 'issue_change',
      before: beforeSnapshot,
      after: OperationLogService.toSnapshot(savedIssue),
      description: `问题「${issue.title}」状态变更: ${currentStatus} → ${targetStatus}`
    })
    return savedIssue
  }

  // ===== 验收判定 =====

  /**
   * 提交问题修复结果，对照验收标准判定
   * - passed=true：状态进入 verified，标记 accepted=true
   * - passed=false：状态回退到 fixing，追加上下文历史
   */
  async verify(id: string, dto: VerifyIssueDto): Promise<Issue> {
    const issue = await this.findOne(id)
    // 操作日志：保存变更前快照
    const beforeSnapshot = OperationLogService.toSnapshot(issue)

    // 致命/严重级别问题强制人工验收
    if ((issue.severity === 'fatal' || issue.severity === 'serious') && dto.mode !== 'user_manual') {
      throw new BadRequestException(
        `严重级别为 ${issue.severity} 的问题必须使用人工验收（user_manual），当前模式：${dto.mode || '未指定'}`
      )
    }

    if (dto.passed) {
      // 验收通过
      issue.status = 'verified'
      issue.accepted = true
      issue.acceptanceMode = dto.mode || issue.acceptanceMode
      issue.fixedAt = new Date()
    } else {
      // 验收未通过：回退到修复中，追加上下文历史
      issue.status = 'fixing'
      issue.accepted = false
      issue.acceptanceMode = dto.mode || issue.acceptanceMode

      if (dto.contextAppend) {
        const entry: IssueContextEntry = {
          timestamp: new Date().toISOString(),
          source: dto.mode || 'unknown',
          content: dto.contextAppend
        }
        issue.appendContextEntry(entry)
      }
    }

    const savedIssue = await this.issueRepository.save(issue)
    await this.operationLogService.logOperation({
      taskId: issue.taskId,
      operationType: 'issue_change',
      before: beforeSnapshot,
      after: OperationLogService.toSnapshot(savedIssue),
      description: `问题验收「${issue.title}」: ${dto.passed ? '通过' : '未通过'}`
    })
    return savedIssue
  }

  /**
   * 检查任务下所有问题是否全部通过验收
   */
  async areAllIssuesAccepted(taskId: string): Promise<boolean> {
    const issues = await this.issueRepository.find({ where: { taskId } })
    return areAllIssuesAcceptedList(issues)
  }

  /**
   * 获取任务下的问题列表（按严重级别排序）
   */
  async findByTaskId(taskId: string): Promise<Issue[]> {
    return this.issueRepository.find({
      where: { taskId },
      order: { order: 'ASC', createdAt: 'ASC' }
    })
  }
}
