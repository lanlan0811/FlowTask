import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm'

@Entity('ai_operation_logs')
export class AIOperationLog {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar' })
  operationType: string // create, update, query

  @Column({ type: 'varchar' })
  targetType: string // task, project

  @Column({ type: 'varchar' })
  targetId: string

  @Column({ type: 'varchar', nullable: true })
  method: string | null // HTTP 方法：GET/POST/PUT/DELETE

  @Column({ type: 'varchar', nullable: true })
  path: string | null // 请求路径

  @Column({ type: 'text', nullable: true })
  beforeData: string | null // JSON

  @Column({ type: 'text', nullable: true })
  afterData: string | null // JSON

  @Column({ type: 'text', nullable: true })
  description: string | null

  @Column({ type: Date })
  timestamp: Date

  @Column({ type: 'varchar', nullable: true })
  snapshotId: string | null // 关联快照 ID

  @Column({ type: 'boolean', default: false })
  isRollback: boolean // 标记是否为回滚操作
}
