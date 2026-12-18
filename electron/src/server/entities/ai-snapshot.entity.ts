import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm'

@Entity('ai_snapshots')
export class AISnapshot {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar' })
  operationLogId: string

  @Column({ type: 'varchar' })
  taskId: string

  @Column({ type: 'text' })
  snapshotData: string // JSON，操作前的完整任务数据

  @CreateDateColumn()
  createdAt: Date
}
