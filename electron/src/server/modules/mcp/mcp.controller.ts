import { Controller, Get, Post, Put, Delete, Body, Param, Query } from '@nestjs/common'
import { McpService } from './mcp.service'
import { McpProcessService } from './mcp-process.service'
import { McpConfig } from '../../entities/mcp-config.entity'
import { McpLog } from '../../entities/mcp-log.entity'

interface CreateConfigDto {
  name: string
  transport?: string
  host?: string
  publicHost?: string | null
  port?: number | null
  exposePort?: boolean
  enabled?: boolean
  exposedTools?: string
  rateLimit?: number
  logEnabled?: boolean
  useWhitelist?: boolean
  lastRunning?: boolean
  lastListenPort?: number | null
  description?: string | null
}

interface UpdateConfigDto {
  name?: string
  transport?: string
  host?: string
  publicHost?: string | null
  port?: number | null
  exposePort?: boolean
  enabled?: boolean
  exposedTools?: string
  rateLimit?: number
  logEnabled?: boolean
  useWhitelist?: boolean
  lastRunning?: boolean
  lastListenPort?: number | null
  description?: string | null
}

@Controller('api/mcp')
export class McpController {
  constructor(
    private readonly mcpService: McpService,
    private readonly mcpProcessService: McpProcessService
  ) {}

  // ===== 配置接口 =====

  @Get('configs')
  async getConfigs(): Promise<McpConfig[]> {
    return this.mcpService.findAllConfigs()
  }

  @Get('configs/:id')
  async getConfig(@Param('id') id: string): Promise<McpConfig | null> {
    return this.mcpService.findOneConfig(id)
  }

  @Post('configs')
  async createConfig(@Body() dto: CreateConfigDto): Promise<McpConfig> {
    return this.mcpService.createConfig({
      name: dto.name,
      transport: dto.transport ?? 'stdio',
      host: dto.host ?? '127.0.0.1',
      publicHost: dto.publicHost ?? null,
      port: dto.port ?? null,
      exposePort: dto.exposePort ?? false,
      enabled: dto.enabled ?? false,
      exposedTools: dto.exposedTools ?? JSON.stringify([
        'create_task',
        'get_task',
        'list_tasks',
        'update_task',
        'get_next_task',
        'submit_acceptance'
      ]),
      rateLimit: dto.rateLimit ?? 100,
      logEnabled: dto.logEnabled ?? true,
      useWhitelist: dto.useWhitelist ?? true,
      lastRunning: dto.lastRunning ?? false,
      description: dto.description ?? null
    })
  }

  @Put('configs/:id')
  async updateConfig(
    @Param('id') id: string,
    @Body() dto: UpdateConfigDto
  ): Promise<McpConfig> {
    return this.mcpService.updateConfig(id, dto)
  }

  @Delete('configs/:id')
  async deleteConfig(@Param('id') id: string): Promise<{ success: boolean }> {
    // 删除前先停止进程
    await this.mcpProcessService.stopProcess(id)
    await this.mcpService.removeConfig(id)
    return { success: true }
  }

  // ===== 日志接口 =====

  @Get('logs')
  async getLogs(
    @Query('configId') configId?: string,
    @Query('logType') logType?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ): Promise<{ data: McpLog[]; total: number }> {
    const [data, total] = await this.mcpService.findLogs(
      configId,
      logType,
      limit ? parseInt(limit, 10) : 100,
      offset ? parseInt(offset, 10) : 0
    )
    return { data, total }
  }

  @Post('logs')
  async createLog(@Body() dto: {
    configId: string
    logType: string
    level: string
    message: string
    details?: string | null
    duration?: number | null
  }): Promise<McpLog> {
    return this.mcpService.log({
      configId: dto.configId,
      logType: dto.logType,
      level: dto.level,
      message: dto.message,
      details: dto.details ?? null,
      duration: dto.duration ?? null
    })
  }

  @Delete('logs')
  async clearLogs(@Query('configId') configId?: string): Promise<{ success: boolean }> {
    await this.mcpService.clearLogs(configId)
    return { success: true }
  }

  // ===== 统计接口 =====

  @Get('stats')
  async getStats(): Promise<{
    totalConfigs: number
    enabledConfigs: number
    totalCalls: number
    errorCount: number
  }> {
    return this.mcpService.getStats()
  }

  // ===== 进程管理接口（demo 模式新增）=====

  /**
   * 启动 MCP 服务
   * 替代 IPC: mcp-start
   */
  @Post('services/:id/start')
  async startService(
    @Param('id') id: string,
    @Body() body: { serverPort?: number }
  ): Promise<{ success: boolean }> {
    const serverPort = body.serverPort || parseInt(process.env.PORT || '3456', 10)
    const success = await this.mcpProcessService.startProcess(id, serverPort)
    return { success }
  }

  /**
   * 停止 MCP 服务
   * 替代 IPC: mcp-stop
   */
  @Post('services/:id/stop')
  async stopService(@Param('id') id: string): Promise<{ success: boolean }> {
    const success = await this.mcpProcessService.stopProcess(id)
    return { success }
  }

  /**
   * 查询 MCP 服务状态
   * 替代 IPC: mcp-status
   */
  @Get('services/:id/status')
  async getStatus(@Param('id') id: string): Promise<{
    running: boolean
    startedAt: number | null
    listenPort: number | null
  }> {
    return this.mcpProcessService.getStatus(id)
  }

  /**
   * 生成 AI IDE 配置 JSON
   * 替代 IPC: mcp-generate-config
   */
  @Post('generate-config')
  async generateConfig(@Body() params: {
    transport: string
    host: string
    publicHost?: string | null
    port: number | null
    exposePort?: boolean
    exposedTools: string[]
    rateLimit: number
    logEnabled: boolean
    useWhitelist: boolean
    serverPort?: number
    configId?: string
    configName?: string
  }): Promise<{ config: string }> {
    const serverPort = params.serverPort || parseInt(process.env.PORT || '3456', 10)
    const config = this.mcpProcessService.generateConfigJson({
      transport: params.transport,
      host: params.host,
      publicHost: params.publicHost ?? null,
      port: params.port,
      exposePort: params.exposePort ?? false,
      exposedTools: params.exposedTools,
      rateLimit: params.rateLimit,
      logEnabled: params.logEnabled,
      useWhitelist: params.useWhitelist,
      serverPort,
      configId: params.configId,
      configName: params.configName
    })
    return { config }
  }
}
