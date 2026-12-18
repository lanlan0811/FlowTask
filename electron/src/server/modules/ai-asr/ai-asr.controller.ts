/**
 * ASR REST 控制器
 *
 * 提供非流式接口（会话管理、配置管理、健康检查），
 * 流式音频传输通过 WebSocket 网关处理。
 *
 * 路由前缀：/api/asr
 */

import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  Logger,
  BadRequestException,
  NotFoundException,
  InternalServerErrorException
} from '@nestjs/common'
import { AiAsrService } from './ai-asr.service'
import { AsrAdapterRegistry } from './adapters/asr-adapter.registry'
import {
  CreateAsrSessionDto,
  UpdateAsrProviderConfigDto,
  CreateAsrSessionResponseDto,
  AsrSessionInfoDto,
  AsrProviderConfigDto,
  AsrHealthCheckDto
} from './dto/asr.dto'
import type { AsrProviderId } from './types'

@Controller('api/asr')
export class AiAsrController {
  private readonly logger = new Logger(AiAsrController.name)

  constructor(
    private readonly asrService: AiAsrService,
    private readonly registry: AsrAdapterRegistry
  ) {}

  /**
   * 健康检查：测试 ASR 服务连通性
   * GET /api/asr/health?providerId=funasr
   */
  @Get('health')
  async healthCheck(@Query('providerId') providerId?: string): Promise<AsrHealthCheckDto> {
    // 未指定 providerId 时使用环境变量 ASR_DEFAULT_PROVIDER（默认 funasr）
    const pid = (providerId as AsrProviderId) || this.registry.getDefaultProviderId()
    const result = await this.asrService.healthCheck(pid)
    return {
      providerId: result.providerId,
      available: result.available,
      endpoint: result.endpoint,
      latencyMs: result.latency,
      message: result.error,
      checkedAt: result.checkedAt
    }
  }

  /**
   * 列出所有 ASR 服务商配置
   * GET /api/asr/providers
   */
  @Get('providers')
  listProviders(): AsrProviderConfigDto[] {
    return this.registry.listProviderConfigs().map((cfg) => ({
      providerId: cfg.providerId,
      endpoint: cfg.endpoint,
      isLocal: cfg.isLocal,
      enabled: cfg.enabled,
      hasApiKey: !!cfg.apiKey
    }))
  }

  /**
   * 获取指定服务商配置
   * GET /api/asr/providers/:providerId
   */
  @Get('providers/:providerId')
  getProvider(@Param('providerId') providerId: string): AsrProviderConfigDto {
    const pid = providerId as AsrProviderId
    try {
      const cfg = this.registry.getProviderConfig(pid)
      const adapter = this.registry.getAdapter(pid)
      const caps = adapter.getCapabilities()
      return {
        providerId: cfg.providerId,
        endpoint: cfg.endpoint,
        isLocal: cfg.isLocal,
        enabled: cfg.enabled,
        hasApiKey: !!cfg.apiKey,
        capabilities: {
          supportsStreaming: caps.supportsStreaming,
          supportsVad: caps.supportsVad,
          supportsHotwords: caps.supportsHotwords,
          supportsPunctuation: caps.supportsPunctuation,
          supportedLanguages: caps.supportedLanguages
        }
      }
    } catch (err: any) {
      throw new NotFoundException(err.message)
    }
  }

  /**
   * 更新服务商配置
   * PUT /api/asr/providers/:providerId
   */
  @Put('providers/:providerId')
  updateProvider(
    @Param('providerId') providerId: string,
    @Body() dto: UpdateAsrProviderConfigDto
  ): AsrProviderConfigDto {
    const pid = providerId as AsrProviderId
    this.registry.updateProviderConfig(pid, dto)
    const cfg = this.registry.getProviderConfig(pid)
    return {
      providerId: cfg.providerId,
      endpoint: cfg.endpoint,
      isLocal: cfg.isLocal,
      enabled: cfg.enabled,
      hasApiKey: !!cfg.apiKey
    }
  }

  /**
   * 创建 ASR 会话（返回 WebSocket 端点 + 会话 ID）
   *
   * 注意：会话本身仍需通过 WebSocket 网关推送音频流，
   * 此接口仅用于预创建会话（如预热连接、获取能力声明）。
   *
   * POST /api/asr/sessions
   */
  @Post('sessions')
  @HttpCode(HttpStatus.CREATED)
  createSession(@Body() dto: CreateAsrSessionDto): CreateAsrSessionResponseDto {
    // 未指定 providerId 时使用环境变量 ASR_DEFAULT_PROVIDER（默认 funasr）
    const providerId = (dto.providerId as AsrProviderId) || this.registry.getDefaultProviderId()
    try {
      const adapter = this.registry.getAdapter(providerId, true)
      const caps = adapter.getCapabilities()
      const sessionId = dto.sessionId || randomUUIDCompat()
      return {
        sessionId,
        providerId,
        wsEndpoint: `/asr-ws`,
        capabilities: {
          supportsVad: caps.supportsVad,
          supportsHotwords: caps.supportsHotwords,
          supportsPunctuation: caps.supportsPunctuation,
          sampleRate: caps.sampleRate,
          audioEncoding: caps.audioEncoding,
          bitDepth: caps.bitDepth,
          channels: caps.channels
        },
        createdAt: Date.now()
      }
    } catch (err: any) {
      throw new BadRequestException(err.message)
    }
  }

  /**
   * 查询会话信息
   * GET /api/asr/sessions/:sessionId
   */
  @Get('sessions/:sessionId')
  getSession(@Param('sessionId') sessionId: string): AsrSessionInfoDto {
    const info = this.asrService.getSessionInfo(sessionId)
    if (!info) {
      throw new NotFoundException(`ASR 会话不存在: ${sessionId}`)
    }
    return {
      sessionId: info.sessionId,
      providerId: info.providerId,
      status: info.status,
      receivedAudioMs: info.receivedAudioMs,
      sentenceCount: info.sentenceCount,
      createdAt: info.createdAt,
      lastActiveAt: info.lastActiveAt,
      lastError: info.lastError
    }
  }

  /**
   * 列出所有活动会话
   * GET /api/asr/sessions
   */
  @Get('sessions')
  listSessions(): AsrSessionInfoDto[] {
    return this.asrService.listSessions().map((info) => ({
      sessionId: info.sessionId,
      providerId: info.providerId,
      status: info.status,
      receivedAudioMs: info.receivedAudioMs,
      sentenceCount: info.sentenceCount,
      createdAt: info.createdAt,
      lastActiveAt: info.lastActiveAt,
      lastError: info.lastError
    }))
  }

  /**
   * 主动停止会话
   * DELETE /api/asr/sessions/:sessionId
   */
  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.OK)
  async stopSession(@Param('sessionId') sessionId: string): Promise<{ sessionId: string; stopped: boolean }> {
    await this.asrService.stopSession(sessionId)
    return { sessionId, stopped: true }
  }

  /**
   * 查询所有 ASR provider 的熔断器状态（B2.2 故障自动降级监控）
   * GET /api/asr/breakers
   *
   * 返回每个 provider 的：
   * - enabled: 是否启用
   * - state: 熔断状态（closed/open/half_open/disabled）
   * - totalCalls: 滑动窗口内总调用数
   * - failedCalls: 失败调用数
   * - failureRate: 失败率（0-1）
   */
  @Get('breakers')
  listBreakers() {
    return this.asrService.getBreakerStats()
  }

  /**
   * 手动重置指定 provider 的熔断器（应急运维）
   * POST /api/asr/breakers/:providerId/reset
   */
  @Post('breakers/:providerId/reset')
  @HttpCode(HttpStatus.OK)
  resetBreaker(@Param('providerId') providerId: string): { providerId: string; reset: boolean } {
    const pid = providerId as AsrProviderId
    this.registry.getBreaker(pid).reset()
    return { providerId: pid, reset: true }
  }
}

/**
 * 兼容性 UUID 生成
 */
function randomUUIDCompat(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}
