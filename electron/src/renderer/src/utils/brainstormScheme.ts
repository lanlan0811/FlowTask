import type { BrainstormMode, BrainstormNode, BrainstormFinalScheme } from '@/api/brainstorm'

/**
 * 构建整棵树的文本表示（仅包含已保留和手动新增的节点，含 ID 标记）
 */
function buildTreeTextWithIds(nodes: BrainstormNode[]): string {
  const activeNodes = nodes.filter(
    (n) => n.status === 'active' || n.status === 'manual' || n.isRoot
  )
  if (activeNodes.length === 0) return '(空)'

  const childrenMap = new Map<string, BrainstormNode[]>()
  for (const n of activeNodes) {
    const pid = n.parentId || '__root__'
    if (!childrenMap.has(pid)) childrenMap.set(pid, [])
    childrenMap.get(pid)!.push(n)
  }

  const lines: string[] = []
  function traverse(node: BrainstormNode | null, depth: number) {
    const indent = '  '.repeat(depth)
    const marker = node?.isRoot ? '★' : node?.status === 'manual' ? '✎' : '●'
    const tagStr = node?.tag ? ` [${node.tag}]` : ''
    const colorStr = node?.color ? ` {color:${node.color}}` : ''
    if (node) {
      lines.push(`${indent}${marker} <${node.id}> ${node.content}${tagStr}${colorStr}`)
    }
    const children = childrenMap.get(node?.id || '__root__') || []
    for (const child of children) {
      traverse(child, depth + 1)
    }
  }
  const root = activeNodes.find((n) => n.isRoot) || null
  traverse(root, 0)
  return lines.join('\n')
}

/**
 * 构建 AI 一键梳理的请求消息
 * @param params.sourceTaskTree 原任务树文本（基于任务创建风暴时注入，提示 AI 梳理时区分已有任务与新发散内容）
 */
export function buildSchemeMessages(params: {
  mode: BrainstormMode
  allNodes: BrainstormNode[]
  title: string
  description?: string
  sourceTaskTree?: string
}): Array<{ role: string; content: string }> {
  const { mode, allNodes, title, description, sourceTaskTree } = params
  const treeText = buildTreeTextWithIds(allNodes)
  const isMultiCompare = mode === 'multi_compare'
  const hasSourceTask = sourceTaskTree && sourceTaskTree.trim().length > 0

  const systemPrompt = `你是 FlowTask 头脑风暴梳理助手，负责将发散的气泡树整理为结构化的最终方案。

任务：将用户提供的气泡树整理为标准结构，包含以下部分：
1. coreGoal：核心目标（一句话概括整个风暴要解决的问题）
2. modules：功能模块列表（每个模块含 name 名称、description 描述、nodeIds 关联的气泡节点 ID 数组）
3. steps：执行步骤列表（每个步骤含 name 名称、description 描述、nodeIds 关联气泡 ID 数组，按执行顺序排列）
4. acceptanceCriteria：验收标准列表（2-6 条具体可检验的标准）
5. risks：风险与依赖列表（每个风险含 name 名称、level 级别 high/medium/low、mitigation 应对措施）
6. dependencies：外部依赖列表（字符串数组）
${isMultiCompare ? `7. comparison：方案对比表（每个方案含 scheme 方案名、cost 成本、speed 速度、risk 风险、benefit 收益、recommended 是否推荐）\n` : ''}
输出格式要求：
必须返回纯 JSON（不要用 markdown 代码块包裹），格式如下：
{
  "coreGoal": "核心目标",
  "modules": [
    { "name": "模块名", "description": "模块描述", "nodeIds": ["气泡ID1", "气泡ID2"] }
  ],
  "steps": [
    { "name": "步骤名", "description": "步骤描述", "nodeIds": ["气泡ID3"] }
  ],
  "acceptanceCriteria": ["标准1", "标准2"],
  "risks": [
    { "name": "风险名", "level": "high", "mitigation": "应对措施" }
  ],
  "dependencies": ["依赖1", "依赖2"]${isMultiCompare ? `,
  "comparison": [
    { "scheme": "方案A", "cost": "低成本", "speed": "快速", "risk": "低风险", "benefit": "中等收益", "recommended": true }
  ]` : ''}
}

注意：
- nodeIds 必须从用户提供的气泡树中提取真实的节点 ID（格式为 <ID> 标记的内容）
- 整理时去除重复、废弃的内容，合并相似的节点
- 验收标准要具体、可检验
- 风险要结合气泡树中的风险补全节点
- 不要输出 JSON 以外的任何内容${hasSourceTask ? '\n- 本次梳理基于已有任务结构发起，气泡树中带状态标签（如「待开始」「进行中 N%」）的节点为原任务节点，请重点梳理出新发散/补充的内容（候选节点、手动新增节点），并区分已有任务与新建议的任务' : ''}`

  const userPrompt = `【风暴标题】${title}
${description ? `【风暴描述】${description}\n` : ''}【气泡树（含节点 ID）】
${treeText}
${hasSourceTask ? `\n【原任务结构（本次梳理基于该任务树发起）】\n${sourceTaskTree}\n` : ''}
请将以上气泡树整理为标准结构${isMultiCompare ? '，并生成方案对比表' : ''}。`

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ]
}

/**
 * 解析 AI 返回的梳理结果 JSON
 */
export function parseSchemeResponse(content: string): BrainstormFinalScheme | null {
  const tryParse = (text: string): BrainstormFinalScheme | null => {
    try {
      const parsed = JSON.parse(text.trim())
      if (!parsed || typeof parsed !== 'object') return null
      return {
        coreGoal: String(parsed.coreGoal || ''),
        modules: Array.isArray(parsed.modules) ? parsed.modules.map((m: any) => ({
          name: String(m.name || ''),
          description: String(m.description || ''),
          nodeIds: Array.isArray(m.nodeIds) ? m.nodeIds.map(String) : []
        })) : [],
        steps: Array.isArray(parsed.steps) ? parsed.steps.map((s: any) => ({
          name: String(s.name || ''),
          description: String(s.description || ''),
          nodeIds: Array.isArray(s.nodeIds) ? s.nodeIds.map(String) : []
        })) : [],
        acceptanceCriteria: Array.isArray(parsed.acceptanceCriteria)
          ? parsed.acceptanceCriteria.map(String)
          : [],
        risks: Array.isArray(parsed.risks) ? parsed.risks.map((r: any) => ({
          name: String(r.name || ''),
          level: (['high', 'medium', 'low'].includes(r.level) ? r.level : 'medium') as 'high' | 'medium' | 'low',
          mitigation: String(r.mitigation || '')
        })) : [],
        dependencies: Array.isArray(parsed.dependencies) ? parsed.dependencies.map(String) : [],
        comparison: Array.isArray(parsed.comparison) ? parsed.comparison.map((c: any) => ({
          scheme: String(c.scheme || ''),
          cost: String(c.cost || ''),
          speed: String(c.speed || ''),
          risk: String(c.risk || ''),
          benefit: String(c.benefit || ''),
          recommended: Boolean(c.recommended)
        })) : undefined,
        generatedAt: Date.now()
      }
    } catch {
      return null
    }
  }

  // 尝试直接解析
  const direct = tryParse(content)
  if (direct) return direct

  // 尝试从 markdown 代码块中提取
  const jsonMatch = content.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/)
  if (jsonMatch) {
    const extracted = tryParse(jsonMatch[1])
    if (extracted) return extracted
  }

  return null
}
