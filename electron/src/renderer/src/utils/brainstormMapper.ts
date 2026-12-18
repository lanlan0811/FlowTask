import type { BrainstormFinalScheme } from '@/api/brainstorm'
import type { Task, AcceptanceCriterionInput } from '@/api/task'

/**
 * 任务映射结果
 * 描述从梳理方案映射到任务结构的预览结果
 */
export interface TaskMappingPreview {
  /** 主任务（根任务） */
  mainTask: {
    title: string
    description: string
    priority: string
    acceptanceCriteria: AcceptanceCriterionInput[]
  }
  /** 子任务列表（对应功能模块） */
  subTasks: Array<{
    id: string // 临时 ID，用于前端拖拽
    title: string
    description: string
    priority: string
    enabled: boolean // 是否启用（用户可取消）
    sourceModuleIndex: number // 来源模块索引
  }>
  /** 备注（风险点汇总） */
  notes: string
  /** 关联的节点 ID 列表 */
  relatedNodeIds: string[]
}

/**
 * 风险级别 → 任务优先级映射
 */
function riskLevelToPriority(level: 'high' | 'medium' | 'low'): string {
  switch (level) {
    case 'high':
      return 'high'
    case 'medium':
      return 'medium'
    case 'low':
      return 'low'
    default:
      return 'medium'
  }
}

/**
 * 将梳理方案映射为任务属性预览
 *
 * 映射规则：
 * - 核心目标 → 主任务标题 + 描述
 * - 功能模块 → 子任务
 * - 执行步骤 → 子任务描述（附加到对应模块的子任务描述中）
 * - 验收标准 → 主任务验收清单
 * - 风险点 → 主任务备注
 * - 风险级别 → 任务优先级（取最高风险级别作为主任务优先级）
 */
export function mapSchemeToTasks(scheme: BrainstormFinalScheme): TaskMappingPreview {
  // 主任务标题：使用核心目标的前 50 字符作为标题
  const mainTitle = scheme.coreGoal
    ? scheme.coreGoal.length > 50
      ? scheme.coreGoal.slice(0, 50) + '...'
      : scheme.coreGoal
    : '未命名任务'

  // 主任务描述：核心目标 + 依赖列表
  const descLines: string[] = []
  if (scheme.coreGoal) descLines.push(`【核心目标】${scheme.coreGoal}`)
  if (scheme.dependencies.length > 0) {
    descLines.push(`【外部依赖】${scheme.dependencies.join('、')}`)
  }
  if (scheme.comparison && scheme.comparison.length > 0) {
    descLines.push('【方案对比】')
    for (const c of scheme.comparison) {
      descLines.push(
        `- ${c.scheme}：成本=${c.cost}，速度=${c.speed}，风险=${c.risk}，收益=${c.benefit}${c.recommended ? '（推荐）' : ''}`
      )
    }
  }
  const mainDescription = descLines.join('\n')

  // 子任务：功能模块
  const subTasks = scheme.modules.map((m, idx) => {
    // 将执行步骤中关联的节点与该模块关联的节点匹配，附加到子任务描述
    const moduleNodeIds = new Set(m.nodeIds)
    const relatedSteps = scheme.steps.filter(
      (s) => s.nodeIds.some((nid) => moduleNodeIds.has(nid)) || s.name.includes(m.name)
    )
    const subDescLines: string[] = []
    if (m.description) subDescLines.push(m.description)
    if (relatedSteps.length > 0) {
      subDescLines.push('【执行步骤】')
      for (const s of relatedSteps) {
        subDescLines.push(`- ${s.name}：${s.description}`)
      }
    }
    return {
      id: `sub-${idx}-${Date.now().toString(36)}`,
      title: m.name,
      description: subDescLines.join('\n'),
      priority: 'medium',
      enabled: true,
      sourceModuleIndex: idx
    }
  })

  // 验收标准
  const acceptanceCriteria: AcceptanceCriterionInput[] = scheme.acceptanceCriteria.map(
    (content) => ({ content, status: 'pending' as const })
  )

  // 风险点汇总为备注
  const notesLines: string[] = []
  if (scheme.risks.length > 0) {
    notesLines.push('【风险与应对】')
    for (const r of scheme.risks) {
      notesLines.push(`- [${r.level}] ${r.name}：${r.mitigation}`)
    }
  }
  const notes = notesLines.join('\n')

  // 主任务优先级：取最高风险级别
  const maxRisk = scheme.risks.reduce<'high' | 'medium' | 'low' | null>((max, r) => {
    if (!max) return r.level
    if (r.level === 'high') return 'high'
    if (r.level === 'medium' && max !== 'high') return 'medium'
    return max
  }, null)
  const mainPriority = maxRisk ? riskLevelToPriority(maxRisk) : 'medium'

  // 收集所有关联节点 ID
  const relatedNodeIds = new Set<string>()
  for (const m of scheme.modules) for (const nid of m.nodeIds) relatedNodeIds.add(nid)
  for (const s of scheme.steps) for (const nid of s.nodeIds) relatedNodeIds.add(nid)

  return {
    mainTask: {
      title: mainTitle,
      description: mainDescription,
      priority: mainPriority,
      acceptanceCriteria
    },
    subTasks,
    notes,
    relatedNodeIds: Array.from(relatedNodeIds)
  }
}

/**
 * 构建创建任务的参数（用于实际调用 API 创建任务）
 */
export function buildCreateTaskParams(
  preview: TaskMappingPreview,
  parentId?: string
): Array<Partial<Task> & { acceptanceCriteria?: AcceptanceCriterionInput[] }> {
  const result: Array<Partial<Task> & { acceptanceCriteria?: AcceptanceCriterionInput[] }> = []

  // 主任务
  const mainTask: Partial<Task> & { acceptanceCriteria?: AcceptanceCriterionInput[] } = {
    title: preview.mainTask.title,
    description: preview.mainTask.description + (preview.notes ? `\n\n${preview.notes}` : ''),
    priority: preview.mainTask.priority,
    parentId: parentId || undefined,
    acceptanceCriteria: preview.mainTask.acceptanceCriteria
  }
  result.push(mainTask)

  // 子任务（仅启用的）
  const enabledSubTasks = preview.subTasks.filter((s) => s.enabled)
  for (const sub of enabledSubTasks) {
    result.push({
      title: sub.title,
      description: sub.description,
      priority: sub.priority
      // parentId 将在主任务创建后动态设置
    })
  }

  return result
}
