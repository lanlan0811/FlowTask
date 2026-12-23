import { describe, expect, it } from 'vitest'
import {
  layoutMindmap,
  MINDMAP_BRANCH_COUNT,
  MINDMAP_NODE_HEIGHT,
  MINDMAP_NODE_WIDTH,
  resolveMindmapPosition,
  type MindmapEdgeLayout,
  type MindmapNodeInput,
  type MindmapNodeLayout
} from './mindmapLayout'

function node(id: string, parentId: string | null = null): MindmapNodeInput {
  return { id, parentId }
}

function expectNoOverlap(nodes: Map<string, MindmapNodeLayout>): void {
  const entries = [...nodes.entries()]
  for (let a = 0; a < entries.length; a += 1) {
    const [idA, left] = entries[a]
    for (let b = a + 1; b < entries.length; b += 1) {
      const [idB, right] = entries[b]
      const separatedX = left.x + MINDMAP_NODE_WIDTH <= right.x || right.x + MINDMAP_NODE_WIDTH <= left.x
      const separatedY = left.y + MINDMAP_NODE_HEIGHT <= right.y || right.y + MINDMAP_NODE_HEIGHT <= left.y
      expect(separatedX || separatedY, `${idA} 与 ${idB} 的卡片重叠`).toBe(true)
    }
  }
}

function expectValid(layout: ReturnType<typeof layoutMindmap>, input: MindmapNodeInput[]): void {
  expect(layout.nodes.size).toBe(new Set(input.map((item) => item.id)).size)
  for (const [id, placed] of layout.nodes) {
    expect(Number.isFinite(placed.x), id).toBe(true)
    expect(Number.isFinite(placed.y), id).toBe(true)
  }
  expectNoOverlap(layout.nodes)
  const ids = new Set(input.map((item) => item.id))
  for (const edge of layout.edges) {
    expect(ids.has(edge.source)).toBe(true)
    expect(ids.has(edge.target)).toBe(true)
    expect(edge.id).toBe(`edge-${edge.source}-${edge.target}`)
    if (edge.direction === 'right') {
      expect(edge.sourceHandle).toBe('out-right')
      expect(edge.targetHandle).toBe('in-left')
    } else {
      expect(edge.sourceHandle).toBe('out-left')
      expect(edge.targetHandle).toBe('in-right')
    }
  }
  expect(layout.edges.length).toBeLessThanOrEqual(Math.max(0, layout.nodes.size - 1))
}

function signature(layout: ReturnType<typeof layoutMindmap>): string {
  return JSON.stringify({
    nodes: [...layout.nodes.entries()],
    edges: layout.edges
  })
}

describe('头脑风暴思维导图自动排版', () => {
  it('空集合和单个节点都能排版', () => {
    const empty = layoutMindmap([])
    expect(empty.nodes.size).toBe(0)
    expect(empty.edges).toEqual([])
    expect(empty.bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 })

    const single = layoutMindmap([node('root')])
    expectValid(single, [node('root')])
    expect(single.nodes.get('root')).toMatchObject({ side: 'center', branch: null })
  })

  it('单根从中心向左右两侧展开，不再把全部节点排成一行', () => {
    const input = [
      node('root'),
      node('a', 'root'),
      node('b', 'root'),
      node('c', 'root'),
      node('d', 'root'),
      node('a1', 'a'),
      node('a2', 'a1'),
      node('b1', 'b')
    ]
    const layout = layoutMindmap(input)
    expectValid(layout, input)
    const root = layout.nodes.get('root')
    expect(root?.side).toBe('center')
    expect([...layout.nodes.values()].some((item) => item.side === 'left')).toBe(true)
    expect([...layout.nodes.values()].some((item) => item.side === 'right')).toBe(true)
    expect(layout.nodes.get('a1')!.x).toBeLessThan(layout.nodes.get('a')!.x)
    expect(layout.nodes.get('b1')!.x).toBeLessThan(layout.nodes.get('b')!.x)
  })

  it('31 节点混合树无重叠、连线均从父节点指向子节点', () => {
    const input: MindmapNodeInput[] = [node('root')]
    for (let index = 1; index <= 6; index += 1) input.push(node(`c${index}`, 'root'))
    for (let index = 1; index <= 6; index += 1) {
      for (let child = 1; child <= 2; child += 1) input.push(node(`c${index}-${child}`, `c${index}`))
    }
    for (let index = 1; index <= 12; index += 1) input.push(node(`leaf-${index}`, `c${Math.ceil(index / 2)}-${index % 2 || 1}`))
    expect(input.length).toBeGreaterThanOrEqual(31)
    const layout = layoutMindmap(input)
    expectValid(layout, input)
    expect(layout.edges).toHaveLength(input.length - 1)
    expect(layout.bounds.width).toBeGreaterThan(MINDMAP_NODE_WIDTH)
    expect(layout.bounds.height).toBeGreaterThan(MINDMAP_NODE_HEIGHT * 4)
  })

  it('兄弟顺序与输入顺序一致，分支颜色在整个子树上继承', () => {
    const input = [node('root'), node('first', 'root'), node('second', 'root'), node('first-leaf', 'first')]
    const layout = layoutMindmap(input)
    expect(layout.nodes.get('first')!.branch).toBe(0)
    expect(layout.nodes.get('first-leaf')!.branch).toBe(0)
    expect(layout.nodes.get('second')!.branch).toBe(1)
    expect(layout.edges.find((edge) => edge.target === 'first-leaf')?.branch).toBe(0)
    expect((layout.nodes.get('first')!.branch ?? -1) < MINDMAP_BRANCH_COUNT).toBe(true)
  })

  it('多根、悬空父引用、自引用和环都安全且不丢节点', () => {
    const input = [
      node('root-a'),
      node('child-a', 'root-a'),
      node('root-b'),
      node('orphan', 'missing'),
      node('self', 'self'),
      node('cycle-a', 'cycle-b'),
      node('cycle-b', 'cycle-a')
    ]
    const layout = layoutMindmap(input)
    expectValid(layout, input)
    expect([...layout.nodes.entries()].filter(([, placed]) => placed.side === 'center')).toHaveLength(5)
    expect(layout.edges.some((edge) => edge.source === 'cycle-b' && edge.target === 'cycle-a')).toBe(false)
    expect(layout.edges.filter((edge) => edge.target === 'cycle-a' || edge.target === 'cycle-b')).toHaveLength(1)
  })

  it('同一输入完全确定，重复或缺失 id 不会制造额外节点', () => {
    const input = [node('root'), node('a', 'root'), node('a', 'root'), node('b', 'root')]
    const first = layoutMindmap(input)
    const second = layoutMindmap(input)
    expect(signature(first)).toBe(signature(second))
    expect(first.nodes.size).toBe(3)
    expectValid(first, [node('root'), node('a', 'root'), node('b', 'root')])
  })

  it('深链和大量直接子节点不会产生 NaN 或重叠', () => {
    const deep: MindmapNodeInput[] = [node('root')]
    let parent = 'root'
    for (let index = 0; index < 80; index += 1) {
      const id = `deep-${index}`
      deep.push(node(id, parent))
      parent = id
    }
    expectValid(layoutMindmap(deep), deep)

    const flat: MindmapNodeInput[] = [node('root')]
    for (let index = 0; index < 50; index += 1) flat.push(node(`flat-${index}`, 'root'))
    const flatLayout = layoutMindmap(flat)
    expectValid(flatLayout, flat)
    expect(flatLayout.nodes.size).toBe(51)
  })

  it('布局边类型可用于生成稳定的左右连接', () => {
    const layout = layoutMindmap([node('root'), node('left', 'root'), node('right', 'root')])
    const directions = new Set(layout.edges.map((edge: MindmapEdgeLayout) => edge.direction))
    expect(directions).toEqual(new Set(['left', 'right']))
  })

  it('只有两个坐标都有效时才采用手工位置，单边或无效值回退到自动坐标', () => {
    const automatic = { x: 10, y: 20 }
    expect(resolveMindmapPosition({ positionX: 100, positionY: 200 }, automatic)).toEqual({ x: 100, y: 200 })
    expect(resolveMindmapPosition({ positionX: 0, positionY: 0 }, automatic)).toEqual({ x: 0, y: 0 })
    expect(resolveMindmapPosition({ positionX: 100, positionY: null }, automatic)).toEqual(automatic)
    expect(resolveMindmapPosition({ positionX: 100, positionY: Number.NaN }, automatic)).toEqual(automatic)
  })
})
