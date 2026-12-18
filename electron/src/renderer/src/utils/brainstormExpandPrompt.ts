/**
 * 拓展建议 Prompt 模板与本地模型适配（A3.1）
 *
 * 针对开源本地 LLM（Qwen / DeepSeek / GLM / Llama 等）优化指令遵循效果。
 *
 * 设计要点：
 * 1. 系统指令与用户指令分离，明确角色与输出格式约束
 * 2. 三种核心拓展场景：发散(diverge) / 分类(classify) / 深挖(deepdive)
 * 3. 动态注入节点上下文：当前节点 + 父链路径 + 同级兄弟 + 直接子节点
 * 4. JSON 结构化输出，便于前端解析与渲染
 * 5. Few-shot 示例约束输出格式，降低本地 LLM 偏离率
 */

import type { BrainstormMode, BrainstormNode } from '@/api/brainstorm'

/** 拓展场景类型 */
export type ExpandScenario = 'diverge' | 'classify' | 'deepdive'

/** 单条拓展建议 */
export interface ExpandSuggestion {
  /** 建议方向标题（10-30 字） */
  title: string
  /** 建议详细描述（50-150 字） */
  description: string
  /** 建议理由（为什么这个方向有价值，30-80 字） */
  rationale: string
  /** 建议优先级：high / medium / low */
  priority: 'high' | 'medium' | 'low'
}

/** 拓展建议请求参数 */
export interface ExpandPromptParams {
  /** 当前节点 */
  currentNode: BrainstormNode
  /** 所有节点（用于构建上下文） */
  allNodes: BrainstormNode[]
  /** 风暴模式 */
  mode: BrainstormMode
  /** 风暴标题 */
  title: string
  /** 风暴描述 */
  description?: string
  /** 拓展场景，默认 diverge */
  scenario?: ExpandScenario
  /** 用户拓展方向提示（可选） */
  userHint?: string
  /** 期望建议数量，默认 3-5 */
  suggestionCount?: number
}

/** 拓展建议结果 */
export interface ExpandSuggestionResult {
  scenario: ExpandScenario
  suggestions: ExpandSuggestion[]
}

/** 场景描述映射 */
const SCENARIO_DESCRIPTION: Record<ExpandScenario, string> = {
  diverge: '发散拓展：从当前节点出发，生成多个不同维度的拓展方向，避免雷同',
  classify: '分类整理：将当前节点内容按类别归纳，给出结构化的分类建议',
  deepdive: '深挖细节：针对当前节点的某个具体方面深入挖掘，给出可执行的细化建议'
}

/** 场景输出要点 */
const SCENARIO_OUTPUT_HINT: Record<ExpandScenario, string> = {
  diverge: '建议应覆盖不同维度（如功能/技术/用户/商业/风险等），避免方向重叠',
  classify: '建议应形成清晰的分类树，每个分类下有 2-4 个子项',
  deepdive: '建议应聚焦于具体可执行的细节，避免泛泛而谈'
}

/**
 * 构建从根到当前节点的路径文本
 */
function buildPathText(nodes: BrainstormNode[], targetId: string): string {
  const path: string[] = []
  let current: BrainstormNode | undefined = nodes.find((n) => n.id === targetId)
  while (current) {
    path.unshift(current.content)
    if (!current.parentId) break
    current = nodes.find((n) => n.id === current!.parentId)
  }
  return path.map((p, i) => `${'  '.repeat(i)}L${i}: ${p}`).join('\n')
}

/**
 * 构建同级兄弟节点文本（不含当前节点）
 */
function buildSiblingsText(nodes: BrainstormNode[], currentNode: BrainstormNode): string {
  if (!currentNode.parentId) return '(当前为根节点，无兄弟)'
  const siblings = nodes.filter(
    n => n.parentId === currentNode.parentId && n.id !== currentNode.id && n.status !== 'discarded'
  )
  if (siblings.length === 0) return '(无兄弟节点)'
  return siblings.map((s, i) => `${i + 1}. ${s.content}${s.tag ? ` [${s.tag}]` : ''}`).join('\n')
}

/**
 * 构建直接子节点文本
 */
function buildChildrenText(nodes: BrainstormNode[], currentNode: BrainstormNode): string {
  const children = nodes.filter(
    n => n.parentId === currentNode.id && n.status !== 'discarded'
  )
  if (children.length === 0) return '(无子节点，当前为叶节点)'
  return children.map((c, i) => `${i + 1}. ${c.content}${c.tag ? ` [${c.tag}]` : ''}`).join('\n')
}

/**
 * 构建系统 Prompt（针对本地 LLM 优化的指令遵循）
 */
function buildSystemPrompt(scenario: ExpandScenario, suggestionCount: number): string {
  return `你是一个专业的头脑风暴拓展助手。基于当前讨论节点，提供有价值的拓展建议。

# 任务描述
${SCENARIO_DESCRIPTION[scenario]}

# 输出要求
1. 输出 ${suggestionCount} 条拓展建议
2. ${SCENARIO_OUTPUT_HINT[scenario]}
3. 每条建议必须包含：title（标题）、description（详细描述）、rationale（理由）、priority（优先级）
4. 输出内容必须与当前节点强相关，不可偏题
5. 严格按 JSON 格式输出，不要添加任何额外文字

# 输出格式
\`\`\`json
{
  "scenario": "${scenario}",
  "suggestions": [
    {
      "title": "建议标题（10-30字）",
      "description": "建议详细描述（50-150字）",
      "rationale": "建议理由（30-80字）",
      "priority": "high"
    }
  ]
}
\`\`\`

# 优先级定义
- high: 直接推进核心目标，建议立即采纳
- medium: 有价值但需评估，建议参考
- low: 备选方向，长期参考

# 注意事项
- 不要重复已有节点的内容
- 建议应具有可操作性，避免空泛描述
- 严格遵循 JSON 格式，不要在 JSON 外添加任何文字`
}

/**
 * 构建用户 Prompt（含动态注入的节点上下文）
 */
function buildUserPrompt(params: ExpandPromptParams, scenario: ExpandScenario): string {
  const { currentNode, allNodes, mode, title, description, userHint } = params

  const pathText = buildPathText(allNodes, currentNode.id)
  const siblingsText = buildSiblingsText(allNodes, currentNode)
  const childrenText = buildChildrenText(allNodes, currentNode)

  let prompt = `# 风暴信息
- 标题：${title}
- 模式：${mode}
${description ? `- 描述：${description}` : ''}

# 当前节点
${currentNode.content}${currentNode.tag ? ` [标签=${currentNode.tag}]` : ''}

# 从根到当前的路径
${pathText}

# 同级兄弟节点
${siblingsText}

# 直接子节点
${childrenText}
`

  if (userHint) {
    prompt += `\n# 用户拓展方向提示\n${userHint}\n`
  }

  prompt += `\n# 请基于上述上下文，针对当前节点给出 ${scenario} 类型的拓展建议。`

  return prompt
}

/**
 * 构建拓展建议的 LLM 消息列表（系统+用户）
 *
 * @param params 拓展建议参数
 * @returns LLM 消息列表（含 system 与 user 两条消息）
 */
export function buildExpandMessages(
  params: ExpandPromptParams
): Array<{ role: string; content: string }> {
  const scenario = params.scenario || 'diverge'
  const suggestionCount = params.suggestionCount || (scenario === 'diverge' ? 5 : scenario === 'classify' ? 4 : 3)

  const systemPrompt = buildSystemPrompt(scenario, suggestionCount)
  const userPrompt = buildUserPrompt(params, scenario)

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ]
}

/**
 * 解析 LLM 返回的拓展建议
 *
 * 容错策略：
 * 1. 优先解析 ```json ... ``` 代码块
 * 2. 失败则尝试直接 JSON.parse
 * 3. 仍失败则返回空结果（调用方处理）
 */
export function parseExpandResponse(content: string): ExpandSuggestionResult | null {
  if (!content || !content.trim()) return null

  // 尝试从 ```json 代码块提取
  const jsonBlockMatch = content.match(/```(?:json)?\s*\n?([\s\S]*?)```/)
  const jsonText = jsonBlockMatch ? jsonBlockMatch[1].trim() : content.trim()

  try {
    const parsed = JSON.parse(jsonText)
    if (!parsed || !Array.isArray(parsed.suggestions)) return null

    // 规范化每条建议
    const suggestions: ExpandSuggestion[] = parsed.suggestions
      .filter((s: unknown): s is ExpandSuggestion => {
        if (typeof s !== 'object' || s === null) return false
        const obj = s as Record<string, unknown>
        return typeof obj.title === 'string' && typeof obj.description === 'string'
      })
      .map((s: ExpandSuggestion) => ({
        title: String(s.title).trim().substring(0, 50),
        description: String(s.description).trim().substring(0, 300),
        rationale: String(s.rationale || '').trim().substring(0, 200),
        priority: (['high', 'medium', 'low'].includes(s.priority) ? s.priority : 'medium') as 'high' | 'medium' | 'low'
      }))

    return {
      scenario: (parsed.scenario as ExpandScenario) || 'diverge',
      suggestions
    }
  } catch {
    // 解析失败，尝试从文本中提取建议（兜底）
    return extractSuggestionsFromText(content)
  }
}

/**
 * 兜底解析：从纯文本提取建议（当 LLM 未按 JSON 格式输出时）
 */
function extractSuggestionsFromText(content: string): ExpandSuggestionResult | null {
  const lines = content.split('\n').filter(l => l.trim())
  const suggestions: ExpandSuggestion[] = []
  let currentTitle = ''
  let currentDesc = ''

  for (const line of lines) {
    const trimmed = line.trim()
    // 匹配 "1. xxx" 或 "- xxx" 形式的标题
    const titleMatch = trimmed.match(/^(?:\d+[\.\)、]|[-*•])\s*(.+)/)
    if (titleMatch) {
      if (currentTitle) {
        suggestions.push({
          title: currentTitle,
          description: currentDesc || currentTitle,
          rationale: '',
          priority: 'medium'
        })
      }
      currentTitle = titleMatch[1].trim().substring(0, 50)
      currentDesc = ''
    } else if (currentTitle && trimmed) {
      currentDesc = currentDesc ? `${currentDesc} ${trimmed}` : trimmed
    }
  }
  if (currentTitle) {
    suggestions.push({
      title: currentTitle,
      description: currentDesc || currentTitle,
      rationale: '',
      priority: 'medium'
    })
  }

  return suggestions.length > 0 ? { scenario: 'diverge', suggestions } : null
}