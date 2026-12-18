/**
 * AI 厂商配置控制器
 *
 * 提供多厂商 API Key 配置管理接口：
 * - GET    /api/ai/provider-config       获取完整配置（API Key 脱敏）
 * - PUT    /api/ai/provider-config/default 设置默认厂商
 * - PUT    /api/ai/provider-config/:id     更新厂商配置
 * - DELETE /api/ai/provider-config/:id     删除厂商配置
 * - PUT    /api/ai/provider-config/params  更新模型参数
 * - POST   /api/ai/provider-config/test    测试厂商连接
 * - GET    /api/ai/provider-config/export  导出配置
 * - POST   /api/ai/provider-config/import  导入配置
 */

import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Res,
  HttpException,
  HttpStatus
} from '@nestjs/common'
import { Response } from 'express'
import { AiProviderConfigService } from './ai-provider-config.service'
import { AiAdapterService } from './ai-adapter.service'
import type { ProviderId, ModelParams } from './types'

@Controller('api/ai/provider-config')
export class AiProviderConfigController {
  constructor(
    private readonly configService: AiProviderConfigService,
    private readonly adapterService: AiAdapterService
  ) {}

  /** 获取完整配置（API Key 脱敏）+ 厂商列表 */
  @Get()
  getConfig() {
    return {
      config: this.configService.getConfig(),
      providers: this.adapterService.listProviders()
    }
  }

  /** 设置默认厂商 */
  @Put('default')
  setDefaultProvider(@Body() body: { providerId: ProviderId }) {
    if (!body.providerId) {
      throw new HttpException('providerId is required', HttpStatus.BAD_REQUEST)
    }
    try {
      this.configService.setDefaultProvider(body.providerId)
      return { success: true }
    } catch (error) {
      throw new HttpException(
        error instanceof Error ? error.message : '设置失败',
        HttpStatus.BAD_REQUEST
      )
    }
  }

  /** 更新厂商配置 */
  @Put(':id')
  updateProvider(
    @Param('id') providerId: ProviderId,
    @Body() body: {
      apiKey?: string
      apiEndpoint?: string
      model?: string
      enabled?: boolean
    }
  ) {
    try {
      this.configService.updateProviderConfig(providerId, body)
      return { success: true }
    } catch (error) {
      throw new HttpException(
        error instanceof Error ? error.message : '更新失败',
        HttpStatus.BAD_REQUEST
      )
    }
  }

  /** 删除厂商配置 */
  @Delete(':id')
  deleteProvider(@Param('id') providerId: ProviderId) {
    try {
      this.configService.deleteProviderConfig(providerId)
      return { success: true }
    } catch (error) {
      throw new HttpException(
        error instanceof Error ? error.message : '删除失败',
        HttpStatus.BAD_REQUEST
      )
    }
  }

  /** 更新模型参数 */
  @Put('params')
  updateModelParams(@Body() body: ModelParams) {
    this.configService.updateModelParams(body)
    return { success: true }
  }

  /** 测试厂商连接 */
  @Post('test')
  async testConnection(
    @Body() body: {
      providerId: ProviderId
      apiKey: string
      apiEndpoint?: string
      model?: string
    }
  ) {
    if (!body.apiKey) {
      throw new HttpException('apiKey is required', HttpStatus.BAD_REQUEST)
    }
    return this.configService.testProviderConnection(
      body.providerId,
      body.apiKey,
      body.apiEndpoint,
      body.model
    )
  }

  /** 导出配置 */
  @Get('export')
  exportConfig(@Res() res: Response) {
    const config = this.configService.exportConfig()
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Content-Disposition', 'attachment; filename="ai-provider-config.json"')
    res.json(config)
  }

  /** 导入配置 */
  @Post('import')
  importConfig(@Body() body: { config: unknown }) {
    try {
      this.configService.importConfig(body.config as Parameters<AiProviderConfigService['importConfig']>[0])
      return { success: true }
    } catch (error) {
      throw new HttpException(
        error instanceof Error ? error.message : '导入失败',
        HttpStatus.BAD_REQUEST
      )
    }
  }
}
