import { Controller, Post, Get, Body, Res, HttpException, HttpStatus } from '@nestjs/common'
import { Response } from 'express'
import { AiAdapterService } from './ai-adapter.service'
import type {
  UnifiedChatRequest,
  UnifiedMessage,
  UnifiedTool,
  ProviderId
} from './types'

/** 默认配置（当请求未指定时使用） */
const DEFAULT_AI_API_ENDPOINT = 'https://apihub.agnes-ai.com/v1'
const DEFAULT_AI_MODEL = 'agnes-2.0-flash'

/** 请求体（兼容原有格式，新增 provider 字段） */
interface ChatRequest {
  apiKey: string
  messages: UnifiedMessage[]
  apiEndpoint?: string
  model?: string
  /** 厂商标识（可选，不传则根据 apiEndpoint 自动推断） */
  provider?: ProviderId
  tools?: UnifiedTool[]
  tool_choice?: string
  /** 是否启用思考链 */
  enableThinking?: boolean
  temperature?: number
  maxTokens?: number
}

@Controller('api/ai')
export class AIProxyController {
  constructor(private readonly adapterService: AiAdapterService) {}

  /**
   * 获取所有支持的厂商列表
   * GET /api/ai/providers
   */
  @Get('providers')
  listProviders() {
    return {
      providers: this.adapterService.listProviders()
    }
  }

  /**
   * 非流式对话
   * POST /api/ai/chat/completions
   */
  @Post('chat/completions')
  async chatCompletions(@Body() body: ChatRequest, @Res() res: Response): Promise<void> {
    const { apiKey, messages, apiEndpoint, model, provider, tools, tool_choice, enableThinking, temperature, maxTokens } = body

    if (!apiKey) {
      res.status(400).json({ error: 'API Key is required' })
      return
    }

    const endpoint = apiEndpoint?.trim() || DEFAULT_AI_API_ENDPOINT
    const modelName = model?.trim() || DEFAULT_AI_MODEL

    const request: UnifiedChatRequest = {
      apiKey,
      apiEndpoint: endpoint,
      model: modelName,
      messages,
      tools: tools && tools.length > 0 ? tools : undefined,
      toolChoice: tool_choice as UnifiedChatRequest['toolChoice'],
      stream: false,
      thinking: enableThinking !== undefined ? { enabled: enableThinking } : { enabled: true },
      temperature,
      maxTokens
    }

    try {
      const response = await this.adapterService.chat(request, provider)
      res.json({
        choices: [
          {
            message: {
              role: 'assistant',
              content: response.content,
              reasoning_content: response.reasoning,
              tool_calls: response.toolCalls
            },
            finish_reason: response.finishReason
          }
        ],
        usage: response.usage
          ? {
              prompt_tokens: response.usage.promptTokens,
              completion_tokens: response.usage.completionTokens,
              total_tokens: response.usage.totalTokens
            }
          : undefined
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'AI 服务调用失败'
      const statusCode = (error as { statusCode?: number })?.statusCode
      res.status(statusCode ?? 500).json({ error: { message } })
    }
  }

  /**
   * 流式对话
   * POST /api/ai/chat/stream
   *
   * 输出 SSE 格式，保持与前端兼容：
   * - data: { content: "..." }          文本内容增量
   * - data: { reasoning: "..." }        思考链增量
   * - data: { tool_call: {...} }        工具调用（首个 chunk 含 id 和 name）
   * - data: { tool_call_args: {...} }   工具调用参数增量
   * - data: { error: "..." }            错误信息
   * - data: [DONE]                      结束
   */
  @Post('chat/stream')
  async chatStream(@Body() body: ChatRequest, @Res() res: Response): Promise<void> {
    const { apiKey, messages, apiEndpoint, model, provider, tools, tool_choice, enableThinking, temperature, maxTokens } = body

    if (!apiKey) {
      throw new HttpException('API Key is required', HttpStatus.BAD_REQUEST)
    }

    const endpoint = apiEndpoint?.trim() || DEFAULT_AI_API_ENDPOINT
    const modelName = model?.trim() || DEFAULT_AI_MODEL

    // 设置 SSE 响应头
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()

    const request: UnifiedChatRequest = {
      apiKey,
      apiEndpoint: endpoint,
      model: modelName,
      messages,
      tools: tools && tools.length > 0 ? tools : undefined,
      toolChoice: tool_choice as UnifiedChatRequest['toolChoice'],
      stream: true,
      thinking: enableThinking !== undefined ? { enabled: enableThinking } : { enabled: true },
      temperature,
      maxTokens
    }

    // 工具调用累加器（用于在首个 chunk 发送完整信息）
    const pendingToolCalls = new Map<number, { id: string; name: string; args: string }>()

    try {
      const stream = this.adapterService.chatStream(request, provider)

      for await (const chunk of stream) {
        // 错误处理
        if (chunk.error) {
          res.write(`data: ${JSON.stringify({ error: chunk.error.message })}\n\n`)
          break
        }

        // 文本内容
        if (chunk.content) {
          res.write(`data: ${JSON.stringify({ content: chunk.content })}\n\n`)
        }

        // 思考链内容
        if (chunk.reasoning) {
          res.write(`data: ${JSON.stringify({ reasoning: chunk.reasoning })}\n\n`)
        }

        // 工具调用
        if (chunk.toolCall) {
          const idx = chunk.toolCall.index
          const pending = pendingToolCalls.get(idx) || { id: '', name: '', args: '' }

          if (chunk.toolCall.id) pending.id = chunk.toolCall.id
          if (chunk.toolCall.name) pending.name = chunk.toolCall.name
          if (chunk.toolCall.argumentsDelta) pending.args += chunk.toolCall.argumentsDelta

          pendingToolCalls.set(idx, pending)

          // 首个 chunk（含 id 或 name）发送 tool_call 信息
          if (chunk.toolCall.id || chunk.toolCall.name) {
            res.write(
              `data: ${JSON.stringify({
                tool_call: {
                  index: idx,
                  id: pending.id,
                  type: 'function',
                  function: { name: pending.name, arguments: pending.args }
                }
              })}\n\n`
            )
          } else if (chunk.toolCall.argumentsDelta) {
            // 后续只转发 arguments 增量
            res.write(
              `data: ${JSON.stringify({
                tool_call_args: { index: idx, arguments: chunk.toolCall.argumentsDelta }
              })}\n\n`
            )
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'AI 服务调用失败'
      // 根据错误类型给出友好提示
      let friendlyMessage = message
      const errorObj = error as { statusCode?: number; type?: string }
      if (errorObj.statusCode === 401 || errorObj.type === 'auth') {
        friendlyMessage = `认证失败: ${message}（请检查 API Key 是否有效）`
      } else if (errorObj.statusCode === 429 || errorObj.type === 'rate_limit') {
        friendlyMessage = `请求过于频繁: ${message}（请稍后重试）`
      } else if (errorObj.statusCode && errorObj.statusCode >= 500) {
        friendlyMessage = `AI 服务异常 (${errorObj.statusCode}): ${message}`
      }
      res.write(`data: ${JSON.stringify({ error: friendlyMessage })}\n\n`)
    } finally {
      res.write('data: [DONE]\n\n')
      res.end()
    }

    // 客户端断开时中止请求
    res.on('close', () => {
      // 适配器内部通过 abortSignal 处理
    })
  }
}
