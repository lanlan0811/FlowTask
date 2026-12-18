import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common'
import { Repository } from 'typeorm'
import { OperationLog } from '../../entities/operation-log.entity'
import { Task } from '../../entities/task.entity'
import { getCurrentOperationLogContext } from './operation-log.context'
import { taskEventEmitter, TASK_EVENTS } from '../task/task-event-emitter'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

/**
 * 操作日志查询参数
 */
export interface QueryOperationLogParams {
  taskId?: string
  source?: string
  operationType?: string
  startTime?: string
  endTime?: string
  page?: number
  pageSize?: number
}

/**
 * 操作日志分页结果
 */
export interface PaginatedOperationLogs {
  items: OperationLog[]
  total: number
  page: number
  pageSize: number
}

/**
 * 回滚请求参数
 */
export interface RollbackParams {
  /** 是否已确认回滚核心字段（title/parentId/acceptanceCriteria/executionOrder） */
  requireConfirm?: boolean
  /** 操作人（可选，默认从请求上下文获取） */
  operator?: string | null
}

/**
 * 回滚需要二次确认的核心字段
 */
const CORE_FIELDS = ['title', 'parentId', 'acceptanceCriteria', 'executionOrder']

/**
 * 操作日志记录参数
 */
export interface LogOperationParams {
  /** 关联任务 ID */
  taskId: string
  /** 操作类型 */
  operationType: string
  /** 变更前快照（实体对象，将序列化为 JSON） */
  before?: Record<string, unknown> | null
  /** 变更后快照（实体对象，将序列化为 JSON） */
  after?: Record<string, unknown> | null
  /** 操作描述 */
  description?: string
  /** 显式覆盖来源（默认从请求上下文获取） */
  source?: 'mcp' | 'user' | 'ai'
  /** 显式覆盖操作人（默认从请求上下文获取） */
  operator?: string | null
}

/**
 * 字段级 diff 结果
 */
export interface DiffResult {
  /** 变更前快照 JSON（仅含变更字段；create 时为 null） */
  beforeSnapshot: string | null
  /** 变更后快照 JSON（仅含变更字段；delete 时为 null） */
  afterSnapshot: string | null
  /** 实际变更的字段名列表 */
  changedFields: string[]
}

/**
 * 健康检查结果
 */
export interface HealthCheckResult {
  /** 整体健康状态 */
  healthy: boolean
  /** operation_logs 表是否存在 */
  tableExists: boolean
  /** 表记录总数 */
  totalLogs: number
  /** 最近一次写入是否成功（基于内存标记，重启后重置） */
  lastWriteOk: boolean
  /** 最近一次错误信息 */
  lastError: string | null
  /** 检查时间（ISO 字符串） */
  checkedAt: string
}

/**
 * 操作日志统一服务
 *
 * 提供统一的 logOperation() 方法，供各业务 service 调用，记录字段级变更。
 * - source/operator 默认从请求上下文（AsyncLocalStorage）获取
 * - 字段级 diff 算法仅记录实际变更的字段，忽略未变更字段
 * - 日志写入失败仅记录错误日志，不阻塞主业务流程（容错），并通过 SSE 通知前端
 */
@Injectable()
export class OperationLogService {
  private readonly logger = new Logger(OperationLogService.name)
  /** 最近一次写入是否成功（内存标记，用于健康检查） */
  private lastWriteOk = true
  /** 最近一次写入错误信息 */
  private lastError: string | null = null

  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get logRepository(): Repository<OperationLog> {
    return this.dsm.getRepository(OperationLog)
  }
  private get taskRepository(): Repository<Task> {
    return this.dsm.getRepository(Task)
  }

  /**
   * 记录一条操作日志
   * 写入失败仅 logger.error，不抛出异常，保证不阻塞主业务流程。
   * 失败时通过 SSE 事件通知前端展示告警，并更新内存健康标记。
   */
  async logOperation(params: LogOperationParams): Promise<void> {
    try {
      const ctx = getCurrentOperationLogContext()
      const source = params.source ?? ctx.source
      const operator = params.operator ?? ctx.operator

      const { beforeSnapshot, afterSnapshot, changedFields } = this.diffSnapshots(
        params.before,
        params.after
      )

      // 若更新操作无任何字段变更，则跳过记录（避免无意义日志）
      // 注意：progress_recalc 类型由调用方保证仅在进度真实变化时调用，此处不再跳过
      const isProgressRecalc = params.operationType === 'progress_recalc'
      if (
        !isProgressRecalc &&
        params.before &&
        params.after &&
        changedFields.length === 0
      ) {
        return
      }

      const log = new OperationLog()
      log.taskId = params.taskId
      log.operationType = params.operationType
      log.operator = operator
      log.source = source
      log.beforeSnapshot = beforeSnapshot
      log.afterSnapshot = afterSnapshot
      log.description =
        params.description ??
        (changedFields.length > 0
          ? `变更字段: ${changedFields.join(', ')}`
          : params.operationType)

      await this.logRepository.save(log)

      // 写入成功：更新健康标记
      this.lastWriteOk = true
      this.lastError = null
    } catch (err) {
      const errMsg = (err as Error).message
      const errStack = (err as Error).stack
      this.logger.error(`操作日志写入失败: ${errMsg}`, errStack)

      // 更新健康标记
      this.lastWriteOk = false
      this.lastError = errMsg

      // 通过事件总线广播 SSE 告警（EventsService 监听并推送给前端）
      try {
        taskEventEmitter.emit(TASK_EVENTS.OPERATION_LOG_ERROR, {
          message: errMsg,
          stack: errStack,
          taskId: params.taskId,
          operationType: params.operationType,
          timestamp: new Date().toISOString()
        })
      } catch {
        // 事件广播失败不影响主流程
      }
    }
  }

  /**
   * 健康检查：验证 operation_logs 表存在性 + 最近写入能力
   * 提供给 /api/operation-logs/health 端点调用
   */
  async healthCheck(): Promise<HealthCheckResult> {
    let tableExists = true
    let totalLogs = 0

    try {
      totalLogs = await this.logRepository.count()
    } catch (err) {
      // count 失败通常意味着表不存在或 schema 异常
      tableExists = false
      this.logger.error(`健康检查-表查询失败: ${(err as Error).message}`)
    }

    const healthy = tableExists && this.lastWriteOk

    return {
      healthy,
      tableExists,
      totalLogs,
      lastWriteOk: this.lastWriteOk,
      lastError: this.lastError,
      checkedAt: new Date().toISOString()
    }
  }

  /**
   * 字段级 diff 算法
   *
   * - 无 before 有 after：create 操作，afterSnapshot 为完整 after，changedFields 为 after 全部字段
   * - 有 before 无 after：delete 操作，beforeSnapshot 为完整 before，changedFields 为 before 全部字段
   * - 有 before 有 after：update 操作，仅记录值不同的字段
   * - 无 before 无 after：返回空快照
   *
   * 比较方式：JSON.stringify 序列化后字符串对比，兼容对象/数组深比较。
   */
  diffSnapshots(
    before?: Record<string, unknown> | null,
    after?: Record<string, unknown> | null
  ): DiffResult {
    // create 操作
    if (!before && after) {
      return {
        beforeSnapshot: null,
        afterSnapshot: JSON.stringify(this.sanitize(after)),
        changedFields: Object.keys(after)
      }
    }

    // delete 操作
    if (before && !after) {
      return {
        beforeSnapshot: JSON.stringify(this.sanitize(before)),
        afterSnapshot: null,
        changedFields: Object.keys(before)
      }
    }

    // update 操作：字段级 diff
    if (before && after) {
      const beforeKeys = Object.keys(before)
      const afterKeys = Object.keys(after)
      const allKeys = Array.from(new Set([...beforeKeys, ...afterKeys]))

      const changedFields: string[] = []
      const beforeDiff: Record<string, unknown> = {}
      const afterDiff: Record<string, unknown> = {}

      for (const key of allKeys) {
        const beforeVal = before[key]
        const afterVal = after[key]
        if (JSON.stringify(beforeVal) !== JSON.stringify(afterVal)) {
          changedFields.push(key)
          beforeDiff[key] = beforeVal
          afterDiff[key] = afterVal
        }
      }

      return {
        beforeSnapshot: changedFields.length > 0 ? JSON.stringify(beforeDiff) : null,
        afterSnapshot: changedFields.length > 0 ? JSON.stringify(afterDiff) : null,
        changedFields
      }
    }

    // 无 before 无 after
    return { beforeSnapshot: null, afterSnapshot: null, changedFields: [] }
  }

  /**
   * 清理实体中的非可序列化字段（如 relational 对象）
   * 当前实现：保留所有字段，未来可按需过滤
   */
  private sanitize(obj: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(obj)) {
      // 跳过 undefined 值
      if (value === undefined) continue
      result[key] = value
    }
    return result
  }

  /**
   * 序列化实体为快照对象（提取可记录字段）
   * 用于在 service 层将 TypeORM 实体转换为纯 JSON 快照
   */
  static toSnapshot(entity: object | null | undefined): Record<string, unknown> | null {
    if (!entity) return null
    const snapshot: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(entity)) {
      if (value === undefined) continue
      // 跳过关系对象（数组类型的关联实体，如 acceptanceCriteria/issues）
      // 保留简单值字段和 Date 字段
      if (Array.isArray(value)) continue
      snapshot[key] = value instanceof Date ? value.toISOString() : value
    }
    return snapshot
  }

  // ===== 查询接口 =====

  /**
   * 分页查询操作日志
   * 支持按 taskId / source / operationType / 时间范围筛选
   */
  async findAll(params: QueryOperationLogParams = {}): Promise<PaginatedOperationLogs> {
    const qb = this.logRepository.createQueryBuilder('log')

    if (params.taskId) {
      qb.andWhere('log.taskId = :taskId', { taskId: params.taskId })
    }
    if (params.source) {
      qb.andWhere('log.source = :source', { source: params.source })
    }
    if (params.operationType) {
      qb.andWhere('log.operationType = :operationType', { operationType: params.operationType })
    }
    if (params.startTime) {
      qb.andWhere('log.createdAt >= :startTime', { startTime: new Date(params.startTime) })
    }
    if (params.endTime) {
      qb.andWhere('log.createdAt <= :endTime', { endTime: new Date(params.endTime) })
    }

    qb.orderBy('log.createdAt', 'DESC')

    const hasPaging = params.page !== undefined || params.pageSize !== undefined
    const page = params.page && params.page > 0 ? params.page : 1
    const pageSize = params.pageSize && params.pageSize > 0 ? Math.min(params.pageSize, 200) : 50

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

  /**
   * 获取单条日志详情
   */
  async findOne(id: string): Promise<OperationLog> {
    const log = await this.logRepository.findOne({ where: { id } })
    if (!log) {
      throw new NotFoundException(`OperationLog with id "${id}" not found`)
    }
    return log
  }

  /**
   * 获取任务变更历史列表
   * 返回该任务的所有操作日志（按时间倒序）
   */
  async getTaskHistory(taskId: string): Promise<OperationLog[]> {
    return this.logRepository.find({
      where: { taskId },
      order: { createdAt: 'DESC' }
    })
  }

  // ===== 回滚接口 =====

  /**
   * 回滚任务至指定历史版本
   *
   * 实现逻辑：
   * 1. 查询指定日志记录，获取其 afterSnapshot（即回滚目标状态）
   * 2. 查询任务当前状态
   * 3. 比较当前状态与目标状态，识别核心字段变更
   * 4. 若存在核心字段变更且未传 requireConfirm=true，抛出 BadRequestException 要求二次确认
   * 5. 回滚前自动创建当前状态快照（记录一条 rollback 类型日志，便于再回滚回去）
   * 6. 将任务字段更新为 afterSnapshot 中的值，保存
   * 7. 记录回滚操作日志
   *
   * @param logId 操作日志 ID
   * @param params 回滚参数
   */
  async rollback(logId: string, params: RollbackParams = {}): Promise<Task> {
    const log = await this.findOne(logId)

    // 回滚目标：afterSnapshot 必须存在
    if (!log.afterSnapshot) {
      throw new BadRequestException(
        `日志 ${logId} 无 afterSnapshot，无法回滚（delete 类型日志不可回滚）`
      )
    }

    let targetSnapshot: Record<string, unknown>
    try {
      targetSnapshot = JSON.parse(log.afterSnapshot)
    } catch {
      throw new BadRequestException(`日志 ${logId} 的 afterSnapshot 解析失败`)
    }

    // 查询任务当前状态
    const task = await this.taskRepository.findOne({ where: { id: log.taskId } })
    if (!task) {
      throw new NotFoundException(`Task with id "${log.taskId}" not found`)
    }

    // 识别核心字段变更
    const currentSnapshot = OperationLogService.toSnapshot(task) ?? {}
    const changedCoreFields: string[] = []
    for (const field of CORE_FIELDS) {
      const currentVal = currentSnapshot[field]
      const targetVal = targetSnapshot[field]
      if (JSON.stringify(currentVal) !== JSON.stringify(targetVal)) {
        changedCoreFields.push(field)
      }
    }

    // 核心字段变更需二次确认
    if (changedCoreFields.length > 0 && params.requireConfirm !== true) {
      throw new BadRequestException({
        message: '回滚涉及核心字段变更，需二次确认',
        changedCoreFields,
        requireConfirm: true
      })
    }

    // 回滚前：自动创建当前状态快照（便于再回滚回去）
    await this.logOperation({
      taskId: task.id,
      operationType: 'rollback',
      before: OperationLogService.toSnapshot(task),
      after: OperationLogService.toSnapshot(task),
      description: `回滚前自动快照（目标日志: ${logId}）`
    })

    // 应用目标快照到任务实体
    for (const [key, value] of Object.entries(targetSnapshot)) {
      // 跳过 id 字段，不允许修改主键
      if (key === 'id') continue
      // 跳过 createdAt/updatedAt，由 TypeORM 自动管理
      if (key === 'createdAt' || key === 'updatedAt') continue
      ;(task as unknown as Record<string, unknown>)[key] = value
    }

    const saved = await this.taskRepository.save(task)

    // 记录回滚操作日志
    await this.logOperation({
      taskId: saved.id,
      operationType: 'rollback',
      after: OperationLogService.toSnapshot(saved),
      description: `回滚任务至日志 ${logId} 的状态`
    })

    return saved
  }
}
