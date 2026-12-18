import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common'
import { Repository, IsNull, DataSource, In } from 'typeorm'
import { randomUUID } from 'crypto'
import { Task } from '../../entities/task.entity'
import { TaskDependency } from '../../entities/task-dependency.entity'
import { AcceptanceCriterion } from '../../entities/acceptance-criterion.entity'
import { Issue } from '../../entities/issue.entity'
import { IssueAcceptanceCriterion } from '../../entities/issue-acceptance-criterion.entity'
import { AcceptanceCriteriaService } from '../acceptance-criteria/acceptance-criteria.service'
import { OperationLogService } from '../operation-log/operation-log.service'
import { DataSourceManagerService } from '../../database/data-source-manager.service'
import { taskEventEmitter, TASK_EVENTS } from './task-event-emitter'

/** 验收标准输入项（任务创建/更新时一并传入） */
export interface AcceptanceCriterionInput {
  content: string
  status?: 'pending' | 'passed' | 'rejected'
  order?: number
  notes?: string | null
  requireManualReview?: boolean
}

/** 导出的验收标准节点（剥离 ID 和 taskId，导入时重新生成） */
export interface ExportedAcceptanceCriterion {
  content: string
  status: 'pending' | 'passed' | 'rejected'
  order: number
  notes: string | null
  requireManualReview: boolean
}

/** 导出的问题验收标准节点 */
export interface ExportedIssueAcceptanceCriterion {
  content: string
  status: 'pending' | 'passed' | 'failed'
  order: number
  notes: string | null
}

/** 导出的问题节点 */
export interface ExportedIssue {
  id: string
  title: string
  description: string
  severity: string
  status: string
  acceptanceCriteria: string
  acceptanceCriteriaList: ExportedIssueAcceptanceCriterion[]
  acceptanceMode: string
  accepted: boolean
  contextHistory: string | null
  order: number
}

/** 导出的任务节点（保留原始 ID 用于导入时重建 executionOrder 引用关系） */
export interface ExportedTaskNode {
  id: string
  parentId: string | null
  title: string
  description: string | null
  priority: string
  status: string
  startTime: string | null
  endTime: string | null
  actualStartTime: string | null
  actualEndTime: string | null
  duration: number | null
  order: number
  executionOrder: string | null
  blockDeep: boolean
  progress: number
  tags: string | null
  acceptanceCriteriaList: ExportedAcceptanceCriterion[]
  issues: ExportedIssue[]
  children: ExportedTaskNode[]
}

/** 任务列表查询参数 */
export interface QueryTaskDto {
  /** 父任务 ID：传空字符串查根任务；传具体 ID 查该任务的直接子任务；不传则不过滤 */
  parentId?: string
  /** 按状态筛选 */
  status?: string
  /** 按优先级筛选 */
  priority?: string
  /** 按标题关键词模糊搜索 */
  keyword?: string
  /** 按标签筛选（tags 字段包含该标签） */
  tag?: string
  /** 页码（从 1 开始） */
  page?: number
  /** 每页数量（最大 200） */
  pageSize?: number
}

/** 分页查询结果 */
export interface PaginatedTasks {
  items: Task[]
  total: number
  page: number
  pageSize: number
}

@Injectable()
export class TaskService {
  constructor(
    private readonly dsm: DataSourceManagerService,
    private readonly acceptanceCriteriaService: AcceptanceCriteriaService,
    private readonly operationLogService: OperationLogService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get taskRepository(): Repository<Task> {
    return this.dsm.getRepository(Task)
  }
  private get dependencyRepository(): Repository<TaskDependency> {
    return this.dsm.getRepository(TaskDependency)
  }
  private get criterionRepository(): Repository<AcceptanceCriterion> {
    return this.dsm.getRepository(AcceptanceCriterion)
  }
  private get issueRepository(): Repository<Issue> {
    return this.dsm.getRepository(Issue)
  }
  private get issueCriterionRepository(): Repository<IssueAcceptanceCriterion> {
    return this.dsm.getRepository(IssueAcceptanceCriterion)
  }
  /** 活跃数据源（用于事务等场景） */
  private get dataSource(): DataSource {
    return this.dsm.getActiveDataSource()
  }

  // ===== Task CRUD =====

  /**
   * 任务列表查询：支持 parentId/status/priority/keyword/tag 筛选与分页
   * - parentId: 传空字符串查根任务（parentId 为 null）；传具体 ID 查该任务的直接子任务；不传则不过滤
   * - 不传分页参数时返回所有匹配结果（向后兼容）
   */
  async findAll(query: QueryTaskDto = {}): Promise<PaginatedTasks> {
    const qb = this.taskRepository.createQueryBuilder('task')

    // parentId 筛选
    if (query.parentId !== undefined) {
      if (query.parentId === '') {
        qb.andWhere('task.parentId IS NULL')
      } else {
        qb.andWhere('task.parentId = :parentId', { parentId: query.parentId })
      }
    }

    // status 筛选
    if (query.status) {
      qb.andWhere('task.status = :status', { status: query.status })
    }

    // priority 筛选
    if (query.priority) {
      qb.andWhere('task.priority = :priority', { priority: query.priority })
    }

    // 关键词模糊搜索（标题）
    if (query.keyword) {
      qb.andWhere('task.title LIKE :keyword', { keyword: `%${query.keyword}%` })
    }

    // 标签筛选（tags 字段为 JSON 字符串数组，使用 LIKE 匹配）
    if (query.tag) {
      qb.andWhere('task.tags LIKE :tag', { tag: `%"${query.tag}"%` })
    }

    // 排序：与原逻辑保持一致
    qb.orderBy('task.order', 'ASC').addOrderBy('task.createdAt', 'ASC')

    // 分页处理：不传分页参数时返回所有匹配结果（向后兼容）
    const hasPaging = query.page !== undefined || query.pageSize !== undefined
    const page = query.page && query.page > 0 ? query.page : 1
    const pageSize = query.pageSize && query.pageSize > 0 ? Math.min(query.pageSize, 200) : 50

    if (hasPaging) {
      qb.skip((page - 1) * pageSize).take(pageSize)
    }

    const [items, total] = await qb.getManyAndCount()
    return {
      items,
      total,
      page: hasPaging ? page : 1,
      pageSize: hasPaging ? pageSize : total
    }
  }

  async findOne(id: string): Promise<Task & { children: Task[]; acceptanceCriteriaList: unknown[] }> {
    const task = await this.taskRepository.findOne({
      where: { id }
    })
    if (!task) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }
    const children = await this.taskRepository.find({
      where: { parentId: id },
      order: { order: 'ASC', createdAt: 'ASC' }
    })
    // 附带验收标准列表
    const acceptanceCriteriaList = await this.acceptanceCriteriaService.listByTask(id)
    return { ...task, children, acceptanceCriteriaList }
  }

  async getTaskTree(id: string): Promise<Task & { children: Task[] }> {
    const task = await this.taskRepository.findOne({
      where: { id }
    })
    if (!task) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }
    const children = await this.taskRepository.find({
      where: { parentId: id },
      order: { order: 'ASC', createdAt: 'ASC' }
    })
    const childrenWithTree = await Promise.all(children.map((child) => this.getTaskTree(child.id)))
    return { ...task, children: childrenWithTree }
  }

  async create(
    taskData: Partial<Task> & { acceptanceCriteria?: AcceptanceCriterionInput[] },
    options: { source?: 'mcp' | 'manual' } = {}
  ): Promise<Task> {
    // 剥离验收标准，先创建任务
    const acceptanceCriteriaInput = taskData.acceptanceCriteria
    delete taskData.acceptanceCriteria

    const task = this.taskRepository.create(taskData)
    const saved = await this.taskRepository.save(task)

    // 联动创建验收标准
    if (acceptanceCriteriaInput && acceptanceCriteriaInput.length > 0) {
      await this.acceptanceCriteriaService.batchSave(saved.id, {
        items: acceptanceCriteriaInput.map((item) => ({
          content: item.content,
          status: item.status || 'pending',
          order: item.order ?? 0,
          notes: item.notes ?? null,
          requireManualReview: item.requireManualReview ?? false
        }))
      })
    }

    // 新增子任务后重算父任务进度
    await this.recalcAncestorProgress(saved.parentId)

    taskEventEmitter.emit(TASK_EVENTS.TASK_CREATED, { taskId: saved.id, action: 'created' })

    // 同进程 emit MCP 通知（不依赖 MCP Server 的 HTTP 通知，避免网络错误导致通知丢失）
    // 仅当来源为 MCP 时才 emit，避免手动创建任务也被标记为 MCP 通知
    if (options.source === 'mcp') {
      taskEventEmitter.emit(TASK_EVENTS.MCP_NOTIFICATION, {
        toolName: 'create_task',
        success: true,
        message: `已创建任务「${saved.title}」`,
        taskId: saved.id
      })
    }

    // 操作日志：创建任务
    await this.operationLogService.logOperation({
      taskId: saved.id,
      operationType: 'create',
      after: OperationLogService.toSnapshot(saved),
      description: `创建任务「${saved.title}」`
    })

    return saved
  }

  async update(
    id: string,
    taskData: Partial<Task> & { acceptanceCriteria?: AcceptanceCriterionInput[] },
    options: { source?: 'mcp' | 'manual' } = {}
  ): Promise<Task> {
    // 剥离验收标准
    const acceptanceCriteriaInput = taskData.acceptanceCriteria
    delete taskData.acceptanceCriteria

    const task = await this.taskRepository.findOne({ where: { id } })
    if (!task) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }

    // ===== MCP 来源安全校验 =====
    // 1. 禁止 MCP 修改 progress（进度由 status 自动联动，避免 AI 绕过状态机直接刷进度）
    if (options.source === 'mcp' && taskData.progress !== undefined) {
      throw new BadRequestException(
        'MCP 服务不允许直接修改任务进度（progress）。进度由任务状态自动联动：叶子任务标记 completed 时进度自动置 100，父任务进度由子任务自动计算。'
      )
    }
    // 2. MCP 标记 completed 前校验验收标准：存在未通过的标准时拒绝，引导 AI 改用 submit_acceptance
    if (options.source === 'mcp' && taskData.status === 'completed' && task.status !== 'completed') {
      const criteriaList = await this.acceptanceCriteriaService.listByTask(id)
      if (criteriaList.length > 0) {
        const notPassed = criteriaList.filter((c) => c.status !== 'passed')
        if (notPassed.length > 0) {
          const detail = notPassed
            .map((c) => `${c.id}(${c.status})`)
            .join(', ')
          throw new BadRequestException(
            `存在 ${notPassed.length} 条未通过的验收标准：${detail}。MCP 不得通过 update_task 直接标记完成，请改用 submit_acceptance(taskId, passed, criteriaCheckResult) 提交验收，后端将逐条硬性校验 actualStatus。`
          )
        }
      }
    }

    // ===== parentId 变更校验 =====
    if (taskData.parentId !== undefined && taskData.parentId !== task.parentId) {
      const newParentId = taskData.parentId
      // 防止将任务移动到自身下
      if (newParentId === id) {
        throw new Error('不能将任务移动到自身下')
      }
      // 环检测：新 parentId 不能是当前任务的子孙
      if (newParentId) {
        const descendantIds = await this.collectTaskIdsRecursive([id])
        if (descendantIds.includes(newParentId)) {
          throw new Error('不能将任务移动到其子任务下')
        }
      }
    }

    // ===== 进度自动计算 =====
    // 父任务（有子任务）：progress 由子任务完成情况自动计算，忽略传入值
    // 叶子任务（无子任务）：未显式传 progress 时，按 status 联动
    const children = await this.taskRepository.find({
      where: { parentId: id },
      order: { order: 'ASC', createdAt: 'ASC' }
    })

    if (children.length > 0) {
      // 父任务：progress = 已完成叶子任务数 / 总叶子任务数 × 100
      taskData.progress = await this.calcProgressByLeafTasks(id)
    } else if (taskData.progress === undefined && taskData.status !== undefined) {
      // 叶子任务：按 status 联动 progress
      taskData.progress = this.calcProgressByStatus(taskData.status, task.progress)
    }

    // 记录旧 parentId 和旧 status，用于更新后重算进度和通知
    const oldParentId = task.parentId
    const oldStatus = task.status
    // 操作日志：保存变更前快照
    const beforeSnapshot = OperationLogService.toSnapshot(task)

    Object.assign(task, taskData)

    const saved = await this.taskRepository.save(task)

    // 联动更新验收标准（全量替换语义）
    if (acceptanceCriteriaInput !== undefined) {
      await this.acceptanceCriteriaService.batchSave(id, {
        items: acceptanceCriteriaInput.map((item) => ({
          content: item.content,
          status: item.status || 'pending',
          order: item.order ?? 0,
          notes: item.notes ?? null,
          requireManualReview: item.requireManualReview ?? false
        }))
      })
    }

    // parentId 变更时，需重算旧父任务及其祖先的进度
    if (saved.parentId !== oldParentId) {
      await this.recalcAncestorProgress(oldParentId)
      await this.recalcAncestorProgress(saved.parentId)
    } else {
      // 递归向上重算所有祖先任务的进度
      await this.recalcAncestorProgress(saved.parentId)
    }

    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: saved.id, action: 'updated' })

    // 同进程 emit MCP 通知（不依赖 MCP Server 的 HTTP 通知，避免网络错误导致通知丢失）
    // 仅当来源为 MCP 时才 emit，避免手动更新任务也被标记为 MCP 通知
    if (options.source === 'mcp') {
      let message = `任务「${saved.title}」已更新`
      if (taskData.status && taskData.status !== oldStatus) {
        if (taskData.status === 'completed') {
          message = `任务「${saved.title}」验收通过`
        } else if (taskData.status === 'in_progress' && oldStatus === 'completed') {
          message = `任务「${saved.title}」验收未通过`
        }
      }
      taskEventEmitter.emit(TASK_EVENTS.MCP_NOTIFICATION, {
        toolName: 'update_task',
        success: true,
        message,
        taskId: saved.id
      })
    }

    // 操作日志：根据 status 变化推断 operationType
    let logOperationType = 'update'
    let logDescription = `更新任务「${saved.title}」`
    if (taskData.status !== undefined && taskData.status !== oldStatus) {
      if (taskData.status === 'completed') {
        logOperationType = 'accept'
        logDescription = `任务「${saved.title}」验收通过`
      } else if (taskData.status === 'in_progress' && oldStatus === 'completed') {
        logOperationType = 'status_change'
        logDescription = `任务「${saved.title}」验收打回为进行中`
      } else {
        logOperationType = 'status_change'
        logDescription = `任务「${saved.title}」状态变更: ${oldStatus} → ${taskData.status}`
      }
    }
    await this.operationLogService.logOperation({
      taskId: saved.id,
      operationType: logOperationType,
      before: beforeSnapshot,
      after: OperationLogService.toSnapshot(saved),
      description: logDescription
    })

    return saved
  }

  /**
   * 提交任务验收（专用端点，区分 accept/accept_reject 两种日志类型）
   * - passed=true：任务标记为 completed，进度联动为 100，记录 operationType='accept' 日志
   * - passed=false：任务回退为 in_progress，notes 追加到 description，记录 operationType='accept_reject' 日志
   *
   * 与 update 方法的区别：update 通过 status 变化推断日志类型（accept/status_change），
   * 本方法语义明确，专用于验收提交场景，避免日志类型混淆。
   */
  async submitAcceptance(
    taskId: string,
    passed: boolean,
    notes?: string,
    options: {
      source?: 'mcp' | 'manual'
      criteriaCheckResult?: Array<{
        criterionId: string
        actualStatus: 'passed' | 'rejected' | 'pending'
        evidence?: string
      }>
      acceptanceMode?: 'ai_self' | 'user_spot' | 'user_manual'
    } = {}
  ): Promise<Task> {
    const task = await this.taskRepository.findOne({ where: { id: taskId } })
    if (!task) {
      throw new NotFoundException(`Task with id "${taskId}" not found`)
    }

    // 硬性校验：当传入 criteriaCheckResult 且任意 actualStatus 非 passed 时，拒绝 passed=true
    // 这是为了防止 AI 跳过验收标准检查直接通过验收，强制触发问题清单流程
    if (passed && Array.isArray(options.criteriaCheckResult) && options.criteriaCheckResult.length > 0) {
      const failedCriteria = options.criteriaCheckResult.filter(
        (item) => item.actualStatus !== 'passed'
      )
      if (failedCriteria.length > 0) {
        const failedList = failedCriteria
          .map((item) => `${item.criterionId}(${item.actualStatus})`)
          .join(', ')
        throw new BadRequestException(
          `存在 ${failedCriteria.length} 条未通过的验收标准：${failedList}。不得强制通过验收（passed=true），请改为 passed=false 并通过 create_issue 创建独立问题清单（Issue）追踪每个问题。`
        )
      }
    }

    // MCP 来源 + passed=true 时，强制校验 requireManualReview=true 的验收标准必须传入人工验收说明
    // 需人工验收的标准（UI/视觉/交互类等 AI 无法客观判断的），AI 不得自验代签，
    // 必须在 criteriaCheckResult 中提供非空 evidence 且 evidence 须反映人工验收反馈（包含「用户」或「人工」关键词）
    // 此约束仅作用于 MCP 来源，用户在页面上手动操作不受限制
    if (options.source === 'mcp' && passed) {
      const criteriaList = await this.acceptanceCriteriaService.listByTask(taskId)
      const manualCriteria = criteriaList.filter((c) => c.requireManualReview)
      if (manualCriteria.length > 0) {
        // 必须传入 criteriaCheckResult
        if (!Array.isArray(options.criteriaCheckResult) || options.criteriaCheckResult.length === 0) {
          const manualList = manualCriteria.map((c) => c.id).join(', ')
          throw new BadRequestException(
            `任务包含 ${manualCriteria.length} 条需人工验收的标准（requireManualReview=true）：${manualList}。MCP 通过验收时必须传入 criteriaCheckResult，并为每条人工验收标准提供 evidence 验收说明（须反映人工验收反馈，如「用户人工验收通过」「用户反馈：XX问题」）。`
          )
        }
        // 对每条 requireManualReview=true 的标准，检查 evidence 是否非空且反映人工反馈
        const missingEvidence: string[] = []
        const invalidEvidence: string[] = []
        for (const c of manualCriteria) {
          const result = options.criteriaCheckResult.find((item) => item.criterionId === c.id)
          if (!result) {
            missingEvidence.push(`${c.id}(未在 criteriaCheckResult 中提供)`)
            continue
          }
          const evidence = (result.evidence || '').trim()
          if (!evidence) {
            missingEvidence.push(`${c.id}(evidence 为空)`)
            continue
          }
          // evidence 必须反映人工反馈（包含「用户」或「人工」关键词，避免 AI 自验依据蒙混过关）
          if (!evidence.includes('用户') && !evidence.includes('人工')) {
            invalidEvidence.push(`${c.id}(evidence 未反映人工验收反馈)`)
          }
        }
        if (missingEvidence.length > 0 || invalidEvidence.length > 0) {
          const parts: string[] = []
          if (missingEvidence.length > 0) {
            parts.push(`缺少验收说明：${missingEvidence.join(', ')}`)
          }
          if (invalidEvidence.length > 0) {
            parts.push(`验收说明未反映人工反馈：${invalidEvidence.join(', ')}`)
          }
          throw new BadRequestException(
            `需人工验收的验收标准校验失败：${parts.join('；')}。requireManualReview=true 的标准，其 evidence 必须非空且反映人工验收反馈（须包含「用户」或「人工」关键词，如「用户人工验收通过」「用户反馈：XX问题」）。`
          )
        }
      }
    }

    const beforeSnapshot = OperationLogService.toSnapshot(task)

    if (passed) {
      // 验收通过：标记完成
      task.status = 'completed'
      task.progress = 100
    } else {
      // 验收未通过：回退为进行中，notes 追加到描述
      task.status = 'in_progress'
      if (notes && notes.trim()) {
        const issueNote = `\n\n【验收未通过】${new Date().toISOString()}\n${notes.trim()}`
        task.description = `${task.description || ''}${issueNote}`
      }
    }

    // 记录验收模式
    if (options.acceptanceMode) {
      task.acceptanceMode = options.acceptanceMode
    }

    const saved = await this.taskRepository.save(task)

    // 递归向上重算所有祖先任务的进度
    await this.recalcAncestorProgress(saved.parentId)

    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: saved.id, action: 'updated' })

    // 同进程 emit MCP 通知
    if (options.source === 'mcp') {
      const message = passed
        ? `任务「${saved.title}」验收通过`
        : `任务「${saved.title}」验收未通过`
      taskEventEmitter.emit(TASK_EVENTS.MCP_NOTIFICATION, {
        toolName: 'submit_acceptance',
        success: true,
        message,
        taskId: saved.id
      })
    }

    // 操作日志：区分 accept / accept_reject
    const logOperationType = passed ? 'accept' : 'accept_reject'
    const logDescription = passed
      ? `任务「${saved.title}」验收通过`
      : `任务「${saved.title}」验收未通过${notes ? `：${notes}` : ''}`

    await this.operationLogService.logOperation({
      taskId: saved.id,
      operationType: logOperationType,
      before: beforeSnapshot,
      after: OperationLogService.toSnapshot(saved),
      description: logDescription
    })

    return saved
  }

  /**
   * 基于叶子任务计算父任务进度
   * 进度 = 该分支下已完成叶子任务数 / 所有叶子任务总数 × 100
   * 每个叶子任务权重相等
   */
  private async calcProgressByLeafTasks(taskId: string): Promise<number> {
    const { total, completed } = await this.countLeafTasks(taskId)
    if (total === 0) return 0
    return Math.round((completed / total) * 100)
  }

  /**
   * 递归统计某任务下所有叶子任务的完成情况
   * 叶子任务 = 没有子任务的任务
   */
  private async countLeafTasks(taskId: string): Promise<{ total: number; completed: number }> {
    const children = await this.taskRepository.find({
      where: { parentId: taskId }
    })

    if (children.length === 0) {
      const task = await this.taskRepository.findOne({ where: { id: taskId } })
      const isCompleted = task?.status === 'completed'
      return { total: 1, completed: isCompleted ? 1 : 0 }
    }

    let total = 0
    let completed = 0
    for (const child of children) {
      const result = await this.countLeafTasks(child.id)
      total += result.total
      completed += result.completed
    }
    return { total, completed }
  }

  /**
   * 根据 status 联动叶子任务进度
   * - completed → 100
   * - pending / cancelled → 0
   * - in_progress → 保持原值
   */
  private calcProgressByStatus(status: string, currentProgress: number): number {
    switch (status) {
      case 'completed':
        return 100
      case 'pending':
      case 'cancelled':
        return 0
      case 'in_progress':
      default:
        return currentProgress
    }
  }

  /**
   * 递归向上重算祖先任务进度
   * 父任务进度 = 已完成叶子任务数 / 总叶子任务数 × 100，仅在进度变化时更新并继续向上
   *
   * 进度变化时记录 operationType='progress_recalc' 日志，包含 before/after progress 对比，
   * 避免父任务进度重算被「无变更跳过」逻辑静默吞掉（P0 修复）。
   */
  private async recalcAncestorProgress(parentId: string | null): Promise<void> {
    if (!parentId) return

    const parent = await this.taskRepository.findOne({ where: { id: parentId } })
    if (!parent) return

    const siblings = await this.taskRepository.find({
      where: { parentId: parent.id },
      order: { order: 'ASC', createdAt: 'ASC' }
    })

    if (siblings.length === 0) return

    const newProgress = await this.calcProgressByLeafTasks(parent.id)
    if (parent.progress !== newProgress) {
      // 保存旧进度用于日志 before 快照
      const oldProgress = parent.progress
      const beforeSnapshot = OperationLogService.toSnapshot(parent)

      parent.progress = newProgress
      await this.taskRepository.save(parent)

      // 记录 progress_recalc 日志（包含 before/after progress 字段对比）
      const afterSnapshot = OperationLogService.toSnapshot(parent)
      await this.operationLogService.logOperation({
        taskId: parent.id,
        operationType: 'progress_recalc',
        before: beforeSnapshot,
        after: afterSnapshot,
        description: `父任务进度自动重算：${oldProgress}% → ${newProgress}%`
      })

      await this.recalcAncestorProgress(parent.parentId)
    }
  }

  async remove(id: string): Promise<void> {
    const task = await this.taskRepository.findOne({ where: { id } })
    const parentId = task?.parentId ?? null

    // 先记录父任务删除日志（确保父任务日志时序早于子任务，符合时间轴展示直觉）
    if (task) {
      await this.operationLogService.logOperation({
        taskId: id,
        operationType: 'delete',
        before: OperationLogService.toSnapshot(task),
        description: `删除任务「${task.title}」`
      })
    }

    // 递归删除子任务
    const children = await this.taskRepository.find({ where: { parentId: id } })
    for (const child of children) {
      await this.remove(child.id)
    }

    await this.taskRepository.delete(id)
    // 删除子任务后重算父任务进度
    await this.recalcAncestorProgress(parentId)
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: id, action: 'updated' })
  }

  async getProgress(id: string): Promise<{ id: string; progress: number; weightedProgress: number; children: unknown[] }> {
    const task = await this.taskRepository.findOne({ where: { id } })
    if (!task) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }

    const children = await this.taskRepository.find({ where: { parentId: id } })
    if (children.length === 0) {
      return {
        id,
        progress: task.progress,
        weightedProgress: task.progress,
        children: []
      }
    }

    const childProgresses = await Promise.all(children.map((child) => this.getProgress(child.id)))
    const totalDuration = childProgresses.reduce((sum, cp) => {
      const childTask = children.find((c) => c.id === cp.id)
      return sum + (childTask?.duration || 1)
    }, 0)

    const weightedProgress =
      totalDuration > 0
        ? childProgresses.reduce((sum, cp) => {
            const childTask = children.find((c) => c.id === cp.id)
            const weight = (childTask?.duration || 1) / totalDuration
            return sum + cp.weightedProgress * weight
          }, 0)
        : childProgresses.reduce((sum, cp) => sum + cp.weightedProgress, 0) / childProgresses.length

    return {
      id,
      progress: task.progress,
      weightedProgress: Math.round(weightedProgress * 100) / 100,
      children: childProgresses
    }
  }

  // ===== Dependency CRUD =====

  async findDependencies(taskId: string): Promise<TaskDependency[]> {
    return this.dependencyRepository.find({ where: { taskId } })
  }

  async findDependents(taskId: string): Promise<TaskDependency[]> {
    return this.dependencyRepository.find({ where: { dependsOnTaskId: taskId } })
  }

  async createDependency(taskId: string, dependsOnTaskId: string): Promise<TaskDependency> {
    const dep = this.dependencyRepository.create({ taskId, dependsOnTaskId })
    return this.dependencyRepository.save(dep)
  }

  async deleteDependency(id: string): Promise<void> {
    await this.dependencyRepository.delete(id)
  }

  async findChildren(parentId: string): Promise<Task[]> {
    return this.taskRepository.find({
      where: { parentId },
      order: { order: 'ASC', createdAt: 'ASC' }
    })
  }

  // ===== 批量操作 =====

  /**
   * 批量修改优先级（事务保护）
   */
  async batchUpdatePriority(
    taskIds: string[],
    priority: string
  ): Promise<{ success: boolean; count: number }> {
    if (!taskIds || taskIds.length === 0) {
      throw new Error('taskIds 不能为空')
    }

    // 查询变更前快照（用于操作日志）
    const beforeTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    const beforeMap = new Map(beforeTasks.map((t) => [t.id, t]))

    const result = await this.dataSource.transaction(async (manager) => {
      const result = await manager.update(Task, taskIds, { priority })
      return { success: true, count: result.affected || 0 }
    })

    // 记录操作日志（逐条）
    const afterTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    for (const after of afterTasks) {
      const before = beforeMap.get(after.id)
      if (before) {
        await this.operationLogService.logOperation({
          taskId: after.id,
          operationType: 'update',
          before: OperationLogService.toSnapshot(before),
          after: OperationLogService.toSnapshot(after),
          description: `批量修改优先级：${before.priority} → ${after.priority}`
        })
      }
    }

    return result
  }

  /**
   * 批量修改状态（事务保护）
   * - completed 同步进度为 100，pending 同步进度为 0，其他状态保持原进度
   * - 重算所有受影响父任务的进度
   */
  async batchUpdateStatus(
    taskIds: string[],
    status: string
  ): Promise<{ success: boolean; count: number }> {
    if (!taskIds || taskIds.length === 0) {
      throw new Error('taskIds 不能为空')
    }

    // 查询变更前快照（用于操作日志和父任务进度重算）
    const beforeTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    const beforeMap = new Map(beforeTasks.map((t) => [t.id, t]))
    const parentIds = [
      ...new Set(beforeTasks.map((t) => t.parentId).filter((id): id is string => id !== null))
    ]

    const result = await this.dataSource.transaction(async (manager) => {
      const updateData: { status: string; progress?: number } = { status }
      if (status === 'completed') {
        updateData.progress = 100
      } else if (status === 'pending') {
        updateData.progress = 0
      }
      const result = await manager.update(Task, taskIds, updateData)
      return { success: true, count: result.affected || 0 }
    })

    // 重算所有受影响父任务的进度
    for (const pid of parentIds) {
      await this.recalcAncestorProgress(pid)
    }

    // 记录操作日志（逐条）
    const afterTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    for (const after of afterTasks) {
      const before = beforeMap.get(after.id)
      if (before) {
        await this.operationLogService.logOperation({
          taskId: after.id,
          operationType: 'status_change',
          before: OperationLogService.toSnapshot(before),
          after: OperationLogService.toSnapshot(after),
          description: `批量修改状态：${before.status} → ${after.status}`
        })
      }
    }

    return result
  }

  /**
   * 批量删除（含二次确认，事务保护）
   * - confirm=false 或不传：返回待删除数量，不执行删除
   * - confirm=true：递归删除所有任务及其子任务
   */
  async batchDelete(
    taskIds: string[],
    confirm: boolean
  ): Promise<{ success?: boolean; count: number; needConfirm?: boolean }> {
    if (!taskIds || taskIds.length === 0) {
      throw new Error('taskIds 不能为空')
    }

    // 递归收集所有待删除的任务 ID（含子任务）
    const allIds = await this.collectTaskIdsRecursive(taskIds)

    // 二次确认：未确认时返回待删除数量
    if (!confirm) {
      return { needConfirm: true, count: allIds.length }
    }

    // 删除前查询所有待删除任务的快照（用于操作日志）
    const beforeTasks = await this.taskRepository.find({
      where: { id: In(allIds) }
    })

    // 获取待删除任务的父任务 ID（用于删除后重算进度）
    const parentIds = [
      ...new Set(beforeTasks.map((t) => t.parentId).filter((id): id is string => id !== null))
    ]

    const result = await this.dataSource.transaction(async (manager) => {
      // 先删除关联的依赖关系
      await manager.delete(TaskDependency, { taskId: In(allIds) })
      await manager.delete(TaskDependency, { dependsOnTaskId: In(allIds) })
      // 再删除任务
      const result = await manager.delete(Task, allIds)
      return { success: true, count: result.affected || 0 }
    })

    // 删除后重算所有受影响父任务的进度
    for (const pid of parentIds) {
      await this.recalcAncestorProgress(pid)
    }

    // 记录操作日志（逐条，仅 before 快照）
    for (const before of beforeTasks) {
      await this.operationLogService.logOperation({
        taskId: before.id,
        operationType: 'delete',
        before: OperationLogService.toSnapshot(before),
        description: `批量删除任务「${before.title}」`
      })
    }

    return result
  }

  /**
   * 批量调整标签（事务保护）
   * - replace: 替换标签
   * - add: 追加标签（去重）
   * - remove: 移除指定标签
   */
  async batchUpdateTags(
    taskIds: string[],
    tags: string[],
    mode: 'replace' | 'add' | 'remove'
  ): Promise<{ success: boolean; count: number }> {
    if (!taskIds || taskIds.length === 0) {
      throw new Error('taskIds 不能为空')
    }

    // 查询变更前快照（用于操作日志）
    const beforeTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    const beforeMap = new Map(beforeTasks.map((t) => [t.id, t]))

    const result = await this.dataSource.transaction(async (manager) => {
      const tasks = await manager.find(Task, { where: { id: In(taskIds) } })
      for (const task of tasks) {
        const currentTags = this.parseTags(task.tags)
        let newTags: string[]
        if (mode === 'replace') {
          newTags = [...tags]
        } else if (mode === 'add') {
          newTags = [...new Set([...currentTags, ...tags])]
        } else {
          // remove：移除指定标签
          newTags = currentTags.filter((t) => !tags.includes(t))
        }
        task.tags = newTags.length > 0 ? JSON.stringify(newTags) : null
      }
      await manager.save(tasks)
      return { success: true, count: tasks.length }
    })

    // 记录操作日志（逐条）
    const afterTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    const modeText = mode === 'replace' ? '替换' : mode === 'add' ? '追加' : '移除'
    for (const after of afterTasks) {
      const before = beforeMap.get(after.id)
      if (before) {
        await this.operationLogService.logOperation({
          taskId: after.id,
          operationType: 'update',
          before: OperationLogService.toSnapshot(before),
          after: OperationLogService.toSnapshot(after),
          description: `批量${modeText}标签`
        })
      }
    }

    return result
  }

  /**
   * 批量移动任务（修改 parentId，事务保护）
   * - 防止将任务移动到自身或其子任务下（避免环）
   */
  async batchMove(
    taskIds: string[],
    parentId: string | null
  ): Promise<{ success: boolean; count: number }> {
    if (!taskIds || taskIds.length === 0) {
      throw new Error('taskIds 不能为空')
    }

    // 环检测：parentId 不能是待移动任务自身或其子孙任务
    if (parentId) {
      if (taskIds.includes(parentId)) {
        throw new Error('不能将任务移动到自身下')
      }
      const descendantIds = await this.collectTaskIdsRecursive(taskIds)
      if (descendantIds.includes(parentId)) {
        throw new Error('不能将任务移动到其子任务下')
      }
    }

    // 查询变更前快照（用于操作日志和父任务进度重算）
    const beforeTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    const beforeMap = new Map(beforeTasks.map((t) => [t.id, t]))
    const oldParentIds = [
      ...new Set(beforeTasks.map((t) => t.parentId).filter((id): id is string => id !== null))
    ]

    const result = await this.dataSource.transaction(async (manager) => {
      const result = await manager.update(Task, taskIds, { parentId })
      return { success: true, count: result.affected || 0 }
    })

    // 重算所有受影响的父任务进度（原父任务 + 新父任务）
    const affectedParentIds = [
      ...new Set([
        ...oldParentIds,
        ...(parentId ? [parentId] : [])
      ])
    ]
    for (const pid of affectedParentIds) {
      await this.recalcAncestorProgress(pid)
    }

    // 记录操作日志（逐条）
    const afterTasks = await this.taskRepository.find({
      where: { id: In(taskIds) }
    })
    for (const after of afterTasks) {
      const before = beforeMap.get(after.id)
      if (before) {
        const beforeParent = before.parentId || '根任务'
        const afterParent = after.parentId || '根任务'
        await this.operationLogService.logOperation({
          taskId: after.id,
          operationType: 'update',
          before: OperationLogService.toSnapshot(before),
          after: OperationLogService.toSnapshot(after),
          description: `批量移动任务：父任务 ${beforeParent} → ${afterParent}`
        })
      }
    }

    return result
  }

  /**
   * 解析 tags 字段（JSON 字符串数组）
   */
  private parseTags(tags: string | null): string[] {
    if (!tags) return []
    try {
      const parsed = JSON.parse(tags)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  /**
   * 递归收集任务及其所有子孙任务 ID
   */
  private async collectTaskIdsRecursive(rootIds: string[]): Promise<string[]> {
    const result = [...rootIds]
    const queue = [...rootIds]
    while (queue.length > 0) {
      const currentId = queue.shift()!
      const children = await this.taskRepository.find({
        where: { parentId: currentId },
        select: { id: true }
      })
      for (const child of children) {
        result.push(child.id)
        queue.push(child.id)
      }
    }
    return result
  }

  // ===== 执行流程规划 =====

  /**
   * 修改任务执行流程：更新 executionOrder（子任务执行顺序）和 blockDeep（阻塞深入标记）
   * - executionOrder: 父任务对直接下级任务执行顺序的显式声明，JSON 序列化的 UUID 数组
   *   传 null/空数组清空，回退到 order 字段排序；数组中的 ID 必须是该任务的直接子任务
   * - blockDeep: 阻塞深入标记，true 时查找算法不深入该任务的子任务
   */
  async updateExecutionFlow(
    id: string,
    data: { executionOrder?: string[] | null; blockDeep?: boolean }
  ): Promise<Task> {
    const task = await this.taskRepository.findOne({ where: { id } })
    if (!task) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }

    if (data.executionOrder !== undefined) {
      // 校验：executionOrder 中的 ID 必须是该任务的直接子任务
      if (data.executionOrder === null || data.executionOrder.length === 0) {
        task.executionOrder = null
      } else {
        const children = await this.taskRepository.find({ where: { parentId: id } })
        const childIds = new Set(children.map((c) => c.id))
        const invalidIds = data.executionOrder.filter((cid) => !childIds.has(cid))
        if (invalidIds.length > 0) {
          throw new Error(
            `executionOrder 中存在不属于该任务直接子任务的 ID: ${invalidIds.join(', ')}`
          )
        }
        task.executionOrder = JSON.stringify(data.executionOrder)
      }
    }

    if (data.blockDeep !== undefined) {
      task.blockDeep = data.blockDeep
    }

    const saved = await this.taskRepository.save(task)
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: id, action: 'updated' })
    return saved
  }

  /**
   * 解析任务的 executionOrder 字段，返回有序的子任务列表
   * - executionOrder 为空或解析失败：回退到 order ASC, createdAt ASC
   * - executionOrder 中遗漏的子任务按 order 排序追加到末尾
   * - executionOrder 中无效的 ID 被跳过
   */
  private resolveExecutionOrder(parentTask: Task, children: Task[]): Task[] {
    if (!parentTask.executionOrder || parentTask.executionOrder === '[]') {
      return [...children].sort(
        (a, b) => a.order - b.order || a.createdAt.getTime() - b.createdAt.getTime()
      )
    }

    let orderedIds: string[]
    try {
      orderedIds = JSON.parse(parentTask.executionOrder) as string[]
      if (!Array.isArray(orderedIds)) throw new Error('not array')
    } catch {
      return [...children].sort(
        (a, b) => a.order - b.order || a.createdAt.getTime() - b.createdAt.getTime()
      )
    }

    const result: Task[] = []
    const remaining = [...children]

    for (const id of orderedIds) {
      const idx = remaining.findIndex((c) => c.id === id)
      if (idx >= 0) {
        result.push(remaining[idx])
        remaining.splice(idx, 1)
      }
    }

    if (remaining.length > 0) {
      remaining.sort(
        (a, b) => a.order - b.order || a.createdAt.getTime() - b.createdAt.getTime()
      )
      result.push(...remaining)
    }

    return result
  }

  // ===== 项目导入导出 =====

  /**
   * 导出项目（根任务及其所有子任务、验收标准）为可序列化的 JSON 结构
   * - 递归获取任务树
   * - 每个任务附带其验收标准列表
   * - 保留原始 ID 用于导入时的引用关系重建（如 executionOrder）
   *
   * @param rootTaskId 根任务 ID
   * @returns 导出数据结构
   */
  async exportProject(rootTaskId: string): Promise<{
    version: string
    exportedAt: string
    project: ExportedTaskNode
  }> {
    const rootTask = await this.taskRepository.findOne({ where: { id: rootTaskId } })
    if (!rootTask) {
      throw new NotFoundException(`Task with id "${rootTaskId}" not found`)
    }

    const projectNode = await this.buildExportNode(rootTask)

    return {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      project: projectNode
    }
  }

  /**
   * 递归构建导出节点（任务 + 验收标准 + 问题清单 + 子任务）
   */
  private async buildExportNode(task: Task): Promise<ExportedTaskNode> {
    const acceptanceCriteriaList = await this.acceptanceCriteriaService.listByTask(task.id)

    // 加载问题清单及其验收标准
    const issues = await this.issueRepository.find({
      where: { taskId: task.id },
      order: { order: 'ASC', createdAt: 'ASC' }
    })
    const issueIds = issues.map((i) => i.id)
    const issueCriteriaMap = new Map<string, ExportedIssueAcceptanceCriterion[]>()
    if (issueIds.length > 0) {
      const allIssueCriteria = await this.issueCriterionRepository.find({
        where: { issueId: In(issueIds) },
        order: { order: 'ASC' }
      })
      for (const criterion of allIssueCriteria) {
        if (!issueCriteriaMap.has(criterion.issueId)) {
          issueCriteriaMap.set(criterion.issueId, [])
        }
        issueCriteriaMap.get(criterion.issueId)!.push({
          content: criterion.content,
          status: criterion.status,
          order: criterion.order,
          notes: criterion.notes
        })
      }
    }

    const children = await this.taskRepository.find({
      where: { parentId: task.id },
      order: { order: 'ASC', createdAt: 'ASC' }
    })

    const childNodes = await Promise.all(children.map((child) => this.buildExportNode(child)))

    return {
      id: task.id,
      parentId: task.parentId,
      title: task.title,
      description: task.description,
      priority: task.priority,
      status: task.status,
      startTime: task.startTime ? task.startTime.toISOString() : null,
      endTime: task.endTime ? task.endTime.toISOString() : null,
      actualStartTime: task.actualStartTime ? task.actualStartTime.toISOString() : null,
      actualEndTime: task.actualEndTime ? task.actualEndTime.toISOString() : null,
      duration: task.duration,
      order: task.order,
      executionOrder: task.executionOrder,
      blockDeep: task.blockDeep,
      progress: task.progress,
      tags: task.tags,
      acceptanceCriteriaList: acceptanceCriteriaList.map((c) => ({
        content: c.content,
        status: c.status,
        order: c.order,
        notes: c.notes,
        requireManualReview: c.requireManualReview
      })),
      issues: issues.map((issue) => ({
        id: issue.id,
        title: issue.title,
        description: issue.description,
        severity: issue.severity,
        status: issue.status,
        acceptanceCriteria: issue.acceptanceCriteria || '',
        acceptanceCriteriaList: issueCriteriaMap.get(issue.id) || [],
        acceptanceMode: issue.acceptanceMode,
        accepted: issue.accepted,
        contextHistory: issue.contextHistory,
        order: issue.order
      })),
      children: childNodes
    }
  }

  /**
   * 导入项目（追加导入，生成新项目）
   * - 校验导入数据合法性
   * - 生成新的 ID 映射，保留原始引用关系（executionOrder）
   * - 保留原始状态、进度、验收状态及问题清单
   * - 事务保护，失败回滚
   *
   * @param data 导入数据
   * @returns 导入结果（新项目 ID、任务总数）
   */
  async importProject(data: unknown): Promise<{
    success: boolean
    projectId: string
    taskCount: number
  }> {
    // 校验数据合法性
    const projectNode = this.validateImportData(data)

    return this.dataSource.transaction(async (manager) => {
      const taskRepo = manager.getRepository(Task)
      const criterionRepo = manager.getRepository(AcceptanceCriterion)
      const issueRepo = manager.getRepository(Issue)
      const issueCriterionRepo = manager.getRepository(IssueAcceptanceCriterion)

      // ID 映射表：原始任务 ID → 新任务 ID（用于重建 executionOrder 引用）
      const idMap = new Map<string, string>()
      // ID 映射表：原始 Issue ID → 新 Issue ID
      const issueIdMap = new Map<string, string>()
      let taskCount = 0

      // 待更新 executionOrder 的任务列表：[新任务 ID, 原始 executionOrder]
      const pendingExecutionOrder: Array<{ taskId: string; originalExecutionOrder: string }> = []

      /**
       * 递归创建任务及其子任务
       * 返回新创建的根任务 ID
       *
       * 注意：executionOrder 需要在所有子任务创建完成后才能映射，
       * 因此先记录待更新的 executionOrder，最后统一更新。
       */
      const createTaskRecursive = async (
        node: ExportedTaskNode,
        newParentId: string | null
      ): Promise<string> => {
        const newId = randomUUID()
        idMap.set(node.id, newId)

        // 创建任务（executionOrder 先置空，后续统一更新）
        const task = new Task()
        Object.assign(task, {
          id: newId,
          parentId: newParentId,
          title: node.title,
          description: node.description,
          priority: node.priority || 'medium',
          status: node.status || 'pending',
          startTime: null,
          endTime: null,
          actualStartTime: null,
          actualEndTime: null,
          duration: node.duration,
          order: node.order ?? 0,
          executionOrder: null, // 先置空，后续统一更新
          blockDeep: node.blockDeep ?? false,
          progress: node.progress ?? 0,
          tags: node.tags
        })
        await taskRepo.save(task)
        taskCount++

        // 记录待更新的 executionOrder
        if (node.executionOrder) {
          pendingExecutionOrder.push({ taskId: newId, originalExecutionOrder: node.executionOrder })
        }

        // 创建验收标准（保留原始状态）
        if (node.acceptanceCriteriaList && node.acceptanceCriteriaList.length > 0) {
          const criteria = node.acceptanceCriteriaList.map((c, idx) =>
            criterionRepo.create({
              taskId: newId,
              content: c.content,
              status: c.status || 'pending',
              order: c.order ?? idx,
              notes: c.notes ?? null,
              requireManualReview: c.requireManualReview ?? false
            })
          )
          await criterionRepo.save(criteria)
        }

        // 导入问题清单（保留原始状态）
        if (node.issues && node.issues.length > 0) {
          for (const exportedIssue of node.issues) {
            const newIssueId = randomUUID()
            issueIdMap.set(exportedIssue.id, newIssueId)

            const issue = new Issue()
            Object.assign(issue, {
              id: newIssueId,
              taskId: newId,
              title: exportedIssue.title,
              description: exportedIssue.description,
              severity: exportedIssue.severity || 'normal',
              status: exportedIssue.status || 'pending',
              acceptanceCriteria: exportedIssue.acceptanceCriteria || '',
              acceptanceMode: exportedIssue.acceptanceMode || 'ai_self',
              accepted: exportedIssue.accepted ?? false,
              contextHistory: exportedIssue.contextHistory || null,
              order: exportedIssue.order ?? 0
            })
            await issueRepo.save(issue)

            // 导入问题的验收标准
            if (exportedIssue.acceptanceCriteriaList && exportedIssue.acceptanceCriteriaList.length > 0) {
              const issueCriteria = exportedIssue.acceptanceCriteriaList.map((ic, idx) =>
                issueCriterionRepo.create({
                  issueId: newIssueId,
                  content: ic.content,
                  status: ic.status || 'pending',
                  order: ic.order ?? idx,
                  notes: ic.notes ?? null
                })
              )
              await issueCriterionRepo.save(issueCriteria)
            }
          }
        }

        // 递归创建子任务
        if (node.children && node.children.length > 0) {
          for (const child of node.children) {
            await createTaskRecursive(child, newId)
          }
        }

        return newId
      }

      const newProjectId = await createTaskRecursive(projectNode, null)

      // 所有任务创建完成后，统一更新 executionOrder（此时 idMap 已完整）
      for (const item of pendingExecutionOrder) {
        try {
          const originalIds = JSON.parse(item.originalExecutionOrder) as string[]
          const newIds = originalIds
            .map((oid) => idMap.get(oid))
            .filter((nid): nid is string => Boolean(nid))
          if (newIds.length > 0) {
            await taskRepo.update(item.taskId, { executionOrder: JSON.stringify(newIds) })
          }
        } catch {
          // executionOrder 解析失败，跳过更新
        }
      }

      return {
        success: true,
        projectId: newProjectId,
        taskCount
      }
    })
  }

  /**
   * 校验导入数据合法性
   * - 顶层结构：{ version, project }
   * - project 字段为任务节点，必填字段：title
   * - 递归校验子任务结构
   *
   * @throws Error 数据不合法时抛出异常
   */
  private validateImportData(data: unknown): ExportedTaskNode {
    if (!data || typeof data !== 'object') {
      throw new Error('导入数据格式错误：根节点必须为对象')
    }

    const root = data as Record<string, unknown>

    if (!root.project || typeof root.project !== 'object') {
      throw new Error('导入数据格式错误：缺少 project 字段或字段类型不正确')
    }

    const project = root.project as ExportedTaskNode

    // 校验必填字段
    if (!project.title || typeof project.title !== 'string' || project.title.trim() === '') {
      throw new Error('导入数据格式错误：项目标题（title）不能为空')
    }

    // 递归校验子任务
    this.validateTaskNodeRecursive(project, 'project')

    return project
  }

  /**
   * 递归校验任务节点
   */
  private validateTaskNodeRecursive(node: ExportedTaskNode, path: string): void {
    if (!node.title || typeof node.title !== 'string' || node.title.trim() === '') {
      throw new Error(`导入数据格式错误：${path} 的标题（title）不能为空`)
    }

    // 校验 status（可选，若存在必须为合法值）
    if (node.status !== undefined && !['pending', 'in_progress', 'completed', 'cancelled'].includes(node.status)) {
      throw new Error(`导入数据格式错误：${path} 的状态（status）不合法`)
    }

    // 校验 priority（可选，若存在必须为合法值）
    if (node.priority !== undefined && !['low', 'medium', 'high'].includes(node.priority)) {
      throw new Error(`导入数据格式错误：${path} 的优先级（priority）不合法`)
    }

    // 校验验收标准
    if (node.acceptanceCriteriaList !== undefined) {
      if (!Array.isArray(node.acceptanceCriteriaList)) {
        throw new Error(`导入数据格式错误：${path} 的验收标准列表必须为数组`)
      }
      node.acceptanceCriteriaList.forEach((c, idx) => {
        if (!c.content || typeof c.content !== 'string' || c.content.trim() === '') {
          throw new Error(`导入数据格式错误：${path} 的第 ${idx + 1} 条验收标准内容不能为空`)
        }
      })
    }

    // 递归校验子任务
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) {
        throw new Error(`导入数据格式错误：${path} 的子任务列表必须为数组`)
      }
      node.children.forEach((child, idx) => {
        this.validateTaskNodeRecursive(child, `${path}.children[${idx}]`)
      })
    }
  }

  /**
   * 混合策略查找算法：从根任务逐层向下查找当前应执行的未完成叶子任务
   * - 深度优先：优先深入子任务层
   * - 支持阻塞：blockDeep=true 的任务不深入，直接返回
   * - 支持回溯：某层全部完成时回溯到上一层
   */
  private async findNextInTask(
    currentTask: Task,
    currentPath: Array<{ id: string; title: string; status: string }>,
    depth: number
  ): Promise<{ task: Task | null; path: Array<{ id: string; title: string; status: string }> }> {
    // 防止递归过深
    if (depth > 20) {
      return { task: currentTask, path: currentPath }
    }

    // 分支1：叶子节点判定（无下级任务）
    const children = await this.taskRepository.find({
      where: { parentId: currentTask.id },
      order: { order: 'ASC', createdAt: 'ASC' }
    })

    if (children.length === 0) {
      if (currentTask.status === 'pending' || currentTask.status === 'in_progress') {
        return { task: currentTask, path: currentPath }
      }
      return { task: null, path: [] }
    }

    // 分支2：阻塞返回（blockDeep=true 且未完成）
    if (currentTask.blockDeep) {
      if (currentTask.status === 'pending' || currentTask.status === 'in_progress') {
        return { task: currentTask, path: currentPath }
      }
      return { task: null, path: [] }
    }

    // 分支3：按 executionOrder 顺序遍历子任务
    const orderedChildren = this.resolveExecutionOrder(currentTask, children)

    for (const child of orderedChildren) {
      // 跳过已完成的子任务
      if (child.status === 'completed' || child.status === 'cancelled') {
        continue
      }

      // 分支4：递归向下
      const childPath = [
        ...currentPath,
        { id: child.id, title: child.title, status: child.status }
      ]
      const result = await this.findNextInTask(child, childPath, depth + 1)
      if (result.task) {
        return result
      }

      // 子任务的所有下级都已完成，但子任务自身可能未完成
      if (child.status === 'pending' || child.status === 'in_progress') {
        return { task: child, path: childPath }
      }
    }

    // 分支5：全部子任务已完成，回溯上一层
    return { task: null, path: [] }
  }

  /**
   * 获取下一个待执行的任务（混合策略递归查找）
   */
  async findNextTask(
    rootTaskId: string,
    includePath: boolean = false
  ): Promise<{
    message: string
    task: Task | null
    path?: Array<{ id: string; title: string; status: string }>
  }> {
    // 无 rootTaskId 时，查找第一个未完成的根任务作为入口
    if (!rootTaskId) {
      const rootTasks = await this.taskRepository.find({
        where: { parentId: IsNull() },
        order: { order: 'ASC', createdAt: 'ASC' }
      })
      const unfinishedRoot = rootTasks.find(
        (t) => t.status === 'pending' || t.status === 'in_progress'
      )
      if (!unfinishedRoot) {
        return { message: '没有待执行的任务', task: null, path: [] }
      }
      const result = await this.findNextInTask(
        unfinishedRoot,
        [{ id: unfinishedRoot.id, title: unfinishedRoot.title, status: unfinishedRoot.status }],
        0
      )
      return {
        message: result.task ? '找到待执行任务' : '没有待执行的任务',
        task: result.task,
        path: includePath ? result.path : undefined
      }
    }

    const rootTask = await this.taskRepository.findOne({ where: { id: rootTaskId } })
    if (!rootTask) {
      return { message: '根任务不存在', task: null, path: [] }
    }

    if (rootTask.status === 'completed' || rootTask.status === 'cancelled') {
      return { message: '没有待执行的任务', task: null, path: [] }
    }

    const result = await this.findNextInTask(
      rootTask,
      [{ id: rootTask.id, title: rootTask.title, status: rootTask.status }],
      0
    )

    return {
      message: result.task ? '找到待执行任务' : '没有待执行的任务',
      task: result.task,
      path: includePath ? result.path : undefined
    }
  }
}
