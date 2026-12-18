import { Injectable } from '@nestjs/common'
import { Repository, Like, FindOptionsWhere, MoreThanOrEqual, LessThanOrEqual, Between } from 'typeorm'
import { AIOperationLog } from '../../entities/ai-operation-log.entity'
import { AISnapshot } from '../../entities/ai-snapshot.entity'
import { Task } from '../../entities/task.entity'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

// 日志查询筛选条件
export interface LogFilter {
  startTime?: string
  endTime?: string
  method?: string
  path?: string
  taskId?: string
  limit?: number
  offset?: number
}

// 快照查询筛选条件
export interface SnapshotFilter {
  taskId?: string
  startTime?: string
  endTime?: string
  limit?: number
  offset?: number
}

@Injectable()
export class AIOperationLogService {
  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get logRepository(): Repository<AIOperationLog> {
    return this.dsm.getRepository(AIOperationLog)
  }
  private get snapshotRepository(): Repository<AISnapshot> {
    return this.dsm.getRepository(AISnapshot)
  }
  private get taskRepository(): Repository<Task> {
    return this.dsm.getRepository(Task)
  }

  // 记录 AI 操作日志
  async log(params: {
    operationType: string
    targetType: string
    targetId: string
    beforeData?: string | null
    afterData?: string | null
    description?: string | null
    isRollback?: boolean
    method?: string | null
    path?: string | null
  }): Promise<AIOperationLog> {
    const logEntry = new AIOperationLog()
    logEntry.operationType = params.operationType
    logEntry.targetType = params.targetType
    logEntry.targetId = params.targetId
    logEntry.beforeData = params.beforeData ?? null
    logEntry.afterData = params.afterData ?? null
    logEntry.description = params.description ?? null
    logEntry.timestamp = new Date()
    logEntry.isRollback = params.isRollback ?? false
    logEntry.method = params.method ?? null
    logEntry.path = params.path ?? null
    return this.logRepository.save(logEntry)
  }

  // 更新日志的 afterData 和 targetId（操作完成后调用）
  async updateLogAfterData(
    logId: string,
    afterData: string | null,
    targetId?: string
  ): Promise<void> {
    const updateData: Partial<AIOperationLog> = { afterData }
    if (targetId !== undefined) {
      updateData.targetId = targetId
    }
    await this.logRepository.update(logId, updateData)
  }

  // 保存快照（操作前的完整任务数据，包含子任务）
  async saveSnapshot(operationLogId: string, taskId: string): Promise<AISnapshot> {
    const task = await this.taskRepository.findOne({
      where: { id: taskId }
    })
    if (!task) {
      throw new Error(`Task with id "${taskId}" not found`)
    }

    // 获取子任务
    const children = await this.taskRepository.find({
      where: { parentId: taskId }
    })

    const snapshotData = JSON.stringify({
      task,
      children
    })

    const snapshot = new AISnapshot()
    snapshot.operationLogId = operationLogId
    snapshot.taskId = taskId
    snapshot.snapshotData = snapshotData
    return this.snapshotRepository.save(snapshot)
  }

  // 查询日志列表（支持按时间/方法/路径/任务ID筛选）
  async findAll(filter: LogFilter = {}): Promise<[AIOperationLog[], number]> {
    const where: FindOptionsWhere<AIOperationLog> = {}

    // 按时间范围筛选
    if (filter.startTime && filter.endTime) {
      where.timestamp = Between(new Date(filter.startTime), new Date(filter.endTime))
    } else if (filter.startTime) {
      where.timestamp = MoreThanOrEqual(new Date(filter.startTime))
    } else if (filter.endTime) {
      where.timestamp = LessThanOrEqual(new Date(filter.endTime))
    }

    // 按 HTTP 方法筛选
    if (filter.method) {
      where.method = filter.method
    }

    // 按路径关键词模糊匹配
    if (filter.path) {
      where.path = Like(`%${filter.path}%`)
    }

    // 按关联任务ID筛选
    if (filter.taskId) {
      where.targetId = filter.taskId
    }

    const limit = filter.limit ?? 50
    const offset = filter.offset ?? 0

    return this.logRepository.findAndCount({
      where,
      order: { timestamp: 'DESC' },
      take: limit,
      skip: offset
    })
  }

  // 查询单条日志
  async findOne(id: string): Promise<AIOperationLog | null> {
    return this.logRepository.findOne({ where: { id } })
  }

  // 查询快照列表（不含 snapshotData 字段，避免数据量过大）
  async findSnapshots(filter: SnapshotFilter = {}): Promise<[Partial<AISnapshot>[], number]> {
    const where: FindOptionsWhere<AISnapshot> = {}

    if (filter.taskId) {
      where.taskId = filter.taskId
    }

    // 按时间范围筛选
    if (filter.startTime && filter.endTime) {
      where.createdAt = Between(new Date(filter.startTime), new Date(filter.endTime))
    } else if (filter.startTime) {
      where.createdAt = MoreThanOrEqual(new Date(filter.startTime))
    } else if (filter.endTime) {
      where.createdAt = LessThanOrEqual(new Date(filter.endTime))
    }

    const limit = filter.limit ?? 50
    const offset = filter.offset ?? 0

    return this.snapshotRepository.findAndCount({
      where,
      select: { id: true, operationLogId: true, taskId: true, createdAt: true },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset
    })
  }

  // 查询快照详情（含完整 snapshotData）
  async findOneSnapshot(id: string): Promise<AISnapshot | null> {
    return this.snapshotRepository.findOne({ where: { id } })
  }

  // 回滚到指定快照
  async rollbackSnapshot(snapshotId: string): Promise<AIOperationLog> {
    const snapshot = await this.snapshotRepository.findOne({
      where: { id: snapshotId }
    })
    if (!snapshot) {
      throw new Error(`Snapshot with id "${snapshotId}" not found`)
    }

    // 解析快照数据
    const snapshotData = JSON.parse(snapshot.snapshotData)
    const { task: taskData, children: childrenData } = snapshotData

    // 记录回滚前的当前状态
    const currentTask = await this.taskRepository.findOne({
      where: { id: snapshot.taskId }
    })
    const currentChildren = await this.taskRepository.find({
      where: { parentId: snapshot.taskId }
    })
    const beforeRollbackData = JSON.stringify({
      task: currentTask,
      children: currentChildren
    })

    // 恢复任务数据
    if (currentTask) {
      Object.assign(currentTask, {
        title: taskData.title,
        description: taskData.description,
        priority: taskData.priority,
        status: taskData.status,
        startTime: taskData.startTime,
        endTime: taskData.endTime,
        actualStartTime: taskData.actualStartTime,
        actualEndTime: taskData.actualEndTime,
        duration: taskData.duration,
        order: taskData.order,
        progress: taskData.progress
      })
      await this.taskRepository.save(currentTask)
    }

    // 恢复子任务（删除当前子任务，重建快照中的子任务）
    const existingChildren = await this.taskRepository.find({
      where: { parentId: snapshot.taskId }
    })
    for (const child of existingChildren) {
      await this.taskRepository.delete(child.id)
    }

    if (childrenData && Array.isArray(childrenData)) {
      for (const childData of childrenData) {
        const child = new Task()
        child.id = childData.id
        child.parentId = snapshot.taskId
        child.title = childData.title
        child.description = childData.description
        child.priority = childData.priority
        child.status = childData.status
        child.progress = childData.progress
        child.order = childData.order
        child.duration = childData.duration
        child.startTime = childData.startTime
        child.endTime = childData.endTime
        child.actualStartTime = childData.actualStartTime
        child.actualEndTime = childData.actualEndTime
        await this.taskRepository.save(child)
      }
    }

    // 记录回滚操作日志
    const rollbackLog = await this.log({
      operationType: 'rollback',
      targetType: 'task',
      targetId: snapshot.taskId,
      beforeData: beforeRollbackData,
      afterData: snapshot.snapshotData,
      description: `回滚到快照 ${snapshotId}`,
      isRollback: true
    })

    return rollbackLog
  }

  // 回滚到指定操作前的状态
  async rollback(logId: string): Promise<AIOperationLog> {
    const log = await this.logRepository.findOne({ where: { id: logId } })
    if (!log) {
      throw new Error(`Operation log with id "${logId}" not found`)
    }

    // 回滚操作不可回滚
    if (log.isRollback) {
      throw new Error('回滚操作不可再次回滚')
    }

    // 查找关联快照
    const snapshot = await this.snapshotRepository.findOne({
      where: { operationLogId: logId }
    })

    if (!snapshot) {
      throw new Error('未找到关联的快照数据，无法回滚')
    }

    // 解析快照数据
    const snapshotData = JSON.parse(snapshot.snapshotData)
    const { task: taskData, children: childrenData } = snapshotData

    // 记录回滚前的当前状态
    const currentTask = await this.taskRepository.findOne({
      where: { id: snapshot.taskId }
    })
    const currentChildren = await this.taskRepository.find({
      where: { parentId: snapshot.taskId }
    })
    const beforeRollbackData = JSON.stringify({
      task: currentTask,
      children: currentChildren
    })

    // 恢复任务数据
    if (currentTask) {
      Object.assign(currentTask, {
        title: taskData.title,
        description: taskData.description,
        priority: taskData.priority,
        status: taskData.status,
        startTime: taskData.startTime,
        endTime: taskData.endTime,
        actualStartTime: taskData.actualStartTime,
        actualEndTime: taskData.actualEndTime,
        duration: taskData.duration,
        order: taskData.order,
        progress: taskData.progress
      })
      await this.taskRepository.save(currentTask)
    }

    // 恢复子任务（删除当前子任务，重建快照中的子任务）
    const existingChildren = await this.taskRepository.find({
      where: { parentId: snapshot.taskId }
    })
    for (const child of existingChildren) {
      await this.taskRepository.delete(child.id)
    }

    if (childrenData && Array.isArray(childrenData)) {
      for (const childData of childrenData) {
        const child = new Task()
        child.id = childData.id
        child.parentId = snapshot.taskId
        child.title = childData.title
        child.description = childData.description
        child.priority = childData.priority
        child.status = childData.status
        child.progress = childData.progress
        child.order = childData.order
        child.duration = childData.duration
        child.startTime = childData.startTime
        child.endTime = childData.endTime
        child.actualStartTime = childData.actualStartTime
        child.actualEndTime = childData.actualEndTime
        await this.taskRepository.save(child)
      }
    }

    // 记录回滚操作日志
    const rollbackLog = await this.log({
      operationType: 'rollback',
      targetType: log.targetType,
      targetId: log.targetId,
      beforeData: beforeRollbackData,
      afterData: snapshot.snapshotData,
      description: `回滚操作日志 ${logId}`,
      isRollback: true
    })

    return rollbackLog
  }

  // 清空所有操作日志及关联快照
  async clearAll(): Promise<void> {
    await this.snapshotRepository.delete({})
    await this.logRepository.delete({})
  }

  // 撤回操作日志（仅记录，不修改任务数据）
  async undo(logId: string): Promise<AIOperationLog> {
    const log = await this.logRepository.findOne({ where: { id: logId } })
    if (!log) {
      throw new Error(`Operation log with id "${logId}" not found`)
    }

    // 撤回操作不可再次撤回
    if (log.operationType === 'undo') {
      throw new Error('撤回操作不可再次撤回')
    }

    // 记录一条撤回日志
    return this.log({
      operationType: 'undo',
      targetType: log.targetType,
      targetId: log.targetId,
      description: `撤回操作日志 ${logId}（${log.description || log.operationType}）`,
      isRollback: true
    })
  }
}
