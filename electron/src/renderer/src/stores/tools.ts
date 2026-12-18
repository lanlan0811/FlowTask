/**
 * FlowTask AI 工具注册表
 * 工具调用架构：LLM 决策 → 结构化输出 → 外部执行 → 结果回传 → 生成答案
 */
import { useTaskStore } from './task'
import { createAILog } from '@/api/ai-log'
import {
  queryBrainstormDetail,
  queryBrainstormsByTask,
  queryAllBrainstorms,
  queryTaskTreeForAI
} from '@/utils/aiContextQuery'
import {
  formatBrainstormForAI,
  formatBrainstormListForAI,
  formatTaskTreeForAI
} from '@/utils/aiContextFormatter'
import {
  addBrainstormNode,
  updateBrainstormNodeContent,
  updateBrainstormNodeStatus,
  removeBrainstormNode
} from '@/utils/brainstormNodeOps'
import {
  brainstormApi,
  parseNodeTree,
  generateBrainstormId,
  type BrainstormNode
} from '@/api/brainstorm'

// ============ 类型定义 ============

export interface ToolSchema {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: {
      type: 'object'
      properties: Record<string, ToolParamProperty>
      required: string[]
    }
  }
}

export interface ToolParamProperty {
  type: string
  description: string
  items?: ToolParamItems
  enum?: string[]
  properties?: Record<string, ToolParamProperty>
  required?: string[]
}

/** 工具参数的 items 子类型（嵌套数组场景） */
export interface ToolParamItems {
  type: string
  description?: string
  items?: ToolParamItems
  enum?: string[]
  properties?: Record<string, ToolParamProperty>
  required?: string[]
}

export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface ToolResult {
  tool_call_id: string
  role: 'tool'
  content: string
}

/** 工具执行结果 */
export interface ToolExecuteResult {
  success: boolean
  content: string
  data?: unknown
}

type ToolExecuteFn = (args: Record<string, unknown>) => Promise<ToolExecuteResult>

export interface ToolDefinition {
  schema: ToolSchema
  execute: ToolExecuteFn
  /**
   * 是否需要用户二次确认（A6.1）
   *
   * 标记为 true 的"写操作"工具在执行前会被拦截，先口头复述内容给用户，
   * 用户点击"确认执行"后才真正调用 execute。用于降低语音识别误操作率。
   *
   * 注意：create_task 已有专属的 PendingCreateTask 复杂确认卡片（可编辑子任务树），
   * 因此 create_task 本身不通过此机制处理，但仍标记为 true 以便统一查询。
   */
  requireConfirmation?: boolean
}

/**
 * 所有需要二次确认的工具名称集合（A6.1）
 *
 * 用于：
 * 1. ai.ts 在 _streamWithTools 中识别需要拦截的工具调用
 * 2. UI 层判断是否显示通用确认卡片
 */
export const REQUIRE_CONFIRMATION_TOOLS: ReadonlySet<string> = new Set([
  'create_task',
  'update_task_progress',
  'create_brainstorm_node',
  'update_brainstorm_node',
  'delete_brainstorm_node',
  'batch_create_brainstorm_nodes'
])

/**
 * 判断工具是否需要二次确认（A6.1）
 */
export function isToolRequireConfirmation(toolName: string): boolean {
  return REQUIRE_CONFIRMATION_TOOLS.has(toolName)
}

// ============ 工具执行函数 ============

/** 工具1: 创建任务 */
async function executeCreateTask(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const title = String(args.title || '').trim()
  const description = String(args.description || '').trim()
  const priority = String(args.priority || 'medium')
  const subtaskArrays = Array.isArray(args.subtasks) ? args.subtasks : []
  const acceptanceCriteriaRaw = Array.isArray(args.acceptanceCriteria) ? args.acceptanceCriteria : []

  if (!title) {
    return { success: false, content: '创建任务失败：任务标题不能为空' }
  }
  if (title.length > 200) {
    return { success: false, content: '创建任务失败：任务标题不能超过200个字符' }
  }

  // 解析验收标准输入
  const acceptanceCriteria = acceptanceCriteriaRaw
    .map((item: unknown) => {
      if (typeof item !== 'object' || item === null) return null
      const obj = item as Record<string, unknown>
      const content = String(obj.content || '').trim()
      if (!content) return null
      return {
        content,
        status: (typeof obj.status === 'string' ? obj.status : 'pending') as 'pending' | 'passed' | 'rejected',
        notes: typeof obj.notes === 'string' ? obj.notes : null
      }
    })
    .filter((item): item is { content: string; status: 'pending' | 'passed' | 'rejected'; notes: string | null } => item !== null)

  try {
    const taskStore = useTaskStore()
    const taskData: Record<string, unknown> = {
      title,
      description,
      priority,
      status: 'pending',
      progress: 0
    }
    if (acceptanceCriteria.length > 0) {
      taskData.acceptanceCriteria = acceptanceCriteria
    }
    const created = await taskStore.addTask(taskData as Partial<import('@/api/task').Task>)

    // 解析嵌套数组格式创建子任务
    // 用 Map<parentId, Map<title, childId>> 追踪已创建的子任务，避免重复创建
    const parentChildrenMap = new Map<string, Map<string, string>>()

    for (const stArr of subtaskArrays) {
      const parts = Array.isArray(stArr) ? stArr.map(s => String(s).trim()).filter(Boolean) : []
      if (parts.length === 0) continue

      let parentId = created.id
      for (const part of parts) {
        // 检查当前父级下是否已创建同名子任务
        let childrenMap = parentChildrenMap.get(parentId)
        if (!childrenMap) {
          childrenMap = new Map()
          parentChildrenMap.set(parentId, childrenMap)
        }
        const existingId = childrenMap.get(part)
        if (existingId) {
          parentId = existingId
          continue
        }

        // 创建子任务
        const sub = await taskStore.addTask({
          title: part,
          parentId,
          status: 'pending',
          priority: 'medium',
          progress: 0
        })
        childrenMap.set(part, sub.id)
        parentId = sub.id
      }
    }

    // 构建树形输出
    function buildTreeText(parentId: string, prefix: string): string {
      const childrenMap = parentChildrenMap.get(parentId)
      if (!childrenMap || childrenMap.size === 0) return ''
      const entries = Array.from(childrenMap.entries())
      let result = ''
      for (let i = 0; i < entries.length; i++) {
        const [title, childId] = entries[i]
        const isItemLast = i === entries.length - 1
        const connector = isItemLast ? '└── ' : '├── '
        const childPrefix = prefix + (isItemLast ? '    ' : '│   ')
        result += `\n${prefix}${connector}${title}`
        result += buildTreeText(childId, childPrefix)
      }
      return result
    }

    let totalNodes = 0
    for (const childrenMap of parentChildrenMap.values()) {
      totalNodes += childrenMap.size
    }

    let treeOutput = ''
    if (parentChildrenMap.has(created.id)) {
      treeOutput = buildTreeText(created.id, '')
    }

    const summary = `✅ 任务「${title}」创建成功
优先级: ${priorityMap[priority] || priority}
${description ? `描述: ${description}` : ''}
${totalNodes > 0 ? `\n子任务结构 (${totalNodes} 个):${treeOutput}` : ''}
${acceptanceCriteria.length > 0 ? `\n验收标准 (${acceptanceCriteria.length} 条):\n${acceptanceCriteria.map((c, i) => `  ${i + 1}. ${c.content}`).join('\n')}` : ''}`

    // 记录操作日志
    try {
      await createAILog({
        operationType: 'create',
        targetType: 'task',
        targetId: created.id,
        beforeData: null,
        afterData: JSON.stringify({ title, description, priority, subtasks: subtaskArrays, acceptanceCriteria }),
        description: `AI Tool 创建任务：${title}${totalNodes > 0 ? `（含 ${totalNodes} 个嵌套子任务）` : ''}${acceptanceCriteria.length > 0 ? `（含 ${acceptanceCriteria.length} 条验收标准）` : ''}`
      })
    } catch { /* 日志失败不影响主流程 */ }

    return {
      success: true,
      content: summary.trim(),
      data: { id: created.id, title, subtasks: subtaskArrays, acceptanceCriteria }
    }
  } catch (e: unknown) {
    return { success: false, content: `创建任务失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

const priorityMap: Record<string, string> = {
  low: '低', medium: '中', high: '高', urgent: '紧急'
}

const statusMap: Record<string, string> = {
  pending: '待开始', in_progress: '进行中', completed: '已完成', cancelled: '已取消'
}

/** 工具2: 查询任务 */
async function executeQueryTasks(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const filter = String(args.filter || '').toLowerCase()
  const keyword = String(args.keyword || '')
  const limit = typeof args.limit === 'number' ? args.limit : 20

  try {
    const taskStore = useTaskStore()
    let tasks = [...taskStore.tasks]

    // 按状态筛选
    if (filter.includes('待开始') || filter === 'pending') {
      tasks = tasks.filter(t => t.status === 'pending')
    } else if (filter.includes('进行中') || filter === 'in_progress') {
      tasks = tasks.filter(t => t.status === 'in_progress')
    } else if (filter.includes('已完成') || filter === 'completed') {
      tasks = tasks.filter(t => t.status === 'completed')
    } else if (filter.includes('今日') || filter.includes('今天') || filter === 'today') {
      const today = new Date(); today.setHours(0, 0, 0, 0)
      const todayISO = today.toISOString()
      tasks = tasks.filter(t => {
        const start = t.startTime ? new Date(t.startTime).toISOString() : ''
        const end = t.endTime ? new Date(t.endTime).toISOString() : ''
        return (start && start >= todayISO) || (end && end >= todayISO) || t.status === 'in_progress'
      })
    } else if (filter.includes('高优先级') || filter.includes('紧急') || filter === 'high') {
      tasks = tasks.filter(t => t.priority === 'high' || t.priority === 'urgent')
    }

    // 关键词搜索
    if (keyword) {
      const kw = keyword.toLowerCase()
      tasks = tasks.filter(t => t.title.toLowerCase().includes(kw) || (t.description || '').toLowerCase().includes(kw))
    }

    // 限制数量
    tasks = tasks.slice(0, limit)

    if (tasks.length === 0) {
      return { success: true, content: '没有找到符合条件的任务', data: [] }
    }

    const lines = tasks.map((t, i) => {
      const status = statusMap[t.status] || t.status
      const pri = priorityMap[t.priority] || t.priority
      return `${i + 1}. **${t.title}** | 状态: ${status} | 优先级: ${pri}${t.description ? ` | ${t.description}` : ''}${t.progress ? ` | 进度: ${t.progress}%` : ''}`
    })

    return {
      success: true,
      content: `共找到 ${tasks.length} 个任务：\n${lines.join('\n')}`,
      data: tasks.map(t => ({ id: t.id, title: t.title, status: t.status, priority: t.priority }))
    }
  } catch (e: unknown) {
    return { success: false, content: `查询任务失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 工具3: 更新任务进度 */
async function executeUpdateProgress(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const taskId = String(args.taskId || '')
  const newProgress = Number(args.progress || 0)
  const reason = String(args.reason || '')

  if (!taskId) {
    return { success: false, content: '更新进度失败：缺少任务 ID' }
  }
  if (newProgress < 0 || newProgress > 100) {
    return { success: false, content: '更新进度失败：进度值必须在 0-100 之间' }
  }

  try {
    const taskStore = useTaskStore()
    const task = taskStore.tasks.find(t => t.id === taskId)
    if (!task) {
      return { success: false, content: `未找到任务 (ID: ${taskId})，请尝试使用查询工具先找到正确任务` }
    }

    const oldProgress = task.progress
    const { updateTask } = await import('@/api/task')
    const newStatus = newProgress >= 100 ? 'completed' : newProgress > 0 ? 'in_progress' : task.status
    await updateTask(taskId, { progress: newProgress, status: newStatus } as Record<string, unknown>)

    // 刷新 store
    task.progress = newProgress
    task.status = newStatus

    // 记录操作日志
    try {
      await createAILog({
        operationType: 'update',
        targetType: 'task',
        targetId: taskId,
        beforeData: JSON.stringify({ progress: oldProgress, status: task.status }),
        afterData: JSON.stringify({ progress: newProgress, status: newStatus }),
        description: `AI Tool 更新任务进度：${task.title} 从 ${oldProgress}% → ${newProgress}%${reason ? `（${reason}）` : ''}`
      })
    } catch { /* 日志失败不影响主流程 */ }

    return {
      success: true,
      content: `✅ 任务「${task.title}」进度已更新：${oldProgress}% → ${newProgress}%${reason ? `，理由：${reason}` : ''}`,
      data: { id: taskId, title: task.title, progress: newProgress, status: newStatus }
    }
  } catch (e: unknown) {
    return { success: false, content: `更新进度失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 工具4: 获取任务详情 */
async function executeGetTaskDetail(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const taskId = String(args.taskId || '')
  const taskTitle = String(args.taskTitle || '')

  try {
    const taskStore = useTaskStore()
    let task
    if (taskId) {
      task = taskStore.tasks.find(t => t.id === taskId)
    } else if (taskTitle) {
      task = taskStore.tasks.find(t => t.title.toLowerCase().includes(taskTitle.toLowerCase()))
    }

    if (!task) {
      return { success: false, content: `未找到任务 "${taskTitle || taskId}"，请检查名称是否正确` }
    }

    // 找子任务
    const children = taskStore.tasks.filter(t => t.parentId === task!.id)

    const status = statusMap[task.status] || task.status
    const pri = priorityMap[task.priority] || task.priority

    let detail = `📋 **${task.title}**
- 状态: ${status}
- 优先级: ${pri}
- 进度: ${task.progress || 0}%
${task.description ? `- 描述: ${task.description}` : ''}
${task.startTime ? `- 开始时间: ${new Date(task.startTime).toLocaleDateString()}` : ''}
${task.endTime ? `- 截止时间: ${new Date(task.endTime).toLocaleDateString()}` : ''}`

    if (children.length > 0) {
      detail += `\n- 子任务 (${children.length} 个):`
      children.forEach(c => { detail += `\n  • ${c.title} [${statusMap[c.status] || c.status}]` })
    }

    return {
      success: true,
      content: detail,
      data: { id: task.id, title: task.title, status: task.status, priority: task.priority, children: children.map(c => ({ id: c.id, title: c.title, status: c.status })) }
    }
  } catch (e: unknown) {
    return { success: false, content: `获取任务详情失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 工具5: 拆解任务（AI 建议子任务，不直接创建） */
async function executeDecomposeTask(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const taskTitle = String(args.taskTitle || '')
  const taskDescription = String(args.taskDescription || '')

  // 拆解任务本身需要 AI 参与，这里返回"需要 AI 进一步处理"的信号
  // 实际的拆解逻辑由 sendMessage 中的 tool call 循环完成
  if (!taskTitle) {
    return { success: false, content: '拆解任务失败：请提供需要拆解的任务标题' }
  }

  // 返回任务信息，后续 AI 通过 systemPrompt 中的任务列表来生成拆解建议
  return {
    success: true,
    content: `正在分析任务「${taskTitle}」...\n${taskDescription ? `描述: ${taskDescription}` : ''}\n\n请根据上述信息，将这个大任务拆解为 3-8 个可执行的子步骤，然后用 create_task 工具创建一个包含子任务的父任务。`,
    data: { taskTitle, taskDescription }
  }
}

/** 工具6: 主动澄清提问（拦截式，不实际执行，由用户回答回填） */
async function executeAskClarification(_args: Record<string, unknown>): Promise<ToolExecuteResult> {
  // 此工具不实际执行——结果由用户输入回填
  return { success: true, content: '等待用户回答澄清问题...' }
}

/** 工具7: 查询头脑风暴详情/列表（A2.3 头脑风暴查询能力对接） */
async function executeQueryBrainstorm(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const brainstormId = String(args.brainstormId || '').trim()
  const taskId = String(args.taskId || '').trim()
  const keyword = String(args.keyword || '').trim()
  const includeDiscarded = Boolean(args.includeDiscarded)
  const maxDepth = typeof args.maxDepth === 'number' ? args.maxDepth : 5

  try {
    // 优先级：brainstormId > taskId > keyword
    if (brainstormId) {
      // 查询单个头脑风暴详情
      const result = await queryBrainstormDetail(brainstormId)
      if (!result.success || !result.data) {
        return { success: false, content: `查询头脑风暴失败：${result.error || '未找到'}` }
      }
      const formatted = formatBrainstormForAI(result.data, { includeDiscarded, maxDepth })
      return {
        success: true,
        content: formatted,
        data: {
          id: result.data.id,
          title: result.data.title,
          durationMs: result.durationMs
        }
      }
    }

    if (taskId) {
      // 按任务查询关联头脑风暴列表
      const result = await queryBrainstormsByTask(taskId)
      if (!result.success) {
        return { success: false, content: `查询任务关联头脑风暴失败：${result.error}` }
      }
      if (!result.data || result.data.length === 0) {
        return { success: true, content: `任务 ${taskId} 暂无关联的头脑风暴`, data: [] }
      }
      // 若仅 1 个，直接返回详情（减少 AI 二次调用）
      if (result.data.length === 1) {
        const detail = result.data[0]
        const formatted = formatBrainstormForAI(detail, { includeDiscarded, maxDepth })
        return {
          success: true,
          content: `该任务仅关联 1 个头脑风暴，已自动返回详情：\n\n${formatted}`,
          data: { id: detail.id, title: detail.title, durationMs: result.durationMs }
        }
      }
      // 多个则返回精简列表
      const formatted = formatBrainstormListForAI(result.data)
      return {
        success: true,
        content: formatted,
        data: result.data.map(b => ({ id: b.id, title: b.title }))
      }
    }

    // 全局搜索
    const result = await queryAllBrainstorms(keyword || undefined, 20)
    if (!result.success) {
      return { success: false, content: `查询头脑风暴列表失败：${result.error}` }
    }
    if (!result.data || result.data.length === 0) {
      return { success: true, content: keyword ? `未找到包含 "${keyword}" 的头脑风暴` : '暂无头脑风暴', data: [] }
    }
    const formatted = formatBrainstormListForAI(result.data)
    return {
      success: true,
      content: formatted,
      data: result.data.map(b => ({ id: b.id, title: b.title }))
    }
  } catch (e: unknown) {
    return { success: false, content: `查询头脑风暴失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 工具8: 查询任务树（A2.3 任务树查询能力对接） */
async function executeQueryTaskTree(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const taskId = String(args.taskId || '').trim()
  const maxDepth = typeof args.maxDepth === 'number' ? args.maxDepth : 5

  if (!taskId) {
    return { success: false, content: '查询任务树失败：缺少任务 ID（taskId 参数必填）' }
  }

  try {
    const result = await queryTaskTreeForAI(taskId)
    if (!result.success || !result.data) {
      return { success: false, content: `查询任务树失败：${result.error || '未找到任务'}` }
    }
    const formatted = formatTaskTreeForAI(result.data, { maxDepth })
    return {
      success: true,
      content: formatted,
      data: {
        id: result.data.id,
        title: result.data.title,
        status: result.data.status,
        progress: result.data.progress,
        durationMs: result.durationMs
      }
    }
  } catch (e: unknown) {
    return { success: false, content: `查询任务树失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 工具9: 创建头脑风暴节点（A4.1 节点创建能力封装） */
async function executeCreateBrainstormNode(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const brainstormId = String(args.brainstormId || '').trim()
  const parentNodeId = String(args.parentNodeId || '').trim() || null
  const content = String(args.content || '').trim()
  const status = String(args.status || 'manual') as 'manual' | 'active' | 'candidate'

  if (!brainstormId) {
    return { success: false, content: '创建节点失败：缺少头脑风暴 ID（brainstormId 参数必填）' }
  }
  if (!content) {
    return { success: false, content: '创建节点失败：节点内容不能为空' }
  }

  try {
    const result = await addBrainstormNode(brainstormId, parentNodeId, content, status)
    if (!result.success) {
      return { success: false, content: `创建节点失败：${result.error}` }
    }

    // 记录操作日志
    try {
      await createAILog({
        operationType: 'create',
        targetType: 'brainstorm_node',
        targetId: result.nodeId ?? '',
        beforeData: null,
        afterData: JSON.stringify({ brainstormId, parentNodeId, content, status }),
        description: `AI Tool 创建头脑风暴节点：${content.substring(0, 50)}`
      })
    } catch { /* 日志失败不影响主流程 */ }

    return {
      success: true,
      content: `✅ 节点创建成功
- 节点 ID: ${result.nodeId}
- 内容: ${content}
- 状态: ${status}
- 父节点 ID: ${parentNodeId || '(根节点)'}
- 同步耗时: ${result.durationMs}ms`,
      data: { nodeId: result.nodeId, brainstormId, parentNodeId, durationMs: result.durationMs }
    }
  } catch (e: unknown) {
    return { success: false, content: `创建节点失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 工具10: 更新头脑风暴节点（A4.1 节点更新能力封装） */
async function executeUpdateBrainstormNode(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const brainstormId = String(args.brainstormId || '').trim()
  const nodeId = String(args.nodeId || '').trim()
  const content = String(args.content || '').trim()
  const status = String(args.status || '').trim() as '' | 'active' | 'manual' | 'candidate' | 'discarded'

  if (!brainstormId) {
    return { success: false, content: '更新节点失败：缺少头脑风暴 ID' }
  }
  if (!nodeId) {
    return { success: false, content: '更新节点失败：缺少节点 ID' }
  }
  if (!content && !status) {
    return { success: false, content: '更新节点失败：至少需要提供 content 或 status 参数' }
  }

  try {
    let lastResult: NodeOpResultLike = { success: false, durationMs: 0 }

    if (content) {
      const result = await updateBrainstormNodeContent(brainstormId, nodeId, content)
      if (!result.success) {
        return { success: false, content: `更新节点内容失败：${result.error}` }
      }
      lastResult = result
    }

    if (status) {
      const result = await updateBrainstormNodeStatus(brainstormId, nodeId, status as 'active' | 'manual' | 'candidate' | 'discarded')
      if (!result.success) {
        return { success: false, content: `更新节点状态失败：${result.error}` }
      }
      lastResult = result
    }

    return {
      success: true,
      content: `✅ 节点更新成功
- 节点 ID: ${nodeId}${content ? `\n- 新内容: ${content}` : ''}${status ? `\n- 新状态: ${status}` : ''}
- 同步耗时: ${lastResult.durationMs}ms`,
      data: { nodeId, brainstormId, durationMs: lastResult.durationMs }
    }
  } catch (e: unknown) {
    return { success: false, content: `更新节点失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 工具11: 删除头脑风暴节点（A4.1 节点删除能力封装） */
async function executeDeleteBrainstormNode(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const brainstormId = String(args.brainstormId || '').trim()
  const nodeId = String(args.nodeId || '').trim()

  if (!brainstormId) {
    return { success: false, content: '删除节点失败：缺少头脑风暴 ID' }
  }
  if (!nodeId) {
    return { success: false, content: '删除节点失败：缺少节点 ID' }
  }

  try {
    const result = await removeBrainstormNode(brainstormId, nodeId)
    if (!result.success) {
      return { success: false, content: `删除节点失败：${result.error}` }
    }

    return {
      success: true,
      content: `✅ 节点已删除
- 节点 ID: ${nodeId}
- 同步耗时: ${result.durationMs}ms`,
      data: { nodeId, brainstormId, durationMs: result.durationMs }
    }
  } catch (e: unknown) {
    return { success: false, content: `删除节点失败：${e instanceof Error ? e.message : '未知错误'}` }
  }
}

/** 批量创建节点的输入节点结构（支持递归层级） */
interface BatchNodeInput {
  content: string
  tag?: string
  status?: 'manual' | 'active' | 'candidate'
  children?: BatchNodeInput[]
}

/**
 * 工具12: 批量创建头脑风暴节点（A5.2 摘要结构化映射与批量写入）
 *
 * 一次性批量创建多个节点（支持层级结构），用于对话摘要归集、方案落地等场景。
 * 相比逐个调用 create_brainstorm_node，本工具：
 * 1. 性能更好（一次性写入整个节点树）
 * 2. 保持层级关系（children 字段递归创建子节点）
 * 3. 原子性（全部成功或全部失败）
 * 4. 去重（content 相同的节点不会重复创建）
 */
async function executeBatchCreateBrainstormNodes(args: Record<string, unknown>): Promise<ToolExecuteResult> {
  const brainstormId = String(args.brainstormId || '').trim()
  const nodes = args.nodes as BatchNodeInput[] | undefined
  const parentNodeId = String(args.parentNodeId || '').trim() || null

  if (!brainstormId) {
    return { success: false, content: '批量创建节点失败：缺少头脑风暴 ID' }
  }
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { success: false, content: '批量创建节点失败：nodes 参数必须是非空数组' }
  }

  const start = Date.now()
  try {
    // 1. 获取现有节点树
    const brainstorm = await brainstormApi.fetch(brainstormId)
    const existingNodes = parseNodeTree(brainstorm.nodeTree)

    // 2. 确定挂载的父节点
    let targetParentId = parentNodeId
    if (!targetParentId) {
      const root = existingNodes.find(n => n.isRoot) || existingNodes.find(n => !n.parentId)
      if (!root) {
        return { success: false, content: '批量创建节点失败：未找到根节点，无法挂载' }
      }
      targetParentId = root.id
    }

    // 3. 验证父节点存在
    const parent = existingNodes.find(n => n.id === targetParentId)
    if (!parent) {
      return { success: false, content: `批量创建节点失败：父节点 ${targetParentId} 不存在` }
    }
    // 顶层父节点的非空引用（供 buildNodesRecursive 闭包内安全使用）
    const rootParent: BrainstormNode = parent

    // 4. 构建去重集合（content 小写匹配）
    const existingContents = new Set(
      existingNodes.map(n => n.content.trim().toLowerCase())
    )

    // 5. 递归构建新节点
    const batchId = `batch-${Date.now().toString(36)}`
    const createdNodeIds: string[] = []
    const createdNodes: BrainstormNode[] = []

    function buildNodesRecursive(
      inputs: BatchNodeInput[],
      parentId: string
    ): void {
      for (const input of inputs) {
        const content = String(input.content || '').trim()
        if (!content) continue

        // 去重检查
        const contentKey = content.toLowerCase()
        if (existingContents.has(contentKey)) {
          // 内容已存在，跳过但继续处理子节点（挂载到已存在节点）
          const existing = existingNodes.find(
            n => n.content.trim().toLowerCase() === contentKey
          )
          if (existing && input.children && input.children.length > 0) {
            buildNodesRecursive(input.children, existing.id)
          }
          continue
        }

        // 创建新节点
        const newNode: BrainstormNode = {
          id: generateBrainstormId(),
          parentId,
          content,
          status: (input.status || 'manual') as 'manual' | 'active' | 'candidate',
          tag: input.tag,
          batchId,
          childrenIds: [],
          createdAt: Date.now(),
          position: null
        }

        createdNodes.push(newNode)
        createdNodeIds.push(newNode.id)
        existingContents.add(contentKey)

        // 更新父节点的 childrenIds
        if (!rootParent.childrenIds) rootParent.childrenIds = []
        // 注意：这里 parent 是顶层父节点，子节点的 childrenIds 需要在递归中更新
        const parentNodeObj = createdNodes.find(n => n.id === parentId) ||
          existingNodes.find(n => n.id === parentId)
        if (parentNodeObj) {
          if (!parentNodeObj.childrenIds) parentNodeObj.childrenIds = []
          parentNodeObj.childrenIds.push(newNode.id)
        }

        // 递归处理子节点
        if (input.children && input.children.length > 0) {
          buildNodesRecursive(input.children, newNode.id)
        }
      }
    }

    buildNodesRecursive(nodes, targetParentId)

    if (createdNodes.length === 0) {
      return {
        success: true,
        content: `✅ 批量创建完成（所有节点均已存在，无新增）
- 头脑风暴 ID: ${brainstormId}
- 耗时: ${Date.now() - start}ms`,
        data: { brainstormId, createdCount: 0, createdNodeIds: [] }
      }
    }

    // 6. 合并并一次性写入
    const mergedNodes = [...existingNodes, ...createdNodes]
    await brainstormApi.updateNodeTree(brainstormId, mergedNodes)

    // 7. 同步到当前画布
    try {
      const { useBrainstormStore } = await import('@/stores/brainstorm')
      const store = useBrainstormStore()
      if (store.currentId === brainstormId) {
        for (const node of createdNodes) {
          store.nodes.push(node)
        }
        store.dirty = true
      }
    } catch {
      // store 同步失败不影响持久化结果
    }

    // 8. 记录 AI 操作日志
    try {
      await createAILog({
        operationType: 'create',
        targetType: 'brainstorm_node_batch',
        targetId: brainstormId,
        beforeData: null,
        afterData: JSON.stringify({ brainstormId, batchId, createdCount: createdNodes.length, createdNodeIds }),
        description: `AI Tool 批量创建 ${createdNodes.length} 个头脑风暴节点`
      })
    } catch { /* 日志失败不影响主流程 */ }

    return {
      success: true,
      content: `✅ 批量创建节点成功
- 头脑风暴 ID: ${brainstormId}
- 新增节点数: ${createdNodes.length}
- 批次 ID: ${batchId}
- 父节点 ID: ${targetParentId}
- 耗时: ${Date.now() - start}ms
- 创建的节点 ID: ${createdNodeIds.join(', ')}`,
      data: {
        brainstormId,
        createdCount: createdNodes.length,
        createdNodeIds,
        batchId,
        durationMs: Date.now() - start
      }
    }
  } catch (e: unknown) {
    return {
      success: false,
      content: `批量创建节点失败：${e instanceof Error ? e.message : '未知错误'}`
    }
  }
}

/** 节点操作结果类型（内部使用） */
interface NodeOpResultLike {
  success: boolean
  nodeId?: string
  error?: string
  durationMs: number
}

// ============ 工具注册表 ============

/** 所有可用工具的定义 */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    schema: {
      type: 'function',
      function: {
        name: 'create_task',
        description: '创建一个新任务。当用户要求创建任务、记录待办事项、新建项目任务时调用此工具。包含子任务会一并创建。建议同时提供验收标准，便于后续验收任务完成情况。',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '任务标题，简洁明确地描述要做什么' },
            description: { type: 'string', description: '任务详细描述，提供更多上下文信息' },
            priority: { type: 'string', description: '任务优先级', enum: ['low', 'medium', 'high', 'urgent'] },
            subtasks: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: '子任务路径列表，每个内层数组是一条从第一层子任务到叶子的路径链，不要包含主任务名。多个内层数组共享相同的前缀 = 同级平行步骤。示例：[["需求分析","用户调研"],["需求分析","需求整理"],["系统设计","架构设计"],["系统设计","数据库设计"]]' },
            acceptanceCriteria: { type: 'array', description: '验收标准列表，每条为可检验的具体条件。创建任务时建议提供 2-6 条明确的验收标准。', items: { type: 'object', description: '单条验收标准', properties: { content: { type: 'string', description: '验收标准内容，必须具体、可检验' }, status: { type: 'string', enum: ['pending', 'passed', 'rejected'], description: '初始状态，默认 pending' }, notes: { type: 'string', description: '备注说明（可选）' } } } }
          },
          required: ['title']
        }
      }
    },
    execute: executeCreateTask,
    requireConfirmation: true
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'query_tasks',
        description: '查询任务列表。当用户要求查看任务、查询待办、搜索任务时调用此工具。',
        parameters: {
          type: 'object',
          properties: {
            filter: { type: 'string', description: '筛选条件：today(今日)、pending(待开始)、in_progress(进行中)、completed(已完成)、high(高优先级)' },
            keyword: { type: 'string', description: '搜索关键词，匹配任务标题和描述' },
            limit: { type: 'number', description: '返回数量上限，默认 20' }
          },
          required: ['filter']
        }
      }
    },
    execute: executeQueryTasks
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'update_task_progress',
        description: '更新指定任务的进度百分比和状态。当用户要求更新任务进度、标记完成、修改状态时调用。',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string', description: '要更新的任务 ID' },
            progress: { type: 'number', description: '新的进度值，范围 0-100。100 表示已完成' },
            reason: { type: 'string', description: '更新进度的理由或备注' }
          },
          required: ['taskId', 'progress']
        }
      }
    },
    execute: executeUpdateProgress,
    requireConfirmation: true
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'get_task_detail',
        description: '获取单个任务的详细信息，包括子任务列表。当用户需要查看某个任务的完整信息、确认任务状态时调用。',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string', description: '任务 ID（如果已知）' },
            taskTitle: { type: 'string', description: '任务标题关键词（如果不知道 ID，用标题搜索）' }
          },
          required: []
        }
      }
    },
    execute: executeGetTaskDetail
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'decompose_task',
        description: '拆解一个任务为多个子步骤。当用户要求拆解、分解、细化某个任务时调用。执行后 AI 需要再调用 create_task 将拆解结果实际创建为任务。',
        parameters: {
          type: 'object',
          properties: {
            taskTitle: { type: 'string', description: '需要拆解的任务标题' },
            taskDescription: { type: 'string', description: '任务的描述（如有）' }
          },
          required: ['taskTitle']
        }
      }
    },
    execute: executeDecomposeTask
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'ask_clarification',
        description: '当用户需求不明确、信息不足、存在歧义时，调用此工具向用户发起澄清提问。必须提供清晰的问题和可选选项，必要时允许用户自定义输入。仅在信息确实不足时调用，不要对简单明确的问题提问。',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '清晰的问题标题，一句话说明需要确认的内容' },
            options: { type: 'array', items: { type: 'string' }, description: '3-5个互斥的常见选项，覆盖大多数场景' },
            allowCustomInput: { type: 'boolean', description: '是否允许用户手动输入自定义内容' },
            reason: { type: 'string', description: '为什么需要澄清这个问题，简短说明' }
          },
          required: ['title', 'options', 'allowCustomInput', 'reason']
        }
      }
    },
    execute: executeAskClarification
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'query_brainstorm',
        description: '查询头脑风暴详情或列表。当用户询问某个头脑风暴的内容、节点树、最终方案，或想查看任务关联的风暴、搜索风暴时调用。支持三种模式：(1) 传入 brainstormId 获取单个风暴详情含节点树；(2) 传入 taskId 获取该任务关联的风暴（仅1个时自动返回详情）；(3) 传入 keyword 全局搜索风暴列表。返回的节点树已裁剪为适合上下文的格式，节点 ID 显示为前8位短前缀。',
        parameters: {
          type: 'object',
          properties: {
            brainstormId: { type: 'string', description: '头脑风暴 ID（优先级最高，传入时直接返回详情）' },
            taskId: { type: 'string', description: '任务 ID（查询该任务关联的所有头脑风暴）' },
            keyword: { type: 'string', description: '搜索关键词，匹配风暴标题和描述（仅在未传 brainstormId/taskId 时生效）' },
            includeDiscarded: { type: 'boolean', description: '是否包含已废弃节点，默认 false' },
            maxDepth: { type: 'number', description: '节点树最大深度，默认 5（超过会折叠）' }
          },
          required: []
        }
      }
    },
    execute: executeQueryBrainstorm
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'query_task_tree',
        description: '查询指定任务的完整树结构，包含所有子任务、状态、优先级、进度、验收标准。当用户询问某个任务的详情、子任务结构、任务进度、验收标准时调用。返回的任务树已裁剪为适合上下文的层级格式。建议在头脑风暴联动场景中先调用此工具了解任务结构，再决定拓展方向。',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string', description: '任务 ID（必填）' },
            maxDepth: { type: 'number', description: '子任务树最大深度，默认 5（超过会折叠）' }
          },
          required: ['taskId']
        }
      }
    },
    execute: executeQueryTaskTree
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'create_brainstorm_node',
        description: '在指定头脑风暴中创建新节点。当用户要求"新增子节点""添加节点""补充内容到节点"时调用。节点会自动同步到画布并持久化。支持指定父节点（不传则添加到根节点下）。建议先用 query_brainstorm 查询当前节点树结构，确认父节点 ID 后再创建。',
        parameters: {
          type: 'object',
          properties: {
            brainstormId: { type: 'string', description: '目标头脑风暴 ID（必填）' },
            parentNodeId: { type: 'string', description: '父节点 ID（不传则添加到根节点下）' },
            content: { type: 'string', description: '节点内容（必填，建议简洁明确，50字以内）' },
            status: { type: 'string', enum: ['manual', 'active', 'candidate'], description: '节点状态：manual=手动新增（默认）、active=已保留、candidate=候选' }
          },
          required: ['brainstormId', 'content']
        }
      }
    },
    execute: executeCreateBrainstormNode
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'update_brainstorm_node',
        description: '更新指定头脑风暴中的节点内容或状态。当用户要求"修改节点内容""标记节点为已保留/废弃""补充节点信息"时调用。至少需要提供 content 或 status 中的一个参数。',
        parameters: {
          type: 'object',
          properties: {
            brainstormId: { type: 'string', description: '目标头脑风暴 ID（必填）' },
            nodeId: { type: 'string', description: '要更新的节点 ID（必填）' },
            content: { type: 'string', description: '新的节点内容（可选）' },
            status: { type: 'string', enum: ['active', 'manual', 'candidate', 'discarded'], description: '新的节点状态（可选）：active=已保留、manual=手动新增、candidate=候选、discarded=已废弃' }
          },
          required: ['brainstormId', 'nodeId']
        }
      }
    },
    execute: executeUpdateBrainstormNode
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'delete_brainstorm_node',
        description: '删除指定头脑风暴中的节点（及其所有子孙节点）。当用户要求"删除节点""移除节点"时调用。根节点不允许删除。删除操作不可撤销，请谨慎使用。',
        parameters: {
          type: 'object',
          properties: {
            brainstormId: { type: 'string', description: '目标头脑风暴 ID（必填）' },
            nodeId: { type: 'string', description: '要删除的节点 ID（必填）' }
          },
          required: ['brainstormId', 'nodeId']
        }
      }
    },
    execute: executeDeleteBrainstormNode,
    requireConfirmation: true
  },
  {
    schema: {
      type: 'function',
      function: {
        name: 'batch_create_brainstorm_nodes',
        description: '批量创建头脑风暴节点（支持层级结构）。适用于对话摘要归集、方案落地、一次性创建多个节点等场景。相比逐个调用 create_brainstorm_node，本工具性能更好（一次性写入）、保持层级关系（children 递归创建）、原子性（全部成功或全部失败）、自动去重（content 相同不会重复创建）。当用户要求"批量添加节点""把对话内容同步到风暴""整理为节点树"时调用。',
        parameters: {
          type: 'object',
          properties: {
            brainstormId: { type: 'string', description: '目标头脑风暴 ID（必填）' },
            parentNodeId: { type: 'string', description: '挂载的父节点 ID（不传则添加到根节点下）' },
            nodes: {
              type: 'array',
              description: '要创建的节点数组（支持递归层级）。每个节点含 content（必填）、tag（可选标签）、status（可选状态）、children（可选子节点数组，递归创建）',
              items: {
                type: 'object',
                properties: {
                  content: { type: 'string', description: '节点内容（必填，简洁明确，50字以内）' },
                  tag: { type: 'string', description: '节点标签（如"观点""决策""行动"等，便于画布区分）' },
                  status: { type: 'string', enum: ['manual', 'active', 'candidate'], description: '节点状态：manual=手动新增（默认）、active=已保留、candidate=候选' },
                  children: {
                    type: 'array',
                    description: '子节点数组（递归创建，层级与父节点一致）',
                    items: { type: 'object', description: '子节点（结构同父节点）' }
                  }
                },
                required: ['content']
              }
            }
          },
          required: ['brainstormId', 'nodes']
        }
      }
    },
    execute: executeBatchCreateBrainstormNodes
  }
]

/** 工具名称 → 定义的快速查找 Map */
export const TOOL_MAP = new Map<string, ToolDefinition>(
  TOOL_DEFINITIONS.map(t => [t.schema.function.name, t])
)

/** 特殊工具名称常量（前端需要特殊拦截处理） */
export const TOOL_ASK_CLARIFICATION = 'ask_clarification'
export const TOOL_CREATE_TASK = 'create_task'

/** 获取所有工具的 JSON Schema 列表（发送给 LLM） */
export function getToolSchemas(): ToolSchema[] {
  return TOOL_DEFINITIONS.map(t => t.schema)
}