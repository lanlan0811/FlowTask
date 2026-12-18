import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { Repository, DataSource, In, EntityManager } from 'typeorm'
import { randomUUID } from 'crypto'
import { Task } from '../../entities/task.entity'
import { TaskDependency } from '../../entities/task-dependency.entity'
import { AcceptanceCriterion } from '../../entities/acceptance-criterion.entity'
import { Issue } from '../../entities/issue.entity'
import { IssueAcceptanceCriterion } from '../../entities/issue-acceptance-criterion.entity'
import { AcceptanceCriteriaService } from '../acceptance-criteria/acceptance-criteria.service'
import { OperationLogService } from '../operation-log/operation-log.service'
import { taskEventEmitter, TASK_EVENTS } from './task-event-emitter'
import { CreateTaskDto, UpdateTaskDto } from './task.dto'
import {
  findNextCandidate,
  validateNewDependency,
  ROOT_KEY,
  SchedulerTask
} from './task-scheduler'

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

/** 事务内收集的进度重算日志条目（提交后统一写入操作日志） */
interface ProgressLogEntry {
  taskId: string
  operationType: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  description: string
}

/** 单次子树进度节点 */
interface ProgressNode {
  id: string
  progress: number
  weightedProgress: number
  children: ProgressNode[]
}

@Injectable()
export class TaskService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly acceptanceCriteriaService: AcceptanceCriteriaService,
    private readonly operationLogService: OperationLogService
  ) {}

  /** 任务仓储 */
  private get taskRepository(): Repository<Task> {
    return this.dataSource.getRepository(Task)
  }
  private get dependencyRepository(): Repository<TaskDependency> {
    return this.dataSource.getRepository(TaskDependency)
  }
  private get criterionRepository(): Repository<AcceptanceCriterion> {
    return this.dataSource.getRepository(AcceptanceCriterion)
  }
  private get issueRepository(): Repository<Issue> {
    return this.dataSource.getRepository(Issue)
  }
  private get issueCriterionRepository(): Repository<IssueAcceptanceCriterion> {
    return this.dataSource.getRepository(IssueAcceptanceCriterion)
  }

  // ===== 内部工具 =====

  /**
   * 从 DTO 中提取允许写入任务的字段（白名单），并做标签/日期规范化
   * - 明确排除 id/createdAt/updatedAt/acceptanceMode/executionOrder/acceptanceCriteria（单独处理）
   */
  private pickTaskFields(dto: CreateTaskDto | UpdateTaskDto): Partial<Task> {
    const payload: Partial<Task> = {}
    const allowedFields = [
      'title',
      'description',
      'parentId',
      'priority',
      'status',
      'startTime',
      'endTime',
      'actualStartTime',
      'actualEndTime',
      'duration',
      'order',
      'blockDeep',
      'progress',
      'tags',
      'projectId'
    ] as const

    const source = dto as Record<string, unknown>
    for (const field of allowedFields) {
      if (source[field] === undefined) continue
      ;(payload as Record<string, unknown>)[field] = source[field]
    }

    // 空字符串 parentId 归一化为 null（根任务）
    if (typeof payload.parentId === 'string' && payload.parentId.trim() === '') {
      payload.parentId = null
    }

    // 日期字段：字符串转为 Date 对象，空字符串由 DTO 转为 null
    for (const field of ['startTime', 'endTime', 'actualStartTime', 'actualEndTime'] as const) {
      const value = payload[field]
      if (typeof value === 'string') {
        const date = new Date(value)
        if (Number.isNaN(date.getTime())) {
          throw new BadRequestException(`${field} 不是合法的日期时间`)
        }
        ;(payload as Record<string, unknown>)[field] = date
      }
    }

    // 标签字段：字符串保持（JSON 数组字符串），数组序列化，空字符串清空
    if (payload.tags !== undefined) {
      const rawTags = payload.tags as unknown
      if (rawTags === null) {
        payload.tags = null
      } else if (Array.isArray(rawTags)) {
        payload.tags = JSON.stringify(rawTags)
      } else if (typeof rawTags === 'string') {
        payload.tags = rawTags.trim() === '' ? null : rawTags
      } else {
        throw new BadRequestException('tags 必须为字符串数组或 JSON 字符串')
      }
    }

    return payload
  }

  /**
   * 规范化并校验 executionOrder 入参（支持 JSON 字符串或字符串数组）
   * 返回 null 表示清空；undefined 表示未传
   */
  private async normalizeExecutionOrder(
    id: string,
    raw: string | string[] | null | undefined,
    manager?: EntityManager
  ): Promise<string | null | undefined> {
    if (raw === undefined) return undefined
    if (raw === null) return null

    let ids: unknown
    if (typeof raw === 'string') {
      if (raw.trim() === '') return null
      try {
        ids = JSON.parse(raw)
      } catch {
        throw new BadRequestException('executionOrder 必须为合法的 JSON 字符串数组')
      }
    } else {
      ids = raw
    }

    if (!Array.isArray(ids) || ids.some((item) => typeof item !== 'string')) {
      throw new BadRequestException('executionOrder 必须为字符串数组')
    }
    if (ids.length === 0) return null

    const repo = manager ? manager.getRepository(Task) : this.taskRepository
    const children = await repo.find({ where: { parentId: id }, select: { id: true } })
    const childIds = new Set(children.map((c) => c.id))
    const invalidIds = (ids as string[]).filter((cid) => !childIds.has(cid))
    if (invalidIds.length > 0) {
      throw new BadRequestException(
        `executionOrder 中存在不属于该任务直接子任务的 ID: ${[...new Set(invalidIds)].join(', ')}`
      )
    }

    // 去重并保留首次出现顺序
    return JSON.stringify([...new Set(ids as string[])])
  }

  /**
   * 载入全部任务并建立索引（一次查询，避免 N+1）
   */
  private async loadAllTasks(manager?: EntityManager): Promise<{
    tasks: Task[]
    byId: Map<string, Task>
    childrenByParent: Map<string, Task[]>
  }> {
    const repo = manager ? manager.getRepository(Task) : this.taskRepository
    const tasks = await repo.find({ order: { order: 'ASC', createdAt: 'ASC' } })
    const byId = new Map<string, Task>()
    const childrenByParent = new Map<string, Task[]>()
    for (const task of tasks) {
      byId.set(task.id, task)
      if (task.parentId) {
        const list = childrenByParent.get(task.parentId) ?? []
        list.push(task)
        childrenByParent.set(task.parentId, list)
      }
    }
    return { tasks, byId, childrenByParent }
  }

  /**
   * 计算某任务子树中叶子任务的完成进度
   * 进度 = 已完成叶子任务数 / 叶子任务总数 × 100
   */
  private computeLeafProgress(
    taskId: string,
    byId: Map<string, Task>,
    childrenByParent: Map<string, Task[]>,
    visited: Set<string> = new Set()
  ): { total: number; completed: number } {
    if (visited.has(taskId)) return { total: 0, completed: 0 }
    visited.add(taskId)
    const children = childrenByParent.get(taskId) ?? []
    if (children.length === 0) {
      const task = byId.get(taskId)
      return { total: 1, completed: task?.status === 'completed' ? 1 : 0 }
    }
    let total = 0
    let completed = 0
    for (const child of children) {
      const res = this.computeLeafProgress(child.id, byId, childrenByParent, visited)
      total += res.total
      completed += res.completed
    }
    return { total, completed }
  }

  private calcLeafProgressNumber(
    taskId: string,
    byId: Map<string, Task>,
    childrenByParent: Map<string, Task[]>
  ): number {
    const { total, completed } = this.computeLeafProgress(taskId, byId, childrenByParent)
    if (total === 0) return 0
    return Math.round((completed / total) * 100)
  }

  /**
   * 递归重算祖先任务进度（在内存中完成叶子统计）
   * - 返回进度变化日志条目，由调用方决定事务内暂存或提交后写入
   * - 若传入 manager 则使用事务内仓储，保证与任务变更同事务
   */
  private async recalcAncestorProgress(
    parentId: string | null,
    manager?: EntityManager
  ): Promise<ProgressLogEntry[]> {
    if (!parentId) return []

    const repo = manager ? manager.getRepository(Task) : this.taskRepository
    const { tasks, byId, childrenByParent } = await this.loadAllTasks(manager)
    void tasks
    const pendingLogs: ProgressLogEntry[] = []
    const processed = new Set<string>()
    let currentId: string | null = parentId

    while (currentId && !processed.has(currentId)) {
      processed.add(currentId)
      const parent = byId.get(currentId)
      if (!parent) break
      const children = childrenByParent.get(parent.id) ?? []
      if (children.length === 0) break

      const newProgress = this.calcLeafProgressNumber(parent.id, byId, childrenByParent)
      if (parent.progress === newProgress) break

      const oldProgress = parent.progress
      const beforeSnapshot = OperationLogService.toSnapshot(parent)
      parent.progress = newProgress
      await repo.save(parent)
      pendingLogs.push({
        taskId: parent.id,
        operationType: 'progress_recalc',
        before: beforeSnapshot,
        after: OperationLogService.toSnapshot(parent),
        description: `父任务进度自动重算：${oldProgress}% → ${newProgress}%`
      })
      currentId = parent.parentId
    }

    return pendingLogs
  }

  /** 批量写入进度重算日志（失败不阻塞主流程由 OperationLogService 保证） */
  private async writeProgressLogs(logs: ProgressLogEntry[]): Promise<void> {
    for (const log of logs) {
      await this.operationLogService.logOperation(log)
    }
  }

  /** 基于当前全量任务计算某任务的叶子进度（供事务中使用） */
  private async calcProgressByLeafTasks(taskId: string, manager?: EntityManager): Promise<number> {
    const { byId, childrenByParent } = await this.loadAllTasks(manager)
    return this.calcLeafProgressNumber(taskId, byId, childrenByParent)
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
    const { byId, childrenByParent } = await this.loadAllTasks()
    const root = byId.get(id)
    if (!root) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }

    const buildNode = (task: Task, path: Set<string>): Task & { children: Task[] } => {
      const nextPath = new Set(path)
      nextPath.add(task.id)
      const children = (childrenByParent.get(task.id) ?? [])
        .filter((child) => !nextPath.has(child.id))
        .map((child) => buildNode(child, nextPath))
      return { ...task, children }
    }

    return buildNode(root, new Set())
  }

  async create(
    taskData: CreateTaskDto,
    options: { source?: 'mcp' | 'manual' } = {}
  ): Promise<Task> {
    const acceptanceCriteriaInput = taskData.acceptanceCriteria
    const payload = this.pickTaskFields(taskData)

    // executionOrder 仅用于父任务对直接子任务排序，新任务创建时没有子任务
    if (taskData.executionOrder !== undefined && taskData.executionOrder !== null) {
      const raw = taskData.executionOrder
      const empty = raw === '[]' || raw === '' || (Array.isArray(raw) && raw.length === 0)
      if (!empty) {
        throw new BadRequestException('新建任务时不能设置 executionOrder（该字段属于已有子任务的父任务）')
      }
    }

    if (payload.parentId) {
      const parent = await this.taskRepository.findOne({ where: { id: payload.parentId } })
      if (!parent) {
        throw new BadRequestException(`父任务 "${payload.parentId}" 不存在`)
      }
    }

    const { saved, progressLogs } = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Task)
      const task = repo.create(payload)
      const savedTask = await repo.save(task)

      if (acceptanceCriteriaInput && acceptanceCriteriaInput.length > 0) {
        await this.acceptanceCriteriaService.batchSaveWithManager(manager, savedTask.id, {
          items: acceptanceCriteriaInput.map((item) => ({
            content: item.content,
            status: item.status || 'pending',
            order: item.order ?? 0,
            notes: item.notes ?? null,
            requireManualReview: item.requireManualReview ?? false
          }))
        })
      }

      const logs = await this.recalcAncestorProgress(savedTask.parentId, manager)
      return { saved: savedTask, progressLogs: logs }
    })

    await this.writeProgressLogs(progressLogs)

    if (acceptanceCriteriaInput && acceptanceCriteriaInput.length > 0) {
      await this.operationLogService.logOperation({
        taskId: saved.id,
        operationType: 'acceptance_criteria_change',
        description: `创建任务时批量保存验收标准（共 ${acceptanceCriteriaInput.length} 条）`
      })
    }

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
    taskData: UpdateTaskDto,
    options: { source?: 'mcp' | 'manual' } = {}
  ): Promise<Task> {
    const acceptanceCriteriaInput = taskData.acceptanceCriteria
    const payload = this.pickTaskFields(taskData)

    const task = await this.taskRepository.findOne({ where: { id } })
    if (!task) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }

    // ===== MCP 来源安全校验 =====
    // 1. 禁止 MCP 修改 progress（进度由 status 自动联动，避免 AI 绕过状态机直接刷进度）
    if (options.source === 'mcp' && payload.progress !== undefined) {
      throw new BadRequestException(
        'MCP 服务不允许直接修改任务进度（progress）。进度由任务状态自动联动：叶子任务标记 completed 时进度自动置 100，父任务进度由子任务自动计算。'
      )
    }
    // 2. MCP 标记 completed 前校验验收标准：存在未通过的标准时拒绝，引导 AI 改用 submit_acceptance
    if (options.source === 'mcp' && payload.status === 'completed' && task.status !== 'completed') {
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
    if (payload.parentId !== undefined && payload.parentId !== task.parentId) {
      const newParentId = payload.parentId ?? null
      // 防止将任务移动到自身下
      if (newParentId === id) {
        throw new BadRequestException('不能将任务移动到自身下')
      }
      // 环检测：新 parentId 不能是当前任务的子孙
      if (newParentId) {
        const newParent = await this.taskRepository.findOne({ where: { id: newParentId } })
        if (!newParent) {
          throw new BadRequestException(`父任务 "${newParentId}" 不存在`)
        }
        const descendantIds = await this.collectTaskIdsRecursive([id])
        if (descendantIds.includes(newParentId)) {
          throw new BadRequestException('不能将任务移动到其子任务下')
        }
      }
    }

    // 记录旧 parentId 和旧 status，用于更新后重算进度和通知
    const oldParentId = task.parentId ?? null
    const oldStatus = task.status
    // 操作日志：保存变更前快照
    const beforeSnapshot = OperationLogService.toSnapshot(task)

    const { saved, progressLogs, criteriaReplaced } = await this.dataSource.transaction(
      async (manager) => {
        const repo = manager.getRepository(Task)
        const current = await repo.findOne({ where: { id } })
        if (!current) {
          throw new NotFoundException(`Task with id "${id}" not found`)
        }

        // ===== 进度自动计算 =====
        // 父任务（有子任务）：progress 由子任务完成情况自动计算，忽略传入值
        // 叶子任务（无子任务）：未显式传 progress 时，按 status 联动
        const children = await repo.find({ where: { parentId: id } })
        if (children.length > 0) {
          payload.progress = await this.calcProgressByLeafTasks(id, manager)
        } else if (payload.progress === undefined && payload.status !== undefined) {
          payload.progress = this.calcProgressByStatus(payload.status, current.progress)
        }

        // executionOrder 规范化校验
        if (taskData.executionOrder !== undefined) {
          const normalized = await this.normalizeExecutionOrder(id, taskData.executionOrder, manager)
          if (normalized !== undefined) {
            current.executionOrder = normalized
          }
        }

        Object.assign(current, payload)
        const savedTask = await repo.save(current)

        // 联动更新验收标准（全量替换语义）
        if (acceptanceCriteriaInput !== undefined) {
          await this.acceptanceCriteriaService.batchSaveWithManager(manager, id, {
            items: acceptanceCriteriaInput.map((item) => ({
              content: item.content,
              status: item.status || 'pending',
              order: item.order ?? 0,
              notes: item.notes ?? null,
              requireManualReview: item.requireManualReview ?? false
            }))
          })
        }

        const logs: ProgressLogEntry[] = []
        if (savedTask.parentId !== oldParentId) {
          logs.push(...(await this.recalcAncestorProgress(oldParentId, manager)))
          logs.push(...(await this.recalcAncestorProgress(savedTask.parentId, manager)))
        } else {
          logs.push(...(await this.recalcAncestorProgress(savedTask.parentId, manager)))
        }

        return {
          saved: savedTask,
          progressLogs: logs,
          criteriaReplaced: acceptanceCriteriaInput !== undefined
        }
      }
    )

    await this.writeProgressLogs(progressLogs)
    if (criteriaReplaced && acceptanceCriteriaInput) {
      await this.operationLogService.logOperation({
        taskId: id,
        operationType: 'acceptance_criteria_change',
        description: `更新任务时批量保存验收标准（共 ${acceptanceCriteriaInput.length} 条）`
      })
    }

    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: saved.id, action: 'updated' })

    // 同进程 emit MCP 通知（不依赖 MCP Server 的 HTTP 通知，避免网络错误导致通知丢失）
    // 仅当来源为 MCP 时才 emit，避免手动更新任务也被标记为 MCP 通知
    if (options.source === 'mcp') {
      let message = `任务「${saved.title}」已更新`
      if (payload.status && payload.status !== oldStatus) {
        if (payload.status === 'completed') {
          message = `任务「${saved.title}」验收通过`
        } else if (payload.status === 'in_progress' && oldStatus === 'completed') {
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
    if (payload.status !== undefined && payload.status !== oldStatus) {
      if (payload.status === 'completed') {
        logOperationType = 'accept'
        logDescription = `任务「${saved.title}」验收通过`
      } else if (payload.status === 'in_progress' && oldStatus === 'completed') {
        logOperationType = 'status_change'
        logDescription = `任务「${saved.title}」验收打回为进行中`
      } else {
        logOperationType = 'status_change'
        logDescription = `任务「${saved.title}」状态变更: ${oldStatus} → ${payload.status}`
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

    const { saved, progressLogs } = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Task)
      const current = await repo.findOne({ where: { id: taskId } })
      if (!current) {
        throw new NotFoundException(`Task with id "${taskId}" not found`)
      }

      if (passed) {
        // 验收通过：标记完成
        current.status = 'completed'
        current.progress = 100
      } else {
        // 验收未通过：回退为进行中，notes 追加到描述
        current.status = 'in_progress'
        if (notes && notes.trim()) {
          const issueNote = `\n\n【验收未通过】${new Date().toISOString()}\n${notes.trim()}`
          current.description = `${current.description || ''}${issueNote}`
        }
      }

      // 记录验收模式
      if (options.acceptanceMode) {
        current.acceptanceMode = options.acceptanceMode
      }

      const savedTask = await repo.save(current)
      const logs = await this.recalcAncestorProgress(savedTask.parentId, manager)
      return { saved: savedTask, progressLogs: logs }
    })

    await this.writeProgressLogs(progressLogs)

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

  async remove(id: string): Promise<void> {
    const { byId, childrenByParent } = await this.loadAllTasks()
    const target = byId.get(id)
    if (!target) return

    // 在内存中收集待删除子树（防历史脏数据成环）
    const collected: string[] = []
    const visited = new Set<string>()
    const queue: string[] = [id]
    while (queue.length > 0) {
      const currentId = queue.shift()!
      if (visited.has(currentId)) continue
      visited.add(currentId)
      collected.push(currentId)
      for (const child of childrenByParent.get(currentId) ?? []) {
        queue.push(child.id)
      }
    }

    const allIds = collected
    const affectedParentIds = new Set<string>()
    for (const currentId of allIds) {
      const task = byId.get(currentId)
      if (task?.parentId && !visited.has(task.parentId)) {
        affectedParentIds.add(task.parentId)
      }
    }

    const beforeTasks = allIds
      .map((currentId) => byId.get(currentId))
      .filter((t): t is Task => Boolean(t))
      .map((t) => ({
        taskId: t.id,
        title: t.title,
        snapshot: OperationLogService.toSnapshot(t)
      }))

    const progressLogs = await this.dataSource.transaction(async (manager) => {
      // 清理依赖、验收标准、问题清单及问题验收标准，避免悬挂数据
      await manager.delete(TaskDependency, { taskId: In(allIds) })
      await manager.delete(TaskDependency, { dependsOnTaskId: In(allIds) })

      const issues = await manager.getRepository(Issue).find({
        where: { taskId: In(allIds) },
        select: { id: true }
      })
      if (issues.length > 0) {
        await manager
          .getRepository(IssueAcceptanceCriterion)
          .delete({ issueId: In(issues.map((i) => i.id)) })
      }
      await manager.getRepository(Issue).delete({ taskId: In(allIds) })
      await manager.getRepository(AcceptanceCriterion).delete({ taskId: In(allIds) })
      await manager.getRepository(Task).delete({ id: In(allIds) })

      const logs: ProgressLogEntry[] = []
      for (const pid of affectedParentIds) {
        logs.push(...(await this.recalcAncestorProgress(pid, manager)))
      }
      return logs
    })

    await this.writeProgressLogs(progressLogs)

    for (const before of beforeTasks) {
      await this.operationLogService.logOperation({
        taskId: before.taskId,
        operationType: 'delete',
        before: before.snapshot,
        description: `删除任务「${before.title}」`
      })
    }

    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: id, action: 'updated' })
  }

  async getProgress(id: string): Promise<{ id: string; progress: number; weightedProgress: number; children: unknown[] }> {
    const { byId, childrenByParent } = await this.loadAllTasks()
    const task = byId.get(id)
    if (!task) {
      throw new NotFoundException(`Task with id "${id}" not found`)
    }

    const computeNode = (taskId: string, path: Set<string>): ProgressNode => {
      const current = byId.get(taskId)!
      const nextPath = new Set(path)
      nextPath.add(taskId)
      const children = (childrenByParent.get(taskId) ?? []).filter((c) => !nextPath.has(c.id))
      if (children.length === 0) {
        return {
          id: taskId,
          progress: current.progress,
          weightedProgress: current.progress,
          children: []
        }
      }

      const childNodes = children.map((child) => computeNode(child.id, nextPath))
      const totalDuration = childNodes.reduce((sum, cp) => {
        const childTask = byId.get(cp.id)
        return sum + (childTask?.duration || 1)
      }, 0)
      const weighted =
        totalDuration > 0
          ? childNodes.reduce((sum, cp) => {
              const childTask = byId.get(cp.id)
              const weight = (childTask?.duration || 1) / totalDuration
              return sum + cp.weightedProgress * weight
            }, 0)
          : childNodes.reduce((sum, cp) => sum + cp.weightedProgress, 0) / childNodes.length

      return {
        id: taskId,
        progress: current.progress,
        weightedProgress: Math.round(weighted * 100) / 100,
        children: childNodes
      }
    }

    return computeNode(id, new Set())
  }

  // ===== Dependency CRUD =====

  async findDependencies(taskId: string): Promise<TaskDependency[]> {
    return this.dependencyRepository.find({ where: { taskId } })
  }

  async findDependents(taskId: string): Promise<TaskDependency[]> {
    return this.dependencyRepository.find({ where: { dependsOnTaskId: taskId } })
  }

  async createDependency(taskId: string, dependsOnTaskId: string): Promise<TaskDependency> {
    if (taskId === dependsOnTaskId) {
      throw new BadRequestException('任务不能依赖自身')
    }
    const [task, dependsOnTask, existingDependencies] = await Promise.all([
      this.taskRepository.findOne({ where: { id: taskId } }),
      this.taskRepository.findOne({ where: { id: dependsOnTaskId } }),
      this.dependencyRepository.find()
    ])
    if (!task) {
      throw new BadRequestException(`任务 "${taskId}" 不存在`)
    }
    if (!dependsOnTask) {
      throw new BadRequestException(`被依赖任务 "${dependsOnTaskId}" 不存在`)
    }
    const error = validateNewDependency(taskId, dependsOnTaskId, existingDependencies)
    if (error) {
      throw new BadRequestException(error)
    }
    const dep = this.dependencyRepository.create({ taskId, dependsOnTaskId })
    try {
      return await this.dependencyRepository.save(dep)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (/unique|duplicate/i.test(message)) {
        throw new BadRequestException('该依赖关系已存在')
      }
      throw err
    }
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

    const { result, progressLogs } = await this.dataSource.transaction(async (manager) => {
      const updateData: { status: string; progress?: number } = { status }
      if (status === 'completed') {
        updateData.progress = 100
      } else if (status === 'pending') {
        updateData.progress = 0
      }
      const result = await manager.update(Task, taskIds, updateData)
      const logs: ProgressLogEntry[] = []
      for (const pid of parentIds) {
        logs.push(...(await this.recalcAncestorProgress(pid, manager)))
      }
      return { result: { success: true, count: result.affected || 0 }, progressLogs: logs }
    })

    await this.writeProgressLogs(progressLogs)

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

    const { result, progressLogs } = await this.dataSource.transaction(async (manager) => {
      // 先删除关联的依赖关系
      await manager.delete(TaskDependency, { taskId: In(allIds) })
      await manager.delete(TaskDependency, { dependsOnTaskId: In(allIds) })
      // 清理问题清单、验收标准及问题验收标准，避免悬挂数据
      const issues = await manager.getRepository(Issue).find({
        where: { taskId: In(allIds) },
        select: { id: true }
      })
      if (issues.length > 0) {
        await manager
          .getRepository(IssueAcceptanceCriterion)
          .delete({ issueId: In(issues.map((i) => i.id)) })
      }
      await manager.getRepository(Issue).delete({ taskId: In(allIds) })
      await manager.getRepository(AcceptanceCriterion).delete({ taskId: In(allIds) })
      // 再删除任务
      const deleteResult = await manager.delete(Task, { id: In(allIds) })
      const logs: ProgressLogEntry[] = []
      for (const pid of parentIds) {
        logs.push(...(await this.recalcAncestorProgress(pid, manager)))
      }
      return {
        result: { success: true, count: deleteResult.affected || 0 },
        progressLogs: logs
      }
    })

    await this.writeProgressLogs(progressLogs)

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

    const affectedParentIds = [
      ...new Set([
        ...oldParentIds,
        ...(parentId ? [parentId] : [])
      ])
    ]

    const { result, progressLogs } = await this.dataSource.transaction(async (manager) => {
      const result = await manager.update(Task, taskIds, { parentId })
      const logs: ProgressLogEntry[] = []
      for (const pid of affectedParentIds) {
        logs.push(...(await this.recalcAncestorProgress(pid, manager)))
      }
      return {
        result: { success: true, count: result.affected || 0 },
        progressLogs: logs
      }
    })

    await this.writeProgressLogs(progressLogs)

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
    const { childrenByParent } = await this.loadAllTasks()
    const result: string[] = []
    const visited = new Set<string>()
    const queue = [...rootIds]
    while (queue.length > 0) {
      const currentId = queue.shift()!
      if (visited.has(currentId)) continue
      visited.add(currentId)
      result.push(currentId)
      for (const child of childrenByParent.get(currentId) ?? []) {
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
      const normalized = await this.normalizeExecutionOrder(id, data.executionOrder)
      if (normalized !== undefined) {
        task.executionOrder = normalized
      }
    }

    if (data.blockDeep !== undefined) {
      task.blockDeep = data.blockDeep
    }

    const saved = await this.taskRepository.save(task)
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: id, action: 'updated' })
    return saved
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
    if (node.priority !== undefined && !['low', 'medium', 'high', 'urgent'].includes(node.priority)) {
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
   * 构造调度器所需的纯数据快照
   */
  private buildSchedulerMaps(
    tasks: Task[],
    dependencies: TaskDependency[]
  ): {
    tasksById: Map<string, SchedulerTask>
    childrenByParent: Map<string, string[]>
    dependenciesByTask: Map<string, string[]>
  } {
    const tasksById = new Map<string, SchedulerTask>()
    const childrenByParent = new Map<string, string[]>()

    for (const task of tasks) {
      tasksById.set(task.id, {
        id: task.id,
        title: task.title,
        status: task.status,
        parentId: task.parentId ?? null,
        order: task.order,
        createdAt:
          task.createdAt instanceof Date
            ? task.createdAt.getTime()
            : new Date(task.createdAt as unknown as string).getTime(),
        executionOrder: task.executionOrder ?? null,
        blockDeep: Boolean(task.blockDeep)
      })
      const parentKey = task.parentId ?? ROOT_KEY
      const siblings = childrenByParent.get(parentKey) ?? []
      siblings.push(task.id)
      childrenByParent.set(parentKey, siblings)
    }

    const dependenciesByTask = new Map<string, string[]>()
    for (const dep of dependencies) {
      const list = dependenciesByTask.get(dep.taskId) ?? []
      list.push(dep.dependsOnTaskId)
      dependenciesByTask.set(dep.taskId, list)
    }

    return { tasksById, childrenByParent, dependenciesByTask }
  }

  /**
   * 获取下一个待执行的任务
   * - 深度优先 + executionOrder + blockDeep + 依赖满足性校验
   * - 一次性加载任务与依赖快照，在内存中调度（无 N+1 查询）
   */
  async findNextTask(
    rootTaskId: string,
    includePath: boolean = false
  ): Promise<{
    message: string
    task: Task | null
    path?: Array<{ id: string; title: string; status: string }>
  }> {
    const trimmedRootId = rootTaskId?.trim() || ''
    const [tasks, dependencies] = await Promise.all([
      this.taskRepository.find(),
      this.dependencyRepository.find()
    ])
    const byId = new Map(tasks.map((t) => [t.id, t]))

    if (trimmedRootId && !byId.has(trimmedRootId)) {
      return { message: '根任务不存在', task: null, path: [] }
    }

    const maps = this.buildSchedulerMaps(tasks, dependencies)
    const result = findNextCandidate({
      ...maps,
      rootTaskId: trimmedRootId || null,
      includePath
    })
    const task = result.task ? byId.get(result.task.id) ?? null : null

    return {
      message: task ? '找到待执行任务' : '没有待执行的任务',
      task,
      path: includePath ? result.path : undefined
    }
  }
}
