/**
 * ASR 模块 DTO（数据传输对象）
 *
 * 用于校验前端传入参数，统一接口契约。
 */

import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'

/**
 * 创建 ASR 会话请求
 */
export class CreateAsrSessionDto {
  @IsString()
  @IsOptional()
  /** 会话 ID（可选，未提供则后端生成 UUID） */
  sessionId?: string

  @IsInt()
  @Min(8000)
  @Max(48000)
  @IsOptional()
  /** 采样率，默认 16000 */
  sampleRate?: number

  @IsBoolean()
  @IsOptional()
  /** 是否启用 VAD，默认 true */
  enableVad?: boolean

  @IsBoolean()
  @IsOptional()
  /** 是否启用标点恢复，默认 true */
  enablePunctuation?: boolean

  @IsBoolean()
  @IsOptional()
  /** 是否启用 ITN，默认 true */
  enableItn?: boolean

  @IsString({ each: true })
  @IsOptional()
  /** 热词列表（不超过 1000 个） */
  hotwords?: string[]

  @IsString()
  @IsOptional()
  /** 语言代码，默认 zh */
  language?: string

  @IsInt()
  @Min(100)
  @Max(10000)
  @IsOptional()
  /** VAD 静音阈值（ms），默认 800 */
  vadSilenceMs?: number

  @IsInt()
  @Min(1000)
  @Max(60000)
  @IsOptional()
  /** VAD 最大语音时长（ms），默认 20000 */
  vadSpeechMaxMs?: number

  @IsString()
  @IsOptional()
  /** 识别模式，默认 2pass */
  mode?: '2pass' | 'online' | 'offline'

  @IsString()
  @IsOptional()
  /** 服务商标识，默认 funasr */
  providerId?: string
}

/**
 * 更新 ASR 服务商配置请求
 */
export class UpdateAsrProviderConfigDto {
  @IsString()
  @IsOptional()
  endpoint?: string

  @IsString()
  @IsOptional()
  apiKey?: string

  @IsString()
  @IsOptional()
  appId?: string

  @IsString()
  @IsOptional()
  model?: string

  @IsBoolean()
  @IsOptional()
  enabled?: boolean
}

/**
 * 创建 ASR 会话响应
 */
export class CreateAsrSessionResponseDto {
  /** 会话 ID */
  sessionId: string
  /** 服务商标识 */
  providerId: string
  /** WebSocket 端点（前端连接用） */
  wsEndpoint: string
  /** 服务商能力声明 */
  capabilities: {
    supportsVad: boolean
    supportsHotwords: boolean
    supportsPunctuation: boolean
    sampleRate: number
    audioEncoding: string
    bitDepth: number
    channels: number
  }
  /** 创建时间戳 */
  createdAt: number
}

/**
 * ASR 会话信息响应
 */
export class AsrSessionInfoDto {
  sessionId: string
  providerId: string
  status: string
  receivedAudioMs: number
  sentenceCount: number
  createdAt: number
  lastActiveAt: number
  lastError?: string
}

/**
 * ASR 服务商配置响应
 */
export class AsrProviderConfigDto {
  providerId: string
  endpoint: string
  isLocal: boolean
  enabled: boolean
  hasApiKey: boolean
  capabilities?: {
    supportsStreaming: boolean
    supportsVad: boolean
    supportsHotwords: boolean
    supportsPunctuation: boolean
    supportedLanguages: string[]
  }
}

/**
 * ASR 服务健康检查响应
 */
export class AsrHealthCheckDto {
  /** 服务商标识 */
  providerId: string
  /** 是否可用 */
  available: boolean
  /** 端点 */
  endpoint: string
  /** 延迟（ms） */
  latencyMs?: number
  /** 错误消息（available=false 时返回） */
  message?: string
  /** 检查时间戳（Unix ms） */
  checkedAt: number
}