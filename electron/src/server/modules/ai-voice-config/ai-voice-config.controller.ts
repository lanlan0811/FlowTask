/**
 * AI 语音配置 REST API 控制器（B2.3 统一配置管理）
 *
 * 提供配置查询、更新、按维度查询等接口。
 *
 * 路由前缀：/api/ai-voice-config
 *
 * 与 ai-config.controller.ts（AI 白名单配置）设计对齐。
 */

import {
  Controller,
  Get,
  Put,
  Body,
  Param,
  BadRequestException,
  Logger
} from '@nestjs/common'
import { AiVoiceConfigService } from './ai-voice-config.service'
import type { UpdateAiVoiceConfigDto, AsrScenario } from './types'
import type { TtsProviderId } from '../ai-tts/types'
import { VALID_SCENARIOS, KNOWN_TTS_PROVIDERS } from './defaults'

@Controller('api/ai-voice-config')
export class AiVoiceConfigController {
  private readonly logger = new Logger(AiVoiceConfigController.name)

  constructor(private readonly configService: AiVoiceConfigService) {}

  /**
   * 获取完整配置（含来源信息）
   * GET /api/ai-voice-config
   */
  @Get()
  getConfig() {
    return this.configService.getConfigResponse()
  }

  /**
   * 更新配置（部分字段可选）
   * PUT /api/ai-voice-config
   */
  @Put()
  updateConfig(@Body() dto: UpdateAiVoiceConfigDto) {
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException('请求体必须为对象')
    }

    // 至少传入一个字段
    if (!dto.hotwords && !dto.voices && !dto.prompts) {
      throw new BadRequestException('至少传入 hotwords / voices / prompts 中的一个字段')
    }

    try {
      const result = this.configService.updateConfig(dto)
      return {
        success: result.success,
        source: result.source,
        updatedAt: result.updatedAt
      }
    } catch (err) {
      this.logger.error(`更新 AI 语音配置失败: ${(err as Error).message}`)
      throw new BadRequestException(`更新配置失败: ${(err as Error).message}`)
    }
  }

  /**
   * 获取指定场景的热词（含自定义热词合并）
   * GET /api/ai-voice-config/hotwords/:scenario
   *
   * 返回格式：[{ phrase, weight }, ...]
   */
  @Get('hotwords/:scenario')
  getHotwords(@Param('scenario') scenario: string) {
    if (!VALID_SCENARIOS.includes(scenario as AsrScenario)) {
      throw new BadRequestException(
        `无效的场景: ${scenario}，支持的场景: ${VALID_SCENARIOS.join(', ')}`
      )
    }
    return {
      scenario,
      hotwords: this.configService.getHotwordsByScenario(scenario as AsrScenario)
    }
  }

  /**
   * 获取指定场景的热词权重映射（FunASR 协议格式）
   * GET /api/ai-voice-config/hotwords/:scenario/map
   *
   * 返回格式：{ phrase1: weight, phrase2: weight, ... }
   */
  @Get('hotwords/:scenario/map')
  getHotwordMap(@Param('scenario') scenario: string) {
    if (!VALID_SCENARIOS.includes(scenario as AsrScenario)) {
      throw new BadRequestException(
        `无效的场景: ${scenario}，支持的场景: ${VALID_SCENARIOS.join(', ')}`
      )
    }
    return {
      scenario,
      hotwordMap: this.configService.getHotwordMapByScenario(scenario as AsrScenario)
    }
  }

  /**
   * 获取指定 provider 的默认音色 ID
   * GET /api/ai-voice-config/voice/:providerId
   *
   * 返回格式：{ providerId, voice }
   */
  @Get('voice/:providerId')
  getVoice(@Param('providerId') providerId: string) {
    if (!KNOWN_TTS_PROVIDERS.includes(providerId as TtsProviderId)) {
      throw new BadRequestException(
        `无效的 provider: ${providerId}，支持的 providers: ${KNOWN_TTS_PROVIDERS.join(', ')}`
      )
    }
    return {
      providerId,
      voice: this.configService.getVoiceByProvider(providerId as TtsProviderId)
    }
  }

  /**
   * 获取全部音色映射表
   * GET /api/ai-voice-config/voices
   */
  @Get('voices')
  getVoiceMappings() {
    return {
      mappings: this.configService.getVoiceMappings(),
      default: this.configService.getVoiceDefaults()
    }
  }

  /**
   * 获取指定 ID 的 prompt 模板
   * GET /api/ai-voice-config/prompt/:templateId
   */
  @Get('prompt/:templateId')
  getPromptTemplate(@Param('templateId') templateId: string) {
    if (!templateId || templateId.trim() === '') {
      throw new BadRequestException('templateId 不能为空')
    }
    // 防止路径遍历
    const safeId = templateId.replace(/[^a-zA-Z0-9_-]/g, '')
    if (safeId !== templateId) {
      throw new BadRequestException('templateId 仅允许字母、数字、下划线、连字符')
    }
    return {
      templateId,
      template: this.configService.getPromptTemplate(templateId)
    }
  }

  /**
   * 获取全部 prompt 模板
   * GET /api/ai-voice-config/prompts
   */
  @Get('prompts')
  getPromptTemplates() {
    return this.configService.getPromptTemplates()
  }
}
