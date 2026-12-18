/**
 * ASR 适配器抽象接口
 *
 * 所有 ASR 服务商适配器必须实现此接口，负责：
 * 1. 创建识别会话（建立连接、初始化配置）
 * 2. 接收音频流数据（流式传输）
 * 3. 通过回调返回识别结果
 * 4. 关闭会话（释放资源）
 *
 * 与 ai-proxy 的 IAIAdapter 设计对齐，
 * 保障 P2 阶段可无缝切换为云端 ASR 服务（如阿里云 NLS、腾讯云 ASR）。
 */

import type {
  AsrProviderId,
  AsrAdapterCapabilities,
  AsrSessionConfig,
  AsrResultChunk,
  AsrProviderConfig,
  UnifiedAsrError
} from './types'

/**
 * ASR 识别结果回调函数
 */
export type AsrResultCallback = (chunk: AsrResultChunk) => void

/**
 * ASR 错误回调函数
 */
export type AsrErrorCallback = (error: UnifiedAsrError) => void

/**
 * ASR 适配器抽象接口
 *
 * 实现方需提供：
 * - providerId: 服务商标识
 * - createSession(): 创建识别会话
 * - sendAudio(): 发送音频数据（流式）
 * - stopSession(): 停止会话
 * - getProviderConfig(): 获取服务商配置
 * - getCapabilities(): 获取能力声明
 */
export interface IASRService {
  /** 服务商标识 */
  readonly providerId: AsrProviderId

  /**
   * 创建识别会话
   * @param config 会话配置
   * @param onResult 识别结果回调
   * @param onError 错误回调
   * @returns 会话 ID（与 config.sessionId 一致）
   * @throws UnifiedAsrError 创建失败时抛出
   */
  createSession(
    config: AsrSessionConfig,
    onResult: AsrResultCallback,
    onError: AsrErrorCallback
  ): Promise<string>

  /**
   * 发送音频数据（流式）
   * @param sessionId 会话 ID
   * @param audioChunk 音频数据块（PCM 16bit 16kHz 单声道）
   * @param isLast 是否为最后一块（结束流）
   * @throws UnifiedAsrError 发送失败时抛出
   */
  sendAudio(sessionId: string, audioChunk: Buffer, isLast?: boolean): Promise<void>

  /**
   * 主动停止会话（触发 sentence_end_force + 关闭连接）
   * @param sessionId 会话 ID
   */
  stopSession(sessionId: string): Promise<void>

  /**
   * 查询会话状态
   * @param sessionId 会话 ID
   * @returns 会话是否存在
   */
  hasSession(sessionId: string): boolean

  /** 获取服务商配置 */
  getProviderConfig(): AsrProviderConfig

  /** 获取适配器能力声明 */
  getCapabilities(): AsrAdapterCapabilities
}

/**
 * 适配器构造函数类型
 * 用于注册表动态实例化适配器
 */
export type AsrAdapterConstructor = new (config: AsrProviderConfig) => IASRService

/**
 * ASR 适配器基类（可选实现）
 * 提供通用错误处理和会话管理
 */
export abstract class BaseAsrAdapter implements IASRService {
  abstract readonly providerId: AsrProviderId
  protected readonly config: AsrProviderConfig
  /** 会话表：sessionId → 会话上下文 */
  protected readonly sessions: Map<string, unknown> = new Map()

  constructor(config: AsrProviderConfig) {
    this.config = config
  }

  abstract createSession(
    config: AsrSessionConfig,
    onResult: AsrResultCallback,
    onError: AsrErrorCallback
  ): Promise<string>

  abstract sendAudio(sessionId: string, audioChunk: Buffer, isLast?: boolean): Promise<void>

  abstract stopSession(sessionId: string): Promise<void>

  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }

  abstract getProviderConfig(): AsrProviderConfig

  abstract getCapabilities(): AsrAdapterCapabilities

  /**
   * 统一错误转换：将厂商特定错误转换为 UnifiedAsrError
   */
  protected toUnifiedError(error: unknown, statusCode?: number): UnifiedAsrError {
    if (error instanceof Error) {
      if (error.name === 'AbortError') {
        return { type: 'aborted', message: '请求已被中止', raw: error }
      }
      if (error.message.includes('timeout') || error.message.includes('ETIMEDOUT')) {
        return { type: 'timeout', message: '请求超时', raw: error }
      }
      if (
        error.message.includes('ECONNREFUSED') ||
        error.message.includes('ENOTFOUND') ||
        error.message.includes('connect ECONN') ||
        error.message.includes('network')
      ) {
        return {
          type: 'network',
          message: `ASR 服务连接失败: ${error.message}（请检查 FunASR 服务是否启动）`,
          raw: error
        }
      }
    }

    if (statusCode) {
      if (statusCode === 401 || statusCode === 403) {
        return {
          type: 'auth',
          message: '认证失败，请检查 API Key 是否有效',
          statusCode,
          raw: error
        }
      }
      if (statusCode === 429) {
        return {
          type: 'rate_limit',
          message: '请求过于频繁，请稍后重试',
          statusCode,
          raw: error
        }
      }
      if (statusCode >= 400 && statusCode < 500) {
        return {
          type: 'invalid_request',
          message: `请求参数错误 (${statusCode})`,
          statusCode,
          raw: error
        }
      }
      if (statusCode >= 500) {
        return {
          type: 'server_error',
          message: `ASR 服务异常 (${statusCode})`,
          statusCode,
          raw: error
        }
      }
    }

    return {
      type: 'unknown',
      message: error instanceof Error ? error.message : String(error),
      raw: error
    }
  }
}