import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm'

@Entity('request_logs')
export class RequestLog {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'bigint' })
  timestamp: number

  @Column({ type: 'varchar' })
  url: string

  @Column({ type: 'varchar' })
  method: string

  /** 请求类别：ai_chat / brainstorm / ai_task / other */
  @Column({ type: 'varchar', nullable: true })
  category: string | null

  @Column({ type: 'text', nullable: true })
  requestBody: string | null

  @Column({ type: 'varchar' })
  status: string

  @Column({ type: 'int', nullable: true })
  statusCode: number | null

  @Column({ type: 'text', nullable: true })
  response: string | null

  @Column({ type: 'int', nullable: true })
  duration: number | null

  @Column({ type: 'text', nullable: true })
  toolCalls: string | null

  @Column({ type: 'text', nullable: true })
  error: string | null
}
