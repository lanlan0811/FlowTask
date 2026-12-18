import type { BrainstormNode } from '@/api/brainstorm'
import { generateBrainstormId } from '@/api/brainstorm'
import type { Task } from '@/api/task'

/**
 * 任务状态 → 气泡节点 tag 标记（用于在画布上标识原任务状态）
 */
function taskStatusToTag(status: string, progress: number): string {
  if (status === 'completed') return '已完成'
  if (status === 'in_progress') return `进行中 ${progress}%`
  if (status === 'cancelled') return '已取消'
  return '待开始'
}

/**
 * 将单个任务节点转换为气泡节点（递归处理子任务）
 * @param task 当前任务
 * @param parentId 父气泡节点 ID（根任务传 null）
 * @returns 转换后的气泡节点（仅当前节点，不含子节点）
 */
function convertTaskNode(task: Task, parentId: string | null): BrainstormNode {
  const isRoot = parentId === null
  const content = task.title + (task.description ? `\n${task.description}` : '')
  return {
    id: generateBrainstormId(),
    parentId,
    content,
    status: 'active',
    tag: taskStatusToTag(task.status, task.progress),
    childrenIds: [],
    createdAt: Date.now(),
    isRoot,
    position: null
  }
}

/**
 * 递归构建气泡节点列表（扁平存储，通过 parentId 构建树）
 * @param task 当前任务
 * @param parentId 父气泡节点 ID
 * @param result 累积的结果数组
 */
function buildNodesRecursive(
  task: Task,
  parentId: string | null,
  result: BrainstormNode[]
): BrainstormNode {
  const node = convertTaskNode(task, parentId)
  result.push(node)
  // 递归处理子任务
  const children = task.children || []
  const childIds: string[] = []
  for (const child of children) {
    const childNode = buildNodesRecursive(child, node.id, result)
    childIds.push(childNode.id)
  }
  node.childrenIds = childIds
  return node
}

/**
 * 将任务树（含递归子任务）转换为头脑风暴气泡节点列表
 * - 根任务 → isRoot=true 的 active 节点
 * - 子任务 → active 节点，parentId 指向父节点
 * - 节点 content = 任务标题（含描述）
 * - 节点 tag = 任务状态标记（待开始/进行中 N%/已完成/已取消）
 *
 * @param taskTree 完整任务树（含 children 递归结构，由 fetchTaskTree 获取）
 * @returns 气泡节点列表（扁平存储）
 */
export function mapTaskTreeToBrainstormNodes(taskTree: Task): BrainstormNode[] {
  const result: BrainstormNode[] = []
  buildNodesRecursive(taskTree, null, result)
  return result
}

/**
 * 构建任务树的文本表示（用于 AI prompt 上下文注入）
 * 与 buildTreeText 类似，但明确标注这是"原任务结构"
 */
export function buildSourceTaskTreeText(taskTree: Task): string {
  const lines: string[] = []

  function traverse(task: Task, depth: number, isLast: boolean) {
    const indent = '  '.repeat(depth)
    const marker = depth === 0 ? '★' : isLast ? '└─' : '├─'
    const statusStr = ` [${taskStatusToTag(task.status, task.progress)}]`
    const priorityStr = task.priority ? ` {优先级:${task.priority}}` : ''
    const progressStr = task.progress > 0 ? ` {进度:${task.progress}%}` : ''
    lines.push(
      `${indent}${marker} ${task.title}${statusStr}${priorityStr}${progressStr}`
    )
    if (task.description) {
      lines.push(`${indent}   描述：${task.description}`)
    }
    const children = task.children || []
    children.forEach((child, idx) => {
      traverse(child, depth + 1, idx === children.length - 1)
    })
  }

  traverse(taskTree, 0, true)
  return lines.join('\n')
}
