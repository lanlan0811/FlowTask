/**
 * 对话摘要生成与节点归集（A5.1 + A5.2 实现）
 *
 * 对话结束自动触发：
 * 1. 拉取完整对话历史（A5.1）
 * 2. 调用 LLM 生成带层级的结构化摘要（关键观点、决策点、层级关系）
 * 3. 将摘要按层级映射为 BrainstormNode 树（A5.2）
 * 4. 批量写入头脑风暴系统（创建新风暴或追加到现有风暴）
 *
 * 使用方式：
 * ```ts
 * const { summarizing, summary, error, summarizeAndImport } = useConversationSummary()
 * await summarizeAndImport(conversation, { brainstormId: 'existing-id' })
 * ```
 */

import { ref, type Ref } from 'vue'
import {
  buildSummaryMessages,
  parseSummaryResponse,
  type ConversationSummary
} from '@/utils/brainstormSummaryPrompt'
import {
  mapSummaryToNodes,
  mergeNodesDedup,
  type SummaryMappingResult
} from '@/utils/brainstormSummaryMapper'
import { brainstormApi, parseNodeTree } from '@/api/brainstorm'
import { getApiBaseUrl } from '@/api/base'

/** 摘要生成状态 */
export interface UseConversationSummaryState {
  /** 是否正在生成摘要 */
  summarizing: Ref<boolean>
  /** 生成的摘要 */
  summary: Ref<ConversationSummary | null>
  /** 映射结果 */
  mappingResult: Ref<SummaryMappingResult | null>
  /** 写入的头脑风暴 ID */
  brainstormId: Ref<string | null>
  /** 错误信息 */
  error: Ref<string | null>
  /** 总耗时（毫秒） */
  totalDuration: Ref<number>
}

/** composable 选项 */
export interface UseConversationSummaryOptions {
  /** 摘要生成完成回调 */
  onSummary?: (summary: ConversationSummary) => void
  /** 节点写入完成回调 */
  onImported?: (brainstormId: string, nodeCount: number) => void
  /** 错误回调 */
  onError?: (err: Error) => void
}

/** 摘要并导入的选项 */
export interface SummarizeAndImportOptions {
  /** 目标头脑风暴 ID（不传则创建新风暴） */
  brainstormId?: string
  /** 是否包含后续行动建议 */
  includeActions?: boolean
  /** 风暴标题（创建新风暴时使用，默认用对话标题） */
  title?: string
  /** 风暴描述 */
  description?: string
}

/**
 * 对话摘要 composable
 */
export function useConversationSummary(
  options: UseConversationSummaryOptions = {}
): UseConversationSummaryState & {
  /** 生成摘要并导入到头脑风暴 */
  summarizeAndImport: (
    conversation: import('@/stores/ai').Conversation,
    opts?: SummarizeAndImportOptions
  ) => Promise<{ summary: ConversationSummary; brainstormId: string; nodeCount: number } | null>
  /** 仅生成摘要（不导入） */
  summarize: (
    conversation: import('@/stores/ai').Conversation,
    includeActions?: boolean
  ) => Promise<ConversationSummary | null>
  /** 重置状态 */
  reset: () => void
} {
  const summarizing = ref(false)
  const summary = ref<ConversationSummary | null>(null)
  const mappingResult = ref<SummaryMappingResult | null>(null)
  const brainstormId = ref<string | null>(null)
  const error = ref<string | null>(null)
  const totalDuration = ref(0)

  let abortController: AbortController | null = null

  function reset(): void {
    summarizing.value = false
    summary.value = null
    mappingResult.value = null
    brainstormId.value = null
    error.value = null
    totalDuration.value = 0
  }

  /**
   * 调用 LLM 生成结构化摘要
   * 复用 /ai/chat/stream 流式接口
   */
  async function summarize(
    conversation: import('@/stores/ai').Conversation,
    includeActions = true
  ): Promise<ConversationSummary | null> {
    // 获取 AI 配置
    const { useAIStore } = await import('@/stores/ai')
    const aiStore = useAIStore()
    if (!aiStore.apiKey.trim()) {
      error.value = '请先在 AI 对话页面配置 API Key'
      throw new Error(error.value)
    }

    abortController = new AbortController()
    const startTime = Date.now()

    try {
      // 构建消息
      const messages = buildSummaryMessages({ conversation, includeActions })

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
            // 正文内容增量
            if (parsed.content) {
              fullContent += parsed.content
            }
          } catch (e) {
            if (e instanceof Error && e.message.includes('AI 请求出错')) throw e
            // skip malformed line
          }
        }
      }

      // 解析摘要
      const result = parseSummaryResponse(fullContent, conversation.id)
      if (!result) {
        throw new Error('AI 未返回有效的结构化摘要')
      }

      // 校验摘要至少有内容
      if (result.keyPoints.length === 0 && result.decisions.length === 0 && !result.actions) {
        throw new Error('摘要内容为空，对话可能太短或无有效内容')
      }

      summary.value = result
      totalDuration.value = Date.now() - startTime

      if (options.onSummary) {
        try {
          options.onSummary(result)
        } catch {
          // 回调失败不影响主流程
        }
      }

      return result
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return null
      }
      error.value = err instanceof Error ? err.message : '生成摘要失败'
      if (options.onError) {
        try {
          options.onError(err instanceof Error ? err : new Error(String(err)))
        } catch {
          // ignore
        }
      }
      throw err
    } finally {
      abortController = null
    }
  }

  /**
   * 将摘要映射为节点并批量写入头脑风暴
   *
   * @param summaryResult 摘要结果
   * @param opts 导入选项
   * @returns 写入的头脑风暴 ID 和节点数
   */
  async function importSummaryToBrainstorm(
    summaryResult: ConversationSummary,
    opts: SummarizeAndImportOptions = {}
  ): Promise<{ brainstormId: string; nodeCount: number }> {
    // 映射摘要为节点树
    const mapping = mapSummaryToNodes(summaryResult)
    mappingResult.value = mapping

    let targetBrainstormId: string
    let addedCount: number

    if (opts.brainstormId) {
      // 追加到现有风暴（带去重）
      const existing = await brainstormApi.fetch(opts.brainstormId)
      const existingNodes = parseNodeTree(existing.nodeTree)

      // 找到现有根节点
      const existingRoot = existingNodes.find((n) => n.isRoot) || existingNodes.find((n) => !n.parentId)

      if (existingRoot) {
        // 去重合并
        const { merged, addedCount: added } = mergeNodesDedup(existingNodes, mapping.nodes, existingRoot.id)
        await brainstormApi.updateNodeTree(opts.brainstormId, merged)
        addedCount = added
      } else {
        // 现有风暴无根节点，直接写入全部节点
        await brainstormApi.updateNodeTree(opts.brainstormId, mapping.nodes)
        addedCount = mapping.count
      }
      targetBrainstormId = opts.brainstormId
    } else {
      // 创建新风暴
      const title = opts.title || summaryResult.topic || '对话摘要风暴'
      const newBrainstorm = await brainstormApi.create({
        title,
        description: opts.description || `基于对话自动生成的头脑风暴（来源对话：${summaryResult.conversationId}）`,
        mode: 'expand_refine',
        source: 'conversation',
        conversationId: summaryResult.conversationId,
        nodeTree: mapping.nodes
      })
      targetBrainstormId = newBrainstorm.id
      addedCount = mapping.count
    }

    // 同步到当前画布（如果打开的是同一方案）
    try {
      const { useBrainstormStore } = await import('@/stores/brainstorm')
      const store = useBrainstormStore()
      if (store.currentId === targetBrainstormId) {
        // 重新加载节点
        const brainstorm = await brainstormApi.fetch(targetBrainstormId)
        store.nodes = parseNodeTree(brainstorm.nodeTree)
        store.dirty = true
      }
    } catch {
      // store 同步失败不影响持久化结果
    }

    brainstormId.value = targetBrainstormId

    if (options.onImported) {
      try {
        options.onImported(targetBrainstormId, addedCount)
      } catch {
        // ignore
      }
    }

    return { brainstormId: targetBrainstormId, nodeCount: addedCount }
  }

  /**
   * 生成摘要并导入到头脑风暴（组合方法）
   *
   * 流程：
   * 1. 调用 LLM 生成结构化摘要
   * 2. 将摘要映射为节点树
   * 3. 批量写入头脑风暴系统
   */
  async function summarizeAndImport(
    conversation: import('@/stores/ai').Conversation,
    opts: SummarizeAndImportOptions = {}
  ): Promise<{ summary: ConversationSummary; brainstormId: string; nodeCount: number } | null> {
    reset()
    summarizing.value = true
    const startTime = Date.now()

    try {
      // 1. 生成摘要
      const summaryResult = await summarize(conversation, opts.includeActions !== false)
      if (!summaryResult) {
        return null
      }

      // 2. 映射并写入
      const importResult = await importSummaryToBrainstorm(summaryResult, opts)

      totalDuration.value = Date.now() - startTime

      return {
        summary: summaryResult,
        brainstormId: importResult.brainstormId,
        nodeCount: importResult.nodeCount
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : '摘要生成与导入失败'
      throw err
    } finally {
      summarizing.value = false
    }
  }

  return {
    summarizing,
    summary,
    mappingResult,
    brainstormId,
    error,
    totalDuration,
    summarizeAndImport,
    summarize,
    reset
  }
}

/** 获取本地服务端口 */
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
