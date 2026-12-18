import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm'

@Entity('task_dependencies')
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
