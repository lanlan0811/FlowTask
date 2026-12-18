import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm'

@Entity('task_dependencies')
@Index('idx_task_dependencies_task_id', ['taskId'])
@Index('idx_task_dependencies_depends_on', ['dependsOnTaskId'])
@Index('uq_task_dependencies_pair', ['taskId', 'dependsOnTaskId'], { unique: true })
export class TaskDependency {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar' })
  taskId: string

  @Column({ type: 'varchar' })
  dependsOnTaskId: string

  @CreateDateColumn()
  createdAt: Date
}
