/**
 * AI 语音配置服务（B2.3 统一配置管理）
 *
 * 统一管理热词、音色、prompt 模板三大配置维度。
 *
 * 优先级：环境变量 > 配置文件 > 默认值
 * - 环境变量：AI_VOICE_HOTWORDS_GENERAL、AI_VOICE_DEFAULT_VOICE_EDGETTS 等
 * - 配置文件：用户数据目录下 ai-voice-config.json
 * - 默认值：defaults.ts 中的硬编码值（与前端兜底保持一致）
 *
 * 设计参考：ai-config.service.ts（AI 白名单配置服务）
 */

import { Injectable, Logger } from '@nestjs/common'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { getDataDir } from '../../paths'
import {
  type AiVoiceConfig,
  type AiVoiceConfigResponse,
  type AsrScenario,
  type ConfigSource,
  type HotwordEntry,
  type HotwordsConfig,
  type PromptTemplatesConfig,
  type UpdateAiVoiceConfigDto,
  type VoiceConfig
} from './types'
import type { TtsProviderId } from '../ai-tts/types'
import {
  AI_VOICE_CONFIG_FILE_NAME,
  AI_VOICE_ENV_PREFIX,
  DEFAULT_AI_VOICE_CONFIG,
  KNOWN_TTS_PROVIDERS,
  VALID_SCENARIOS
} from './defaults'

/**
 * 配置文件结构（与 AiVoiceConfig 相同，但 updatedAt 由系统维护）
 */
interface AiVoiceConfigFile extends AiVoiceConfig {
  updatedAt?: string
}

@Injectable()
export class AiVoiceConfigService {
  private readonly logger = new Logger(AiVoiceConfigService.name)

  /** 内存中的配置 */
  private config: AiVoiceConfig = this.deepClone(DEFAULT_AI_VOICE_CONFIG)

  /** 当前配置来源 */
  private currentSource: ConfigSource = 'default'

  constructor() {
    this.loadConfig()
  }

  /** 获取配置文件完整路径 */
  private getConfigFilePath(): string {
    return join(getDataDir(), AI_VOICE_CONFIG_FILE_NAME)
  }

  /** 深拷贝工具 */
  private deepClone<T>(obj: T): T {
    return JSON.parse(JSON.stringify(obj))
  }

  /**
   * 从环境变量解析热词配置
   * 环境变量格式：AI_VOICE_HOTWORDS_GENERAL="简程:12,任务:8"
   * 返回 null 表示未配置环境变量
   */
  private parseEnvHotwords(): Partial<Record<AsrScenario, HotwordEntry[]>> | null {
    const result: Partial<Record<AsrScenario, HotwordEntry[]>> = {}
    let hasAny = false

    for (const scenario of VALID_SCENARIOS) {
      const envKey = `${AI_VOICE_ENV_PREFIX}HOTWORDS_${scenario.toUpperCase()}`
      const envValue = process.env[envKey]
      if (!envValue || envValue.trim() === '') continue

      hasAny = true
      const entries: HotwordEntry[] = envValue
        .split(',')
        .map((pair) => pair.trim())
        .filter((p) => p.length > 0)
        .map((pair) => {
          const [phrase, weightStr] = pair.split(':')
          const weight = parseInt(weightStr || '10', 10)
          return {
            phrase: (phrase || '').trim(),
            weight: isNaN(weight) ? 10 : Math.max(-99, Math.min(99, weight))
          }
        })
        .filter((e) => e.phrase.length > 0)

      if (entries.length > 0) {
        result[scenario] = entries
      }
    }

    return hasAny ? result : null
  }

  /**
   * 从环境变量解析音色映射
   * 环境变量格式：AI_VOICE_DEFAULT_VOICE_EDGETTS="zh-CN-XiaoxiaoNeural"
   */
  private parseEnvVoiceMappings(): Partial<Record<TtsProviderId, string>> | null {
    const result: Partial<Record<TtsProviderId, string>> = {}
    let hasAny = false

    for (const provider of KNOWN_TTS_PROVIDERS) {
      const envKey = `${AI_VOICE_ENV_PREFIX}DEFAULT_VOICE_${provider.toUpperCase()}`
      const envValue = process.env[envKey]
      if (envValue && envValue.trim() !== '') {
        hasAny = true
        result[provider] = envValue.trim()
      }
    }

    return hasAny ? result : null
  }

  /** 读取配置文件 */
  private readConfigFile(): AiVoiceConfigFile | null {
    const configPath = this.getConfigFilePath()
    if (!existsSync(configPath)) {
      return null
    }
    try {
      const content = readFileSync(configPath, 'utf-8')
      const data = JSON.parse(content) as AiVoiceConfigFile
      if (!data.hotwords || !data.voices || !data.prompts) {
        this.logger.warn(`配置文件结构不合法: ${configPath}`)
        return null
      }
      return data
    } catch (err) {
      this.logger.warn(`读取配置文件失败: ${(err as Error).message}`)
      return null
    }
  }

  /**
   * 加载配置到内存
   * 优先级：环境变量 > 配置文件 > 默认值
   */
  loadConfig(): void {
    const envHotwords = this.parseEnvHotwords()
    const envVoiceMappings = this.parseEnvVoiceMappings()

    if (envHotwords !== null || envVoiceMappings !== null) {
      // 环境变量优先
      this.currentSource = 'env'
      const baseConfig = this.deepClone(DEFAULT_AI_VOICE_CONFIG)

      if (envHotwords) {
        for (const scenario of VALID_SCENARIOS) {
          if (envHotwords[scenario]) {
            baseConfig.hotwords.scenarios[scenario] = envHotwords[scenario]!
          }
        }
      }

      if (envVoiceMappings) {
        for (const provider of KNOWN_TTS_PROVIDERS) {
          if (envVoiceMappings[provider]) {
            baseConfig.voices.mappings[provider] = envVoiceMappings[provider]
          }
        }
      }

      this.config = baseConfig
      this.logger.log('AI 语音配置来源: 环境变量')
    } else {
      const fileConfig = this.readConfigFile()
      if (fileConfig) {
        // 配置文件次之
        this.currentSource = 'file'
        this.config = this.mergeWithDefaults(fileConfig)
        this.logger.log('AI 语音配置来源: 配置文件')
      } else {
        // 默认值兜底
        this.currentSource = 'default'
        this.config = this.deepClone(DEFAULT_AI_VOICE_CONFIG)
        this.logger.log('AI 语音配置来源: 默认值')
      }
    }
  }

  /**
   * 将用户配置与默认值合并（确保字段完整）
   */
  private mergeWithDefaults(fileConfig: AiVoiceConfigFile): AiVoiceConfig {
    const merged = this.deepClone(DEFAULT_AI_VOICE_CONFIG)

    // 合并热词
    if (fileConfig.hotwords) {
      if (fileConfig.hotwords.scenarios) {
        for (const scenario of VALID_SCENARIOS) {
          if (Array.isArray(fileConfig.hotwords.scenarios[scenario])) {
            merged.hotwords.scenarios[scenario] = fileConfig.hotwords.scenarios[scenario]
          }
        }
      }
      if (Array.isArray(fileConfig.hotwords.custom)) {
        merged.hotwords.custom = fileConfig.hotwords.custom
      }
    }

    // 合并音色
    if (fileConfig.voices) {
      if (fileConfig.voices.mappings) {
        for (const provider of KNOWN_TTS_PROVIDERS) {
          if (typeof fileConfig.voices.mappings[provider] === 'string') {
            merged.voices.mappings[provider] = fileConfig.voices.mappings[provider]
          }
        }
      }
      if (fileConfig.voices.default) {
        if (typeof fileConfig.voices.default.rate === 'number') {
          merged.voices.default.rate = fileConfig.voices.default.rate
        }
        if (typeof fileConfig.voices.default.volume === 'number') {
          merged.voices.default.volume = fileConfig.voices.default.volume
        }
        if (typeof fileConfig.voices.default.language === 'string') {
          merged.voices.default.language = fileConfig.voices.default.language
        }
      }
    }

    // 合并 prompt 模板
    if (fileConfig.prompts) {
      for (const key of Object.keys(merged.prompts)) {
        if (typeof fileConfig.prompts[key] === 'string' && fileConfig.prompts[key].length > 0) {
          merged.prompts[key] = fileConfig.prompts[key]
        }
      }
      // 允许用户添加自定义模板
      for (const key of Object.keys(fileConfig.prompts)) {
        if (!merged.prompts[key] && typeof fileConfig.prompts[key] === 'string') {
          merged.prompts[key] = fileConfig.prompts[key]
        }
      }
    }

    return merged
  }

  /**
   * 获取完整配置
   */
  getConfig(): AiVoiceConfig {
    return this.deepClone(this.config)
  }

  /**
   * 获取配置响应（含来源信息）
   */
  getConfigResponse(): AiVoiceConfigResponse {
    const fileConfig = this.readConfigFile()
    return {
      hotwords: this.deepClone(this.config.hotwords),
      voices: this.deepClone(this.config.voices),
      prompts: this.deepClone(this.config.prompts),
      source: this.currentSource,
      updatedAt: fileConfig?.updatedAt ?? null
    }
  }

  /**
   * 获取指定场景的热词（含自定义热词合并）
   * @param scenario 场景类型
   * @returns 合并后的热词条目数组（场景热词 + 自定义热词）
   */
  getHotwordsByScenario(scenario: AsrScenario = 'general'): HotwordEntry[] {
    const scenarioHotwords = this.config.hotwords.scenarios[scenario] || []
    const customHotwords = this.config.hotwords.custom || []
    // 合并并去重（同一短语取最大权重）
    const map = new Map<string, number>()
    for (const entry of [...scenarioHotwords, ...customHotwords]) {
      const existing = map.get(entry.phrase)
      if (existing === undefined || existing < entry.weight) {
        map.set(entry.phrase, entry.weight)
      }
    }
    return Array.from(map.entries()).map(([phrase, weight]) => ({ phrase, weight }))
  }

  /**
   * 获取指定场景的热词权重映射（FunASR 协议格式）
   * @param scenario 场景类型
   * @returns { phrase1: weight, phrase2: weight, ... }
   */
  getHotwordMapByScenario(scenario: AsrScenario = 'general'): Record<string, number> {
    const entries = this.getHotwordsByScenario(scenario)
    const map: Record<string, number> = {}
    for (const entry of entries) {
      map[entry.phrase] = entry.weight
    }
    return map
  }

  /**
   * 获取指定场景的热词短语数组（仅短语，无权重）
   * @param scenario 场景类型
   */
  getHotwordPhrasesByScenario(scenario: AsrScenario = 'general'): string[] {
    return this.getHotwordsByScenario(scenario).map((e) => e.phrase)
  }

  /**
   * 获取指定 provider 的默认音色 ID
   * @param providerId TTS 服务商标识
   * @returns 音色 ID（未配置时返回空字符串）
   */
  getVoiceByProvider(providerId: TtsProviderId): string {
    return this.config.voices.mappings[providerId] || ''
  }

  /**
   * 获取音色映射表（全部 provider）
   */
  getVoiceMappings(): Partial<Record<TtsProviderId, string>> {
    return { ...this.config.voices.mappings }
  }

  /**
   * 获取默认音色参数（语速、音量、语言）
   */
  getVoiceDefaults(): { rate: number; volume: number; language: string } {
    return { ...this.config.voices.default }
  }

  /**
   * 获取指定 ID 的 prompt 模板
   * @param templateId 模板 ID（如 brainstorm_expand、brainstorm_summary、voice_conversation）
   * @returns 模板字符串（不存在时返回空字符串）
   */
  getPromptTemplate(templateId: string): string {
    return this.config.prompts[templateId] || ''
  }

  /**
   * 获取全部 prompt 模板
   */
  getPromptTemplates(): PromptTemplatesConfig {
    return { ...this.config.prompts }
  }

  /**
   * 更新配置并写入配置文件，同时刷新内存
   * 注意：如果当前来源为环境变量，则仅刷新内存（环境变量优先级最高，配置文件不生效）
   */
  updateConfig(dto: UpdateAiVoiceConfigDto): {
    success: boolean
    source: ConfigSource
    updatedAt: string
  } {
    // 合并新配置（未传字段保持原值）
    const newConfig: AiVoiceConfig = {
      hotwords: dto.hotwords ? this.validateHotwords(dto.hotwords) : this.deepClone(this.config.hotwords),
      voices: dto.voices ? this.validateVoices(dto.voices) : this.deepClone(this.config.voices),
      prompts: dto.prompts ? this.validatePrompts(dto.prompts) : this.deepClone(this.config.prompts)
    }

    const updatedAt = new Date().toISOString()
    const configData: AiVoiceConfigFile = {
      ...newConfig,
      updatedAt
    }

    // 写入配置文件
    const configPath = this.getConfigFilePath()
    const configDir = getDataDir()
    if (!existsSync(configDir)) {
      mkdirSync(configDir, { recursive: true })
    }
    writeFileSync(configPath, JSON.stringify(configData, null, 2), 'utf-8')
    this.logger.log(`AI 语音配置已写入: ${configPath}`)

    // 刷新内存（如果环境变量存在，环境变量仍优先生效）
    this.loadConfig()

    return {
      success: true,
      source: this.currentSource,
      updatedAt
    }
  }

  /** 校验热词配置 */
  private validateHotwords(hotwords: HotwordsConfig): HotwordsConfig {
    const validated: HotwordsConfig = {
      scenarios: { general: [], decompose: [], brainstorm: [] },
      custom: []
    }

    // 校验场景热词
    if (hotwords.scenarios) {
      for (const scenario of VALID_SCENARIOS) {
        const entries = hotwords.scenarios[scenario]
        if (Array.isArray(entries)) {
          validated.scenarios[scenario] = entries
            .filter((e) => e && typeof e.phrase === 'string' && typeof e.weight === 'number')
            .map((e) => ({
              phrase: String(e.phrase).trim().substring(0, 50),
              weight: Math.max(-99, Math.min(99, Number(e.weight) || 10))
            }))
            .filter((e) => e.phrase.length > 0)
        }
      }
    }

    // 校验自定义热词
    if (Array.isArray(hotwords.custom)) {
      validated.custom = hotwords.custom
        .filter((e) => e && typeof e.phrase === 'string' && typeof e.weight === 'number')
        .map((e) => ({
          phrase: String(e.phrase).trim().substring(0, 50),
          weight: Math.max(-99, Math.min(99, Number(e.weight) || 10))
        }))
        .filter((e) => e.phrase.length > 0)
    }

    return validated
  }

  /** 校验音色配置 */
  private validateVoices(voices: VoiceConfig): VoiceConfig {
    const validated: VoiceConfig = {
      mappings: {},
      default: {
        rate: 1.0,
        volume: 1.0,
        language: 'zh'
      }
    }

    // 校验音色映射
    if (voices.mappings && typeof voices.mappings === 'object') {
      for (const provider of KNOWN_TTS_PROVIDERS) {
        const value = voices.mappings[provider]
        if (typeof value === 'string' && value.length > 0) {
          validated.mappings[provider] = value.trim().substring(0, 200)
        }
      }
    }

    // 校验默认参数
    if (voices.default) {
      if (typeof voices.default.rate === 'number') {
        validated.default.rate = Math.max(0.5, Math.min(2.0, voices.default.rate))
      }
      if (typeof voices.default.volume === 'number') {
        validated.default.volume = Math.max(0, Math.min(1.0, voices.default.volume))
      }
      if (typeof voices.default.language === 'string') {
        validated.default.language = voices.default.language.trim().substring(0, 10)
      }
    }

    return validated
  }

  /** 校验 prompt 模板 */
  private validatePrompts(prompts: PromptTemplatesConfig): PromptTemplatesConfig {
    const validated: PromptTemplatesConfig = { ...DEFAULT_AI_VOICE_CONFIG.prompts }

    if (prompts && typeof prompts === 'object') {
      for (const key of Object.keys(prompts)) {
        const value = prompts[key]
        if (typeof value === 'string' && value.length > 0) {
          // 限制单个模板最大 10000 字符
          validated[key] = value.substring(0, 10000)
        }
      }
    }

    return validated
  }
}
