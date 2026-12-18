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
import { Task } from './task.entity'

/**
 * 验收标准状态枚举
 * - pending: 待验收
 * - passed: 通过
 * - rejected: 未通过
 */
export type AcceptanceCriterionStatus = 'pending' | 'passed' | 'rejected'

@Entity('acceptance_criteria')
@Index(['taskId'])
export class AcceptanceCriterion {
  @PrimaryGeneratedColumn('uuid')
  id: string

  // 关联任务 ID（多条验收标准属于同一个任务）
  @Column({ type: 'varchar' })
  taskId: string

  // 验收标准内容
  @Column({ type: 'text' })
  content: string

  // 状态：待验收 / 通过 / 未通过
  @Column({ type: 'varchar', default: 'pending' })
  status: AcceptanceCriterionStatus

  // 排序字段，用于多条验收标准的顺序展示
  @Column({ type: 'integer', default: 0 })
  order: number

  // 未通过时的备注说明（可选）
  @Column({ type: 'text', nullable: true })
  notes: string | null

  // 是否强制人工验收：true 表示该条标准 AI 不可代验，必须由用户人工验收
  // 适用场景：UI/UX、界面布局、交互效果、视觉表现等 AI 无法客观判断的标准
  // 默认 false，由 AI 根据标准内容自动判断标记或由用户手动设置
  @Column({ type: 'boolean', default: false })
  requireManualReview: boolean

  // 关联任务（多对一）
  @ManyToOne(() => Task, (task) => task.acceptanceCriteria, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'taskId', referencedColumnName: 'id' })
  task: Task

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
