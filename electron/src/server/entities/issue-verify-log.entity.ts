import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index
} from 'typeorm'
import { Issue } from './issue.entity'

/**
 * 验收方式
 * - ai_self: AI 自验（Vibe Coding 上报）
 * - user_spot: 用户抽查
 * - user_manual: 人工验收（核心问题强制）
 */
export type VerifyMethod = 'ai_self' | 'user_spot' | 'user_manual'

@Entity('issue_verify_logs')
@Index(['issueId'])
@Index(['taskId'])
export class IssueVerifyLog {
  @PrimaryGeneratedColumn('uuid')
  id: string

  // 关联问题 ID
  @Column({ type: 'varchar' })
  issueId: string

  // 关联任务 ID（冗余，便于按任务查询）
  @Column({ type: 'varchar' })
  taskId: string

  // 验收方式：AI 自验 / 用户抽查 / 人工验收
  @Column({ type: 'varchar' })
  method: VerifyMethod

  // 验收结果：是否通过
  @Column({ type: 'boolean' })
  passed: boolean

  // 验收说明
  @Column({ type: 'text', nullable: true })
  notes: string | null

  // 验收人（AI 自验时为 'ai'，人工验收时为用户标识）
  @Column({ type: 'varchar', default: 'ai' })
  verifier: string

  // 关联问题（多对一）
  @ManyToOne(() => Issue, (issue) => issue.id, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'issueId', referencedColumnName: 'id' })
  issue: Issue

  @CreateDateColumn()
  createdAt: Date
}
