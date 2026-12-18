import { Injectable } from '@nestjs/common'
import { Repository } from 'typeorm'
import { McpConfig } from '../../entities/mcp-config.entity'
import { McpLog } from '../../entities/mcp-log.entity'
import { DataSourceManagerService } from '../../database/data-source-manager.service'

/** 默认暴露的 MCP 工具列表 */
export const DEFAULT_MCP_TOOLS = [
  'create_task',
  'get_task',
  'list_tasks',
  'update_task',
  'get_next_task',
  'submit_acceptance'
] as const

@Injectable()
export class McpService {
  constructor(
    private readonly dsm: DataSourceManagerService
  ) {}

  /** Repository 动态路由到当前活跃数据源 */
  private get configRepository(): Repository<McpConfig> {
    return this.dsm.getRepository(McpConfig)
  }
  private get logRepository(): Repository<McpLog> {
    return this.dsm.getRepository(McpLog)
  }

  // ===== 配置管理 =====

  async findAllConfigs(): Promise<McpConfig[]> {
    return this.configRepository.find({ order: { createdAt: 'ASC' } })
  }

  async findOneConfig(id: string): Promise<McpConfig | null> {
    return this.configRepository.findOne({ where: { id } })
  }

  async findEnabledConfigs(): Promise<McpConfig[]> {
    return this.configRepository.find({ where: { enabled: true } })
  }

  async createConfig(data: Partial<McpConfig>): Promise<McpConfig> {
    const config = this.configRepository.create(data)
    return this.configRepository.save(config)
  }

  async updateConfig(id: string, data: Partial<McpConfig>): Promise<McpConfig> {
    const config = await this.configRepository.findOne({ where: { id } })
    if (!config) {
      throw new Error(`MCP config with id "${id}" not found`)
    }
    Object.assign(config, data)
    return this.configRepository.save(config)
  }

  async removeConfig(id: string): Promise<void> {
    await this.configRepository.delete(id)
    // 同时删除关联日志
    await this.logRepository.delete({ configId: id })
  }

  /**
   * 获取或创建默认 MCP 配置
   * 系统首次启动时调用，确保有一个默认的 stdio 配置
   */
  async ensureDefaultConfig(): Promise<McpConfig> {
    const existing = await this.configRepository.findOne({
      where: { name: '默认 MCP 服务' }
    })
    if (existing) return existing

    return this.configRepository.save({
      name: '默认 MCP 服务',
      transport: 'stdio',
      enabled: false,
      exposedTools: JSON.stringify(DEFAULT_MCP_TOOLS),
      rateLimit: 100,
      logEnabled: true,
      useWhitelist: true,
      lastRunning: false,
      description: 'FlowTask 默认 MCP Server，向 AI IDE 暴露任务管理工具'
    })
  }

  // ===== 日志管理 =====

  async findLogs(
    configId?: string,
    logType?: string,
    limit = 100,
    offset = 0
  ): Promise<[McpLog[], number]> {
    const where: Record<string, unknown> = {}
    if (configId) where.configId = configId
    if (logType) where.logType = logType
    return this.logRepository.findAndCount({
      where,
      order: { timestamp: 'DESC' },
      take: limit,
      skip: offset
    })
  }

  async log(params: {
    configId: string
    logType: string
    level: string
    message: string
    details?: string | null
    clientInfo?: string | null
    duration?: number | null
  }): Promise<McpLog> {
    const entry = new McpLog()
    entry.configId = params.configId
    entry.logType = params.logType
    entry.level = params.level
    entry.message = params.message
    entry.details = params.details ?? null
    entry.clientInfo = params.clientInfo ?? null
    entry.duration = params.duration ?? null
    return this.logRepository.save(entry)
  }

  async clearLogs(configId?: string): Promise<void> {
    if (configId) {
      await this.logRepository.delete({ configId })
    } else {
      await this.logRepository.delete({})
    }
  }

  // ===== 统计 =====

  async getStats(): Promise<{
    totalConfigs: number
    enabledConfigs: number
    totalCalls: number
    errorCount: number
  }> {
    const [totalConfigs, enabledConfigs, totalCalls, errorCount] = await Promise.all([
      this.configRepository.count(),
      this.configRepository.count({ where: { enabled: true } }),
      this.logRepository.count({ where: { logType: 'tool_call' } }),
      this.logRepository.count({ where: { level: 'error' } })
    ])
    return { totalConfigs, enabledConfigs, totalCalls, errorCount }
  }
}
