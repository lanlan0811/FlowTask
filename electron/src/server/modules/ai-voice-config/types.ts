/**
 * AI 语音配置统一类型定义（B2.3 统一配置管理）
 *
 * 涵盖热词、音色、prompt 模板三大配置维度，
 * 保障本地（Piper/FunASR）与云端（EdgeTTS/Whisper/Aliyun 等）切换后体验一致。
 *
 * 设计原则：
 * 1. 引擎无关：配置以「场景/作用域」组织，与具体 provider 解耦
 * 2. 自动映射：音色通过 provider → voiceId 映射表自动选择，切换引擎无需手动改音色
 * 3. 能力感知：热词在 provider supportsHotwords=false 时保留配置但不发送
 * 4. 优先级：环境变量 > 配置文件 > 默认值
 */

import type { AsrProviderId } from '../ai-asr/types'
import type { TtsProviderId } from '../ai-tts/types'

/**
 * ASR 场景类型（与前端 asr-hotwords.ts 保持一致）
 */
export type AsrScenario = 'general' | 'decompose' | 'brainstorm'

/**
 * 热词条目（短语 + 权重）
 */
export interface HotwordEntry {
  phrase: string
  weight: number
}

/**
 * 热词配置
 * - scenarios: 按场景预设的热词库
 * - custom: 用户自定义热词（所有场景都注入）
 */
export interface HotwordsConfig {
  scenarios: Record<AsrScenario, HotwordEntry[]>
  custom: HotwordEntry[]
}

/**
 * 音色映射配置
 * - mappings: provider → 默认音色 ID 映射
 * - default: 通用默认参数（语速、音量、语言）
 */
export interface VoiceConfig {
  /** provider → 默认音色 ID */
  mappings: Partial<Record<TtsProviderId, string>>
  /** 通用默认参数 */
  default: {
    rate: number
    volume: number
    language: string
  }
}

/**
 * Prompt 模板配置
 * - brainstorm_expand: 头脑风暴拓展建议 prompt
 * - brainstorm_summary: 对话结构化摘要 prompt
 * - voice_conversation: 语音对话系统 prompt
 * - 用户可覆盖默认模板
 */
export interface PromptTemplatesConfig {
  brainstorm_expand: string
  brainstorm_summary: string
  voice_conversation: string
  [key: string]: string
}

/**
 * 完整的 AI 语音配置
 */
export interface AiVoiceConfig {
  hotwords: HotwordsConfig
  voices: VoiceConfig
  prompts: PromptTemplatesConfig
  updatedAt?: string
}

/**
 * 配置来源
 */
export type ConfigSource = 'env' | 'file' | 'default'

/**
 * 配置查询响应（含来源信息）
 */
export interface AiVoiceConfigResponse {
  hotwords: HotwordsConfig
  voices: VoiceConfig
  prompts: PromptTemplatesConfig
  source: ConfigSource
  updatedAt: string | null
}

/**
 * 更新配置请求体（部分字段可选，未传字段保持原值）
 */
export interface UpdateAiVoiceConfigDto {
  hotwords?: HotwordsConfig
  voices?: VoiceConfig
  prompts?: PromptTemplatesConfig
}

export type { AsrProviderId, TtsProviderId }
