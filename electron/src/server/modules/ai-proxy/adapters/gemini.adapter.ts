/**
 * Google Gemini 适配器
 *
 * Gemini 使用完全不同的 API 格式：
 * - contents 数组（而非 messages）
 * - config 配置对象（含 systemInstruction、tools、thinkingConfig）
 * - 工具调用为 functionDeclarations
 * - 流式为 generateContentStream，返回 AsyncGenerator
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

/** Gemini 内容部分 */
interface GeminiPart {
  text?: string
  functionCall?: { name: string; args: Record<string, unknown> }
  functionResponse?: { name: string; response: Record<string, unknown> }
}

/** Gemini 内容 */
interface GeminiContent {
  role: 'user' | 'model'
  parts: GeminiPart[]
}

/** Gemini 请求体 */
interface GeminiRequestBody {
  contents: GeminiContent[]
  systemInstruction?: { parts: [{ text: string }] }
  tools?: Array<{ functionDeclarations: unknown[] }>
  toolConfig?: {
    functionCallingConfig: {
      mode: string
      allowedFunctionNames?: string[]
    }
  }
  generationConfig?: {
    temperature?: number
    maxOutputTokens?: number
    thinkingConfig?: {
      includeThoughts?: boolean
      thinkingBudget?: number
    }
  }
}

export class GeminiAdapter extends BaseAIAdapter {
  readonly providerId: ProviderId = 'gemini'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'gemini',
      name: 'Google Gemini',
      defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta',
      defaultModel: 'gemini-3.5-flash',
      availableModels: [
        { label: 'Gemini 3.5 Flash', value: 'gemini-3.5-flash' },
        { label: 'Gemini 3.1 Pro', value: 'gemini-3.1-pro-preview' },
        { label: 'Gemini 3.1 Flash-Lite', value: 'gemini-3.1-flash-lite' },
        { label: 'Gemini 3 Pro', value: 'gemini-3-pro-preview' },
        { label: 'Gemini 3 Flash', value: 'gemini-3-flash-preview' },
        { label: 'Gemini 2.5 Pro', value: 'gemini-2.5-pro' },
        { label: 'Gemini 2.5 Flash', value: 'gemini-2.5-flash' },
        { label: 'Gemini 2.5 Flash-Lite', value: 'gemini-2.5-flash-lite' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: false,
      docsUrl: 'https://ai.google.dev/docs'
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

  /**
   * 构建请求 URL
   * Gemini: {endpoint}/models/{model}:{method}?key={apiKey}
   */
  protected buildRequestUrl(
    endpoint: string,
    model: string,
    stream: boolean,
    apiKey: string
  ): string {
    const method = stream ? 'streamGenerateContent' : 'generateContent'
    const base = endpoint.replace(/\/$/, '')
    return `${base}/models/${model}:${method}?key=${encodeURIComponent(apiKey)}`
  }

  /**
   * 转换统一消息为 Gemini 格式
   * - system 消息提取为 systemInstruction
   * - tool 消息转换为 functionResponse
   * - assistant 的 tool_calls 转换为 functionCall
   */
  protected convertMessages(messages: UnifiedMessage[]): {
    systemInstruction: string
    contents: GeminiContent[]
  } {
    let systemInstruction = ''
    const contents: GeminiContent[] = []

    for (const msg of messages) {
      if (msg.role === 'system') {
        systemInstruction += (systemInstruction ? '\n\n' : '') + msg.content
        continue
      }

      if (msg.role === 'tool') {
        // tool 消息转换为 model 角色的 functionResponse
        let response: Record<string, unknown> = {}
        try {
          response = JSON.parse(msg.content)
        } catch {
          response = { result: msg.content }
        }
        contents.push({
          role: 'model',
          parts: [
            {
              functionResponse: {
                name: 'tool_result',
                response
              }
            }
          ]
        })
        continue
      }

      if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
        // assistant 含工具调用
        const parts: GeminiPart[] = []
        if (msg.content) {
          parts.push({ text: msg.content })
        }
        for (const tc of msg.tool_calls) {
          let args: Record<string, unknown> = {}
          try {
            args = JSON.parse(tc.function.arguments || '{}')
          } catch {
            // 参数解析失败
          }
          parts.push({
            functionCall: { name: tc.function.name, args }
          })
        }
        contents.push({ role: 'model', parts })
        continue
      }

      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }]
      })
    }

    return { systemInstruction, contents }
  }

  /** 构建请求体 */
  protected buildRequestBody(request: UnifiedChatRequest): GeminiRequestBody {
    const { systemInstruction, contents } = this.convertMessages(request.messages)

    const body: GeminiRequestBody = { contents }

    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] }
    }

    if (request.tools && request.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            parameters: t.function.parameters
          }))
        }
      ]
    }

    if (request.toolChoice) {
      if (request.toolChoice === 'auto') {
        body.toolConfig = {
          functionCallingConfig: { mode: 'AUTO' }
        }
      } else if (request.toolChoice === 'required') {
        body.toolConfig = {
          functionCallingConfig: { mode: 'ANY' }
        }
      } else if (request.toolChoice === 'none') {
        // 不传 tools 即可
      } else if (typeof request.toolChoice === 'object') {
        body.toolConfig = {
          functionCallingConfig: {
            mode: 'ANY',
            allowedFunctionNames: [request.toolChoice.function.name]
          }
        }
      }
    }

    const generationConfig: Record<string, unknown> = {}
    if (request.temperature !== undefined) {
      generationConfig.temperature = request.temperature
    }
    if (request.maxTokens !== undefined) {
      generationConfig.maxOutputTokens = request.maxTokens
    }
    if (request.thinking?.enabled) {
      generationConfig.thinkingConfig = {
        includeThoughts: true,
        thinkingBudget: request.thinking.budgetTokens
      }
    }
    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig
    }

    return body
  }

  /** 解析非流式响应 */
  protected parseResponse(data: unknown): UnifiedChatResponse {
    const resp = data as {
      candidates?: Array<{
        content?: { parts?: GeminiPart[] }
        finishReason?: string
      }>
      usageMetadata?: {
        promptTokenCount?: number
        candidatesTokenCount?: number
        totalTokenCount?: number
      }
    }

    const candidate = resp.candidates?.[0]
    const parts = candidate?.content?.parts ?? []

    let content = ''
    let reasoning: string | undefined
    const toolCalls: UnifiedToolCall[] = []

    for (const part of parts) {
      if (part.text) {
        content += part.text
      } else if (part.functionCall) {
        toolCalls.push({
          id: `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          type: 'function',
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args ?? {})
          }
        })
      }
    }

    return {
      content,
      reasoning,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason: this.mapFinishReason(candidate?.finishReason),
      usage: resp.usageMetadata
        ? {
            promptTokens: resp.usageMetadata.promptTokenCount ?? 0,
            completionTokens: resp.usageMetadata.candidatesTokenCount ?? 0,
            totalTokens: resp.usageMetadata.totalTokenCount ?? 0
          }
        : undefined,
      raw: data
    }
  }

  /** 映射完成原因 */
  protected mapFinishReason(reason?: string): FinishReason {
    switch (reason) {
      case 'STOP':
        return 'stop'
      case 'MAX_TOKENS':
        return 'length'
      case 'SAFETY':
        return 'content_filter'
      case 'RECITATION':
        return 'content_filter'
      default:
        return 'stop'
    }
  }

  async chat(request: UnifiedChatRequest): Promise<UnifiedChatResponse> {
    const url = this.buildRequestUrl(
      request.apiEndpoint,
      request.model,
      false,
      request.apiKey
    )
    const body = JSON.stringify(this.buildRequestBody(request))

    try {
      const response = await fetch(
        url,
        this.createFetchOptions(body, { 'Content-Type': 'application/json' }, request)
      )

      if (!response.ok) {
        const errorText = await response.text()
        let errorMsg = errorText
        try {
          const errorJson = JSON.parse(errorText)
          errorMsg = errorJson?.error?.message ?? errorText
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
    const url = this.buildRequestUrl(
      request.apiEndpoint,
      request.model,
      true,
      request.apiKey
    )
    const body = JSON.stringify(this.buildRequestBody(request))

    let response: Response
    try {
      response = await fetch(
        url,
        this.createFetchOptions(body, { 'Content-Type': 'application/json' }, request)
      )
    } catch (error) {
      throw this.toUnifiedError(error)
    }

    if (!response.ok) {
      const errorText = await response.text()
      let errorMsg = errorText
      try {
        const errorJson = JSON.parse(errorText)
        errorMsg = errorJson?.error?.message ?? errorText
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
    let toolCallIndex = 0

    try {
      while (true) {
        if (request.abortSignal?.aborted) break
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        // Gemini 流式响应为 JSON 数组格式，每个 chunk 是数组的一个元素
        // 尝试解析完整的 JSON 数组元素
        const chunks = this.extractJsonChunks(buffer)
        buffer = chunks.remaining

        for (const chunkStr of chunks.parsed) {
          try {
            const parsed = JSON.parse(chunkStr)
            const chunk = this.parseStreamChunk(parsed, () => toolCallIndex++)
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

  /**
   * 从流式缓冲区中提取 JSON 数组元素
   * Gemini 流式响应格式为 [{...},{...},...]，需要逐个解析
   */
  private extractJsonChunks(buffer: string): { parsed: string[]; remaining: string } {
    const parsed: string[] = []
    let remaining = buffer

    // 尝试解析完整的 JSON 对象
    while (remaining.trim()) {
      const trimmed = remaining.trim()
      if (trimmed.startsWith('[')) {
        remaining = trimmed.slice(1)
        continue
      }
      if (trimmed.startsWith(',')) {
        remaining = trimmed.slice(1)
        continue
      }
      if (trimmed.startsWith(']')) {
        remaining = ''
        break
      }

      // 尝试解析一个完整的 JSON 对象
      const objEnd = this.findJsonObjectEnd(trimmed)
      if (objEnd === -1) break

      const objStr = trimmed.slice(0, objEnd + 1)
      parsed.push(objStr)
      remaining = trimmed.slice(objEnd + 1)
    }

    return { parsed, remaining }
  }

  /** 查找 JSON 对象的结束位置（匹配括号） */
  private findJsonObjectEnd(str: string): number {
    let depth = 0
    let inString = false
    let escape = false

    for (let i = 0; i < str.length; i++) {
      const ch = str[i]
      if (escape) {
        escape = false
        continue
      }
      if (ch === '\\') {
        escape = true
        continue
      }
      if (ch === '"') {
        inString = !inString
        continue
      }
      if (inString) continue

      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) return i
      }
    }
    return -1
  }

  /** 解析流式 chunk */
  private parseStreamChunk(
    data: unknown,
    nextToolCallIndex: () => number
  ): UnifiedStreamChunk | null {
    const chunk = data as {
      candidates?: Array<{
        content?: { parts?: GeminiPart[] }
        finishReason?: string
      }>
      usageMetadata?: {
        promptTokenCount?: number
        candidatesTokenCount?: number
        totalTokenCount?: number
      }
    }

    const candidate = chunk.candidates?.[0]
    const parts = candidate?.content?.parts ?? []
    const result: UnifiedStreamChunk = {}

    for (const part of parts) {
      if (part.text) {
        result.content = (result.content ?? '') + part.text
      } else if (part.functionCall) {
        result.toolCall = {
          index: nextToolCallIndex(),
          id: `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: part.functionCall.name,
          argumentsDelta: JSON.stringify(part.functionCall.args ?? {})
        }
      }
    }

    if (candidate?.finishReason) {
      result.finishReason = this.mapFinishReason(candidate.finishReason)
    }

    if (chunk.usageMetadata) {
      result.usage = {
        promptTokens: chunk.usageMetadata.promptTokenCount ?? 0,
        completionTokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
        totalTokens: chunk.usageMetadata.totalTokenCount ?? 0
      }
    }

    return Object.keys(result).length > 0 ? result : null
  }
}
