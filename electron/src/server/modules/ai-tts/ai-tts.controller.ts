/**
 * TTS REST API 控制器
 *
 * 提供健康检查、音色列表查询等 REST API。
 * 实际合成通过 WebSocket（ai-tts.gateway.ts）流式返回音频。
 *
 * 与 ai-asr/ai-asr.controller.ts 设计对齐。
 */

import { Controller, Get, Post, Query, Param, HttpCode, HttpStatus, BadRequestException, Logger } from '@nestjs/common'
import { AiTtsService } from './ai-tts.service'
import { TtsAdapterRegistry } from './adapters/tts-adapter.registry'
import type { TtsProviderId } from './types'

@Controller('api/tts')
export class AiTtsController {
  private readonly logger = new Logger(AiTtsController.name)

  constructor(
    private readonly ttsService: AiTtsService,
    private readonly registry: TtsAdapterRegistry
  ) {}

  /**
   * 健康检查
   * 测试 TTS 服务是否可用（默认检查 edgetts，可通过 ?provider=piper 指定）
   */
  @Get('health')
  async healthCheck(
    @Query('provider') provider?: TtsProviderId
  ): Promise<{
    available: boolean
    providerId: TtsProviderId
    endpoint: string
    latency?: number
    message: string
  }> {
    const providerId = provider || this.registry.getDefaultProviderId()
    const result = await this.ttsService.healthCheck(providerId)
    return {
      available: result.available,
      providerId: result.providerId,
      endpoint: result.endpoint,
      latency: result.latency,
      message: result.available
        ? `TTS 服务可用（${result.endpoint}，延迟 ${result.latency}ms）`
        : `TTS 服务不可用：${result.error || '未知原因'}`
    }
  }

  /**
   * 查询可用音色
   */
  @Get('voices')
  async listVoices(
    @Query('provider') provider?: TtsProviderId,
    @Query('language') language?: string
  ) {
    const providerId = provider || this.registry.getDefaultProviderId()
    try {
      const voices = await this.ttsService.listVoices(providerId, language)
      return {
        providerId,
        count: voices.length,
        voices
      }
    } catch (err: any) {
      this.logger.error(`查询音色列表失败: ${err.message}`, err.stack)
      throw new BadRequestException(`查询音色列表失败: ${err.message}`)
    }
  }

  /**
   * 查询合成任务列表
   */
  @Get('syntheses')
  async listSyntheses() {
    return {
      count: this.ttsService.listSyntheses().length,
      syntheses: this.ttsService.listSyntheses()
    }
  }

  /**
   * 查询服务商列表
   * 返回所有已注册的 TTS 服务商及其启用状态、是否本地等元信息
   */
  @Get('providers')
  async listProviders() {
    const configs = this.registry.listProviderConfigs()
    const defaultProviderId = this.registry.getDefaultProviderId()
    const descriptions: Record<string, string> = {
      edgetts: '微软 Edge TTS（在线，发音自然，默认引擎）',
      piper: 'Piper 神经网络 TTS 引擎（本地离线）',
      aliyun: '阿里云语音合成（云端，P2 阶段拓展）',
      tencent: '腾讯云语音合成（云端，P2 阶段拓展）',
      azure: '微软 Azure 语音合成（云端，P2 阶段拓展）',
      openai: 'OpenAI 语音合成（云端，P2 阶段拓展）',
      custom: '自定义 TTS 服务'
    }
    return {
      defaultProviderId,
      providers: configs.map((c) => ({
        providerId: c.providerId,
        endpoint: c.endpoint,
        isLocal: c.isLocal,
        enabled: c.enabled,
        isDefault: c.providerId === defaultProviderId,
        description: descriptions[c.providerId] || ''
      }))
    }
  }

  /**
   * 查询所有 TTS provider 的熔断器状态（B2.2 故障自动降级监控）
   * GET /api/tts/breakers
   */
  @Get('breakers')
  listBreakers() {
    return this.ttsService.getBreakerStats()
  }

  /**
   * 手动重置指定 provider 的熔断器（应急运维）
   * POST /api/tts/breakers/:providerId/reset
   */
  @Post('breakers/:providerId/reset')
  @HttpCode(HttpStatus.OK)
  resetBreaker(@Param('providerId') providerId: string): { providerId: string; reset: boolean } {
    const pid = providerId as TtsProviderId
    this.registry.getBreaker(pid).reset()
    return { providerId: pid, reset: true }
  }
}