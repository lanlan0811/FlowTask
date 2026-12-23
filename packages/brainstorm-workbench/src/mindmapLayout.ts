export const MINDMAP_NODE_WIDTH = 272
export const MINDMAP_NODE_HEIGHT = 156
export const MINDMAP_COLUMN_GAP = 56
export const MINDMAP_ROW_GAP = 20
export const MINDMAP_CLUSTER_GAP = 96
export const MINDMAP_ROW_MAX_WIDTH = 2200
export const MINDMAP_BRANCH_COUNT = 6

export type MindmapSide = 'left' | 'right'
export type MindmapPlacement = MindmapSide | 'center'

export interface MindmapNodeInput {
  id: string
  parentId: string | null
}

export interface MindmapNodeLayout {
  x: number
  y: number
  side: MindmapPlacement
  branch: number | null
}

export interface MindmapEdgeLayout {
  id: string
  source: string
  target: string
  direction: MindmapSide
  branch: number | null
  sourceHandle: string
  targetHandle: string
}

export interface MindmapBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface MindmapLayout {
  nodes: Map<string, MindmapNodeLayout>
  edges: MindmapEdgeLayout[]
  bounds: MindmapBounds
}

export function resolveMindmapPosition(
  source: { positionX: number | null; positionY: number | null },
  automatic: Pick<MindmapNodeLayout, 'x' | 'y'>
): { x: number; y: number } {
  const pinnedX = typeof source.positionX === 'number' && Number.isFinite(source.positionX)
  const pinnedY = typeof source.positionY === 'number' && Number.isFinite(source.positionY)
  return pinnedX && pinnedY
    ? { x: source.positionX as number, y: source.positionY as number }
    : { x: automatic.x, y: automatic.y }
}

interface Cluster {
  nodes: Map<string, MindmapNodeLayout>
  edges: MindmapEdgeLayout[]
  bounds: MindmapBounds
}

function boundsOf(nodes: Iterable<MindmapNodeLayout>): MindmapBounds {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of nodes) {
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + MINDMAP_NODE_WIDTH)
    maxY = Math.max(maxY, node.y + MINDMAP_NODE_HEIGHT)
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

function handlesFor(direction: MindmapSide): { sourceHandle: string; targetHandle: string } {
  return direction === 'right'
    ? { sourceHandle: 'out-right', targetHandle: 'in-left' }
    : { sourceHandle: 'out-left', targetHandle: 'in-right' }
}

/**
 * 把节点和父子关系排成居中的横向思维导图。
 *
 * 单根的一级分支按原顺序在左右两侧连续分组，子树继续向外展开；每个子树先
 * 预留完整高度，父节点在子节点块中居中。多个根按外接矩形分块，带环或悬空
 * 父引用时先确定一棵稳定的生成树，绝不让排版递归进入死循环。
 */
export function layoutMindmap(nodes: readonly MindmapNodeInput[]): MindmapLayout {
  const unique: MindmapNodeInput[] = []
  const byId = new Map<string, MindmapNodeInput>()
  for (const node of nodes) {
    if (!node.id || byId.has(node.id)) continue
    byId.set(node.id, node)
    unique.push(node)
  }
  if (unique.length === 0) {
    return {
      nodes: new Map(),
      edges: [],
      bounds: { x: 0, y: 0, width: 0, height: 0 }
    }
  }

  const rawChildren = new Map<string, string[]>()
  for (const node of unique) {
    if (!node.parentId || node.parentId === node.id || !byId.has(node.parentId)) continue
    const list = rawChildren.get(node.parentId) ?? []
    list.push(node.id)
    rawChildren.set(node.parentId, list)
  }

  // 从真实根开始取生成树；剩下的是环或自引用组成的孤岛，按输入顺序取第一个
  // 未访问节点作为根。这样一条环边只会成为断开的回边，不会重复访问节点。
  const children = new Map<string, string[]>()
  const visited = new Set<string>()
  const roots: string[] = []
  const grow = (rootId: string): void => {
    roots.push(rootId)
    const stack = [rootId]
    while (stack.length > 0) {
      const id = stack.pop() as string
      const next: string[] = []
      for (const child of rawChildren.get(id) ?? []) {
        if (visited.has(child)) continue
        visited.add(child)
        next.push(child)
        stack.push(child)
      }
      children.set(id, next)
    }
  }
  for (const node of unique) {
    if (visited.has(node.id)) continue
    const parentExists = Boolean(node.parentId && node.parentId !== node.id && byId.has(node.parentId))
    if (parentExists) continue
    visited.add(node.id)
    grow(node.id)
  }
  for (const node of unique) {
    if (visited.has(node.id)) continue
    visited.add(node.id)
    grow(node.id)
  }

  const heights = new Map<string, number>()
  const groupHeight = (ids: readonly string[]): number => {
    if (ids.length === 0) return 0
    let total = MINDMAP_ROW_GAP * (ids.length - 1)
    for (const id of ids) total += subHeight(id)
    return total
  }
  const subHeight = (id: string): number => {
    const known = heights.get(id)
    if (known !== undefined) return known
    const kids = children.get(id) ?? []
    const measured = kids.length === 0 ? MINDMAP_NODE_HEIGHT : Math.max(MINDMAP_NODE_HEIGHT, groupHeight(kids))
    heights.set(id, measured)
    return measured
  }

  // 找出使左右高度差最小、同时尽量保持连续顺序的切分点。单分支固定向右。
  const chooseSplit = (kids: readonly string[]): number => {
    if (kids.length <= 1) return 0
    let bestIndex = 1
    let bestDifference = Number.POSITIVE_INFINITY
    let bestBalanceDistance = Number.POSITIVE_INFINITY
    for (let index = 1; index < kids.length; index += 1) {
      const difference = Math.abs(groupHeight(kids.slice(0, index)) - groupHeight(kids.slice(index)))
      const balanceDistance = Math.abs(index * 2 - kids.length)
      if (
        difference < bestDifference ||
        (difference === bestDifference && balanceDistance < bestBalanceDistance)
      ) {
        bestIndex = index
        bestDifference = difference
        bestBalanceDistance = balanceDistance
      }
    }
    return bestIndex
  }

  const layoutCluster = (rootId: string): Cluster => {
    const placed = new Map<string, MindmapNodeLayout>()
    const edges: MindmapEdgeLayout[] = []
    const rootKids = children.get(rootId) ?? []
    const split = chooseSplit(rootKids)
    const leftKids = rootKids.slice(0, split)
    const rightKids = rootKids.slice(split)
    const totalHeight = Math.max(MINDMAP_NODE_HEIGHT, groupHeight(leftKids), groupHeight(rightKids))

    placed.set(rootId, {
      x: 0,
      y: (totalHeight - MINDMAP_NODE_HEIGHT) / 2,
      side: 'center',
      branch: null
    })

    const placeBranch = (
      id: string,
      x: number,
      blockTop: number,
      side: MindmapSide,
      branch: number,
      sourceId: string
    ): void => {
      const height = subHeight(id)
      placed.set(id, {
        x,
        y: blockTop + (height - MINDMAP_NODE_HEIGHT) / 2,
        side,
        branch
      })
      const handles = handlesFor(side)
      edges.push({
        id: `edge-${sourceId}-${id}`,
        source: sourceId,
        target: id,
        direction: side,
        branch,
        ...handles
      })

      const kids = children.get(id) ?? []
      if (kids.length === 0) return
      const nextX = side === 'right' ? x + MINDMAP_NODE_WIDTH + MINDMAP_COLUMN_GAP : x - MINDMAP_COLUMN_GAP - MINDMAP_NODE_WIDTH
      let cursor = blockTop + (height - groupHeight(kids)) / 2
      for (const kid of kids) {
        placeBranch(kid, nextX, cursor, side, branch, id)
        cursor += subHeight(kid) + MINDMAP_ROW_GAP
      }
    }

    const laySide = (kids: readonly string[], side: MindmapSide, branchOffset: number): void => {
      let cursor = (totalHeight - groupHeight(kids)) / 2
      const x = side === 'right'
        ? MINDMAP_NODE_WIDTH + MINDMAP_COLUMN_GAP
        : -MINDMAP_COLUMN_GAP - MINDMAP_NODE_WIDTH
      for (let index = 0; index < kids.length; index += 1) {
        const kid = kids[index]
        placeBranch(
          kid,
          x,
          cursor,
          side,
          (index + branchOffset) % MINDMAP_BRANCH_COUNT,
          rootId
        )
        cursor += subHeight(kid) + MINDMAP_ROW_GAP
      }
    }

    laySide(leftKids, 'left', 0)
    laySide(rightKids, 'right', leftKids.length)

    // 极端数据下防御浮点误差，位置统一到十分之一像素，避免连续刷新产生抖动。
    for (const node of placed.values()) {
      node.x = Math.round(node.x * 10) / 10
      node.y = Math.round(node.y * 10) / 10
    }
    return { nodes: placed, edges, bounds: boundsOf(placed.values()) }
  }

  const clusters = roots.map(layoutCluster)
  const output = new Map<string, MindmapNodeLayout>()
  const outputEdges: MindmapEdgeLayout[] = []
  let rowX = 0
  let rowY = 0
  let rowHeight = 0

  for (const cluster of clusters) {
    if (rowX > 0 && rowX + cluster.bounds.width > MINDMAP_ROW_MAX_WIDTH) {
      rowX = 0
      rowY += rowHeight + MINDMAP_CLUSTER_GAP
      rowHeight = 0
    }
    const offsetX = rowX - cluster.bounds.x
    const offsetY = rowY - cluster.bounds.y
    for (const [id, node] of cluster.nodes) {
      output.set(id, { ...node, x: node.x + offsetX, y: node.y + offsetY })
    }
    for (const edge of cluster.edges) outputEdges.push(edge)
    rowX += cluster.bounds.width + MINDMAP_CLUSTER_GAP
    rowHeight = Math.max(rowHeight, cluster.bounds.height)
  }

  return { nodes: output, edges: outputEdges, bounds: boundsOf(output.values()) }
}
