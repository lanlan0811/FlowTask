import { Injectable } from '@nestjs/common'
import { Repository } from 'typeorm'
import { AcceptanceCriterion } from '../../entities/acceptance-criterion.entity'
import {
  CreateAcceptanceCriterionDto,
  UpdateAcceptanceCriterionDto,
  BatchSaveAcceptanceCriteriaDto
} from './acceptance-criteria.dto'
import { taskEventEmitter, TASK_EVENTS } from '../task/task-event-emitter'
import { OperationLogService } from '../operation-log/operation-log.service'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

@Injectable()
export class AcceptanceCriteriaService {
  constructor(
    private readonly dsm: DataSourceManagerService,
    private readonly operationLogService: OperationLogService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get repository(): Repository<AcceptanceCriterion> {
    return this.dsm.getRepository(AcceptanceCriterion)
  }

  /**
   * 列出某任务下的全部验收标准（按 order 升序）
   */
  async listByTask(taskId: string): Promise<AcceptanceCriterion[]> {
    return this.repository.find({
      where: { taskId },
      order: { order: 'ASC', createdAt: 'ASC' }
    })
  }

  /**
   * 创建单条验收标准
   */
  async create(taskId: string, dto: CreateAcceptanceCriterionDto): Promise<AcceptanceCriterion> {
    const entity = this.repository.create({
      taskId,
      content: dto.content,
      status: dto.status || 'pending',
      order: dto.order ?? 0,
      notes: dto.notes ?? null,
      requireManualReview: dto.requireManualReview ?? false
    })
    const saved = await this.repository.save(entity)
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId, action: 'updated' })

    await this.operationLogService.logOperation({
      taskId,
      operationType: 'acceptance_criteria_change',
      after: OperationLogService.toSnapshot(saved),
      description: `新增验收标准「${saved.content}」`
    })
    return saved
  }

  /**
   * 更新单条验收标准
   */
  async update(id: string, dto: UpdateAcceptanceCriterionDto): Promise<AcceptanceCriterion> {
    const entity = await this.repository.findOne({ where: { id } })
    if (!entity) {
      throw new Error(`AcceptanceCriterion with id "${id}" not found`)
    }
    const beforeSnapshot = OperationLogService.toSnapshot(entity)
    if (dto.content !== undefined) entity.content = dto.content
    if (dto.status !== undefined) entity.status = dto.status
    if (dto.order !== undefined) entity.order = dto.order
    if (dto.notes !== undefined) entity.notes = dto.notes
    if (dto.requireManualReview !== undefined) entity.requireManualReview = dto.requireManualReview
    const saved = await this.repository.save(entity)
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: entity.taskId, action: 'updated' })

    await this.operationLogService.logOperation({
      taskId: entity.taskId,
      operationType: 'acceptance_criteria_change',
      before: beforeSnapshot,
      after: OperationLogService.toSnapshot(saved),
      description: `更新验收标准「${saved.content}」`
    })
    return saved
  }

  /**
   * 删除单条验收标准
   */
  async remove(id: string): Promise<void> {
    const entity = await this.repository.findOne({ where: { id } })
    if (!entity) return
    const beforeSnapshot = OperationLogService.toSnapshot(entity)
    await this.repository.delete(id)
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId: entity.taskId, action: 'updated' })

    await this.operationLogService.logOperation({
      taskId: entity.taskId,
      operationType: 'acceptance_criteria_change',
      before: beforeSnapshot,
      description: `删除验收标准「${entity.content}」`
    })
  }

  /**
   * 批量添加验收标准（增量追加语义）：
   * - 不清空现有验收标准，仅追加新条目
   * - order 自动接续当前最大值（若未显式指定）
   * @param taskId 关联任务 ID
   * @param dto 批量数据
   */
  async batchAdd(taskId: string, dto: BatchSaveAcceptanceCriteriaDto): Promise<AcceptanceCriterion[]> {
    if (!dto.items || dto.items.length === 0) {
      return []
    }

    // 查询当前最大 order，用于接续排序
    const existing = await this.repository.find({
      where: { taskId },
      order: { order: 'DESC' },
      take: 1
    })
    const nextOrder = existing.length > 0 ? (existing[0].order ?? 0) + 1 : 0

    const entities = dto.items.map((item, idx) =>
      this.repository.create({
        taskId,
        content: item.content,
        status: item.status || 'pending',
        order: item.order ?? nextOrder + idx,
        notes: item.notes ?? null,
        requireManualReview: item.requireManualReview ?? false
      })
    )
    const saved = await this.repository.save(entities)
    const savedArr = Array.isArray(saved) ? saved : [saved]
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId, action: 'updated' })

    await this.operationLogService.logOperation({
      taskId,
      operationType: 'acceptance_criteria_change',
      description: `批量新增验收标准（共 ${savedArr.length} 条）`
    })
    return savedArr
  }

  /**
   * 批量保存（全量替换语义）：
   * - 删除该任务下所有现有验收标准
   * - 按 items 顺序重新创建，order 自动按数组下标填充（若未显式指定）
   * @param taskId 关联任务 ID
   * @param dto 批量数据
   */
  async batchSave(taskId: string, dto: BatchSaveAcceptanceCriteriaDto): Promise<AcceptanceCriterion[]> {
    // 查询旧记录数量用于日志描述
    const oldCount = await this.repository.count({ where: { taskId } })

    // 先删除现有
    await this.repository.delete({ taskId })

    if (!dto.items || dto.items.length === 0) {
      taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId, action: 'updated' })
      await this.operationLogService.logOperation({
        taskId,
        operationType: 'acceptance_criteria_change',
        description: `清空验收标准（共 ${oldCount} 条）`
      })
      return []
    }

    // 按 items 顺序创建
    const entities = dto.items.map((item, idx) =>
      this.repository.create({
        taskId,
        content: item.content,
        status: item.status || 'pending',
        order: item.order ?? idx,
        notes: item.notes ?? null,
        requireManualReview: item.requireManualReview ?? false
      })
    )
    const saved = await this.repository.save(entities)
    taskEventEmitter.emit(TASK_EVENTS.TASK_UPDATED, { taskId, action: 'updated' })

    const savedArr = Array.isArray(saved) ? saved : [saved]
    await this.operationLogService.logOperation({
      taskId,
      operationType: 'acceptance_criteria_change',
      description: `批量保存验收标准（旧 ${oldCount} 条 → 新 ${savedArr.length} 条）`
    })
    return saved
  }

  /**
   * 统计某任务的验收标准状态
   */
  async getStats(taskId: string): Promise<{
    total: number
    pending: number
    passed: number
    rejected: number
  }> {
    const list = await this.listByTask(taskId)
    return {
      total: list.length,
      pending: list.filter((i) => i.status === 'pending').length,
      passed: list.filter((i) => i.status === 'passed').length,
      rejected: list.filter((i) => i.status === 'rejected').length
    }
  }
}
