import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { Repository, DataSource } from 'typeorm'
import { OperationLog } from '../../entities/operation-log.entity'
import { AIOperationLog } from '../../entities/ai-operation-log.entity'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

/**
 * 操作日志迁移结果
 */
export interface MigrationResult {
  skipped: boolean
  migrated: number
  reason: string
  verified?: VerificationResult
}

/**
 * 迁移验证结果
 */
export interface VerificationResult {
  passed: boolean
  sourceCount: number
  targetCount: number
  sampled: number
  sampleErrors: string[]
  missingFields: string[]
}

/**
 * 操作日志数据迁移服务
 *
 * 将原 ai_operation_logs 表数据迁移至 operation_logs 表，标记 source='ai'。
 * 迁移在应用启动时自动执行（OnApplicationBootstrap），具备幂等性：
 * - 若 operation_logs 已存在 source='ai' 的记录，则跳过迁移
 * - 保留原 ai_operation_logs 表，作为备份
 */
@Injectable()
export class OperationLogMigrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OperationLogMigrationService.name)

  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get operationLogRepository(): Repository<OperationLog> {
    return this.dsm.getRepository(OperationLog)
  }
  private get aiLogRepository(): Repository<AIOperationLog> {
    return this.dsm.getRepository(AIOperationLog)
  }
  /** 活跃数据源（用于事务等场景） */
  private get dataSource(): DataSource {
    return this.dsm.getActiveDataSource()
  }

  /**
   * 应用启动时自动执行迁移
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const result = await this.migrate()
      if (result.skipped) {
        this.logger.log(`操作日志迁移跳过：${result.reason}`)
      } else {
        this.logger.log(`操作日志迁移完成：迁移 ${result.migrated} 条记录`)
        if (result.verified && !result.verified.passed) {
          this.logger.warn(
            `迁移验证未完全通过：${result.verified.sampleErrors.length} 项异常`
          )
        }
      }
    } catch (err) {
      this.logger.error(`操作日志迁移失败：${(err as Error).message}`, (err as Error).stack)
    }
  }

  /**
   * 执行数据迁移（幂等）
   *
   * 迁移逻辑：
   * 1. 检查 operation_logs 是否已有 source='ai' 的记录，有则跳过
   * 2. 查询 ai_operation_logs 全部记录
   * 3. 逐条映射字段并插入 operation_logs，source='ai'
   * 4. 迁移完成后自动执行验证
   */
  async migrate(): Promise<MigrationResult> {
    // 幂等检查：若已有 source='ai' 的记录，视为已迁移过
    const existingAiCount = await this.operationLogRepository.count({
      where: { source: 'ai' }
    })
    if (existingAiCount > 0) {
      return {
        skipped: true,
        migrated: 0,
        reason: `operation_logs 已存在 ${existingAiCount} 条 source='ai' 记录，避免重复迁移`
      }
    }

    // 查询原 ai_operation_logs 全部记录
    const aiLogs = await this.aiLogRepository.find({ order: { timestamp: 'ASC' } })
    if (aiLogs.length === 0) {
      return {
        skipped: true,
        migrated: 0,
        reason: 'ai_operation_logs 表无数据，无需迁移'
      }
    }

    // 字段映射并批量插入
    const entities: OperationLog[] = aiLogs.map((aiLog) => this.mapAiLogToOperationLog(aiLog))
    await this.operationLogRepository.save(entities)

    // 迁移后自动验证
    const verified = await this.verifyMigration()

    return {
      skipped: false,
      migrated: entities.length,
      reason: '迁移完成',
      verified
    }
  }

  /**
   * 将 ai_operation_logs 记录映射为 operation_logs 记录
   *
   * 字段映射规则：
   * - id: 保留原 id，便于追溯
   * - taskId: 取自 targetId（ai_operation_logs 的 targetId 即任务 ID）
   * - operationType: 取自原 operationType，回滚类操作统一映射为 'rollback'
   * - operator: null（原表无操作人字段）
   * - source: 固定 'ai'
   * - beforeSnapshot: 取自 beforeData
   * - afterSnapshot: 取自 afterData
   * - description: 整合原 description / method / path / targetType 信息
   */
  private mapAiLogToOperationLog(aiLog: AIOperationLog): OperationLog {
    const entity = new OperationLog()
    entity.id = aiLog.id
    entity.taskId = aiLog.targetId
    entity.operationType = aiLog.isRollback ? 'rollback' : aiLog.operationType
    entity.operator = null
    entity.source = 'ai'
    entity.beforeSnapshot = aiLog.beforeData
    entity.afterSnapshot = aiLog.afterData

    // 描述整合：保留原描述，补充元信息
    const metaParts: string[] = []
    if (aiLog.targetType) metaParts.push(`target=${aiLog.targetType}`)
    if (aiLog.method) metaParts.push(`method=${aiLog.method}`)
    if (aiLog.path) metaParts.push(`path=${aiLog.path}`)
    const meta = metaParts.length > 0 ? ` [${metaParts.join(', ')}]` : ''
    entity.description = `${aiLog.description ?? aiLog.operationType}${meta}`

    // 保留原 timestamp 作为 createdAt
    entity.createdAt = aiLog.timestamp
    entity.updatedAt = aiLog.timestamp

    return entity
  }

  /**
   * 验证迁移结果
   *
   * 验证项：
   * 1. 源表与目标表记录数一致
   * 2. 抽样检查字段映射正确性（source=ai、taskId、operationType、beforeSnapshot、afterSnapshot）
   * 3. 检查索引是否存在
   */
  async verifyMigration(): Promise<VerificationResult> {
    const sourceCount = await this.aiLogRepository.count()
    const targetCount = await this.operationLogRepository.count({ where: { source: 'ai' } })

    const sampleErrors: string[] = []
    const missingFields: string[] = []
    let sampled = 0

    // 抽样验证：取前 10 条对比
    const sampleAiLogs = await this.aiLogRepository.find({
      take: 10,
      order: { timestamp: 'ASC' }
    })

    for (const aiLog of sampleAiLogs) {
      sampled++
      const opLog = await this.operationLogRepository.findOne({
        where: { id: aiLog.id }
      })
      if (!opLog) {
        sampleErrors.push(`记录 ${aiLog.id} 未在 operation_logs 中找到`)
        continue
      }

      if (opLog.source !== 'ai') {
        sampleErrors.push(`记录 ${aiLog.id} source 字段不为 'ai'，实际为 '${opLog.source}'`)
      }
      if (opLog.taskId !== aiLog.targetId) {
        sampleErrors.push(
          `记录 ${aiLog.id} taskId 不匹配，期望 ${aiLog.targetId}，实际 ${opLog.taskId}`
        )
      }
      const expectedOpType = aiLog.isRollback ? 'rollback' : aiLog.operationType
      if (opLog.operationType !== expectedOpType) {
        sampleErrors.push(
          `记录 ${aiLog.id} operationType 不匹配，期望 ${expectedOpType}，实际 ${opLog.operationType}`
        )
      }
      if (opLog.beforeSnapshot !== aiLog.beforeData) {
        sampleErrors.push(`记录 ${aiLog.id} beforeSnapshot 不一致`)
      }
      if (opLog.afterSnapshot !== aiLog.afterData) {
        sampleErrors.push(`记录 ${aiLog.id} afterSnapshot 不一致`)
      }
    }

    // 索引检查
    const indexCheck = await this.checkIndexes()
    missingFields.push(...indexCheck)

    const passed =
      sourceCount === targetCount && sampleErrors.length === 0 && missingFields.length === 0

    return {
      passed,
      sourceCount,
      targetCount,
      sampled,
      sampleErrors,
      missingFields
    }
  }

  /**
   * 检查 operation_logs 表的索引是否存在
   */
  private async checkIndexes(): Promise<string[]> {
    const missing: string[] = []
    const expectedIndexes = [
      'idx_operation_logs_task_id',
      'idx_operation_logs_source',
      'idx_operation_logs_created_at',
      'idx_operation_logs_task_created'
    ]

    try {
      const queryRunner = this.dataSource.createQueryRunner()
      let indexes: { name: string }[] = []
      if (this.dataSource.options.type === 'postgres') {
        const result = await queryRunner.query(
          `SELECT indexname as name FROM pg_indexes WHERE tablename = 'operation_logs'`
        )
        indexes = result
      } else {
        // sqlite
        const result = await queryRunner.query(
          `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='operation_logs'`
        )
        indexes = result
      }
      await queryRunner.release()

      const indexNames = new Set(indexes.map((i) => i.name))
      for (const expected of expectedIndexes) {
        if (!indexNames.has(expected)) {
          missing.push(`索引 ${expected} 不存在`)
        }
      }
    } catch (err) {
      missing.push(`索引检查失败：${(err as Error).message}`)
    }

    return missing
  }
}
