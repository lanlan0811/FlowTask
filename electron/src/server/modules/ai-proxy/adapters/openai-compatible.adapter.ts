/**
 * OpenAI 兼容适配器基类
 *
 * 覆盖所有兼容 OpenAI Chat Completions 格式的厂商：
 * - OpenAI 官方
 * - 通义千问（DashScope 兼容模式）
 * - 文心一言（千帆 v2）
 * - DeepSeek
 * - 智谱 GLM
 * - 月之暗面 Kimi
 * - Agnes AI
 *
 * 子类只需覆写 providerId 和 getProviderConfig() 即可
 */

import type {
  UnifiedChatRequest,
  UnifiedChatResponse,
  UnifiedStreamChunk,
  UnifiedMessage,
  UnifiedToolCall,
  ProviderId,
  ProviderConfig,
  AdapterCapabilities,
  FinishReason
} from '../types'
import { BaseAIAdapter } from '../adapter.interface'

/** OpenAI 格式的消息（与统一格式基本一致） */
interface OpenAIMessage {
  role: string
  content: string
  tool_calls?: UnifiedToolCall[]
  tool_call_id?: string
}

/** OpenAI 请求体 */
interface OpenAIRequestBody {
  model: string
  messages: OpenAIMessage[]
  stream: boolean
  tools?: unknown[]
  tool_choice?: unknown
  temperature?: number
  max_tokens?: number
  // 思考链相关（DeepSeek/Agnes 等使用）
  chat_template_kwargs?: { enable_thinking: boolean }
  reasoning?: { effort: string }
}

export abstract class OpenAICompatibleAdapter extends BaseAIAdapter {
  abstract readonly providerId: ProviderId
  abstract getProviderConfig(): ProviderConfig

  getCapabilities(): AdapterCapabilities {
    return {
      streaming: true,
      thinking: true,
      toolCalling: true,
      systemMessage: true,
      multimodal: false
    }
  }

  /**
   * 构建请求 URL
   * 子类可覆写以支持不同的路径后缀
   */
  protected buildRequestUrl(endpoint: string): string {
    return `${endpoint.replace(/\/$/, '')}/chat/completions`
  }

  /**
   * 构建请求头
   * 子类可覆写以支持不同的认证方式
   */
  protected buildHeaders(apiKey: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    }
  }

  /**
   * 构建请求体
   * 子类可覆写以添加厂商特定参数
   */
  protected buildRequestBody(request: UnifiedChatRequest): OpenAIRequestBody {
    const body: OpenAIRequestBody = {
      model: request.model,
      messages: this.convertMessages(request.messages),
      stream: request.stream ?? false
    }

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools
    }
    if (request.toolChoice) {
      body.tool_choice = request.toolChoice
    }
    if (request.temperature !== undefined) {
      body.temperature = request.temperature
    }
    if (request.maxTokens !== undefined) {
      body.max_tokens = request.maxTokens
    }

    // 思考链配置
    if (request.thinking?.enabled) {
      // DeepSeek/Agnes 等使用 chat_template_kwargs.enable_thinking
      body.chat_template_kwargs = { enable_thinking: true }
      // OpenAI reasoning models 使用 reasoning.effort
      if (request.thinking.effort) {
        body.reasoning = { effort: request.thinking.effort }
      }
    }

    return body
  }

  /**
   * 转换统一消息为 OpenAI 格式（基本一致，直接透传）
   */
  protected convertMessages(messages: UnifiedMessage[]): OpenAIMessage[] {
    return messages.map((m) => {
      const msg: OpenAIMessage = { role: m.role, content: m.content }
      if (m.tool_calls) msg.tool_calls = m.tool_calls
      if (m.tool_call_id) msg.tool_call_id = m.tool_call_id
      return msg
    })
  }

  /**
   * 解析非流式响应
   */
  protected parseResponse(data: unknown): UnifiedChatResponse {
    const resp = data as {
      choices?: Array<{
        message?: {
          content?: string
          reasoning_content?: string
          reasoning?: string
          tool_calls?: UnifiedToolCall[]
        }
        finish_reason?: string
      }>
      usage?: {
        prompt_tokens?: number
        completion_tokens?: number
        total_tokens?: number
      }
    }

    const choice = resp.choices?.[0]
    const message = choice?.message

    return {
      content: message?.content ?? '',
      reasoning: message?.reasoning_content ?? message?.reasoning,
      toolCalls: message?.tool_calls,
      finishReason: this.mapFinishReason(choice?.finish_reason),
      usage: resp.usage
        ? {
            promptTokens: resp.usage.prompt_tokens ?? 0,
            completionTokens: resp.usage.completion_tokens ?? 0,
            totalTokens: resp.usage.total_tokens ?? 0
          }
        : undefined,
      raw: data
    }
  }

  /**
   * 解析流式 chunk
   */
  protected parseStreamChunk(data: unknown): UnifiedStreamChunk | null {
    const chunk = data as {
      choices?: Array<{
        delta?: {
          content?: string
          reasoning_content?: string
          reasoning?: string
          tool_calls?: Array<{
            index: number
            id?: string
            function?: { name?: string; arguments?: string }
          }>
        }
        finish_reason?: string
      }>
      usage?: {
        prompt_tokens?: number
        completion_tokens?: number
        total_tokens?: number
      }
    }

    const choice = chunk.choices?.[0]
    const delta = choice?.delta
    if (!delta && !choice?.finish_reason && !chunk.usage) return null

    const result: UnifiedStreamChunk = {}

    if (delta?.content) {
      result.content = delta.content
    }

    // 思考链内容（兼容 reasoning_content 和 reasoning）
    const reasoningChunk = delta?.reasoning_content ?? delta?.reasoning
    if (reasoningChunk) {
      result.reasoning = reasoningChunk
    }

    // 工具调用增量
    if (delta?.tool_calls && delta.tool_calls.length > 0) {
      const tc = delta.tool_calls[0]
      result.toolCall = {
        index: tc.index,
        id: tc.id,
        name: tc.function?.name,
        argumentsDelta: tc.function?.arguments
      }
    }

    if (choice?.finish_reason) {
      result.finishReason = this.mapFinishReason(choice.finish_reason)
    }

    if (chunk.usage) {
      result.usage = {
        promptTokens: chunk.usage.prompt_tokens ?? 0,
        completionTokens: chunk.usage.completion_tokens ?? 0,
        totalTokens: chunk.usage.total_tokens ?? 0
      }
    }

    return result
  }

  /** 映射完成原因 */
  protected mapFinishReason(reason?: string): FinishReason {
    switch (reason) {
      case 'stop':
        return 'stop'
      case 'length':
        return 'length'
      case 'tool_calls':
        return 'tool_calls'
      case 'content_filter':
        return 'content_filter'
      default:
        return 'stop'
    }
  }

  async chat(request: UnifiedChatRequest): Promise<UnifiedChatResponse> {
    const url = this.buildRequestUrl(request.apiEndpoint)
    const headers = this.buildHeaders(request.apiKey)
    const body = JSON.stringify(this.buildRequestBody({ ...request, stream: false }))

    try {
      const response = await fetch(url, this.createFetchOptions(body, headers, request))

      if (!response.ok) {
        const errorText = await response.text()
        let errorMsg = errorText
        try {
          const errorJson = JSON.parse(errorText)
          errorMsg = errorJson?.error?.message ?? errorJson?.message ?? errorText
        } catch {
          // 非 JSON 错误体
        }
        throw this.toUnifiedError(new Error(errorMsg), response.status)
      }

      const data = await response.json()
      return this.parseResponse(data)
    } catch (error) {
      if (error instanceof Error && error.name === 'UnifiedAIError') {
        throw error
      }
      throw this.toUnifiedError(error)
    }
  }

  async *chatStream(request: UnifiedChatRequest): AsyncIterable<UnifiedStreamChunk> {
    const url = this.buildRequestUrl(request.apiEndpoint)
    const headers = this.buildHeaders(request.apiKey)
    const body = JSON.stringify(this.buildRequestBody({ ...request, stream: true }))

    let response: Response
    try {
      response = await fetch(url, this.createFetchOptions(body, headers, request))
    } catch (error) {
      throw this.toUnifiedError(error)
    }

    if (!response.ok) {
      const errorText = await response.text()
      let errorMsg = errorText
      try {
        const errorJson = JSON.parse(errorText)
        errorMsg = errorJson?.error?.message ?? errorJson?.message ?? errorText
      } catch {
        // 非 JSON 错误体
      }
      throw this.toUnifiedError(new Error(errorMsg), response.status)
    }

    const reader = response.body?.getReader()
    if (!reader) {
      throw this.toUnifiedError(new Error('无法获取响应流'))
    }

    const decoder = new TextDecoder()
    let buffer = ''

    try {
      while (true) {
        if (request.abortSignal?.aborted) break
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || !trimmed.startsWith('data:')) continue

          const data = trimmed.startsWith('data: ')
            ? trimmed.slice(6)
            : trimmed.slice(5)

          if (data === '[DONE]') {
            return
          }

          try {
            const parsed = JSON.parse(data)
            const chunk = this.parseStreamChunk(parsed)
            if (chunk) yield chunk
          } catch {
            // 跳过格式错误的 chunk
          }
        }
      }
    } finally {
      reader.releaseLock()
    }
  }
}
