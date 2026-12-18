/**
 * TTS（文本转语音）统一类型定义
 *
 * 设计原则：与 ai-asr 模块的适配器模式保持一致，
 * 通过 ITtsService 抽象接口隔离本地 Piper 与云端 TTS 服务，
 * 保障 P2 阶段可无缝切换为云端实现。
 */

/**
 * TTS 服务商标识
 * - piper: 本地 Piper TTS（基于 VITS 神经网络模型）
 * - edgetts: 微软 Edge TTS（在线，免费，发音自然，作为默认引擎）
 * - 云端厂商（P2 阶段拓展）：aliyun / tencent / azure / openai 等
 */
export type TtsProviderId = 'piper' | 'edgetts' | 'aliyun' | 'tencent' | 'azure' | 'openai' | 'custom'

/**
 * TTS 适配器能力声明
 */
export interface TtsAdapterCapabilities {
  /** 是否支持流式合成（边合成边播放） */
  supportsStreaming: boolean
  /** 是否支持语速调节 */
  supportsRate: boolean
  /** 是否支持音量调节 */
  supportsVolume: boolean
  /** 是否支持音色切换 */
  supportsVoice: boolean
  /** 是否支持 SSML */
  supportsSsml: boolean
  /** 支持的音频编码格式 */
  audioEncoding: 'pcm' | 'mp3' | 'wav' | 'opus'
  /** 默认采样率（Hz） */
  sampleRate: number
  /** 默认位深度 */
  bitDepth: 8 | 16 | 24 | 32
  /** 默认声道数 */
  channels: 1 | 2
  /** 支持的语言列表 */
  supportedLanguages: string[]
}

/**
 * TTS 合成配置
 */
export interface TtsSynthesisConfig {
  /** 服务商标识（默认 piper） */
  providerId?: TtsProviderId
  /** 音色标识（Piper 使用模型文件名，如 zh_CN-huayan-medium） */
  voice?: string
  /** 语速（0.5-2.0，1.0 为正常语速） */
  rate?: number
  /** 音量（0.0-1.0，1.0 为最大音量） */
  volume?: number
  /** 音调（0.5-2.0，1.0 为正常音调，部分厂商不支持） */
  pitch?: number
  /** 语言代码（默认 zh） */
  language?: string
  /** 采样率（Hz，默认 22050） */
  sampleRate?: number
  /** 音频编码格式（默认 wav） */
  audioEncoding?: 'pcm' | 'mp3' | 'wav' | 'opus'
  /** 是否流式合成（边合成边播放，减少首字延迟） */
  streaming?: boolean
  /** SSML 标记文本（部分厂商支持） */
  ssml?: string
}

/**
 * TTS 合成结果类型
 * - start: 合成开始
 * - audio_chunk: 音频数据块（流式）
 * - end: 合成结束
 * - error: 错误
 */
export type TtsResultType = 'start' | 'audio_chunk' | 'end' | 'error'

/**
 * TTS 合成结果（流式回调）
 */
export interface TtsResultChunk {
  /** 合成任务 ID */
  synthesisId: string
  /** 结果类型 */
  type: TtsResultType
  /** 音频数据（type=audio_chunk 时填充，Base64 编码或二进制） */
  audioData?: Buffer
  /** 当前块的文本（用于同步显示，可选） */
  text?: string
  /** 是否为最终结果（type=end 时为 true） */
  isFinal: boolean
  /** 错误信息（type=error 时填充） */
  error?: {
    code: string
    message: string
  }
}

/**
 * TTS 合成状态
 */
export type TtsSynthesisStatus =
  | 'idle' // 空闲
  | 'synthesizing' // 合成中
  | 'paused' // 暂停
  | 'completed' // 已完成
  | 'error' // 异常
  | 'cancelled' // 已取消

/**
 * TTS 合成任务运行时信息
 */
export interface TtsSynthesisInfo {
  synthesisId: string
  providerId: TtsProviderId
  status: TtsSynthesisStatus
  config: TtsSynthesisConfig
  /** 输入文本长度 */
  inputTextLength: number
  /** 已合成音频时长（ms） */
  synthesizedAudioMs: number
  /** 创建时间戳 */
  createdAt: number
  /** 最后活动时间戳 */
  lastActiveAt: number
  /** 错误信息（status=error 时填充） */
  lastError?: string
}

/**
 * TTS 统一错误
 */
export interface UnifiedTtsError {
  type: 'network' | 'auth' | 'rate_limit' | 'invalid_request' | 'server_error' | 'timeout' | 'aborted' | 'unknown'
  message: string
  code?: string
  statusCode?: number
  raw?: unknown
}

/**
 * TTS 服务商配置
 */
export interface TtsProviderConfig {
  providerId: TtsProviderId
  /** 服务端点（Piper 默认 ws://localhost:10096） */
  endpoint: string
  /** API Key（云端服务商需要） */
  apiKey?: string
  /** 应用 ID（部分云端服务商需要，如阿里云、腾讯云） */
  appId?: string
  /** 默认音色（Piper 使用模型文件路径或名称） */
  defaultVoice?: string
  /** 默认模型 */
  model?: string
  /** 是否为本地服务 */
  isLocal: boolean
  /** 是否启用 */
  enabled: boolean
  /**
   * HTTP/HTTPS 代理 URL（如 http://127.0.0.1:7890）
   * - 用于通过 HTTP CONNECT 隧道访问海外 TTS 服务（如 Edge TTS）
   * - 不设置时使用 Node.js 默认网络栈
   * - Edge TTS 在国内环境必须配置代理，否则会返回 403 Forbidden
   */
  proxy?: string
}

/**
 * TTS 音色信息
 */
export interface TtsVoiceInfo {
  /** 音色 ID */
  voiceId: string
  /** 音色名称（人类可读） */
  name: string
  /** 语言代码 */
  language: string
  /** 性别（male/female/unknown） */
  gender: 'male' | 'female' | 'unknown'
  /** 采样率（Hz） */
  sampleRate: number
  /** 音色质量等级（low/medium/high） */
  quality: 'low' | 'medium' | 'high'
  /** 模型文件路径（本地音色） */
  modelPath?: string
  /** 配置文件路径（本地音色） */
  configPath?: string
  /** 模型文件大小（字节） */
  fileSize?: number
}
