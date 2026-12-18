import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm'

@Entity('notification_logs')
@Index('idx_notification_logs_timestamp', ['timestamp'])
export class NotificationLog {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar' })
  type: string

  @Column({ type: 'varchar' })
  title: string

  @Column({ type: 'text' })
  message: string

  @Column({ type: 'varchar' })
  source: string

  @Column({ type: 'bigint' })
  timestamp: number

  @Column({ type: 'boolean', default: false })
  read: boolean

  @Column({ type: 'varchar', nullable: true })
  taskId: string | null
}
