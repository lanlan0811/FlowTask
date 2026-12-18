import type { Brainstorm, BrainstormMode, BrainstormNode, BrainstormNodeStatus } from '@/api/brainstorm'

/** 候选节点候选项 */
export interface CandidateItem {
  content: string
  tag?: string
  pros?: string
  cons?: string
  level?: 'high' | 'medium' | 'low'
}

/** 候选节点生成结果 */
export interface CandidateResult {
  candidates: CandidateItem[]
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
  return path.map((p, i) => `${'  '.repeat(i)}${i === 0 ? '根' : `L${i}`}: ${p}`).join('\n')
}

/**
 * 序列化完整思维树（用于 AI 拓展的完整上下文）
 *
 * 包含所有节点（含 candidate/discarded），并提供每个节点的
 * id、标题(content)、描述(tag)、状态、父子关系等完整元信息，
 * 为 AI 提供更全面的上下文理解。
 *
 * 节点数 ≥ 100 时由调用方传入 summarize=true 启用摘要模式（见性能优化任务），
 * 本函数据此切换为仅保留标题、关键状态汇总的精简输出，避免 Prompt 超限。
 *
 * @param nodes 完整思维树节点数组
 * @param options.summarize 是否启用摘要模式（节点数≥100时启用）
 * @returns 序列化后的文本，结构清晰可读，符合大模型 Prompt 规范
 */
export function serializeFullTree(
  nodes: BrainstormNode[],
  options?: { summarize?: boolean }
): string {
  if (nodes.length === 0) return '(空树)'

  const summarize = options?.summarize ?? false

  // 构建父子映射：parentId（null 用 '__root__'）-> 子节点列表
  const childrenMap = new Map<string, BrainstormNode[]>()
  for (const n of nodes) {
    const pid = n.parentId || '__root__'
    if (!childrenMap.has(pid)) childrenMap.set(pid, [])
    childrenMap.get(pid)!.push(n)
  }

  // 节点状态映射为可读标签
  const statusLabel = (status: BrainstormNodeStatus): string => {
    switch (status) {
      case 'active': return '已保留'
      case 'manual': return '手动新增'
      case 'candidate': return '候选'
      case 'discarded': return '已废弃'
      default: return status
    }
  }

  // 节点状态标记符号
  const statusMarker = (node: BrainstormNode): string => {
    if (node.isRoot) return '★'
    switch (node.status) {
      case 'manual': return '✎'
      case 'candidate': return '○'
      case 'discarded': return '✗'
      default: return '●'
    }
  }

  // 摘要模式：仅统计节点数量、状态分布，列出主要层级标题与关键描述，避免 Prompt 超限
  // 节点数 ≥ 100 时由 buildBrainstormMessages 自动启用本模式
  // 输出估算：最多约 65 行 × 80 字符 ≈ 5200 字符（约 2600 tokens），远低于大模型上下文限制
  if (summarize) {
    const statusCount = { active: 0, manual: 0, candidate: 0, discarded: 0 }
    for (const n of nodes) {
      if (!n.isRoot) statusCount[n.status]++
    }
    const lines: string[] = []
    lines.push(`【完整思维树摘要（共 ${nodes.length} 个节点）】`)
    lines.push(`状态分布：已保留 ${statusCount.active} / 手动新增 ${statusCount.manual} / 候选 ${statusCount.candidate} / 已废弃 ${statusCount.discarded}`)

    // 摘要模式下仅展示前 3 层结构（根 + 子 + 孙），每层限制节点数
    // 根级子节点最多 10 个，每个子节点下的孙节点最多 5 个
    const root = nodes.find((n) => n.isRoot) || null
    if (root) {
      const rootMeta = root.tag ? ` [标签=${root.tag}]` : ''
      lines.push(`★ ${root.content}（根节点）${rootMeta}`)
      const rootChildren = childrenMap.get(root.id) || []
      for (let i = 0; i < Math.min(rootChildren.length, 10); i++) {
        const c = rootChildren[i]
        // 关键描述：标题 + 标签（若有）+ 状态
        const cMeta = c.tag ? ` 标签=${c.tag}` : ''
        lines.push(`  ${statusMarker(c)} ${c.content}${cMeta} [${statusLabel(c.status)}]`)
        const grandchildren = childrenMap.get(c.id) || []
        for (let j = 0; j < Math.min(grandchildren.length, 5); j++) {
          const gc = grandchildren[j]
          const gcMeta = gc.tag ? ` 标签=${gc.tag}` : ''
          lines.push(`    ${statusMarker(gc)} ${gc.content}${gcMeta} [${statusLabel(gc.status)}]`)
        }
        if (grandchildren.length > 5) {
          lines.push(`    ... 及其他 ${grandchildren.length - 5} 个子节点`)
        }
      }
      if (rootChildren.length > 10) {
        lines.push(`  ... 及其他 ${rootChildren.length - 10} 个根级子节点`)
      }
    }
    return lines.join('\n')
  }

  // 完整模式：递归输出每个节点的完整元信息
  const lines: string[] = []
  lines.push(`【完整思维树（共 ${nodes.length} 个节点）】`)

  function traverse(node: BrainstormNode | null, depth: number) {
    const indent = '  '.repeat(depth)
    if (node) {
      const meta: string[] = [`id=${node.id}`, `状态=${statusLabel(node.status)}`]
      if (node.tag) meta.push(`标签=${node.tag}`)
      meta.push(node.parentId ? `父节点=${node.parentId}` : '父节点=根')
      lines.push(`${indent}${statusMarker(node)} ${node.content} [${meta.join(' | ')}]`)
    } else {
      lines.push(`${indent}(根)`)
    }
    const children = childrenMap.get(node?.id || '__root__') || []
    for (const child of children) {
      traverse(child, depth + 1)
    }
  }

  const root = nodes.find((n) => n.isRoot) || null
  traverse(root, 0)
  return lines.join('\n')
}

/**
 * 构建相关历史方案摘要文本（梳理时自动匹配注入上下文）
 * 仅取每个方案的标题、描述和已保留节点的前 2 层结构，避免上下文过长
 */
function buildRelatedHistoryText(history: Brainstorm[]): string {
  if (history.length === 0) return '(无)'
  const lines: string[] = []
  for (const b of history) {
    lines.push(`◆ 方案「${b.title}」`)
    if (b.description) lines.push(`  描述：${b.description}`)
    // 解析节点树，仅展示前 2 层
    try {
      const nodes: BrainstormNode[] = JSON.parse(b.nodeTree || '[]')
      const activeNodes = nodes.filter(
        (n) => n.status === 'active' || n.status === 'manual' || n.isRoot
      )
      const childrenMap = new Map<string, BrainstormNode[]>()
      for (const n of activeNodes) {
        const pid = n.parentId || '__root__'
        if (!childrenMap.has(pid)) childrenMap.set(pid, [])
        childrenMap.get(pid)!.push(n)
      }
      const root = activeNodes.find((n) => n.isRoot)
      if (root) {
        lines.push(`  根：${root.content}`)
        const children = childrenMap.get(root.id) || []
        for (const c of children.slice(0, 5)) {
          lines.push(`    - ${c.content}`)
        }
      }
    } catch {
      // 节点树解析失败忽略
    }
  }
  return lines.join('\n')
}

/**
 * 根据风暴模式构建系统提示词
 */
function buildModePrompt(mode: BrainstormMode): string {
  switch (mode) {
    case 'expand_refine':
      return `你正在「拓展细化」模式下工作。
任务：对用户选中的节点向下拆解，生成 3-5 个递进的子层级候选气泡。
要求：
1. 每个候选必须是该节点的子方向，具有明确的递进关系
2. 候选内容要具体、可执行，避免空泛表述
3. 围绕父节点内容从不同维度展开（如：时间顺序、功能模块、技术分层等）
4. 不要重复已有子节点的内容`
    case 'multi_compare':
      return `你正在「多方案对比」模式下工作。
任务：在同一父节点下平级生成 3-5 个并列的方案分支候选气泡。
要求：
1. 每个候选必须是独立的、可对比的方案，不是递进关系
2. 为每个方案标注优势(pros)和劣势(cons)
3. 方案之间要有明显差异化（成本/速度/风险/收益维度）
4. tag 字段填写方案简称（如"方案A"、"方案B"）`
    case 'risk_complete':
      return `你正在「风险补全」模式下工作。
任务：针对用户选中的节点，补充遗漏点、风险和前置条件。
要求：
1. 生成 3-5 个警示性候选气泡，挂在对应节点旁
2. 每个候选必须标注严重程度 level（high/medium/low）
3. 内容聚焦：潜在风险、遗漏的依赖、前置条件、边界情况
4. tag 字段填写风险类型（如"依赖风险"、"资源风险"）`
    default:
      return ''
  }
}

/**
 * 构建完整的 AI 请求消息
 * @param params.relatedHistory 相关历史方案列表（梳理时自动匹配），注入上下文供 AI 参考
 * @param params.sourceTaskTree 原任务树文本（基于任务创建风暴时注入，提示 AI 在已有任务结构基础上完善）
 * @param params.userHint 用户在「添加子节点」浮层中输入的拓展方向提示（点击 AI 拓展时传入）
 */
export function buildBrainstormMessages(params: {
  mode: BrainstormMode
  targetNode: BrainstormNode
  allNodes: BrainstormNode[]
  title: string
  description?: string
  relatedHistory?: Brainstorm[]
  sourceTaskTree?: string
  userHint?: string
}): Array<{ role: string; content: string }> {
  const { mode, targetNode, allNodes, title, description, relatedHistory, sourceTaskTree, userHint } = params
  const hasUserHint = userHint && userHint.trim().length > 0

  const modePrompt = buildModePrompt(mode)
  const pathText = buildPathText(allNodes, targetNode.id)
  // 节点数 ≥ 100 时启用摘要模式，避免 Prompt 超出大模型上下文限制
  const summarize = allNodes.length >= 100
  const treeText = serializeFullTree(allNodes, { summarize })
  const hasRelatedHistory = relatedHistory && relatedHistory.length > 0
  const relatedHistoryText = hasRelatedHistory ? buildRelatedHistoryText(relatedHistory!) : ''
  const hasSourceTask = sourceTaskTree && sourceTaskTree.trim().length > 0

  const systemPrompt = `你是 FlowTask 头脑风暴助手，帮助用户发散和收敛想法。

${modePrompt}

输出格式要求：
必须返回纯 JSON（不要用 markdown 代码块包裹），格式如下：
{
  "candidates": [
    {
      "content": "候选节点内容（必填）",
      "tag": "标签（可选）",
      "pros": "优势（多方案对比模式必填）",
      "cons": "劣势（多方案对比模式必填）",
      "level": "high|medium|low（风险补全模式必填）"
    }
  ]
}

注意：
- 生成 3-5 个候选
- content 必须是中文，简洁明了
- 不要输出 JSON 以外的任何内容
- 系统会提供完整思维树上下文（含所有节点的标题、状态、父子关系，包括候选和已废弃节点），请综合理解整棵树的结构，生成的候选节点应与整树现有内容互补，避免与任何已存在节点（含已废弃）显著重复${hasRelatedHistory ? '\n- 系统会提供相关历史方案作为参考，请避免与历史方案重复，可在其基础上做差异化展开' : ''}${hasSourceTask ? '\n- 本次风暴基于已有任务结构发起，画布上的气泡树已包含原任务节点（带状态标签如「待开始」「进行中 N%」），请在已有任务节点基础上完善、补充或发散，避免与已有任务内容重复' : ''}`

  const userPrompt = `【风暴标题】${title}
${description ? `【风暴描述】${description}\n` : ''}【选中节点】${targetNode.content}

【根到当前节点的路径】
${pathText}

【完整思维树内容（含所有节点状态、父子关系）】
${treeText}
${hasSourceTask ? `\n【原任务结构（本次风暴基于该任务树发起）】\n${sourceTaskTree}\n` : ''}${hasRelatedHistory ? `\n【相关历史方案参考（自动匹配）】\n${relatedHistoryText}\n` : ''}${hasUserHint ? `\n【用户拓展方向提示】\n用户希望围绕以下方向进行拓展，请以此为切入点生成候选，但仍需结合上下文避免重复：\n${userHint!.trim()}\n` : ''}
请基于以上上下文，为节点「${targetNode.content}」生成候选气泡。`

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ]
}

/**
 * 解析 AI 返回的候选节点 JSON
 */
export function parseCandidateResponse(content: string): CandidateResult {
  // 尝试直接解析
  try {
    const parsed = JSON.parse(content.trim())
    if (parsed && Array.isArray(parsed.candidates)) {
      return { candidates: parsed.candidates.map((c: any) => ({
        content: String(c.content || '').trim(),
        tag: c.tag ? String(c.tag) : undefined,
        pros: c.pros ? String(c.pros) : undefined,
        cons: c.cons ? String(c.cons) : undefined,
        level: c.level ? String(c.level) as 'high' | 'medium' | 'low' : undefined
      })).filter((c: CandidateItem) => c.content) }
    }
  } catch {
    // 尝试从 markdown 代码块中提取
    const jsonMatch = content.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/)
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[1].trim())
        if (parsed && Array.isArray(parsed.candidates)) {
          return { candidates: parsed.candidates.map((c: any) => ({
            content: String(c.content || '').trim(),
            tag: c.tag ? String(c.tag) : undefined,
            pros: c.pros ? String(c.pros) : undefined,
            cons: c.cons ? String(c.cons) : undefined,
            level: c.level ? String(c.level) as 'high' | 'medium' | 'low' : undefined
          })).filter((c: CandidateItem) => c.content) }
        }
      } catch {
        // 继续尝试其他方式
      }
    }
  }
  return { candidates: [] }
}
