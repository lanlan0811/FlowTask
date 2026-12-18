/**
 * 大模型 API 适配器抽象接口
 *
 * 所有厂商适配器必须实现此接口，负责：
 * 1. 将统一请求格式转换为厂商特定格式
 * 2. 调用厂商 API
 * 3. 将厂商响应转换为统一格式
 */

import type {
  UnifiedChatRequest,
  UnifiedChatResponse,
  UnifiedStreamChunk,
  UnifiedAIError,
  ProviderId,
  ProviderConfig,
  AdapterCapabilities
} from './types'

/**
 * 适配器抽象接口
 *
 * 实现方需提供：
 * - providerId: 厂商标识
 * - chat(): 非流式对话
 * - chatStream(): 流式对话（AsyncIterable）
 * - getProviderConfig(): 获取厂商配置
 * - getCapabilities(): 获取能力声明
 */
export interface IAIAdapter {
  /** 厂商标识 */
  readonly providerId: ProviderId

  /**
   * 非流式对话
   * @param request 统一请求参数
   * @returns 统一响应
   * @throws UnifiedAIError 错误时抛出
   */
  chat(request: UnifiedChatRequest): Promise<UnifiedChatResponse>

  /**
   * 流式对话
   * @param request 统一请求参数
   * @returns 统一流式 chunk 的异步迭代器
   * @throws UnifiedAIError 初始化失败时抛出（流式过程中的错误通过 chunk.error 返回）
   */
  chatStream(request: UnifiedChatRequest): AsyncIterable<UnifiedStreamChunk>

  /** 获取厂商配置 */
  getProviderConfig(): ProviderConfig

  /** 获取适配器能力声明 */
  getCapabilities(): AdapterCapabilities
}

/**
 * 适配器构造函数类型
 * 用于注册表动态实例化适配器
 */
export type AdapterConstructor = new () => IAIAdapter

/**
 * 适配器基类（可选实现）
 * 提供通用错误处理和超时控制
 */
export abstract class BaseAIAdapter implements IAIAdapter {
  abstract readonly providerId: ProviderId

  abstract chat(request: UnifiedChatRequest): Promise<UnifiedChatResponse>
  abstract chatStream(request: UnifiedChatRequest): AsyncIterable<UnifiedStreamChunk>
  abstract getProviderConfig(): ProviderConfig
  abstract getCapabilities(): AdapterCapabilities

  /**
   * 统一错误转换：将厂商特定错误转换为 UnifiedAIError
   * 子类可重写以实现厂商特定的错误解析
   */
  protected toUnifiedError(error: unknown, statusCode?: number): UnifiedAIError {
    // 网络错误
    if (error instanceof Error) {
      if (error.name === 'AbortError') {
        return {
          type: 'aborted',
          message: '请求已被中止',
          raw: error
        }
      }
      if (error.message.includes('timeout') || error.message.includes('ETIMEDOUT')) {
        return {
          type: 'timeout',
          message: '请求超时',
          raw: error
        }
      }
      if (
        error.message.includes('ECONNREFUSED') ||
        error.message.includes('ENOTFOUND') ||
        error.message.includes('network')
      ) {
        return {
          type: 'network',
          message: `网络错误: ${error.message}`,
          raw: error
        }
      }
    }

    // 按 HTTP 状态码分类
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
          message: `AI 服务异常 (${statusCode})`,
          statusCode,
          raw: error
        }
      }
    }

    return {
      type: 'unknown',
      message: error instanceof Error ? error.message : '未知错误',
      statusCode,
      raw: error
    }
  }

  /**
   * 构建带超时的 fetch 请求
   */
  protected createFetchOptions(
    body: string,
    headers: Record<string, string>,
    request: UnifiedChatRequest
  ): RequestInit {
    const options: RequestInit = {
      method: 'POST',
      headers,
      body
    }
    if (request.abortSignal) {
      options.signal = request.abortSignal
    }
    return options
  }
}
