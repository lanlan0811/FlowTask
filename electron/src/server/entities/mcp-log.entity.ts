import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm'

/**
 * MCP 服务日志实体
 * 记录 MCP 服务的连接、工具调用、错误等日志
 */
@Entity('mcp_logs')
@Index('idx_mcp_logs_config_timestamp', ['configId', 'timestamp'])
export class McpLog {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar' })
  configId: string // 关联的 MCP 配置 ID

  @Column({ type: 'varchar' })
  logType: string // 日志类型：connection | tool_call | error

  @Column({ type: 'varchar' })
  level: string // 日志级别：info | warn | error

  @Column({ type: 'text' })
  message: string // 日志消息

  @Column({ type: 'text', nullable: true })
  details: string | null // 详细信息（JSON 字符串：工具名、参数、结果、耗时等）

  @Column({ type: 'varchar', nullable: true })
  clientInfo: string | null // 客户端信息

  @Column({ type: 'integer', nullable: true })
  duration: number | null // 耗时（毫秒），仅工具调用日志

  @CreateDateColumn()
  timestamp: Date
}
