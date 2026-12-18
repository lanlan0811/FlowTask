/**
 * Anthropic Claude 适配器
 *
 * Claude 使用独立的消息格式：
 * - system 为顶层字段（不在 messages 中）
 * - thinking 为独立 content block（extended thinking）
 * - 流式事件：message_start / content_block_delta / message_stop
 * - 工具调用为 content[].tool_use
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

/** Claude 消息内容块 */
interface ClaudeContentBlock {
  type: 'text' | 'tool_use' | 'tool_result' | 'thinking'
  text?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  content?: string
  thinking?: string
}

/** Claude 消息 */
interface ClaudeMessage {
  role: 'user' | 'assistant'
  content: string | ClaudeContentBlock[]
}

/** Claude 请求体 */
interface ClaudeRequestBody {
  model: string
  max_tokens: number
  messages: ClaudeMessage[]
  system?: string
  tools?: unknown[]
  tool_choice?: unknown
  stream: boolean
  thinking?: { type: 'enabled'; budget_tokens: number }
  temperature?: number
}

export class AnthropicAdapter extends BaseAIAdapter {
  readonly providerId: ProviderId = 'anthropic'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'anthropic',
      name: 'Anthropic Claude',
      defaultEndpoint: 'https://api.anthropic.com/v1',
      defaultModel: 'claude-sonnet-4-6',
      availableModels: [
        { label: 'Claude Opus 4.8', value: 'claude-opus-4-8' },
        { label: 'Claude Sonnet 4.6', value: 'claude-sonnet-4-6' },
        { label: 'Claude Haiku 4.5', value: 'claude-haiku-4-5-20251001' },
        { label: 'Claude Sonnet 4.5', value: 'claude-sonnet-4-5-20250929' },
        { label: 'Claude Opus 4', value: 'claude-opus-4-20250514' },
        { label: 'Claude Haiku 4', value: 'claude-haiku-4-20250514' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: false,
      docsUrl: 'https://docs.anthropic.com'
    }
  }

  getCapabilities(): AdapterCapabilities {
    return {
      streaming: true,
      thinking: true,
      toolCalling: true,
      systemMessage: true,
      multimodal: true
    }
  }

  /** 构建请求 URL */
  protected buildRequestUrl(endpoint: string): string {
    return `${endpoint.replace(/\/$/, '')}/messages`
  }

  /** 构建请求头（Claude 使用 x-api-key + anthropic-version） */
  protected buildHeaders(apiKey: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    }
  }

  /**
   * 转换统一消息为 Claude 格式
   * - system 消息提取为顶层字段
   * - tool 消息转换为 user 角色的 tool_result content block
   * - assistant 的 tool_calls 转换为 tool_use content block
   */
  protected convertMessages(messages: UnifiedMessage[]): {
    system: string
    messages: ClaudeMessage[]
  } {
    let system = ''
    const claudeMessages: ClaudeMessage[] = []

    for (const msg of messages) {
      if (msg.role === 'system') {
        system += (system ? '\n\n' : '') + msg.content
        continue
      }

      if (msg.role === 'tool') {
        // tool 消息转换为 user 角色的 tool_result
        claudeMessages.push({
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: msg.tool_call_id,
              content: msg.content
            }
          ]
        })
        continue
      }

      if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
        // assistant 消息含工具调用
        const content: ClaudeContentBlock[] = []
        if (msg.content) {
          content.push({ type: 'text', text: msg.content })
        }
        for (const tc of msg.tool_calls) {
          let input: unknown = {}
          try {
            input = JSON.parse(tc.function.arguments || '{}')
          } catch {
            // 参数解析失败，使用空对象
          }
          content.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.function.name,
            input
          })
        }
        claudeMessages.push({ role: 'assistant', content })
        continue
      }

      claudeMessages.push({ role: msg.role as 'user' | 'assistant', content: msg.content })
    }

    return { system, messages: claudeMessages }
  }

  /** 构建请求体 */
  protected buildRequestBody(request: UnifiedChatRequest): ClaudeRequestBody {
    const { system, messages } = this.convertMessages(request.messages)

    const body: ClaudeRequestBody = {
      model: request.model,
      max_tokens: request.maxTokens ?? 4096,
      messages,
      stream: request.stream ?? false
    }

    if (system) {
      body.system = system
    }

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters
      }))
    }

    if (request.toolChoice) {
      if (request.toolChoice === 'auto') {
        body.tool_choice = { type: 'auto' }
      } else if (request.toolChoice === 'none') {
        // Claude 不支持 none，通过不传 tools 实现
      } else if (request.toolChoice === 'required') {
        body.tool_choice = { type: 'any' }
      } else if (typeof request.toolChoice === 'object') {
        body.tool_choice = { type: 'tool', name: request.toolChoice.function.name }
      }
    }

    if (request.temperature !== undefined) {
      body.temperature = request.temperature
    }

    // 思考链配置（extended thinking）
    if (request.thinking?.enabled) {
      body.thinking = {
        type: 'enabled',
        budget_tokens: request.thinking.budgetTokens ?? 1024
      }
    }

    return body
  }

  /** 解析非流式响应 */
  protected parseResponse(data: unknown): UnifiedChatResponse {
    const resp = data as {
      content?: ClaudeContentBlock[]
      stop_reason?: string
      usage?: {
        input_tokens?: number
        output_tokens?: number
      }
    }

    let content = ''
    let reasoning: string | undefined
    const toolCalls: UnifiedToolCall[] = []

    for (const block of resp.content ?? []) {
      if (block.type === 'text' && block.text) {
        content += block.text
      } else if (block.type === 'thinking' && block.thinking) {
        reasoning = (reasoning ?? '') + block.thinking
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id ?? '',
          type: 'function',
          function: {
            name: block.name ?? '',
            arguments: JSON.stringify(block.input ?? {})
          }
        })
      }
    }

    return {
      content,
      reasoning,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason: this.mapFinishReason(resp.stop_reason),
      usage: resp.usage
        ? {
            promptTokens: resp.usage.input_tokens ?? 0,
            completionTokens: resp.usage.output_tokens ?? 0,
            totalTokens: (resp.usage.input_tokens ?? 0) + (resp.usage.output_tokens ?? 0)
          }
        : undefined,
      raw: data
    }
  }

  /** 映射完成原因 */
  protected mapFinishReason(reason?: string): FinishReason {
    switch (reason) {
      case 'end_turn':
        return 'stop'
      case 'max_tokens':
        return 'length'
      case 'tool_use':
        return 'tool_calls'
      case 'stop_sequence':
        return 'stop'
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
    // 跟踪当前 content block 的 index 和类型
    let currentBlockIndex = -1
    let currentBlockType: string | null = null
    // 工具调用累加器
    const toolCallArgs = new Map<number, { id: string; name: string; args: string }>()

    try {
      while (true) {
        if (request.abortSignal?.aborted) break
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        let eventType = ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue

          if (trimmed.startsWith('event:')) {
            eventType = trimmed.slice(6).trim()
            continue
          }

          if (!trimmed.startsWith('data:')) continue
          const data = trimmed.startsWith('data: ')
            ? trimmed.slice(6)
            : trimmed.slice(5)

          try {
            const parsed = JSON.parse(data)
            const chunk = this.parseStreamEvent(eventType, parsed, {
              currentBlockIndex: () => currentBlockIndex,
              setCurrentBlock: (index: number, type: string) => {
                currentBlockIndex = index
                currentBlockType = type
              },
              toolCallArgs
            })
            if (chunk) yield chunk
          } catch {
            // 跳过格式错误的事件
          }
        }
      }
    } finally {
      reader.releaseLock()
    }
  }

  /**
   * 解析 Claude 流式事件
   * 事件类型：message_start / content_block_start / content_block_delta / content_block_stop / message_delta / message_stop
   */
  private parseStreamEvent(
    eventType: string,
    data: unknown,
    ctx: {
      currentBlockIndex: () => number
      setCurrentBlock: (index: number, type: string) => void
      toolCallArgs: Map<number, { id: string; name: string; args: string }>
    }
  ): UnifiedStreamChunk | null {
    const result: UnifiedStreamChunk = {}

    switch (eventType) {
      case 'content_block_start': {
        const d = data as { index?: number; content_block?: ClaudeContentBlock }
        if (d.index !== undefined && d.content_block) {
          ctx.setCurrentBlock(d.index, d.content_block.type)
          // 工具调用开始
          if (d.content_block.type === 'tool_use') {
            ctx.toolCallArgs.set(d.index, {
              id: d.content_block.id ?? '',
              name: d.content_block.name ?? '',
              args: ''
            })
            result.toolCall = {
              index: d.index,
              id: d.content_block.id,
              name: d.content_block.name
            }
          }
        }
        break
      }

      case 'content_block_delta': {
        const d = data as {
          index?: number
          delta?: {
            type: string
            text?: string
            thinking?: string
            partial_json?: string
            signature?: string
          }
        }
        if (d.index !== undefined && d.delta) {
          const delta = d.delta
          if (delta.type === 'text_delta' && delta.text) {
            result.content = delta.text
          } else if (delta.type === 'thinking_delta' && delta.thinking) {
            result.reasoning = delta.thinking
          } else if (delta.type === 'input_json_delta' && delta.partial_json) {
            // 工具调用参数增量
            const pending = ctx.toolCallArgs.get(d.index)
            if (pending) {
              pending.args += delta.partial_json
              result.toolCall = {
                index: d.index,
                argumentsDelta: delta.partial_json
              }
            }
          }
        }
        break
      }

      case 'content_block_stop': {
        // content block 结束，无需输出
        break
      }

      case 'message_delta': {
        const d = data as {
          delta?: { stop_reason?: string }
          usage?: { output_tokens?: number }
        }
        if (d.delta?.stop_reason) {
          result.finishReason = this.mapFinishReason(d.delta.stop_reason)
        }
        if (d.usage?.output_tokens) {
          result.usage = {
            promptTokens: 0,
            completionTokens: d.usage.output_tokens,
            totalTokens: d.usage.output_tokens
          }
        }
        break
      }

      case 'message_stop': {
        // 消息结束
        break
      }
    }

    return Object.keys(result).length > 0 ? result : null
  }
}
