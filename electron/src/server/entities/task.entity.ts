import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, OneToMany, Index } from 'typeorm'
import { AcceptanceCriterion } from './acceptance-criterion.entity'
import { Issue } from './issue.entity'

@Entity('tasks')
@Index('idx_tasks_parent_id', ['parentId'])
@Index('idx_tasks_status', ['status'])
@Index('idx_tasks_parent_order', ['parentId', 'order', 'createdAt'])
export class Task {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar', nullable: true })
  parentId: string | null

  @Column({ type: 'varchar' })
  title: string

  @Column({ type: 'text', nullable: true })
  description: string

  @Column({ type: 'varchar', default: 'medium' })
  priority: string

  @Column({ type: 'varchar', default: 'pending' })
  status: string

  @Column({ type: Date, nullable: true })
  startTime: Date

  @Column({ type: Date, nullable: true })
  endTime: Date

  @Column({ type: Date, nullable: true })
  actualStartTime: Date

  @Column({ type: Date, nullable: true })
  actualEndTime: Date

  @Column({ type: 'integer', nullable: true })
  duration: number

  @Column({ type: 'integer', default: 0 })
  order: number

  // 执行流程规划：父任务对直接下级任务执行顺序的显式声明（JSON 序列化的 UUID 数组）
  // NULL 或空数组表示未配置，查找算法回退到 order 字段排序
  @Column({ type: 'text', nullable: true })
  executionOrder: string | null

  // 阻塞深入标记：true 时查找算法不深入该任务的子任务，直接返回该任务本身
  // 标记在子任务自身上，默认 false
  @Column({ type: 'boolean', default: false })
  blockDeep: boolean

  @Column({ type: 'integer', default: 0 })
  progress: number

  // 分类标签：以 JSON 字符串数组形式存储，如 '["bug","feature"]'
  @Column({ type: 'text', nullable: true })
  tags: string | null

  // 关联项目 ID（可选，用于按项目分组管理任务）
  @Column({ type: 'varchar', nullable: true })
  projectId: string | null

  // 验收标准列表（一对多，一个任务可有多条验收标准）
  @OneToMany(() => AcceptanceCriterion, (criterion) => criterion.task, {
    cascade: true
  })
  acceptanceCriteria: AcceptanceCriterion[]

  // 任务验收模式：与 Issue 的 acceptanceMode 对齐
  // ai_self=AI自验 / user_spot=用户抽查 / user_manual=人工验收
  // 记录最近一次 submit_acceptance 使用的验收模式
  @Column({ type: 'varchar', default: 'ai_self', nullable: true })
  acceptanceMode: string | null

  // 问题清单（一对多，一个任务可关联多个问题）
  @OneToMany(() => Issue, (issue) => issue.task, {
    cascade: true
  })
  issues: Issue[]

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
