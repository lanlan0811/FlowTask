import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index
} from 'typeorm'

/**
 * 项目状态
 * - active: 活跃
 * - archived: 已归档
 */
export type ProjectStatus = 'active' | 'archived'

/**
 * 项目实体
 * 用于将任务按项目分组管理，支持颜色标识与排序
 */
@Entity('projects')
@Index(['status'])
export class Project {
  @PrimaryGeneratedColumn('uuid')
  id: string

  // 项目名称
  @Column({ type: 'varchar' })
  name: string

  // 项目描述（可选）
  @Column({ type: 'text', nullable: true })
  description: string | null

  // 项目颜色标识（可选，用于 UI 区分）
  @Column({ type: 'varchar', nullable: true })
  color: string | null

  // 项目状态：活跃 / 已归档
  @Column({ type: 'varchar', default: 'active' })
  status: ProjectStatus

  // 项目进度（0-100，基于关联任务完成率自动计算或手动维护）
  @Column({ type: 'integer', default: 0 })
  progress: number

  // 排序字段，用于项目列表顺序展示
  @Column({ type: 'integer', default: 0 })
  order: number

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
