/**
 * 摘要结构化映射与批量写入（A5.2 摘要结构化映射与批量写入）
 *
 * 将 ConversationSummary 按层级映射为 BrainstormNode 树，批量写入头脑风暴系统。
 *
 * 映射规则：
 * - 摘要主题（topic）→ 根节点（isRoot=true）
 * - 关键观点（keyPoints）→ 二级节点（父=根节点）
 * - 决策点（decisions）→ 二级节点（父=根节点，tag=decision）
 * - 后续行动（actions）→ 二级节点（父=根节点，tag=action）
 * - 子节点（children）→ 递归映射为下级节点
 * - 节点层级与摘要层级一致
 *
 * 去重策略：
 * - 通过 content 字段判断重复
 * - 已存在的节点不会重复创建
 * - 通过 batchId 标识同一次批量写入，便于回滚
 */

import {
  generateBrainstormId,
  type BrainstormNode,
  type BrainstormNodeStatus
} from '@/api/brainstorm'
import type { ConversationSummary, SummaryNode, SummaryNodeType } from './brainstormSummaryPrompt'

/** 类型 → 状态映射 */
const TYPE_STATUS_MAP: Record<SummaryNodeType, BrainstormNodeStatus> = {
  topic: 'active',
  keypoint: 'candidate',
  decision: 'active',
  action: 'manual'
}

/** 类型 → 标签映射（用于节点 tag 字段，便于画布区分） */
const TYPE_TAG_MAP: Record<SummaryNodeType, string> = {
  topic: '主题',
  keypoint: '观点',
  decision: '决策',
  action: '行动'
}

/** 映射结果 */
export interface SummaryMappingResult {
  /** 映射产生的所有节点（含根节点） */
  nodes: BrainstormNode[]
  /** 根节点 ID */
  rootId: string
  /** 批次 ID（用于去重和回滚） */
  batchId: string
  /** 映射的节点总数（不含根节点） */
  count: number
}

/**
 * 递归将 SummaryNode 映射为 BrainstormNode
 *
 * @param summaryNode 摘要节点
 * @param parentId 父节点 ID
 * @param batchId 批次 ID
 * @param defaultType 默认类型（子节点继承父节点类型）
 * @returns BrainstormNode 数组（含自身和所有后代）
 */
function mapSummaryNodeToBrainstormNodes(
  summaryNode: SummaryNode,
  parentId: string,
  batchId: string,
  defaultType: SummaryNodeType = 'keypoint'
): BrainstormNode[] {
  const type = summaryNode.type || defaultType
  const nodeId = generateBrainstormId()
  const content = summaryNode.description
    ? `${summaryNode.title}\n${summaryNode.description}`
    : summaryNode.title

  const node: BrainstormNode = {
    id: nodeId,
    parentId,
    content: content.trim(),
    status: TYPE_STATUS_MAP[type],
    tag: TYPE_TAG_MAP[type],
    batchId,
    childrenIds: [],
    createdAt: Date.now(),
    position: null
  }

  const result: BrainstormNode[] = [node]

  // 递归处理子节点
  if (summaryNode.children && summaryNode.children.length > 0) {
    for (const child of summaryNode.children) {
      const childNodes = mapSummaryNodeToBrainstormNodes(child, nodeId, batchId, type)
      // 收集子节点 ID 到 childrenIds
      if (childNodes.length > 0) {
        node.childrenIds!.push(childNodes[0].id)
      }
      result.push(...childNodes)
    }
  }

  return result
}

/**
 * 将结构化摘要映射为 BrainstormNode 树
 *
 * @param summary 对话结构化摘要
 * @returns 映射结果（含根节点和所有子孙节点）
 */
export function mapSummaryToNodes(summary: ConversationSummary): SummaryMappingResult {
  const batchId = `summary-${summary.conversationId}-${Date.now().toString(36)}`
  const rootId = generateBrainstormId()
  const now = Date.now()

  // 创建根节点（主题节点）
  const rootNode: BrainstormNode = {
    id: rootId,
    parentId: null,
    content: summary.topic,
    status: 'active',
    tag: TYPE_TAG_MAP.topic,
    batchId,
    isRoot: true,
    childrenIds: [],
    createdAt: now,
    position: null
  }

  const allNodes: BrainstormNode[] = [rootNode]

  // 映射关键观点
  for (const kp of summary.keyPoints) {
    const childNodes = mapSummaryNodeToBrainstormNodes(kp, rootId, batchId, 'keypoint')
    if (childNodes.length > 0) {
      rootNode.childrenIds!.push(childNodes[0].id)
      allNodes.push(...childNodes)
    }
  }

  // 映射决策点
  for (const dec of summary.decisions) {
    const childNodes = mapSummaryNodeToBrainstormNodes(dec, rootId, batchId, 'decision')
    if (childNodes.length > 0) {
      rootNode.childrenIds!.push(childNodes[0].id)
      allNodes.push(...childNodes)
    }
  }

  // 映射后续行动
  if (summary.actions) {
    for (const act of summary.actions) {
      const childNodes = mapSummaryNodeToBrainstormNodes(act, rootId, batchId, 'action')
      if (childNodes.length > 0) {
        rootNode.childrenIds!.push(childNodes[0].id)
        allNodes.push(...childNodes)
      }
    }
  }

  return {
    nodes: allNodes,
    rootId,
    batchId,
    count: allNodes.length - 1 // 不含根节点
  }
}

/**
 * 去重合并：将新节点合并到已有节点树中
 *
 * 去重规则：
 * - 通过 content 完全匹配判断重复
 * - 已存在的节点不会重复创建
 * - 新节点的父节点会被设置为已有树中的对应节点
 *
 * @param existingNodes 已有节点列表
 * @param newNodes 新映射的节点列表
 * @param targetRootId 目标根节点 ID（新节点挂载到此根节点下）
 * @returns 合并后的节点列表和实际新增的节点数
 */
export function mergeNodesDedup(
  existingNodes: BrainstormNode[],
  newNodes: BrainstormNode[],
  targetRootId: string
): { merged: BrainstormNode[]; addedCount: number } {
  const existingContents = new Set(
    existingNodes.map((n) => n.content.trim().toLowerCase())
  )

  // 找到目标根节点
  const targetRoot = existingNodes.find((n) => n.id === targetRootId)
  if (!targetRoot) {
    // 目标根节点不存在，直接返回原列表
    return { merged: existingNodes, addedCount: 0 }
  }

  // 跳过新节点中的根节点（因为目标已有根节点）
  const newNodesWithoutRoot = newNodes.filter((n) => !n.isRoot)
  const addedNodes: BrainstormNode[] = []
  // 旧 ID → 新 ID 的映射（用于更新 parentId）
  const idMap = new Map<string, string>()

  for (const newNode of newNodesWithoutRoot) {
    const contentKey = newNode.content.trim().toLowerCase()
    if (existingContents.has(contentKey)) {
      // 内容已存在，跳过（去重）
      // 记录 ID 映射，以便子节点能正确挂载
      const existingNode = existingNodes.find(
        (n) => n.content.trim().toLowerCase() === contentKey
      )
      if (existingNode) {
        idMap.set(newNode.id, existingNode.id)
      }
      continue
    }

    // 创建新节点（重新生成 ID 以避免冲突）
    const newId = generateBrainstormId()
    idMap.set(newNode.id, newId)

    const addedNode: BrainstormNode = {
      ...newNode,
      id: newId,
      // 更新 parentId：如果原 parentId 在映射中，使用映射后的 ID；否则挂载到目标根节点
      parentId: idMap.get(newNode.parentId || '') || targetRootId
    }
    addedNodes.push(addedNode)
    existingContents.add(contentKey)
  }

  // 更新新增节点之间的父子关系（childrenIds）
  for (const node of addedNodes) {
    // 重新构建 childrenIds：基于原 childrenIds 中的 ID，查找映射后的 ID
    const originalChildrenIds = node.childrenIds || []
    const mappedChildrenIds: string[] = []
    for (const origId of originalChildrenIds) {
      const mappedId = idMap.get(origId)
      if (mappedId) {
        // 检查映射后的节点是否在 addedNodes 中
        const isAdded = addedNodes.some((n) => n.id === mappedId)
        if (isAdded) {
          mappedChildrenIds.push(mappedId)
        }
      }
    }
    node.childrenIds = mappedChildrenIds
  }

  // 更新目标根节点的 childrenIds：将新增的顶层节点挂载到根节点
  const addedTopLevelNodes = addedNodes.filter((n) => n.parentId === targetRootId)
  if (addedTopLevelNodes.length > 0) {
    if (!targetRoot.childrenIds) targetRoot.childrenIds = []
    targetRoot.childrenIds.push(...addedTopLevelNodes.map((n) => n.id))
  }

  return { merged: [...existingNodes, ...addedNodes], addedCount: addedNodes.length }
}