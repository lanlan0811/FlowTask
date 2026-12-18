import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm'

/**
 * MCP 服务配置实体
 * 存储单个 MCP 服务的配置信息（传输方式、暴露工具、限流等）
 */
@Entity('mcp_configs')
export class McpConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ type: 'varchar' })
  name: string // 配置名称（用于展示）

  @Column({ type: 'varchar', default: 'stdio' })
  transport: string // 传输方式：stdio | http | sse

  @Column({ type: 'varchar', default: '127.0.0.1' })
  host: string // HTTP/SSE 模式监听地址（stdio 模式忽略）

  @Column({ type: 'varchar', nullable: true })
  publicHost: string | null // 公网域名/地址，用于生成 IDE 配置 URL（为 null 时回退使用 host）

  @Column({ type: 'integer', nullable: true })
  port: number | null // HTTP/SSE 模式监听端口，null 表示自动分配（stdio 模式忽略）

  @Column({ type: 'boolean', default: false })
  exposePort: boolean // 生成 IDE 配置时是否暴露端口号，false 时 URL 不包含端口

  @Column({ type: 'integer', nullable: true })
  lastListenPort: number | null // 上次实际监听端口（自动分配模式下持久化复用，端口被占用时自动切换）

  @Column({ type: 'boolean', default: false })
  enabled: boolean // 是否启用

  @Column({ type: 'text' })
  exposedTools: string // 暴露的工具列表（JSON 数组字符串）

  @Column({ type: 'integer', default: 100 })
  rateLimit: number // 每分钟调用次数上限

  @Column({ type: 'boolean', default: true })
  logEnabled: boolean // 是否记录调用日志

  @Column({ type: 'boolean', default: true })
  useWhitelist: boolean // 是否启用白名单安全机制

  @Column({ type: 'boolean', default: false })
  lastRunning: boolean // 上次程序关闭时是否在运行，用于启动时自动恢复

  @Column({ type: 'text', nullable: true })
  description: string | null // 配置描述

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
