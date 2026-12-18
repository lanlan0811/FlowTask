/**
 * 对话内容结构化摘要 Prompt 模板（A5.1 对话历史聚合与结构化摘要生成）
 *
 * 将 AI 对话历史聚合为带层级的结构化摘要，包含：
 * - 关键观点（KeyPoints）：对话中产生的重要想法和发现
 * - 决策点（Decisions）：对话中达成的结论和选择
 * - 层级关系（Hierarchy）：观点之间的父子层级结构
 *
 * 设计要点：
 * 1. 系统指令明确角色与输出格式约束
 * 2. 动态注入完整对话历史（用户+助手消息）
 * 3. JSON 结构化输出，便于前端解析与映射为头脑风暴节点
 * 4. Few-shot 示例约束层级格式，降低本地 LLM 偏离率
 * 5. 容错解析：支持 ```json 代码块、纯 JSON、文本兜底
 */

import type { Conversation } from '@/stores/ai'

/** 摘要节点类型 */
export type SummaryNodeType = 'keypoint' | 'decision' | 'action' | 'topic'

/** 结构化摘要节点（与头脑风暴节点层级一一对应） */
export interface SummaryNode {
  /** 节点标题（10-50 字） */
  title: string
  /** 节点类型 */
  type: SummaryNodeType
  /** 节点详细描述（可选，50-200 字） */
  description?: string
  /** 子节点（层级关系） */
  children?: SummaryNode[]
}

/** 对话结构化摘要 */
export interface ConversationSummary {
  /** 对话主题（10-30 字） */
  topic: string
  /** 关键观点（含层级） */
  keyPoints: SummaryNode[]
  /** 决策点（含层级） */
  decisions: SummaryNode[]
  /** 后续行动（含层级，可选） */
  actions?: SummaryNode[]
  /** 摘要生成时间戳 */
  generatedAt: number
  /** 来源对话 ID */
  conversationId: string
}

/** 摘要生成请求参数 */
export interface SummaryPromptParams {
  /** 完整对话历史 */
  conversation: Conversation
  /** 是否包含后续行动建议 */
  includeActions?: boolean
}

/**
 * 聚合对话消息为纯文本上下文
 * - 过滤空消息和系统消息
 * - 截断过长的单条消息（避免超出 LLM 上下文窗口）
 * - 标注角色和时间顺序
 */
function buildConversationText(conversation: Conversation): string {
  const MAX_MSG_LEN = 1000
  const lines: string[] = []
  const messages = conversation.messages || []

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (!msg.content || !msg.content.trim()) continue
    if (msg.role === 'system') continue

    const role = msg.role === 'user' ? '用户' : msg.role === 'assistant' ? '助手' : msg.role
    let content = msg.content.trim()
    if (content.length > MAX_MSG_LEN) {
      content = content.slice(0, MAX_MSG_LEN) + '...(已截断)'
    }
    lines.push(`[${i + 1}] ${role}：${content}`)
  }

  return lines.length > 0 ? lines.join('\n\n') : '(空对话)'
}

/**
 * 构建系统 Prompt
 * - 明确角色：结构化摘要助手
 * - 明确输出：JSON 格式的层级摘要
 * - Few-shot 示例约束输出结构
 */
function buildSystemPrompt(includeActions: boolean): string {
  const actionField = includeActions
    ? `\n  "actions": [
    {
      "title": "后续行动标题",
      "type": "action",
      "description": "行动描述",
      "children": []
    }
  ],`
    : ''

  return `你是一个专业的对话内容结构化摘要助手。基于用户与助手的完整对话历史，生成带层级的结构化摘要。

# 任务描述
分析对话历史，提取关键观点、决策点和${includeActions ? '后续行动' : ''}，并按层级关系组织为树形结构。

# 输出要求
1. 严格按 JSON 格式输出，不要添加任何额外文字
2. 摘要必须包含：主题（topic）、关键观点（keyPoints）、决策点（decisions）${includeActions ? '、后续行动（actions）' : ''}
3. 每个节点可包含子节点（children），形成层级关系
4. 节点标题简洁明确（10-50 字），描述详细（50-200 字）
5. 层级深度不超过 3 层
6. 同级节点之间应为平行关系，不应有包含关系

# 节点类型说明
- topic：主题节点（根节点）
- keypoint：关键观点（对话中产生的重要想法和发现）
- decision：决策点（对话中达成的结论和选择）
- action：后续行动（需要执行的下一步动作）

# 输出格式
\`\`\`json
{
  "topic": "对话主题（10-30字）",
  "keyPoints": [
    {
      "title": "关键观点标题",
      "type": "keypoint",
      "description": "详细描述",
      "children": [
        {
          "title": "子观点标题",
          "type": "keypoint",
          "description": "子观点描述",
          "children": []
        }
      ]
    }
  ],
  "decisions": [
    {
      "title": "决策点标题",
      "type": "decision",
      "description": "决策描述",
      "children": []
    }
  ],${actionField}
  "generatedAt": 0
}
\`\`\`

# 注意事项
- 不要编造对话中不存在的内容
- 层级关系应反映观点之间的逻辑包含关系
- 如果对话内容较少，可以只生成 1-2 个顶层节点
- 严格遵循 JSON 格式，不要在 JSON 外添加任何文字`
}

/**
 * 构建用户 Prompt（含完整对话历史）
 */
function buildUserPrompt(params: SummaryPromptParams): string {
  const { conversation, includeActions } = params
  const conversationText = buildConversationText(conversation)

  return `# 对话信息
- 标题：${conversation.title}
- 模式：${conversation.mode}${conversation.brainstormMode ? `（${conversation.brainstormMode}）` : ''}
- 消息数：${conversation.messages.length}

# 完整对话历史
${conversationText}

# 请基于上述对话历史，生成${includeActions ? '包含后续行动的' : ''}结构化摘要。`
}

/**
 * 构建摘要生成的 LLM 消息列表（系统+用户）
 */
export function buildSummaryMessages(
  params: SummaryPromptParams
): Array<{ role: string; content: string }> {
  const includeActions = params.includeActions !== false
  const systemPrompt = buildSystemPrompt(includeActions)
  const userPrompt = buildUserPrompt(params)

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ]
}

/**
 * 规范化单个摘要节点
 * - 截断过长的标题和描述
 * - 递归处理子节点
 * - 默认 type 为 keypoint
 */
function normalizeSummaryNode(node: unknown, defaultType: SummaryNodeType = 'keypoint'): SummaryNode | null {
  if (typeof node !== 'object' || node === null) return null
  const obj = node as Record<string, unknown>

  const title = typeof obj.title === 'string' ? obj.title.trim() : ''
  if (!title) return null

  const validTypes: SummaryNodeType[] = ['keypoint', 'decision', 'action', 'topic']
  const type = (typeof obj.type === 'string' && validTypes.includes(obj.type as SummaryNodeType)
    ? obj.type
    : defaultType) as SummaryNodeType

  const description = typeof obj.description === 'string'
    ? obj.description.trim().substring(0, 500)
    : undefined

  let children: SummaryNode[] | undefined
  if (Array.isArray(obj.children)) {
    const normalizedChildren = obj.children
      .map((c) => normalizeSummaryNode(c, type))
      .filter((c): c is SummaryNode => c !== null)
    children = normalizedChildren.length > 0 ? normalizedChildren : undefined
  }

  return {
    title: title.substring(0, 100),
    type,
    description,
    children
  }
}

/**
 * 解析 LLM 返回的结构化摘要
 *
 * 容错策略：
 * 1. 优先解析 ```json ... ``` 代码块
 * 2. 失败则尝试直接 JSON.parse
 * 3. 仍失败则返回 null（调用方处理）
 */
export function parseSummaryResponse(
  content: string,
  conversationId: string
): ConversationSummary | null {
  if (!content || !content.trim()) return null

  // 尝试从 ```json 代码块提取
  const jsonBlockMatch = content.match(/```(?:json)?\s*\n?([\s\S]*?)```/)
  const jsonText = jsonBlockMatch ? jsonBlockMatch[1].trim() : content.trim()

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    // 尝试从文本中提取最外层 JSON
    const startIdx = jsonText.indexOf('{')
    const endIdx = jsonText.lastIndexOf('}')
    if (startIdx >= 0 && endIdx > startIdx) {
      try {
        parsed = JSON.parse(jsonText.substring(startIdx, endIdx + 1))
      } catch {
        return null
      }
    } else {
      return null
    }
  }

  const topic = typeof parsed.topic === 'string' ? parsed.topic.trim().substring(0, 100) : '未命名对话'
  const includeActions = Array.isArray(parsed.actions)

  const keyPoints = Array.isArray(parsed.keyPoints)
    ? parsed.keyPoints
        .map((n) => normalizeSummaryNode(n, 'keypoint'))
        .filter((n): n is SummaryNode => n !== null)
    : []

  const decisions = Array.isArray(parsed.decisions)
    ? parsed.decisions
        .map((n) => normalizeSummaryNode(n, 'decision'))
        .filter((n): n is SummaryNode => n !== null)
    : []

  let actions: SummaryNode[] | undefined
  if (includeActions && Array.isArray(parsed.actions)) {
    const normalizedActions = (parsed.actions as unknown[])
      .map((n) => normalizeSummaryNode(n, 'action'))
      .filter((n): n is SummaryNode => n !== null)
    actions = normalizedActions.length > 0 ? normalizedActions : undefined
  }

  return {
    topic,
    keyPoints,
    decisions,
    actions,
    generatedAt: Date.now(),
    conversationId
  }
}
