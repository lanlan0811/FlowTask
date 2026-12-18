/**
 * AI 上下文数据裁剪与封装（A2.2）
 *
 * 将任务树、头脑风暴节点树等内部数据结构裁剪为适合 LLM 上下文的简洁文本。
 *
 * 裁剪策略：
 * 1. 节点过滤：默认仅保留 active/manual/candidate 状态（标注候选状态），过滤 discarded
 * 2. 字段隐藏：position/viewport/collapsed/createdAt 等内部字段不输出
 * 3. 深度限制：默认 maxDepth=5，超出用 "..." 标记
 * 4. 字数限制：默认 maxLength=4000 字符，超出截断并提示
 * 5. ID 简化：节点 ID 仅保留前 8 字符作为短前缀，便于 AI 引用
 */

import type { Brainstorm, BrainstormNode } from '@/api/brainstorm'
import type { Task } from '@/api/task'

/** 格式化选项 */
export interface FormatOptions {
  /** 最大嵌套深度（根节点深度=0）。默认 5 */
  maxDepth?: number
  /** 最大输出字符数。默认 4000 */
  maxLength?: number
  /** 是否包含候选节点。默认 true */
  includeCandidate?: boolean
  /** 是否包含已废弃节点。默认 false */
  includeDiscarded?: boolean
}

const DEFAULT_OPTIONS: Required<FormatOptions> = {
  maxDepth: 5,
  maxLength: 4000,
  includeCandidate: true,
  includeDiscarded: false
}

/** 状态标记映射 */
const NODE_STATUS_LABEL: Record<string, string> = {
  active: '',
  manual: '[手动]',
  candidate: '[候选]',
  discarded: '[废弃]'
}

/** 任务状态映射 */
const TASK_STATUS_LABEL: Record<string, string> = {
  pending: '待开始',
  in_progress: '进行中',
  completed: '已完成',
  cancelled: '已取消'
}

/** 优先级映射 */
const PRIORITY_LABEL: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急'
}

/** 截取 ID 前 8 字符作为短前缀 */
function shortId(id: string | null | undefined): string {
  if (!id) return ''
  return id.length > 8 ? id.substring(0, 8) : id
}

/** 安全截断字符串到指定长度，并附加截断提示 */
function truncateWithHint(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  const truncated = text.substring(0, maxLength)
  // 找到最后一个完整行，避免截断半行
  const lastNewline = truncated.lastIndexOf('\n')
  const safeEnd = lastNewline > maxLength * 0.8 ? lastNewline : maxLength
  return truncated.substring(0, safeEnd) + `\n\n... [内容过长，已截断 ${text.length - safeEnd} 字符]`
}

/**
 * 格式化单个节点及其子树为层级文本
 */
function formatNodeTree(
  nodes: BrainstormNode[],
  parentNodeId: string | null,
  depth: number,
  options: Required<FormatOptions>,
  truncatedFlag: { truncated: boolean }
): string {
  if (depth > options.maxDepth) {
    truncatedFlag.truncated = true
    return `${'  '.repeat(depth)}... [超出最大深度 ${options.maxDepth}，已折叠]\n`
  }

  // 找直接子节点（按 createdAt 排序保持稳定）
  const children = nodes
    .filter(n => n.parentId === parentNodeId)
    .sort((a, b) => a.createdAt - b.createdAt)

  if (children.length === 0) return ''

  let result = ''
  for (const node of children) {
    // 过滤状态
    if (node.status === 'discarded' && !options.includeDiscarded) continue
    if (node.status === 'candidate' && !options.includeCandidate) continue

    const indent = '  '.repeat(depth)
    const statusLabel = NODE_STATUS_LABEL[node.status] || ''
    const content = node.content.replace(/\n/g, `${'  '.repeat(depth + 1)}  `)
    const nodeLine = `${indent}- ${content}${statusLabel ? ` ${statusLabel}` : ''}\n`
    result += nodeLine

    // 递归格式化子节点
    result += formatNodeTree(nodes, node.id, depth + 1, options, truncatedFlag)
  }

  return result
}

/**
 * 格式化头脑风暴详情为 AI 上下文文本
 *
 * @param brainstorm 头脑风暴实体
 * @param options 格式化选项
 * @returns 适合 LLM 上下文的简洁文本
 */
export function formatBrainstormForAI(
  brainstorm: Brainstorm,
  options: FormatOptions = {}
): string {
  const opts = { ...DEFAULT_OPTIONS, ...options }

  // 解析节点树
  let nodes: BrainstormNode[] = []
  try {
    nodes = JSON.parse(brainstorm.nodeTree || '[]')
  } catch {
    nodes = []
  }

  // 找根节点
  const root = nodes.find(n => n.isRoot) || nodes.find(n => !n.parentId)
  const truncatedFlag = { truncated: false }

  let content = `## 头脑风暴详情

**标题**: ${brainstorm.title}
**ID**: ${shortId(brainstorm.id)}
**模式**: ${brainstorm.mode}
**来源**: ${brainstorm.source || '未知'}
${brainstorm.description ? `**描述**: ${brainstorm.description}` : ''}
${brainstorm.taskId ? `**关联任务 ID**: ${shortId(brainstorm.taskId)}` : ''}
**节点总数**: ${nodes.length}
`

  // 节点树
  if (root) {
    const rootStatusLabel = NODE_STATUS_LABEL[root.status] || ''
    content += `\n### 节点树（根：${root.content}${rootStatusLabel ? ` ${rootStatusLabel}` : ''}）\n`
    content += formatNodeTree(nodes, root.id, 1, opts, truncatedFlag)
  } else if (nodes.length > 0) {
    content += '\n### 节点树（无明确根节点）\n'
    content += formatNodeTree(nodes, null, 0, opts, truncatedFlag)
  } else {
    content += '\n### 节点树（空）\n'
  }

  if (truncatedFlag.truncated) {
    content += '\n> ⚠️ 部分深层节点已折叠，可指定更深的 maxDepth 重新查询\n'
  }

  // 解析最终方案
  if (brainstorm.finalScheme) {
    try {
      const scheme = JSON.parse(brainstorm.finalScheme)
      content += '\n### 最终方案\n'
      if (scheme.coreGoal) content += `**核心目标**: ${scheme.coreGoal}\n`
      if (Array.isArray(scheme.modules) && scheme.modules.length > 0) {
        content += '**功能模块**:\n'
        for (const m of scheme.modules) {
          content += `  - ${m.name}: ${m.description || ''}\n`
        }
      }
      if (Array.isArray(scheme.steps) && scheme.steps.length > 0) {
        content += '**执行步骤**:\n'
        for (const s of scheme.steps) {
          content += `  - ${s.name}: ${s.description || ''}\n`
        }
      }
      if (Array.isArray(scheme.acceptanceCriteria) && scheme.acceptanceCriteria.length > 0) {
        content += '**验收标准**:\n'
        scheme.acceptanceCriteria.forEach((c: string, i: number) => {
          content += `  ${i + 1}. ${c}\n`
        })
      }
      if (Array.isArray(scheme.risks) && scheme.risks.length > 0) {
        content += '**风险**:\n'
        for (const r of scheme.risks) {
          content += `  - [${r.level}] ${r.name}: ${r.mitigation || ''}\n`
        }
      }
    } catch {
      // 解析失败忽略
    }
  }

  return truncateWithHint(content, opts.maxLength)
}

/**
 * 格式化头脑风暴列表为 AI 上下文文本（精简版，不含节点树）
 *
 * @param brainstorms 头脑风暴列表
 * @param options 格式化选项
 * @returns 适合 LLM 上下文的简洁文本
 */
export function formatBrainstormListForAI(
  brainstorms: Brainstorm[],
  options: FormatOptions = {}
): string {
  const opts = { ...DEFAULT_OPTIONS, ...options }

  if (brainstorms.length === 0) {
    return '未找到相关头脑风暴'
  }

  let content = `## 头脑风暴列表（共 ${brainstorms.length} 个）\n\n`
  brainstorms.forEach((b, i) => {
    // 解析节点数
    let nodeCount = 0
    try {
      nodeCount = JSON.parse(b.nodeTree || '[]').length
    } catch {
      nodeCount = 0
    }
    content += `${i + 1}. **${b.title}** (ID: ${shortId(b.id)})\n`
    content += `   - 模式: ${b.mode} | 节点数: ${nodeCount} | 来源: ${b.source || '未知'}\n`
    if (b.description) {
      const desc = b.description.length > 80 ? b.description.substring(0, 80) + '...' : b.description
      content += `   - 描述: ${desc}\n`
    }
    if (b.taskId) {
      content += `   - 关联任务 ID: ${shortId(b.taskId)}\n`
    }
    if (b.finalScheme) {
      content += `   - ✅ 已生成最终方案\n`
    }
    content += '\n'
  })

  content += '> 提示：可使用 query_brainstorm_detail 工具获取某个头脑风暴的完整节点树\n'

  return truncateWithHint(content, opts.maxLength)
}

/**
 * 格式化任务树为 AI 上下文文本
 *
 * @param task 任务（含 children 树结构）
 * @param options 格式化选项
 * @returns 适合 LLM 上下文的简洁文本
 */
export function formatTaskTreeForAI(
  task: Task,
  options: FormatOptions = {}
): string {
  const opts = { ...DEFAULT_OPTIONS, ...options }

  let content = `## 任务详情

**标题**: ${task.title}
**ID**: ${shortId(task.id)}
**状态**: ${TASK_STATUS_LABEL[task.status] || task.status}
**优先级**: ${PRIORITY_LABEL[task.priority] || task.priority}
**进度**: ${task.progress || 0}%
${task.description ? `**描述**: ${task.description}` : ''}
${task.startTime ? `**开始时间**: ${new Date(task.startTime).toLocaleDateString()}` : ''}
${task.endTime ? `**截止时间**: ${new Date(task.endTime).toLocaleDateString()}` : ''}
${task.parentId ? `**父任务 ID**: ${shortId(task.parentId)}` : ''}
`

  // 验收标准
  if (Array.isArray(task.acceptanceCriteriaList) && task.acceptanceCriteriaList.length > 0) {
    content += '\n### 验收标准\n'
    task.acceptanceCriteriaList.forEach((c, i) => {
      const statusLabel = c.status === 'passed' ? '✅' : c.status === 'rejected' ? '❌' : '⏳'
      content += `${i + 1}. ${statusLabel} ${c.content}\n`
    })
  }

  // 子任务树
  if (task.children && task.children.length > 0) {
    content += '\n### 子任务树\n'
    const truncatedFlag = { truncated: false }
    content += formatTaskChildren(task.children, 1, opts, truncatedFlag)
    if (truncatedFlag.truncated) {
      content += '\n> ⚠️ 部分深层任务已折叠\n'
    }
  }

  return truncateWithHint(content, opts.maxLength)
}

/** 递归格式化任务子树 */
function formatTaskChildren(
  children: Task[],
  depth: number,
  options: Required<FormatOptions>,
  truncatedFlag: { truncated: boolean }
): string {
  if (depth > options.maxDepth) {
    truncatedFlag.truncated = true
    return `${'  '.repeat(depth)}... [超出最大深度 ${options.maxDepth}，已折叠]\n`
  }

  let result = ''
  for (const child of children) {
    const indent = '  '.repeat(depth)
    const statusLabel = TASK_STATUS_LABEL[child.status] || child.status
    const priLabel = PRIORITY_LABEL[child.priority] || child.priority
    result += `${indent}- ${child.title} [${statusLabel}|${priLabel}|${child.progress || 0}%]\n`
    if (child.description) {
      const desc = child.description.length > 60
        ? child.description.substring(0, 60) + '...'
        : child.description
      result += `${indent}  描述: ${desc}\n`
    }
    if (child.children && child.children.length > 0) {
      result += formatTaskChildren(child.children, depth + 1, options, truncatedFlag)
    }
  }
  return result
}

/**
 * 从格式化文本中提取节点 ID 短前缀对应的完整 ID
 * 用于 AI 引用节点后查找实际节点
 */
export function resolveShortId(nodes: BrainstormNode[], shortPrefix: string): BrainstormNode | null {
  if (!shortPrefix) return null
  const matched = nodes.find(n => n.id.startsWith(shortPrefix))
  return matched || null
}