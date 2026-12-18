/**
 * TTS 适配器抽象接口
 *
 * 与 ai-asr/asr-adapter.interface.ts 设计对齐，
 * 通过统一的接口隔离不同 TTS 服务商的实现细节。
 *
 * 适配器职责：
 * 1. 建立与 TTS 服务的连接（WebSocket / HTTP / SDK 直调）
 * 2. 发送合成请求（文本 + 配置）
 * 3. 接收合成结果（流式音频块）
 * 4. 错误处理与统一格式转换
 */

import type {
  TtsProviderId,
  TtsAdapterCapabilities,
  TtsSynthesisConfig,
  TtsResultChunk,
  TtsProviderConfig,
  TtsVoiceInfo,
  UnifiedTtsError
} from '../types'

/**
 * TTS 结果回调
 */
export type TtsResultCallback = (chunk: TtsResultChunk) => void

/**
 * TTS 错误回调
 */
export type TtsErrorCallback = (error: UnifiedTtsError) => void

/**
 * TTS 适配器接口
 *
 * 所有 TTS 服务商适配器必须实现此接口。
 * 通过适配器模式支持多服务商切换（P2 阶段拓展云端厂商）。
 */
export interface ITtsService {
  /** 服务商标识 */
  readonly providerId: TtsProviderId

  /** 获取服务商配置 */
  getProviderConfig(): TtsProviderConfig

  /** 获取适配器能力声明 */
  getCapabilities(): TtsAdapterCapabilities

  /**
   * 合成语音（流式）
   * - 建立 WebSocket 连接到 TTS 服务
   * - 发送合成请求（文本 + 配置）
   * - 通过 onResult 回调流式返回音频块
   * - 返回 synthesisId 用于后续控制（停止、查询）
   *
   * @param text 待合成文本
   * @param config 合成配置
   * @param onResult 结果回调
   * @param onError 错误回调
   * @returns 合成任务 ID
   */
  synthesize(
    text: string,
    config: TtsSynthesisConfig,
    onResult: TtsResultCallback,
    onError: TtsErrorCallback
  ): Promise<string>

  /**
   * 停止合成任务
   * - 通知服务端停止合成
   * - 关闭 WebSocket 连接
   * - 释放资源
   */
  stopSynthesis(synthesisId: string): Promise<void>

  /**
   * 查询合成任务是否存活
   */
  hasSynthesis(synthesisId: string): boolean

  /**
   * 列出可用音色
   * - 本地音色：扫描模型目录
   * - 云端音色：调用 API 查询
   */
  listVoices(language?: string): Promise<TtsVoiceInfo[]>

  /**
   * 健康检查：测试 TTS 服务连通性
   */
  healthCheck(): Promise<{ available: boolean; latency?: number; error?: string }>
}

/**
 * TTS 适配器构造函数类型
 */
export type TtsAdapterConstructor = new (config: TtsProviderConfig) => ITtsService

/**
 * TTS 适配器抽象基类
 * 提供通用的错误转换、状态管理能力，子类只需实现核心方法。
 */
export abstract class BaseTtsAdapter implements ITtsService {
  abstract readonly providerId: TtsProviderId
  protected readonly config: TtsProviderConfig
  /** 合成任务表：synthesisId → 上下文 */
  protected readonly syntheses: Map<string, unknown> = new Map()

  constructor(config: TtsProviderConfig) {
    this.config = config
  }

  getProviderConfig(): TtsProviderConfig {
    return { ...this.config }
  }

  abstract getCapabilities(): TtsAdapterCapabilities
  abstract synthesize(
    text: string,
    config: TtsSynthesisConfig,
    onResult: TtsResultCallback,
    onError: TtsErrorCallback
  ): Promise<string>
  abstract stopSynthesis(synthesisId: string): Promise<void>
  abstract listVoices(language?: string): Promise<TtsVoiceInfo[]>
  abstract healthCheck(): Promise<{ available: boolean; latency?: number; error?: string }>

  hasSynthesis(synthesisId: string): boolean {
    return this.syntheses.has(synthesisId)
  }

  /**
   * 将任意错误转换为 UnifiedTtsError
   */
  protected toUnifiedError(err: unknown): UnifiedTtsError {
    if (err instanceof Error) {
      return {
        type: 'unknown',
        message: err.message,
        raw: err
      }
    }
    if (typeof err === 'string') {
      return { type: 'unknown', message: err }
    }
    return {
      type: 'unknown',
      message: '未知错误',
      raw: err
    }
  }
}
