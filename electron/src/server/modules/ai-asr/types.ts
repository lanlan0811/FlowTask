/**
 * ASR（自动语音识别）统一类型定义
 *
 * 设计原则：与 ai-proxy 模块的适配器模式保持一致，
 * 通过 IASRService 抽象接口隔离本地 FunASR 与云端 ASR 服务，
 * 保障 P2 阶段可无缝切换为云端实现。
 */

/**
 * ASR 服务商标识
 * - funasr: 本地 FunASR runtime（基于 paraformer 流式模型）
 * - 云端厂商（P2 阶段拓展）：aliyun / tencent / azure / openai-whisper 等
 */
export type AsrProviderId = 'funasr' | 'aliyun' | 'tencent' | 'azure' | 'whisper' | 'custom'

/**
 * ASR 适配器能力声明
 */
export interface AsrAdapterCapabilities {
  /** 是否支持流式识别 */
  supportsStreaming: boolean
  /** 是否支持 VAD 语音端点检测 */
  supportsVad: boolean
  /** 是否支持热词增强 */
  supportsHotwords: boolean
  /** 是否支持标点恢复 */
  supportsPunctuation: boolean
  /** 是否支持多语种 */
  supportedLanguages: string[]
  /** 期望的音频采样率（Hz） */
  sampleRate: number
  /** 期望的音频编码格式 */
  audioEncoding: 'pcm' | 'opus' | 'wav'
  /** 期望的位深度 */
  bitDepth: 8 | 16 | 24 | 32
  /** 期望的声道数 */
  channels: 1 | 2
}

/**
 * ASR 服务配置（创建会话时传入）
 */
export interface AsrSessionConfig {
  /** 会话 ID（由调用方生成，用于关联音频流与识别结果） */
  sessionId: string
  /** 采样率（Hz），默认 16000 */
  sampleRate?: number
  /** 是否启用 VAD（自动语音端点检测） */
  enableVad?: boolean
  /** 是否启用标点恢复 */
  enablePunctuation?: boolean
  /** 是否启用 itn（逆文本归一化，如「一二三」→「123」） */
  enableItn?: boolean
  /** 热词列表（不超过 1000 个，每个不超过 20 字） */
  hotwords?: string[]
  /**
   * ASR 场景类型（B2.3 统一配置管理）
   * - 未指定时不注入场景热词
   * - 指定后从 ai-voice-config 服务自动合并场景热词 + 自定义热词到 hotwords
   * - 取值：general / decompose / brainstorm
   */
  scenario?: 'general' | 'decompose' | 'brainstorm'
  /** 语言代码，默认 zh */
  language?: string
  /** VAD 静音时长阈值（ms），超过则视为句子结束 */
  vadSilenceMs?: number
  /** VAD 最大语音时长（ms），超过则强制断句 */
  vadSpeechMaxMs?: number
  /** 模式：2pass 流式（默认）/ online 纯在线 / offline 离线 */
  mode?: '2pass' | 'online' | 'offline'
  /**
   * ASR 服务商标识（可选，由前端传入）
   * - 未指定时使用环境变量 ASR_DEFAULT_PROVIDER（默认 funasr）
   * - 'funasr': 本地 FunASR（流式）
   * - 'whisper': OpenAI Whisper 云端（REST，累积识别）
   */
  providerId?: AsrProviderId
}

/**
 * ASR 识别结果类型
 * - sentence_begin: 句子开始
 * - sentence_end: 句子结束（携带完整文本）
 * - result_changed: 中间结果变化（流式增量）
 * - sentence_end_force: 强制断句
 */
export type AsrResultType =
  | 'sentence_begin'
  | 'result_changed'
  | 'sentence_end'
  | 'sentence_end_force'
  | 'error'

/**
 * ASR 识别结果（流式回调）
 */
export interface AsrResultChunk {
  /** 会话 ID */
  sessionId: string
  /** 结果类型 */
  type: AsrResultType
  /** 识别文本（中间结果或最终结果） */
  text: string
  /** 句子序号（每次 sentence_begin 递增） */
  sentenceId: number
  /** 当前句子已识别时长（ms） */
  startTime?: number
  /** 当前句子结束时间（ms） */
  endTime?: number
  /** 是否为最终结果（sentence_end 时为 true） */
  isFinal: boolean
  /** 置信度（0-1，部分厂商不支持） */
  confidence?: number
  /** 错误信息（type=error 时填充） */
  error?: {
    code: string
    message: string
  }
}

/**
 * ASR 会话状态
 */
export type AsrSessionStatus =
  | 'idle' // 空闲
  | 'connecting' // 连接中
  | 'listening' // 聆听中（接收音频流）
  | 'paused' // 暂停
  | 'closed' // 已关闭
  | 'error' // 异常

/**
 * ASR 会话运行时信息
 */
export interface AsrSessionInfo {
  sessionId: string
  providerId: AsrProviderId
  status: AsrSessionStatus
  config: AsrSessionConfig
  /** 累计接收音频时长（ms） */
  receivedAudioMs: number
  /** 累计识别句子数 */
  sentenceCount: number
  /** 创建时间戳 */
  createdAt: number
  /** 最后活动时间戳 */
  lastActiveAt: number
  /** 错误信息（status=error 时填充） */
  lastError?: string
}

/**
 * ASR 统一错误
 */
export interface UnifiedAsrError {
  type: 'network' | 'auth' | 'rate_limit' | 'invalid_request' | 'server_error' | 'timeout' | 'aborted' | 'unknown'
  message: string
  code?: string
  statusCode?: number
  raw?: unknown
}

/**
 * ASR 服务商配置
 */
export interface AsrProviderConfig {
  providerId: AsrProviderId
  /** 服务端点（FunASR 默认 ws://localhost:10095） */
  endpoint: string
  /** API Key（云端服务商需要） */
  apiKey?: string
  /** App ID（云端服务商需要） */
  appId?: string
  /** 默认模型 */
  model?: string
  /** 是否为本地服务 */
  isLocal: boolean
  /** 是否启用 */
  enabled: boolean
}
