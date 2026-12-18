import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index
} from 'typeorm'
import { Issue } from './issue.entity'

/**
 * Issue 验收标准状态
 * - pending: 待验收
 * - passed: 通过
 * - failed: 未通过
 */
export type IssueAcceptanceCriterionStatus = 'pending' | 'passed' | 'failed'

/**
 * Issue 验收标准实体
 * 每条 Issue 可拥有多条独立的验收标准，用于结构化判定修复是否成功
 */
@Entity('issue_acceptance_criteria')
@Index(['issueId'])
export class IssueAcceptanceCriterion {
  @PrimaryGeneratedColumn('uuid')
  id: string

  // 关联 Issue ID（多条验收标准属于同一个 Issue）
  @Column({ type: 'varchar' })
  issueId: string

  // 验收标准内容
  @Column({ type: 'text' })
  content: string

  // 状态：待验收 / 通过 / 未通过
  @Column({ type: 'varchar', default: 'pending' })
  status: IssueAcceptanceCriterionStatus

  // 备注说明（可选，用于记录验收过程中的补充信息）
  @Column({ type: 'text', nullable: true })
  notes: string | null

  // 排序字段，用于多条验收标准的顺序展示
  @Column({ type: 'integer', default: 0 })
  order: number

  // 关联 Issue（多对一）
  @ManyToOne(() => Issue, (issue) => issue.acceptanceCriteriaList, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'issueId', referencedColumnName: 'id' })
  issue: Issue

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
