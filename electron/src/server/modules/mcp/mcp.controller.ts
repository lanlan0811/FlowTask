import { Controller, Get, Post, Put, Delete, Body, Param, Query } from '@nestjs/common'
import { McpService } from './mcp.service'
import { McpConfig } from '../../entities/mcp-config.entity'
import { McpLog } from '../../entities/mcp-log.entity'
import { CreateMcpConfigDto, CreateMcpLogDto, UpdateMcpConfigDto } from './mcp.dto'

@Controller('api/mcp')
export class McpController {
  constructor(private readonly mcpService: McpService) {}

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
  async createConfig(@Body() dto: CreateMcpConfigDto): Promise<McpConfig> {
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
    @Body() dto: UpdateMcpConfigDto
  ): Promise<McpConfig> {
    return this.mcpService.updateConfig(id, dto)
  }

  @Delete('configs/:id')
  async deleteConfig(@Param('id') id: string): Promise<{ success: boolean }> {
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
  async createLog(@Body() dto: CreateMcpLogDto): Promise<McpLog> {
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
}
