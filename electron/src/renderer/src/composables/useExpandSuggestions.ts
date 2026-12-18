/**
 * 实时拓展建议生成逻辑（A3.2）
 *
 * 对接本地 LLM 流式推理接口，基于当前节点上下文生成拓展建议。
 *
 * 性能目标：
 * - 首字输出延迟 < 2s（通过 SSE 流式响应实现）
 * - 建议内容贴合主题（通过 A3.1 Prompt 模板注入完整上下文）
 *
 * 使用方式：
 * ```ts
 * const { generating, suggestions, reasoning, content, generate, stop } = useExpandSuggestions()
 * await generate({
 *   currentNode,
 *   allNodes,
 *   mode: 'expand_refine',
 *   title: '风暴标题',
 *   scenario: 'diverge'
 * })
 * ```
 */

import { ref, type Ref } from 'vue'
import {
  buildExpandMessages,
  parseExpandResponse,
  type ExpandPromptParams,
  type ExpandScenario,
  type ExpandSuggestion,
  type ExpandSuggestionResult
} from '@/utils/brainstormExpandPrompt'
import { getApiBaseUrl } from '@/api/base'

/** 拓展建议生成状态 */
export interface UseExpandSuggestionsState {
  /** 是否正在生成 */
  generating: Ref<boolean>
  /** 当前拓展场景 */
  scenario: Ref<ExpandScenario | null>
  /** 思考过程增量文本（流式追加） */
  reasoning: Ref<string>
  /** 正文内容增量文本（流式追加） */
  content: Ref<string>
  /** 解析后的建议列表 */
  suggestions: Ref<ExpandSuggestion[]>
  /** 是否已完成 */
  done: Ref<boolean>
  /** 错误信息 */
  error: Ref<string | null>
  /** 首字延迟（毫秒，从请求开始到首个 chunk 到达） */
  firstChunkLatency: Ref<number>
  /** 总耗时（毫秒） */
  totalDuration: Ref<number>
}

/** composable 选项 */
export interface UseExpandSuggestionsOptions {
  /** 流式 chunk 回调（用于联动 TTS 播报） */
  onChunk?: (chunk: string, fullContent: string) => void
  /** 完成回调 */
  onComplete?: (result: ExpandSuggestionResult) => void
  /** 错误回调 */
  onError?: (err: Error) => void
}

/**
 * 拓展建议生成 composable
 */
export function useExpandSuggestions(
  options: UseExpandSuggestionsOptions = {}
): UseExpandSuggestionsState & {
  /** 触发生成拓展建议 */
  generate: (params: ExpandPromptParams) => Promise<ExpandSuggestion[]>
  /** 停止生成（中断流式请求） */
  stop: () => void
  /** 重置状态 */
  reset: () => void
} {
  const generating = ref(false)
  const scenario = ref<ExpandScenario | null>(null)
  const reasoning = ref('')
  const content = ref('')
  const suggestions = ref<ExpandSuggestion[]>([])
  const done = ref(false)
  const error = ref<string | null>(null)
  const firstChunkLatency = ref(0)
  const totalDuration = ref(0)

  // 用于中断 fetch
  let abortController: AbortController | null = null

  /** 重置状态 */
  function reset(): void {
    generating.value = false
    scenario.value = null
    reasoning.value = ''
    content.value = ''
    suggestions.value = []
    done.value = false
    error.value = null
    firstChunkLatency.value = 0
    totalDuration.value = 0
  }

  /** 停止生成 */
  function stop(): void {
    if (abortController) {
      abortController.abort()
      abortController = null
    }
    generating.value = false
  }

  /**
   * 触发生成拓展建议
   *
   * @param params 拓展建议参数（含当前节点与上下文）
   * @returns 解析后的建议列表
   */
  async function generate(params: ExpandPromptParams): Promise<ExpandSuggestion[]> {
    // 重置状态
    reset()
    generating.value = true
    scenario.value = params.scenario || 'diverge'

    // 获取 AI 配置（复用 ai store）
    const { useAIStore } = await import('@/stores/ai')
    const aiStore = useAIStore()
    if (!aiStore.apiKey.trim()) {
      error.value = '请先在 AI 对话页面配置 API Key'
      generating.value = false
      throw new Error(error.value)
    }

    abortController = new AbortController()
    const startTime = Date.now()
    let firstChunkReceived = false

    try {
      // 构建消息
      const messages = buildExpandMessages(params)

      // 获取服务端口（demo 模式跳过检查）
      const isDemo = (import.meta as any).env?.VITE_DEMO_MODE === 'true'
      if (!isDemo) {
        const port = await getServerPortSafe()
        if (!port) throw new Error('本地服务未启动')
      }

      // 构建请求
      const requestUrl = `${await getApiBaseUrl()}/ai/chat/stream`
      const requestBody = {
        apiKey: aiStore.apiKey,
        apiEndpoint: aiStore.apiEndpoint,
        model: aiStore.currentModel,
        messages,
        tools: [],
        tool_choice: 'none'
      }

      // 发起流式请求
      const response = await fetch(requestUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: abortController.signal
      })

      if (!response.ok) {
        const text = await response.text()
        throw new Error(`HTTP ${response.status}: ${text.substring(0, 200)}`)
      }

      const reader = response.body?.getReader()
      if (!reader) throw new Error('无法获取响应流')

      const decoder = new TextDecoder()
      let buffer = ''
      let fullContent = ''

      // 流式读取
      while (true) {
        const { done: streamDone, value } = await reader.read()
        if (streamDone) break

        if (!firstChunkReceived) {
          firstChunkReceived = true
          firstChunkLatency.value = Date.now() - startTime
        }

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || !trimmed.startsWith('data:')) continue
          const data = trimmed.startsWith('data: ') ? trimmed.slice(6) : trimmed.slice(5)
          if (data === '[DONE]') continue

          try {
            const parsed = JSON.parse(data)
            if (parsed.error) {
              const errMsg = typeof parsed.error === 'string'
                ? parsed.error
                : (parsed.error.message || 'AI 请求出错')
              throw new Error(errMsg)
            }
            // 思考过程增量
            if (parsed.reasoning) {
              reasoning.value += parsed.reasoning
            }
            // 正文内容增量
            if (parsed.content) {
              fullContent += parsed.content
              content.value = fullContent
              // 触发 chunk 回调（用于联动 TTS 播报）
              if (options.onChunk) {
                try {
                  options.onChunk(parsed.content, fullContent)
                } catch {
                  // 回调失败不影响主流程
                }
              }
            }
          } catch (e) {
            // JSON 解析失败：检查是否为业务错误
            if (e instanceof Error && e.message.includes('AI 请求出错')) throw e
            // skip malformed line
          }
        }
      }

      // 解析最终建议
      const result = parseExpandResponse(fullContent)
      if (!result || result.suggestions.length === 0) {
        throw new Error('AI 未返回有效的拓展建议')
      }

      suggestions.value = result.suggestions
      done.value = true
      totalDuration.value = Date.now() - startTime

      // 触发完成回调
      if (options.onComplete) {
        try {
          options.onComplete(result)
        } catch {
          // 回调失败不影响主流程
        }
      }

      return result.suggestions
    } catch (err) {
      // 中断不视为错误
      if (err instanceof Error && err.name === 'AbortError') {
        done.value = false
        generating.value = false
        return []
      }

      error.value = err instanceof Error ? err.message : '生成拓展建议失败'
      if (options.onError) {
        try {
          options.onError(err instanceof Error ? err : new Error(String(err)))
        } catch {
          // 回调失败不影响主流程
        }
      }
      throw err
    } finally {
      generating.value = false
      abortController = null
      totalDuration.value = totalDuration.value || (Date.now() - startTime)
    }
  }

  return {
    generating,
    scenario,
    reasoning,
    content,
    suggestions,
    done,
    error,
    firstChunkLatency,
    totalDuration,
    generate,
    stop,
    reset
  }
}

/** 获取本地服务端口（复用 brainstorm store 的逻辑） */
async function getServerPortSafe(): Promise<number | null> {
  if (typeof window !== 'undefined' && (window as any).api && typeof (window as any).api.getServerPort === 'function') {
    try {
      return await (window as any).api.getServerPort()
    } catch {
      return 3456
    }
  }
  return 3456
}