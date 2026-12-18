/**
 * 长对话上下文管理（A6.3）
 *
 * 目标：控制对话历史的 token 占用，避免长对话导致请求超限或成本过高。
 *
 * 策略：
 * 1. token 估算：粗略按字符数计算（中文 1 字 ≈ 1.5 token，英文 4 字符 ≈ 1 token）
 * 2. 历史压缩：超过阈值时，将早期消息替换为 LLM 生成的摘要
 * 3. 焦点节点跟踪：brainstorm 模式下，将当前选中节点注入 system prompt
 *
 * 注意：摘要生成是异步的，首次达到阈值时会触发后台生成，下次构造 messages 时使用。
 * 在 summary 生成完成前，使用"截断保留最近 N 轮"的兜底策略。
 */

/** 简化的消息类型（用于压缩逻辑） */
export interface SimpleMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: unknown
  tool_call_id?: string
}

/** 压缩阈值配置 */
export const COMPRESSION_CONFIG = {
  /** 触发压缩的消息条数阈值（超过此值开始考虑压缩） */
  MESSAGE_COUNT_THRESHOLD: 30,
  /** 触发压缩的 token 估算阈值 */
  TOKEN_THRESHOLD: 8000,
  /** 压缩时保留的最近消息条数（核心上下文） */
  KEEP_RECENT_N: 16,
  /** 压缩时保留的最早消息条数（建立对话背景） */
  KEEP_EARLY_N: 2,
  /** 压缩后摘要的最大 token 数 */
  SUMMARY_MAX_TOKENS: 800
} as const

/**
 * 估算文本的 token 数（粗略估算）
 *
 * 估算规则：
 * - 中文字符：每个约 1.5 token
 * - 英文字符：每 4 个字符约 1 token
 * - 其他字符（标点、空白等）：每 3 个字符约 1 token
 *
 * @param text 待估算的文本
 * @returns 估算的 token 数
 */
export function estimateTokens(text: string): number {
  if (!text) return 0

  let chineseChars = 0
  let asciiChars = 0
  let otherChars = 0

  for (const ch of text) {
    const code = ch.codePointAt(0) || 0
    if (code >= 0x4e00 && code <= 0x9fff) {
      // CJK 统一汉字
      chineseChars++
    } else if (code < 128) {
      // ASCII 字符
      asciiChars++
    } else {
      // 其他字符（含 CJK 标点、扩展汉字等）
      otherChars++
    }
  }

  // 加权估算
  return Math.ceil(chineseChars * 1.5 + asciiChars / 4 + otherChars / 3)
}

/**
 * 估算消息数组的总 token 数
 */
export function estimateMessagesTokens(messages: SimpleMessage[]): number {
  let total = 0
  for (const msg of messages) {
    total += estimateTokens(msg.content)
    // tool_calls 的参数也算入
    if (msg.tool_calls) {
      try {
        const json = JSON.stringify(msg.tool_calls)
        total += estimateTokens(json)
      } catch {
        // ignore
      }
    }
  }
  // 每条消息的元数据开销（role 等）
  total += messages.length * 4
  return total
}

/**
 * 判断是否需要压缩对话历史
 *
 * @param messages 当前消息数组（不含 system prompt）
 * @returns true 表示需要压缩
 */
export function shouldCompressHistory(messages: SimpleMessage[]): boolean {
  if (messages.length < COMPRESSION_CONFIG.MESSAGE_COUNT_THRESHOLD) return false
  const tokens = estimateMessagesTokens(messages)
  return tokens > COMPRESSION_CONFIG.TOKEN_THRESHOLD
}

/**
 * 构造用于生成历史摘要的 LLM 消息
 *
 * @param oldMessages 待摘要的历史消息
 * @param conversationTitle 对话标题
 * @returns LLM 请求的消息数组
 */
export function buildCompressionMessages(
  oldMessages: SimpleMessage[],
  conversationTitle: string
): Array<{ role: 'system' | 'user'; content: string }> {
  // 将历史消息格式化为纯文本
  const formatted = oldMessages.map((m, i) => {
    const roleLabel = m.role === 'user' ? '用户' : m.role === 'assistant' ? 'AI' : m.role === 'tool' ? '工具结果' : '系统'
    let text = m.content
    if (m.tool_calls) {
      try {
        const calls = (m.tool_calls as Array<{ function: { name: string; arguments: string } }>).map(
          tc => `[调用工具: ${tc.function.name}(${tc.function.arguments})]`
        ).join(' ')
        text = `${text} ${calls}`.trim()
      } catch {
        // ignore
      }
    }
    return `${i + 1}. 【${roleLabel}】${text}`
  }).join('\n')

  const systemPrompt = `你是一个对话历史压缩助手。请将下面的对话历史压缩为简洁的结构化摘要，保留：
1. 对话的核心主题和目标
2. 已经做出的关键决策
3. 已经执行的工具调用及其结果要点
4. 用户的关键偏好和约束
5. 当前未解决的问题

要求：
- 摘要长度控制在 ${COMPRESSION_CONFIG.SUMMARY_MAX_TOKENS} token 以内
- 使用简洁的条目式表述，避免冗余
- 不要编造未提及的内容
- 输出纯文本，不要使用 markdown 标题`

  const userPrompt = `对话标题：${conversationTitle || '（无标题）'}\n\n对话历史：\n${formatted}\n\n请生成压缩摘要：`

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ]
}

/**
 * 解析压缩摘要的 LLM 响应
 *
 * @param content LLM 返回的内容
 * @returns 解析后的摘要文本，失败返回 null
 */
export function parseCompressionSummary(content: string): string | null {
  if (!content || !content.trim()) return null
  const trimmed = content.trim()
  // 移除可能的 markdown 代码块包裹
  const codeBlockMatch = trimmed.match(/^```(?:\w+)?\s*\n?([\s\S]*?)\n?```$/)
  if (codeBlockMatch) {
    return codeBlockMatch[1].trim()
  }
  return trimmed
}

/**
 * 构造压缩后的消息数组
 *
 * @param allMessages 完整的对话消息（不含 system prompt）
 * @param summary 已生成的历史摘要（可选）
 * @param summaryUpToIndex 摘要覆盖的消息索引（不含）
 * @returns 压缩后的消息数组
 */
export function buildCompressedMessages(
  allMessages: SimpleMessage[],
  summary?: string,
  summaryUpToIndex?: number
): SimpleMessage[] {
  // 没有摘要或摘要过期：使用截断策略
  if (!summary || summaryUpToIndex === undefined || summaryUpToIndex >= allMessages.length) {
    if (allMessages.length <= COMPRESSION_CONFIG.MESSAGE_COUNT_THRESHOLD) {
      return allMessages
    }
    // 截断：保留最早 KEEP_EARLY_N 条 + 最近 KEEP_RECENT_N 条
    const early = allMessages.slice(0, COMPRESSION_CONFIG.KEEP_EARLY_N)
    const recent = allMessages.slice(-COMPRESSION_CONFIG.KEEP_RECENT_N)
    const placeholder: SimpleMessage = {
      role: 'system',
      content: `[历史对话已截断，共 ${allMessages.length} 条消息。早期 ${allMessages.length - COMPRESSION_CONFIG.KEEP_EARLY_N - COMPRESSION_CONFIG.KEEP_RECENT_N} 条消息省略。]`
    }
    return [...early, placeholder, ...recent]
  }

  // 有摘要：用摘要替代 summaryUpToIndex 之前的消息
  const summaryMessage: SimpleMessage = {
    role: 'system',
    content: `【对话历史摘要】\n${summary}`
  }
  const remaining = allMessages.slice(summaryUpToIndex)
  return [summaryMessage, ...remaining]
}

/**
 * 构造焦点节点注入文本（A6.3 焦点节点跟踪）
 *
 * 在 brainstorm 模式下，将当前选中节点的内容注入 system prompt，
 * 让 AI 知道用户当前关注的节点，提升对话的相关性。
 *
 * @param nodeContent 当前选中节点的内容
 * @param nodePath 节点路径（从根到当前节点的标题链，可选）
 * @returns 注入文本，空字符串表示无焦点节点
 */
export function buildFocusNodeInjection(
  nodeContent: string,
  nodePath?: string[]
): string {
  if (!nodeContent) return ''
  const pathText = nodePath && nodePath.length > 0
    ? `（节点路径：${nodePath.join(' → ')}）`
    : ''
  return `\n\n【当前焦点节点】${pathText}\n用户当前正在关注节点：「${nodeContent}」。在回答时优先围绕此节点展开，如用户未明确指定其他节点。`
}