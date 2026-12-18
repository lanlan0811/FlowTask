import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index
} from 'typeorm'

/**
 * 操作来源枚举
 * - mcp: MCP 工具调用
 * - user: 用户界面操作
 * - ai: AI 代理操作
 */
export type OperationLogSource = 'mcp' | 'user' | 'ai'

/**
 * 操作类型枚举
 * - create: 创建任务
 * - update: 更新任务
 * - delete: 删除任务
 * - accept: 验收提交
 * - status_change: 状态变更
 * - rollback: 回滚操作
 * - issue_change: 问题清单变更
 */
export type OperationLogType =
  | 'create'
  | 'update'
  | 'delete'
  | 'accept'
  | 'status_change'
  | 'rollback'
  | 'issue_change'

/**
 * 操作日志实体（operation_logs 表）
 *
 * 全量操作审计系统核心表，记录任务的所有变更操作。
 * 整合原 ai_operation_logs 表，通过 source 字段区分操作来源。
 * 字段级变更通过 beforeSnapshot / afterSnapshot（JSON）记录。
 */
@Entity('operation_logs')
@Index('idx_operation_logs_task_created', ['taskId', 'createdAt'])
export class OperationLog {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Index('idx_operation_logs_task_id')
  @Column({ type: 'varchar' })
  taskId: string

  @Column({ type: 'varchar' })
  operationType: string

  @Column({ type: 'varchar', nullable: true })
  operator: string | null

  @Index('idx_operation_logs_source')
  @Column({ type: 'varchar' })
  source: string // OperationLogSource: mcp | user | ai

  @Column({ type: 'text', nullable: true })
  beforeSnapshot: string | null // JSON，变更前快照

  @Column({ type: 'text', nullable: true })
  afterSnapshot: string | null // JSON，变更后快照

  @Column({ type: 'text', nullable: true })
  description: string | null

  @Index('idx_operation_logs_created_at')
  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
