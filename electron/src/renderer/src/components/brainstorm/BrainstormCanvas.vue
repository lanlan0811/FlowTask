<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick, markRaw } from 'vue'
import { VueFlow, useVueFlow, getTransformForBounds, type Node, type Edge } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { zoomIdentity } from 'd3-zoom'
import dagre from 'dagre'
import { hierarchy, tree } from 'd3-hierarchy'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Loading, Check, Close, Delete, Microphone } from '@element-plus/icons-vue'
import { useRouter } from 'vue-router'
import { useBrainstormStore, type LayoutMode } from '@/stores/brainstorm'
import type { BrainstormNode } from '@/api/brainstorm'
import { ensureAIConfig } from '@/utils/aiGuard'
import { useAsr } from '@/composables/useAsr'
import { useTts } from '@/composables/useTts'
import { useStreamingTts } from '@/composables/useStreamingTts'
import BrainstormNodeComponent from './BrainstormNodeComponent.vue'
import BrainstormMiniMap from './BrainstormMiniMap.vue'

defineProps<{
  /** 是否显示顶部操作栏 */
  showToolbar?: boolean
  /** 是否显示右侧侧边栏 */
  showSidebar?: boolean
  /** 是否为弹窗模式（影响布局） */
  dialogMode?: boolean
  /** 侧边栏是否可见（用于控制"显示/隐藏侧栏"按钮状态） */
  sidebarVisible?: boolean
  /** 是否显示"显示/隐藏侧栏"按钮 */
  showSidebarToggle?: boolean
}>()

const emit = defineEmits<{
  (e: 'expand-node', nodeId: string): void
  (e: 'save'): void
  (e: 'toggle-sidebar'): void
}>()

const store = useBrainstormStore()
const router = useRouter()

// Vue Flow 实例
const { onConnect, zoomIn, zoomOut, viewport: vfViewport, d3Zoom, d3Selection, dimensions, getNodes } = useVueFlow()

// MiniMap 实例引用（用于加载新风暴时重置居中状态）
const miniMapRef = ref<InstanceType<typeof BrainstormMiniMap> | null>(null)

// 标记：程序设置 viewport 时跳过保存（避免应用 savedViewport 时触发循环保存）
let applyingSavedViewport = false

// 手动拖拽的节点 ID 集合（自动布局居中时跳过这些节点）
const manualNodeIds = ref<Set<string>>(new Set())

/**
 * fitView 的缩放上下限：
 * - FIT_MAX_ZOOM=1.0：节点少时（如新建空风暴只有根节点）避免被放大到撑满屏幕
 * - FIT_MIN_ZOOM=0.2：节点多时避免缩到看不清，保证最小可读性（超出视口部分可滚动查看）
 */
const FIT_MAX_ZOOM = 1.0
const FIT_MIN_ZOOM = 0.2

/**
 * 应用保存的视口（zoom + 平移位置）到 VueFlow
 * 使用 d3Zoom.transform 直接设置，避免 clampPosition 问题
 */
function applyViewport(vp: { zoom: number; x: number; y: number }) {
  if (!d3Zoom.value || !d3Selection.value) return
  applyingSavedViewport = true
  const transform = zoomIdentity.translate(vp.x, vp.y).scale(vp.zoom)
  d3Zoom.value.transform(d3Selection.value, transform)
  nextTick(() => {
    applyingSavedViewport = false
  })
}

// 视口变化时 debounce 保存（拖拽/缩放时频繁变化）
let saveViewportTimer: ReturnType<typeof setTimeout> | null = null
function debounceSaveViewport() {
  if (!store.currentId) return
  if (saveViewportTimer) clearTimeout(saveViewportTimer)
  saveViewportTimer = setTimeout(() => {
    store.saveViewport()
    saveViewportTimer = null
  }, 500)
}

// 监听 VueFlow 视口变化，更新 store 并 debounce 保存
watch(
  vfViewport,
  (vp) => {
    if (applyingSavedViewport) return
    store.zoom = vp.zoom
    store.viewport = { x: vp.x, y: vp.y }
    debounceSaveViewport()
  }
)

/**
 * 安全的 fitView：用 d3Zoom.transform 替代 fitView。
 * fitView 内部 transformViewport → clampPosition，clampPosition 混淆了
 * screen 坐标系（-x）和 flow 坐标系（translateExtent），
 * 当节点在正坐标区域时，-x（负数）被 clamp 到 translateExtent[0]（正数），
 * 导致视口严重偏移到右下角。
 * d3Zoom.transform 直接设置 transform，不经过 clampPosition，正确居中。
 *
 * 节点过多时的降级策略：
 * 当可见节点包围盒过大，完整显示所需的 zoom < FIT_MIN_ZOOM 时，
 * 不再强缩到看不清，改为聚焦根节点，以 FIT_MAX_ZOOM 显示根节点附近内容，
 * 用户可通过平移/缩放查看其他部分。
 */
function safeFitView(padding = 0.2) {
  if (!d3Zoom.value || !d3Selection.value) return
  const dw = dimensions.value.width
  const dh = dimensions.value.height
  if (!dw || !dh) return
  const nodes = getNodes.value.filter(n => !n.hidden && n.dimensions && n.dimensions.width > 0)
  if (!nodes.length) return
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    const x = n.computedPosition.x
    const y = n.computedPosition.y
    const w = n.dimensions.width
    const h = n.dimensions.height
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x + w > maxX) maxX = x + w
    if (y + h > maxY) maxY = y + h
  }
  const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
  // 计算完整显示所需的理论 zoom（不经过 clamp）
  // 若理论 zoom < FIT_MIN_ZOOM，说明节点过多无法清晰完整显示，改为聚焦根节点
  const naturalZoom = Math.min(dw / Math.max(bounds.width, 1), dh / Math.max(bounds.height, 1))
  if (naturalZoom < FIT_MIN_ZOOM) {
    focusOnRootNode()
    return
  }
  const { x, y, zoom } = getTransformForBounds(bounds, dw, dh, FIT_MIN_ZOOM, FIT_MAX_ZOOM, padding)
  const transform = zoomIdentity.translate(x, y).scale(zoom)
  d3Zoom.value.transform(d3Selection.value, transform)
}

/**
 * 聚焦根节点：以根节点为中心，以 FIT_MAX_ZOOM 显示。
 * 用于节点过多时 safeFitView 的降级策略，保证根节点清晰可见。
 */
function focusOnRootNode() {
  if (!d3Zoom.value || !d3Selection.value) return
  const dw = dimensions.value.width
  const dh = dimensions.value.height
  if (!dw || !dh) return
  const rootNode = getNodes.value.find(
    (n) => !n.hidden && n.dimensions && n.dimensions.width > 0 && (n.data as BrainstormNode)?.isRoot
  )
  if (!rootNode) return
  const rootCenterX = rootNode.computedPosition.x + rootNode.dimensions.width / 2
  const rootCenterY = rootNode.computedPosition.y + rootNode.dimensions.height / 2
  const targetZoom = FIT_MAX_ZOOM
  const tx = dw / 2 - rootCenterX * targetZoom
  const ty = dh / 2 - rootCenterY * targetZoom
  const transform = zoomIdentity.translate(tx, ty).scale(targetZoom)
  d3Zoom.value.transform(d3Selection.value, transform)
}

/**
 * 双击节点聚焦子树：局部 fitView 仅显示该子树
 * - 收集目标节点的所有后代 ID
 * - 设置 focusedNodeId 触发 flowNodes/flowEdges 过滤
 * - nextTick 后局部 fitView 仅包含子树节点
 */
function handleFocusSubtree(nodeId: string) {
  const target = store.nodes.find((n) => n.id === nodeId)
  if (!target) return
  // 根节点无需聚焦（已是全貌）
  if (target.isRoot) {
    ElMessage.info('根节点已是全貌视图')
    return
  }
  focusedNodeId.value = nodeId
  // 清除悬停高亮，避免视觉干扰
  hoveredNodeId.value = null
  // 等待 flowNodes 过滤生效后局部 fitView
  nextTick(() => {
    focusSubtreeBounds(focusedSubtreeIds.value)
  })
}

/**
 * 局部 fitView：仅包含指定节点 ID 集合的边界
 */
function focusSubtreeBounds(nodeIds: Set<string>) {
  if (!d3Zoom.value || !d3Selection.value) return
  const dw = dimensions.value.width
  const dh = dimensions.value.height
  if (!dw || !dh) return
  const nodes = getNodes.value.filter(
    (n) => nodeIds.has(n.id) && !n.hidden && n.dimensions && n.dimensions.width > 0
  )
  if (!nodes.length) return
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    const x = n.computedPosition.x
    const y = n.computedPosition.y
    const w = n.dimensions.width
    const h = n.dimensions.height
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x + w > maxX) maxX = x + w
    if (y + h > maxY) maxY = y + h
  }
  const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
  const { x, y, zoom } = getTransformForBounds(bounds, dw, dh, FIT_MIN_ZOOM, FIT_MAX_ZOOM, 0.2)
  const transform = zoomIdentity.translate(x, y).scale(zoom)
  d3Zoom.value.transform(d3Selection.value, transform)
}

/**
 * 退出聚焦子树：清除 focusedNodeId，恢复全貌 fitView
 */
function exitFocus() {
  focusedNodeId.value = null
  nextTick(() => safeFitView())
}

// 添加子节点状态
const addingToParentId = ref<string | null>(null)
const newChildContent = ref('')
const addChildInputRef = ref<HTMLInputElement | null>(null)
// AI 拓展中状态（用于「添加子节点」浮层中的 AI 拓展按钮 loading）
const aiExpanding = ref(false)

// AI 生成中状态
const generatingNodeId = ref<string | null>(null)

// 多选节点列表（用于批量操作）
const selectedNodeIds = ref<Set<string>>(new Set())

// ===== 悬停路径高亮 =====
// 当前悬停的节点 ID（鼠标进入节点时设置，离开时清除）
const hoveredNodeId = ref<string | null>(null)
// 聚焦子树的根节点 ID（双击节点后设置，影响 flowNodes/flowEdges 的可见性）
const focusedNodeId = ref<string | null>(null)
// 节点拖拽中状态：拖拽期间禁用悬停高亮，避免 flowNodes 频繁重算
// 500+ 节点下，拖拽时鼠标滑过节点会触发 hoveredNodeId 变化 → flowNodes 重算，造成卡顿
const isDragging = ref(false)

/**
 * 计算根节点 → 当前高亮节点路径上所有节点 ID
 * 高亮源优先级：悬停节点 > 选中节点（store.selectedNodeId）
 * 用于路径高亮：路径上的节点和边高亮，其他节点 dim（opacity:0.2）
 *
 * 性能优化：使用 store.nodeMap（O(1) 查找）替代 store.nodes.find（O(n) 查找）
 * 500+ 节点下，路径长度可达数十层，原实现每次悬停 O(n × 路径长度)
 */
const pathNodeIds = computed<Set<string>>(() => {
  // 悬停优先，其次使用 store 中选中的节点
  const id = hoveredNodeId.value || store.selectedNodeId
  if (!id) return new Set()
  const set = new Set<string>()
  const nodeMap = store.nodeMap
  let current = nodeMap.get(id)
  // 向上遍历父链直到根节点
  while (current) {
    set.add(current.id)
    if (!current.parentId) break
    current = nodeMap.get(current.parentId)
  }
  return set
})

/**
 * 聚焦子树包含的所有节点 ID（递归收集后代）
 * 用于双击聚焦：仅显示该子树节点，其他节点隐藏
 *
 * 性能优化：使用 store.childrenMap（Map 查询）替代遍历 store.nodes（O(n)）
 * 500+ 节点下，原实现每次递归都遍历全部节点 O(n²)
 */
const focusedSubtreeIds = computed<Set<string>>(() => {
  const id = focusedNodeId.value
  if (!id) return new Set()
  const set = new Set<string>([id])
  const stack = [id]
  const childMap = store.childrenMap
  while (stack.length > 0) {
    const cur = stack.pop()!
    const children = childMap.get(cur) || []
    for (const child of children) {
      if (!set.has(child.id)) {
        set.add(child.id)
        stack.push(child.id)
      }
    }
  }
  return set
})

// Vue Flow 节点鼠标进入/离开事件
function onNodeMouseEnter(_: { node: { id: string } }) {
  // 聚焦子树模式下不触发路径高亮（避免干扰）
  if (focusedNodeId.value) return
  // 拖拽中禁用悬停高亮，避免 flowNodes 频繁重算造成卡顿
  if (isDragging.value) return
  hoveredNodeId.value = _.node.id
}
function onNodeMouseLeave() {
  // 拖拽中不清除悬停状态（避免拖拽中触发重算）
  if (isDragging.value) return
  hoveredNodeId.value = null
}

// 监听选中变化（通过模板事件 @selection-change 触发）
function onSelectionChange(params: { nodes?: Array<{ id: string }> }) {
  const nodes = params?.nodes || []
  selectedNodeIds.value = new Set(nodes.map((n) => n.id))
}

// 将 store 中的节点转换为 Vue Flow 节点
// 过滤掉被折叠节点的所有后代（通过 store 的 hiddenDescendantIds getter 递归收集）
// 路径高亮：悬停或选中时，路径节点加 highlighted class，其他节点加 dimmed class（opacity:0.2）
// 聚焦子树：仅显示子树节点，其他节点 hidden=true
//
// 性能优化：使用 markRaw 包装 Node/Edge 对象，避免 Vue 对其进行深度响应式追踪
// 500+ 节点下，原实现每帧重新创建 500+ 个响应式对象，markRaw 可节省 30%+ 渲染开销
const flowNodes = computed<Node[]>(() => {
  const hiddenIds = store.hiddenDescendantIds
  const pathIds = pathNodeIds.value
  // 悬停或选中任一节点时启用路径高亮
  const isHighlighting = hoveredNodeId.value !== null || store.selectedNodeId !== null
  const focusIds = focusedSubtreeIds.value
  const isFocusing = focusedNodeId.value !== null
  const result: Node[] = []
  for (const node of store.nodes) {
    if (hiddenIds.has(node.id)) continue
    const position = node.position || computeAutoPosition(node)
    // 聚焦子树模式下，非子树节点隐藏
    const hiddenByFocus = isFocusing && !focusIds.has(node.id)
    // 路径高亮 class（悬停或选中时）
    let nodeClass = ''
    if (isHighlighting) {
      nodeClass = pathIds.has(node.id) ? 'highlighted' : 'dimmed'
    }
    result.push(markRaw({
      id: node.id,
      position,
      data: node,
      type: 'brainstorm',
      draggable: true,
      connectable: true,
      deletable: !node.isRoot,
      hidden: hiddenByFocus,
      class: nodeClass
    }) as Node)
  }
  return result
})

// 将 store 中的父子关系转换为 Vue Flow 边
// 过滤掉指向被隐藏节点的边（避免出现孤儿边）
// 路径高亮：悬停或选中时，路径上的边高亮（橙色+加粗+动画），其他边 dim
// 聚焦子树：仅显示子树内部边
const flowEdges = computed<Edge[]>(() => {
  const hiddenIds = store.hiddenDescendantIds
  const pathIds = pathNodeIds.value
  // 悬停或选中任一节点时启用路径高亮
  const isHighlighting = hoveredNodeId.value !== null || store.selectedNodeId !== null
  const focusIds = focusedSubtreeIds.value
  const isFocusing = focusedNodeId.value !== null
  const edges: Edge[] = []
  for (const node of store.nodes) {
    if (node.parentId) {
      // 跳过两端任意一端被隐藏的边
      if (hiddenIds.has(node.id) || hiddenIds.has(node.parentId)) continue
      // 聚焦子树模式下，仅保留子树内部边
      if (isFocusing && !(focusIds.has(node.id) && focusIds.has(node.parentId))) continue
      const isDiscarded = node.status === 'discarded'
      // 路径边：两端均在 pathIds 中
      const isOnPath = isHighlighting && pathIds.has(node.id) && pathIds.has(node.parentId)
      const dimmed = isHighlighting && !isOnPath
      edges.push(markRaw({
        id: `e-${node.parentId}-${node.id}`,
        source: node.parentId,
        target: node.id,
        type: 'bezier',
        animated: isOnPath || (!dimmed && !isDiscarded),
        style: {
          stroke: isOnPath
            ? '#ff9c00'
            : (isDiscarded ? 'var(--text-secondary)' : 'var(--primary-color)'),
          strokeWidth: isOnPath ? 3 : 2,
          opacity: dimmed ? 0.2 : (isDiscarded ? 0.4 : 1)
        }
      }) as Edge)
    }
  }
  return edges
})

/**
 * 自动计算节点位置（基于 dagre 布局）
 */
function computeAutoPosition(_node: BrainstormNode): { x: number; y: number } {
  // 临时返回 0,0，实际位置由 autoLayout 统一计算
  return { x: 0, y: 0 }
}

/**
 * 按字符数动态计算节点宽度（200-340px 范围）
 * 中文字符/全角符号按 2 个字符宽度计算，其他按 1 个字符宽度
 * @param text 节点文本内容
 * @param isRoot 是否为根节点（根节点最小宽度更大）
 */
function measureNodeWidth(text: string, isRoot: boolean): number {
  const minWidth = isRoot ? 240 : 200
  const maxWidth = 340
  // 计算视觉宽度：CJK/全角字符按 2 计，其他按 1 计
  let visualWidth = 0
  for (const ch of text) {
    visualWidth += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 2 : 1
  }
  // 每字符约 8px，加 padding 32px
  const charWidth = 8
  const padding = 32
  const calculated = visualWidth * charWidth + padding
  return Math.max(minWidth, Math.min(maxWidth, calculated))
}

/**
 * 使用 dagre 进行自动布局
 * dagre 参数按 totalNodes 自适应：>200 时收紧间距（nodesep:40/ranksep:100）
 * 启用 ranker:'tight-tree' 和 align:'UL' 优化大图布局紧凑度
 * 仅对可见节点（未被折叠隐藏的后代）进行布局，避免隐藏节点占据空间导致布局稀疏
 *
 * 性能优化：缓存 measureNodeWidth 结果，避免同一节点宽度重复计算
 * 500+ 节点下，原实现中 setNode/写位置/resolveCollisions 各算一次，共 3n 次测量
 */
function autoLayout(mode: LayoutMode = store.layoutMode) {
  // 收集被折叠隐藏的后代 ID（与 flowNodes computed 同源）
  const hiddenIds = store.hiddenDescendantIds
  // 可见节点列表（折叠节点本身保留，仅隐藏其后代）
  const visibleNodes = store.nodes.filter((n) => !hiddenIds.has(n.id))
  const totalNodes = visibleNodes.length
  // 节点数自适应：>200 时收紧间距，避免画布过大
  const isLargeGraph = totalNodes > 200
  const nodesep = isLargeGraph ? 40 : 60
  const ranksep = isLargeGraph ? 80 : 70

  // 缓存节点宽度：Map<nodeId, width>，避免重复测量（measureNodeWidth 含正则计算）
  const widthCache = new Map<string, number>()

  const g = new dagre.graphlib.Graph()
  g.setGraph({
    rankdir: mode === 'tree' ? 'TB' : 'LR',
    nodesep,
    ranksep,
    marginx: 40,
    marginy: 40,
    ranker: 'tight-tree',
    align: 'UL'
  })
  g.setDefaultEdgeLabel(() => ({}))

  // 添加可见节点（使用动态宽度，根节点高度更大）
  for (const node of visibleNodes) {
    const width = measureNodeWidth(node.content, !!node.isRoot)
    widthCache.set(node.id, width)
    const height = node.isRoot ? 190 : 170
    g.setNode(node.id, { width, height })
  }

  // 添加可见边（父子两端均可见才加边）
  for (const node of visibleNodes) {
    if (node.parentId && !hiddenIds.has(node.parentId)) {
      g.setEdge(node.parentId, node.id)
    }
  }

  dagre.layout(g)

  // 更新可见节点位置（仅更新没有手动位置的节点）
  for (const node of visibleNodes) {
    const layoutNode = g.node(node.id)
    if (layoutNode) {
      if (!node.position) {
        // 从缓存读取宽度，避免重复测量
        const width = widthCache.get(node.id) ?? measureNodeWidth(node.content, !!node.isRoot)
        node.position = {
          x: layoutNode.x - width / 2,
          y: layoutNode.y - (node.isRoot ? 40 : 30)
        }
      }
    }
  }

  // 径向布局：使用 d3-hierarchy 重新计算位置（覆盖 dagre 结果）
  if (mode === 'radial') {
    applyRadialLayout()
  }

  // 树形模式：子节点在父节点下居中排列（仅对非手动拖拽的节点生效）
  if (mode === 'tree') {
    centerChildrenUnderParent(visibleNodes, widthCache)
  }

  // 防碰撞后处理：对可见节点做 AABB 碰撞检测，重叠节点沿法线方向微调
  resolveCollisions(2)
}

/**
 * 子节点居中对齐：在 dagre 布局完成后，将同一父节点下的非手动子节点水平居中于父节点下方。
 * 使用 BFS 自上而下处理，确保父节点位置已确定后再居中其子节点。
 * 手动拖拽过的节点（manualNodeIds）保持不变，仅调整自动布局的子节点。
 */
function centerChildrenUnderParent(visibleNodes: BrainstormNode[], widthCache: Map<string, number>) {
  // 按 parentId 分组（排除手动拖拽的节点）
  const childrenByParent = new Map<string, BrainstormNode[]>()
  for (const node of visibleNodes) {
    if (node.parentId && !node.isRoot && !manualNodeIds.value.has(node.id)) {
      if (!childrenByParent.has(node.parentId)) {
        childrenByParent.set(node.parentId, [])
      }
      childrenByParent.get(node.parentId)!.push(node)
    }
  }

  // 找到根节点，BFS 确保自上而下处理
  const root = visibleNodes.find((n) => n.isRoot)
  if (!root) return

  const queue: string[] = [root.id]
  const visited = new Set<string>([root.id])

  while (queue.length > 0) {
    const parentId = queue.shift()!
    const children = childrenByParent.get(parentId)
    // 仍有子节点需要入队（为下一层级遍历）
    if (children) {
      for (const child of children) {
        if (!visited.has(child.id)) {
          visited.add(child.id)
          queue.push(child.id)
        }
      }
    }

    // 少于 2 个子节点无需居中对齐
    if (!children || children.length < 2) continue

    // 父节点必须有位置
    const parent = visibleNodes.find((n) => n.id === parentId)
    if (!parent || !parent.position) continue

    const parentWidth = widthCache.get(parent.id) ?? measureNodeWidth(parent.content, !!parent.isRoot)
    const parentCenterX = parent.position.x + parentWidth / 2

    // 计算子节点组的水平边界
    let minX = Infinity
    let maxX = -Infinity
    for (const child of children) {
      if (!child.position) continue
      const w = widthCache.get(child.id) ?? measureNodeWidth(child.content, false)
      minX = Math.min(minX, child.position.x)
      maxX = Math.max(maxX, child.position.x + w)
    }

    if (minX === Infinity) continue

    // 将子节点组的中心对齐到父节点中心
    const groupCenterX = (minX + maxX) / 2
    const offset = Math.round(parentCenterX - groupCenterX)

    if (offset === 0) continue

    for (const child of children) {
      if (child.position) {
        child.position = {
          x: child.position.x + offset,
          y: child.position.y
        }
      }
    }
  }
}

/**
 * 防碰撞后处理：AABB 碰撞检测 + 法线方向微调
 * 在 autoLayout 完成后调用，对所有可见节点（含手动位置）做碰撞检测，
 * 重叠节点对沿最小穿透轴（接触法线）方向分离，限 maxIter 轮迭代。
 * - 每轮迭代使用空间网格（Uniform Grid）分区，仅检测相邻网格内的节点对
 * - 选择重叠较小的轴作为分离轴（标准 AABB 分离策略，避免大幅位移）
 * - 沿该轴中心连线方向各退让一半穿透量 + 2px 间隙
 *
 * 性能优化：空间网格分区，将 O(n²) 降到 O(n·k)（k 为网格内节点数，通常 < 10）
 * 500+ 节点下，原实现 25 万次比较 → 优化后约 5000 次比较
 */
function resolveCollisions(maxIter = 2) {
  const hiddenIds = store.hiddenDescendantIds
  const visibleNodes = store.nodes.filter(
    (n) => !hiddenIds.has(n.id) && n.position
  )
  if (visibleNodes.length < 2) return

  // 构造 AABB（宽度按字符测量，高度按 isRoot 190/170，与 dagre 设定一致）
  const boxes = visibleNodes.map((n) => ({
    id: n.id,
    x: n.position!.x,
    y: n.position!.y,
    w: measureNodeWidth(n.content, !!n.isRoot),
    h: n.isRoot ? 190 : 170
  }))

  // 多轮迭代
  for (let iter = 0; iter < maxIter; iter++) {
    let moved = false

    // 构建空间网格：以最大节点尺寸为网格大小，确保重叠节点必在同一或相邻网格
    const maxBoxSize = boxes.reduce(
      (m, b) => Math.max(m, b.w, b.h),
      1
    )
    const cellSize = Math.max(maxBoxSize, 1)
    const grid = new Map<string, number[]>()
    const cellKey = (cx: number, cy: number) => `${cx},${cy}`
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      // 节点可能跨越多个网格，注册到所有覆盖的网格
      const x0 = Math.floor(b.x / cellSize)
      const x1 = Math.floor((b.x + b.w) / cellSize)
      const y0 = Math.floor(b.y / cellSize)
      const y1 = Math.floor((b.y + b.h) / cellSize)
      for (let gx = x0; gx <= x1; gx++) {
        for (let gy = y0; gy <= y1; gy++) {
          const key = cellKey(gx, gy)
          const arr = grid.get(key)
          if (arr) arr.push(i)
          else grid.set(key, [i])
        }
      }
    }

    // 已检测过的节点对（避免同一对在多个网格中重复检测）
    const checked = new Set<number>()

    // 遍历网格，仅检测同一网格内的节点对
    for (const arr of grid.values()) {
      if (arr.length < 2) continue
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          const ai = arr[i]
          const bi = arr[j]
          // 用位运算组合 pair key 避免字符串拼接
          const pairKey = ai < bi ? (ai << 20) | bi : (bi << 20) | ai
          if (checked.has(pairKey)) continue
          checked.add(pairKey)

          const a = boxes[ai]
          const b = boxes[bi]
          // AABB 重叠检测
          const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
          const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
          if (overlapX <= 0 || overlapY <= 0) continue
          // 选择重叠较小的轴作为分离轴（接触法线方向）
          // 加 8px 间隙，让卡片之间保留足够的视觉呼吸空间
          if (overlapX < overlapY) {
            const sep = overlapX + 8
            const dir = a.x + a.w / 2 < b.x + b.w / 2 ? -1 : 1
            const half = sep / 2
            a.x += dir * half
            b.x -= dir * half
          } else {
            const sep = overlapY + 8
            const dir = a.y + a.h / 2 < b.y + b.h / 2 ? -1 : 1
            const half = sep / 2
            a.y += dir * half
            b.y -= dir * half
          }
          moved = true
        }
      }
    }
    if (!moved) break
  }

  // 写回位置
  const idToBox = new Map(boxes.map((b) => [b.id, b]))
  for (const n of visibleNodes) {
    const b = idToBox.get(n.id)
    if (b) n.position = { x: b.x, y: b.y }
  }
}

/**
 * 径向布局：使用 d3-hierarchy 的 tree() 按子树叶子数分配扇区
 * - hierarchy().count() 统计每个节点叶子数，d3.tree 默认按子树宽度分配角度
 * - tree().size([2π, radiusStep * maxDepth]) 将 x 轴映射为角度，y 轴映射为半径
 * - separation() 按深度衰减间隔，避免外圈节点过密
 * - baseRadius 按叶子数自适应，避免大子树重叠
 * - 仅对可见节点（未被折叠隐藏的后代）构建 hierarchy
 */
function applyRadialLayout() {
  const rootNode = store.nodes.find((n) => n.isRoot)
  if (!rootNode) return

  // 收集被折叠隐藏的后代 ID
  const hiddenIds = store.hiddenDescendantIds

  // 构造 d3-hierarchy 数据结构（仅可见节点）
  const childrenMap = new Map<string, BrainstormNode[]>()
  for (const n of store.nodes) {
    if (n.parentId && !hiddenIds.has(n.id)) {
      const arr = childrenMap.get(n.parentId) || []
      arr.push(n)
      childrenMap.set(n.parentId, arr)
    }
  }

  const buildChild = (n: BrainstormNode): { id: string; children?: any[] } => {
    const children = childrenMap.get(n.id) || []
    // 折叠节点的子树不递归（其后代已被 hiddenIds 过滤）
    if (n.collapsed) {
      return { id: n.id }
    }
    return {
      id: n.id,
      children: children.map(buildChild)
    }
  }

  const rootData = {
    id: rootNode.id,
    children: (childrenMap.get(rootNode.id) || []).map(buildChild)
  }

  // 构建 hierarchy 并统计叶子数（用于按子树叶子数分配扇区）
  // 注意：buildChild 返回类型 children 为可选（折叠节点无 children），
  // hierarchy 的子节点访问器返回 undefined 时表示无子节点，需显式标注类型
  const root = hierarchy<{ id: string; children?: any[] }>(
    rootData,
    (d) => d.children as { id: string; children?: any[] }[] | undefined
  )
  root.count()

  // 计算最大深度和叶子数
  const descendants = root.descendants()
  const maxDepth = descendants.reduce((max, d) => Math.max(max, d.depth), 0)
  const totalLeaves = root.leaves().length

  // baseRadius 按叶子数自适应：确保外圈弧长 ≥ 最大节点宽度，避免重叠
  // 数学约束：2π × maxDepth × radiusStep ≥ totalLeaves × maxNodeWidth
  // maxNodeWidth 取 340（与 CSS max-width 一致），并乘以 1.25 间距乘数
  // 让节点之间有充足的视觉呼吸空间，避免卡片贴近
  const spacingMultiplier = 1.25
  const maxNodeWidth = 340 * spacingMultiplier
  const minStepForNoOverlap = Math.ceil(
    (totalLeaves * maxNodeWidth) / (2 * Math.PI * Math.max(1, maxDepth))
  )
  // 径向方向间距约束：相邻层中心距离 ≥ (h_parent + h_child) / 2 + gap
  // 节点最大高度 190（根）+ 170（普通），需 ≥ 180 + 60(间隙) = 240
  // 取 280 让径向间距更宽敞，避免正上/正下方卡片上下贴得太近
  const minStepForHeight = 280
  const radiusStep = Math.max(minStepForHeight, minStepForNoOverlap)
  const maxRadius = radiusStep * Math.max(1, maxDepth)

  // d3 tree 布局：x 轴为角度 [0, 2π]，y 轴为半径 [0, maxRadius]
  // separation 固定为 1（所有相邻节点等间隔），确保 total_x_extent = totalLeaves - 1
  // 配合 radiusStep 计算可保证外圈弧长 ≥ 最大节点宽度，避免重叠
  const treeLayout = tree<{ id: string; children?: any[] }>()
    .size([2 * Math.PI, maxRadius])
    .separation(() => 1)

  treeLayout(root)

  // 极坐标转笛卡尔：d3-hierarchy 的 x 是角度，y 是半径
  // 角度从 -π/2 开始（顶部），符合习惯
  // 注意：node.position 是左上角坐标（Vue Flow 约定），需从中心点换算
  const centerX = 0
  const centerY = 0
  const rootH = 190
  const rootW = measureNodeWidth(rootNode.content, true)
  rootNode.position = { x: centerX - rootW / 2, y: centerY - rootH / 2 }

  // 节点 ID 到极坐标的映射
  const posMap = new Map<string, { angle: number; radius: number }>()
  for (const d of descendants) {
    posMap.set((d.data as { id: string }).id, {
      angle: (d.x ?? 0) - Math.PI / 2,
      radius: d.y ?? 0
    })
  }

  // 更新可见节点位置（径向布局是整体重排，覆盖原位置）
  // 被折叠隐藏的节点不更新位置，保留旧值（展开时由 clearDescendantPositions 清除重算）
  // position 存左上角坐标 = 中心点 - (width/2, height/2)，与 dagre/resolveCollisions 一致
  const normalH = 170
  for (const node of store.nodes) {
    if (node.id === rootNode.id) continue
    if (hiddenIds.has(node.id)) continue
    const pos = posMap.get(node.id)
    if (!pos) continue
    const w = measureNodeWidth(node.content, false)
    node.position = {
      x: centerX + pos.radius * Math.cos(pos.angle) - w / 2,
      y: centerY + pos.radius * Math.sin(pos.angle) - normalH / 2
    }
  }
}

/**
 * 重新布局（清除所有手动位置）
 */
function relayout() {
  for (const node of store.nodes) {
    node.position = null
  }
  manualNodeIds.value.clear()
  autoLayout()
  nextTick(() => safeFitView())
  ElMessage.success('已重新布局')
}

/**
 * 切换布局模式
 */
function switchLayout(mode: LayoutMode) {
  store.setLayoutMode(mode)
  // 清除手动位置重新布局
  for (const node of store.nodes) {
    node.position = null
  }
  manualNodeIds.value.clear()
  autoLayout(mode)
  nextTick(() => safeFitView())
}

// A4.3：监听节点数量变化（增删节点），自动布局仅缺失位置的节点
// 优化：异步布局 + 防抖，避免阻塞对话流程
// - 防抖（100ms）：AI 批量创建节点时只触发一次布局，避免中间帧浪费
// - requestAnimationFrame：将 dagre 计算推迟到下一帧，不阻塞当前对话消息渲染
//   dagre 对 500+ 节点的布局可能耗时 50-200ms，同步执行会卡顿对话流式输出
let _layoutDebounceTimer: ReturnType<typeof setTimeout> | null = null
let _layoutRafId: number | null = null

watch(
  () => store.nodes.length,
  () => {
    const needLayout = store.nodes.some((n) => !n.position)
    if (!needLayout) return

    // 防抖：100ms 内多次触发只执行一次（应对 AI 批量创建节点）
    if (_layoutDebounceTimer) clearTimeout(_layoutDebounceTimer)
    _layoutDebounceTimer = setTimeout(() => {
      _layoutDebounceTimer = null
      // 异步布局：使用 requestAnimationFrame 推迟到下一帧，不阻塞对话流式输出
      if (_layoutRafId !== null) cancelAnimationFrame(_layoutRafId)
      _layoutRafId = requestAnimationFrame(() => {
        _layoutRafId = null
        autoLayout()
      })
    }, 100)
  }
)

// 监听加载序号：每次加载/创建风暴时递增，确保同一方案重复加载也能重新布局并居中
watch(
  () => store.loadSeq,
  () => {
    if (!store.currentId) return
    const needLayout = store.nodes.some((n) => !n.position)
    if (needLayout) {
      autoLayout()
    }
    // 优先恢复上次的视口（zoom + 平移位置）；无保存视口时重置 MiniMap 居中
    const savedVp = store.savedViewport
    if (savedVp) {
      // 延迟应用，确保节点已渲染、dimensions 已初始化
      setTimeout(() => {
        applyViewport(savedVp)
      }, 120)
      store.clearSavedViewport()
    } else {
      miniMapRef.value?.resetCenter()
    }
  }
)

// 监听侧栏点击子节点的聚焦请求：折叠兄弟子树 + 展开选中节点 + 聚焦到选中节点子树
watch(
  () => store.pendingFocusNodeId,
  (nodeId) => {
    if (!nodeId) return
    const target = store.nodes.find((n) => n.id === nodeId)
    if (!target) {
      store.clearPendingFocus()
      return
    }
    // 节点可能刚被展开，清除其后代位置触发重算
    clearDescendantPositions(nodeId)
    nextTick(() => {
      autoLayout()
      // 收集选中节点的子树 ID（含自身），聚焦到该子树
      const subtreeIds = collectSubtreeIds(nodeId)
      focusSubtreeBounds(subtreeIds)
      // 折叠/展开状态已变更，防抖保存节点树
      debouncedSaveNodeTree()
      store.clearPendingFocus()
    })
  }
)

/**
 * 收集指定节点的子树所有节点 ID（含自身）
 * 用于侧栏点击子节点后聚焦时计算子树边界
 */
function collectSubtreeIds(nodeId: string): Set<string> {
  const set = new Set<string>([nodeId])
  const stack = [nodeId]
  const childMap = store.childrenMap
  while (stack.length > 0) {
    const cur = stack.pop()!
    const children = childMap.get(cur) || []
    for (const child of children) {
      if (!set.has(child.id)) {
        set.add(child.id)
        stack.push(child.id)
      }
    }
  }
  return set
}

// 节点拖拽开始事件：标记拖拽中，禁用悬停高亮避免 flowNodes 频繁重算
function onNodeDragStart(nodeDragEvent: { node: Node }) {
  isDragging.value = true
  // 清除已有悬停状态，避免拖拽过程中保持高亮
  hoveredNodeId.value = null
  // 拖拽开始即自动选中拖拽的节点（覆盖原选中状态）
  store.selectNode(nodeDragEvent.node.id)
}

// 节点拖拽结束事件
function onNodeDragStop(nodeDragEvent: { node: Node }) {
  isDragging.value = false
  const node = nodeDragEvent.node
  const storeNode = store.nodes.find((n) => n.id === node.id)
  if (storeNode) {
    storeNode.position = { x: node.position.x, y: node.position.y }
    store.dirty = true
    manualNodeIds.value.add(node.id)
  }
}

// 连接事件（手动连线）
onConnect((_connection) => {
  // 头脑风暴中暂不支持手动连线，节点关系通过添加子节点建立
  // 这里仅做提示
  ElMessage.info('请使用「添加子节点」按钮建立节点关系')
})

// 处理节点组件事件
function handleAddChild(parentId: string) {
  addingToParentId.value = parentId
  newChildContent.value = ''
  nextTick(() => {
    addChildInputRef.value?.focus()
  })
}

function confirmAddChild() {
  if (!addingToParentId.value) return
  const content = newChildContent.value.trim()
  if (!content) {
    addingToParentId.value = null
    return
  }
  store.addManualNode(addingToParentId.value, content)
  addingToParentId.value = null
  newChildContent.value = ''
  // 重新布局
  nextTick(() => {
    autoLayout()
    safeFitView()
  })
}

// ===== 语音集成（ASR + TTS + 流式 TTS + Barge-in）=====
// 复用 AIChatView.vue 的语音集成模式，将语音能力引入头脑风暴浮层输入框
const asr = useAsr()
const tts = useTts()
const streamingTts = useStreamingTts()

/** 录音前的浮层输入框原始内容（用于恢复用户已输入的文本） */
const preRecordingChildInput = ref('')
/** 浮层是否正在录音 */
const isRecordingChild = computed(
  () => asr.connectionState.value === 'listening' || asr.connectionState.value === 'connecting'
)

/**
 * 语音对话模式（AI 拓展流式生成时自动播报，用户说话自动打断）
 * 持久化键名独立于 AIChatView 的 voice_conversation_mode，互不影响
 */
const voiceConversationMode = ref<boolean>(
  localStorage.getItem('brainstorm_voice_conversation_mode') === 'true'
)
/** 上一次的 aiExpandContent 快照，用于计算增量 chunk 喂给 streamingTts */
let lastExpandedContent = ''

/** 切换语音对话模式 */
function toggleVoiceConversationMode() {
  voiceConversationMode.value = !voiceConversationMode.value
  localStorage.setItem('brainstorm_voice_conversation_mode', String(voiceConversationMode.value))
  if (!voiceConversationMode.value) {
    streamingTts.interrupt()
  }
  ElMessage.success(voiceConversationMode.value ? '已开启语音对话模式' : '已关闭语音对话模式')
}

/**
 * 切换浮层语音录制状态
 * - 未录音时：保存当前浮层输入 → 启动 ASR → 实时填充识别结果到浮层输入框
 * - 录音中时：停止 ASR → 保留最终识别结果在浮层输入框（追加到已有内容后）
 *
 * Barge-in：启动录音前若 TTS 正在播放，立即打断
 */
async function toggleChildVoiceRecording() {
  if (isRecordingChild.value) {
    // 停止录音
    const finalText = await asr.stopListening()
    if (finalText) {
      const base = preRecordingChildInput.value.trim()
      newChildContent.value = base ? `${base} ${finalText}` : finalText
    } else {
      newChildContent.value = preRecordingChildInput.value
    }
    preRecordingChildInput.value = ''
    nextTick(() => addChildInputRef.value?.focus())
    return
  }

  // Barge-in：启动录音前打断 TTS（streamingTts + 单句 tts）
  if (
    streamingTts.isSpeaking.value ||
    streamingTts.state.value === 'streaming' ||
    streamingTts.state.value === 'speaking'
  ) {
    await streamingTts.interrupt()
  }
  if (tts.isPlaying.value) {
    await tts.stopSpeaking()
  }

  // 检查 ASR 服务可用性
  const health = await asr.healthCheck()
  if (!health.available) {
    ElMessage.warning(
      `语音识别服务不可用：${health.message}。请确认 FunASR 已启动（ws://localhost:10095）`
    )
    return
  }

  // 保存当前浮层输入内容，录音结束后合并
  preRecordingChildInput.value = newChildContent.value
  newChildContent.value = ''

  try {
    await asr.startListening(
      {
        enableVad: true,
        enablePunctuation: true,
        enableItn: true,
        language: 'zh',
        mode: '2pass',
        vadSilenceMs: 800,
        vadSpeechMaxMs: 20000,
        scenario: 'brainstorm'
      },
      (realtimeText) => {
        // 实时识别结果更新浮层输入框
        const base = preRecordingChildInput.value.trim()
        newChildContent.value = base ? `${base} ${realtimeText}` : realtimeText
      }
    )
  } catch (err: any) {
    ElMessage.error(`启动语音识别失败：${err?.message || '未知错误'}`)
    // 恢复原始输入
    newChildContent.value = preRecordingChildInput.value
    preRecordingChildInput.value = ''
  }
}

// 监听 ASR 错误状态，显示错误提示
watch(asr.errorMessage, (msg) => {
  if (msg && asr.connectionState.value === 'error') {
    ElMessage.error(`语音识别错误：${msg}`)
  }
})

// ===== 流式 TTS 联动 AI 候选节点生成（边生成边播报）=====
// 监听 brainstorm store 的 aiExpandParentId 变化：
// - null → 有值（开始拓展）：若开启语音对话模式，启动流式 TTS 会话
// - 有值 → null（取消拓展）：打断 TTS
watch(
  () => store.aiExpandParentId,
  (newId, oldId) => {
    if (newId && !oldId) {
      // 开始拓展：重置增量快照，启动流式 TTS 会话
      lastExpandedContent = ''
      if (voiceConversationMode.value) {
        streamingTts.startStreamingSession().catch((err) => {
          console.warn('[StreamingTTS] 启动流式播报失败:', err)
        })
      }
    } else if (!newId && oldId) {
      // 取消拓展：打断 TTS
      streamingTts.interrupt()
    }
  }
)

// 监听 aiExpandContent 变化：计算增量 chunk，喂给 streamingTts
watch(
  () => store.aiExpandContent,
  (newContent) => {
    if (!store.aiExpandParentId) return
    // 边界处理：新一轮生成开始时 newContent 可能短于 lastExpandedContent
    if (newContent.length < lastExpandedContent.length) {
      lastExpandedContent = ''
    }
    const increment = newContent.substring(lastExpandedContent.length)
    lastExpandedContent = newContent
    // 即使语音对话模式关闭，也要持续更新 lastExpandedContent 快照
    // 避免用户中途切换模式时，增量计算包含大量历史文本导致播报不连贯
    if (!voiceConversationMode.value) return
    if (increment.length > 0) {
      streamingTts.feedChunk(increment)
    }
  }
)

// 监听 aiExpandDone 变为 true：结束流式 TTS 会话（flush 剩余文本）
watch(
  () => store.aiExpandDone,
  (done) => {
    if (done && voiceConversationMode.value) {
      streamingTts.endStreamingSession()
    }
  }
)

// 浮层关闭时主动停止录音（避免 ASR 无法停止）
watch(addingToParentId, (newId) => {
  if (!newId && isRecordingChild.value) {
    asr.stopListening().then((finalText) => {
      if (finalText) {
        const base = preRecordingChildInput.value.trim()
        newChildContent.value = base ? `${base} ${finalText}` : finalText
      }
      preRecordingChildInput.value = ''
    })
  }
})

/**
 * AI 拓展：将浮层中输入的内容作为拓展方向提示，调用 AI 生成候选子节点
 * - 输入内容仅作为方向提示，不创建手动节点
 * - AI 根据提示 + 上下文（节点路径、整棵树、风暴模式、相关历史方案等）生成 3-5 个候选气泡
 * - 生成的是候选态节点，可保留/废弃，与节点悬浮操作环的「AI 继续拓展」逻辑一致
 */
function confirmAddChildWithAI() {
  if (!addingToParentId.value) return
  const parentId = addingToParentId.value
  const hint = newChildContent.value.trim()
  if (!hint) {
    ElMessage.warning('请输入拓展方向后再点击 AI 拓展')
    addChildInputRef.value?.focus()
    return
  }
  if (store.generating || aiExpanding.value) {
    ElMessage.warning('AI 正在生成中，请稍候')
    return
  }
  // 未配置 AI 模型时跳转到设置页面并提示
  if (!ensureAIConfig(router)) return

  aiExpanding.value = true
  generatingNodeId.value = parentId
  // 自动选中父节点，确保侧栏节点属性面板切换为 AI 拓展流式展示视图
  store.selectNode(parentId)
  store
    .generateCandidatesWithHint(parentId, hint)
    .then(() => {
      ElMessage.success('AI 已根据输入方向生成候选节点')
      // 关闭浮层并清空输入
      addingToParentId.value = null
      newChildContent.value = ''
      // 重新布局
      nextTick(() => {
        autoLayout()
        safeFitView()
      })
    })
    .catch((e: unknown) => {
      ElMessage.error('AI 拓展失败：' + (e instanceof Error ? e.message : String(e)))
    })
    .finally(() => {
      aiExpanding.value = false
      generatingNodeId.value = null
    })
}

function cancelAddChild() {
  addingToParentId.value = null
  newChildContent.value = ''
}

function handleExpandNode(nodeId: string) {
  if (store.generating) {
    ElMessage.warning('AI 正在生成中，请稍候')
    return
  }
  // 未配置 AI 模型时跳转到设置页面并提示
  if (!ensureAIConfig(router)) return
  // 自动选中父节点，确保侧栏节点属性面板切换为 AI 拓展流式展示视图
  store.selectNode(nodeId)
  generatingNodeId.value = nodeId
  emit('expand-node', nodeId)
  // 调用 store 的 AI 生成方法
  store
    .generateCandidates(nodeId)
    .then((newIds: string[]) => {
      // 自动展开被拓展的父节点：若处于折叠状态，展开它让新候选节点立即可见
      // 仅作用于当前拓展的父节点，不影响其他已有节点的展开/折叠状态
      const parentNode = store.nodes.find((n) => n.id === nodeId)
      if (parentNode && parentNode.collapsed) {
        parentNode.collapsed = false
        // 展开后清除后代位置，让 autoLayout 重新计算子树布局
        clearDescendantPositions(nodeId)
      }
      // 新创建的候选节点标记为展开状态，便于后续保留后继续拓展
      for (const newId of newIds || []) {
        const newNode = store.nodes.find((n) => n.id === newId)
        if (newNode) {
          newNode.collapsed = false
        }
      }
      ElMessage.success('已生成候选节点')
      // 重新布局
      nextTick(() => {
        autoLayout()
        safeFitView()
      })
    })
    .catch((e: unknown) => {
      ElMessage.error('AI 生成失败：' + (e instanceof Error ? e.message : String(e)))
    })
    .finally(() => {
      generatingNodeId.value = null
    })
}

function handleRefreshNode(nodeId: string, batchId: string) {
  // 刷新候选节点：清除旧的，重新生成
  const node = store.nodes.find((n) => n.id === nodeId)
  if (node?.parentId) {
    // 未配置 AI 模型时跳转到设置页面并提示
    if (!ensureAIConfig(router)) return
    // 自动选中父节点，确保侧栏节点属性面板切换为 AI 拓展流式展示视图
    store.selectNode(node.parentId)
    // 先清除该批次候选
    store.refreshCandidates(node.parentId, batchId)
    // 重新调用 AI 生成
    if (!store.generating) {
      generatingNodeId.value = node.parentId
      store
        .generateCandidates(node.parentId)
        .then(() => {
          ElMessage.success('已重新生成候选节点')
          nextTick(() => {
            autoLayout()
            safeFitView()
          })
        })
        .catch((e: unknown) => {
          ElMessage.error('重新生成失败：' + (e instanceof Error ? e.message : String(e)))
        })
        .finally(() => {
          generatingNodeId.value = null
        })
    }
  }
}

/**
 * 处理节点折叠/展开（增量布局，不全量重排）
 * - 折叠：隐藏后代节点，可见节点位置不变，无需重排
 * - 展开：清除被展开节点的所有后代位置，让 autoLayout 重新计算子树位置
 *   （因为展开前后代节点可能从未布局过，或位置基于旧的上下文已过期）
 */
function handleToggleCollapse(nodeId: string) {
  const target = store.nodes.find((n) => n.id === nodeId)
  if (!target) return
  // 仅展开时需要重算后代位置（折叠时后代被隐藏，位置保留即可）
  if (!target.collapsed) {
    // 刚刚从折叠切换为展开，清除后代位置触发重算
    clearDescendantPositions(nodeId)
  }
  nextTick(() => {
    autoLayout()
    // 折叠/展开后不强制 fitView，保持用户当前视图
    // 仅 debounce 保存节点树（含 collapsed 状态）
    debouncedSaveNodeTree()
  })
}

/**
 * 构建节点深度映射（BFS）
 */
function buildDepthMap(): Map<string, number> {
  const depthMap = new Map<string, number>()
  const root = store.nodes.find((n) => n.isRoot)
  if (!root) return depthMap
  depthMap.set(root.id, 0)
  const queue: string[] = [root.id]
  while (queue.length > 0) {
    const currentId = queue.shift()!
    const currentDepth = depthMap.get(currentId) ?? 0
    const children = store.childrenMap.get(currentId) || []
    for (const child of children) {
      depthMap.set(child.id, currentDepth + 1)
      queue.push(child.id)
    }
  }
  return depthMap
}

/**
 * 检查节点是否可见（所有祖先均非折叠状态）
 */
function isNodeVisible(nodeId: string): boolean {
  const nodeMap = store.nodeMap
  let current = nodeMap.get(nodeId)
  while (current && current.parentId) {
    const parent = nodeMap.get(current.parentId)
    if (!parent || parent.collapsed) return false
    current = parent
  }
  return true
}

/**
 * 获取操作范围节点 ID 集合
 * 无选中节点时返回全部节点，有选中节点时返回该节点的子树（含自身）
 */
function getScopeNodeIds(): Set<string> {
  if (store.selectedNodeId) {
    return collectSubtreeIds(store.selectedNodeId)
  }
  return new Set(store.nodes.map((n) => n.id))
}

/**
 * 展开1层：找到范围内可见的已折叠节点中深度最浅的层，展开它们
 * 例如：所有节点都缩到根节点时，展开根节点的直接子节点（第1层）
 */
function handleExpandOneLevel() {
  const scope = getScopeNodeIds()
  const depthMap = buildDepthMap()

  // 收集范围内所有可见且已折叠且有子节点的节点
  const candidates: Array<{ id: string; depth: number }> = []
  for (const node of store.nodes) {
    if (!scope.has(node.id)) continue
    if (!node.collapsed) continue
    if (!isNodeVisible(node.id)) continue
    const hasChildren = store.childrenMap.get(node.id)?.length ?? 0 > 0
    if (!hasChildren) continue
    candidates.push({ id: node.id, depth: depthMap.get(node.id) ?? 0 })
  }

  if (candidates.length === 0) {
    ElMessage.info('没有可展开的层')
    return
  }

  // 找到最浅的层并展开
  const minDepth = Math.min(...candidates.map((c) => c.depth))
  const toExpand = candidates.filter((c) => c.depth === minDepth)

  for (const { id } of toExpand) {
    const node = store.nodes.find((n) => n.id === id)
    if (node) {
      node.collapsed = false
      clearDescendantPositions(id)
    }
  }

  // 全量重新布局，确保展开后所有节点位置正确
  for (const node of store.nodes) {
    if (!node.isRoot) node.position = null
  }
  manualNodeIds.value.clear()
  autoLayout()
  nextTick(() => {
    safeFitView()
    debouncedSaveNodeTree()
  })
}

/**
 * 收缩1层：找到范围内可见的未折叠节点中最深的层（有子节点），折叠它们
 * 例如：根节点+子节点+孙节点都可见时，折叠孙节点（最深1层）
 */
function handleCollapseOneLevel() {
  const scope = getScopeNodeIds()
  const depthMap = buildDepthMap()

  // 收集范围内所有可见且未折叠且有子节点的节点（排除根节点）
  const candidates: Array<{ id: string; depth: number }> = []
  for (const node of store.nodes) {
    if (!scope.has(node.id)) continue
    if (node.collapsed) continue
    if (node.isRoot) continue
    if (!isNodeVisible(node.id)) continue
    const hasChildren = store.childrenMap.get(node.id)?.length ?? 0 > 0
    if (!hasChildren) continue
    candidates.push({ id: node.id, depth: depthMap.get(node.id) ?? 0 })
  }

  if (candidates.length === 0) {
    ElMessage.info('没有可收缩的层')
    return
  }

  // 找到最深的层并折叠
  const maxDepth = Math.max(...candidates.map((c) => c.depth))
  const toCollapse = candidates.filter((c) => c.depth === maxDepth)

  for (const { id } of toCollapse) {
    const node = store.nodes.find((n) => n.id === id)
    if (node) {
      node.collapsed = true
    }
  }

  // 全量重新布局，确保收缩后所有节点位置正确
  for (const node of store.nodes) {
    if (!node.isRoot) node.position = null
  }
  manualNodeIds.value.clear()
  autoLayout()
  nextTick(() => {
    safeFitView()
    debouncedSaveNodeTree()
  })
}

/**
 * 清除指定节点的所有后代位置（递归）
 * 用于展开折叠节点时，让 autoLayout 重新计算子树布局
 */
function clearDescendantPositions(nodeId: string) {
  const stack = [nodeId]
  while (stack.length > 0) {
    const currentId = stack.pop()!
    for (const n of store.nodes) {
      if (n.parentId === currentId) {
        n.position = null
        stack.push(n.id)
      }
    }
  }
}

// 防抖保存节点树（高频操作如折叠/展开时避免频繁写入）
let saveNodeTreeTimer: ReturnType<typeof setTimeout> | null = null
function debouncedSaveNodeTree() {
  if (!store.currentId) return
  if (saveNodeTreeTimer) clearTimeout(saveNodeTreeTimer)
  saveNodeTreeTimer = setTimeout(() => {
    store.saveNodeTree().catch(() => {})
    saveNodeTreeTimer = null
  }, 500)
}

// 保存
async function handleSave() {
  await store.saveCurrent()
  ElMessage.success('已保存')
  emit('save')
}

// 画布点击空白处取消选中
function onPaneClick() {
  store.selectNode(null)
  addingToParentId.value = null
}

// ===== 节点多选与批量操作 =====
const selectedCount = computed(() => selectedNodeIds.value.size)

function batchKeep() {
  let count = 0
  for (const id of selectedNodeIds.value) {
    const node = store.nodes.find((n) => n.id === id)
    if (node && node.status === 'candidate') {
      store.keepCandidate(id)
      count++
    }
  }
  if (count > 0) ElMessage.success(`已保留 ${count} 个候选节点`)
  else ElMessage.info('未选中任何候选节点')
}

function batchDiscard() {
  let count = 0
  for (const id of selectedNodeIds.value) {
    const node = store.nodes.find((n) => n.id === id)
    if (node && node.status !== 'discarded' && !node.isRoot) {
      store.discardNode(id)
      count++
    }
  }
  if (count > 0) ElMessage.info(`已废弃 ${count} 个节点`)
  else ElMessage.info('未选中可废弃的节点')
}

async function batchDelete() {
  if (selectedNodeIds.value.size === 0) {
    ElMessage.info('未选中任何节点')
    return
  }
  try {
    await ElMessageBox.confirm(
      `确定删除选中的 ${selectedNodeIds.value.size} 个节点及其子节点吗？`,
      '批量删除确认',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
    )
    let count = 0
    for (const id of Array.from(selectedNodeIds.value)) {
      const node = store.nodes.find((n) => n.id === id)
      if (node && !node.isRoot) {
        store.removeNode(id)
        count++
      }
    }
    ElMessage.success(`已删除 ${count} 个节点`)
    selectedNodeIds.value.clear()
  } catch {
    // 用户取消
  }
}

// ===== 拖拽插入历史方案 =====
// 拖拽悬停时高亮提示
const dragOverActive = ref(false)

function onDragOver(e: DragEvent) {
  // 仅当拖拽携带历史方案标识时才允许 drop
  const types = e.dataTransfer?.types || []
  if (!types.includes('application/brainstorm-id')) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  dragOverActive.value = true
}

function onDragLeave() {
  dragOverActive.value = false
}

async function onDrop(e: DragEvent) {
  e.preventDefault()
  dragOverActive.value = false
  const brainstormId = e.dataTransfer?.getData('application/brainstorm-id')
  if (!brainstormId) return
  if (!store.currentId) {
    ElMessage.warning('请先创建或加载一个风暴后再拖拽插入')
    return
  }
  try {
    // 若有选中节点，则挂载到选中节点下；否则挂载到根节点下
    const targetNodeId = store.selectedNodeId || undefined
    const newIds = await store.insertFromBrainstorm(brainstormId, targetNodeId)
    if (newIds.length > 0) {
      ElMessage.success('已插入历史方案节点')
      // 重新布局
      nextTick(() => {
        autoLayout()
        safeFitView()
      })
    }
  } catch (err: unknown) {
    ElMessage.error('插入失败：' + (err instanceof Error ? err.message : String(err)))
  }
}

// 缩放控制
function handleZoomIn() {
  zoomIn()
}

function handleZoomOut() {
  zoomOut()
}

function handleFitView() {
  safeFitView()
}

// 暴露方法给父组件
defineExpose({
  autoLayout,
  relayout,
  fitView: () => safeFitView()
})

// A4.3：组件卸载前清理布局定时器，避免卸载后仍触发 autoLayout
onBeforeUnmount(() => {
  if (_layoutDebounceTimer) {
    clearTimeout(_layoutDebounceTimer)
    _layoutDebounceTimer = null
  }
  if (_layoutRafId !== null) {
    cancelAnimationFrame(_layoutRafId)
    _layoutRafId = null
  }
  // 清理语音资源：停止录音 / 停止 TTS（全局单例，不 destroy）
  if (isRecordingChild.value) {
    asr.stopListening().catch(() => {})
  }
  streamingTts.interrupt()
  if (tts.isPlaying.value) {
    tts.stopSpeaking().catch(() => {})
  }
})

onMounted(() => {
  if (store.nodes.length > 0) {
    autoLayout()
  }
  // 组件重建后（如切换页面回来），恢复当前风暴的视口到新的 VueFlow 实例
  // VueFlow 重建后 viewport 会重置为 {zoom:1,x:0,y:0}，需从 store 恢复
  if (store.currentId) {
    const hasSavedViewport =
      store.zoom !== 1 || store.viewport.x !== 0 || store.viewport.y !== 0
    if (hasSavedViewport) {
      const savedVp = {
        zoom: store.zoom,
        x: store.viewport.x,
        y: store.viewport.y
      }
      // 阻止 VueFlow 初始化时 viewport 变化覆盖 store 中的值
      applyingSavedViewport = true
      // 标记 MiniMap 已居中，阻止自动 centerView 覆盖保存的视口
      nextTick(() => {
        miniMapRef.value?.markCentered()
      })
      // 延迟应用视口，确保 d3Zoom/d3Selection 已初始化
      setTimeout(() => {
        if (d3Zoom.value && d3Selection.value) {
          const transform = zoomIdentity
            .translate(savedVp.x, savedVp.y)
            .scale(savedVp.zoom)
          d3Zoom.value.transform(d3Selection.value, transform)
        }
        // 延迟重置标志，确保 VueFlow 初始化触发的 viewport 变化被忽略
        setTimeout(() => {
          applyingSavedViewport = false
        }, 50)
      }, 100)
    }
  }
})
</script>

<template>
  <div class="brainstorm-canvas" :class="{ dialog: dialogMode }">
    <!-- 顶部操作栏 -->
    <div v-if="showToolbar" class="canvas-toolbar">
      <div class="toolbar-left">
        <span class="canvas-title">{{ store.title || '未命名风暴' }}</span>
        <span v-if="store.dirty" class="dirty-badge">未保存</span>
        <span v-if="store.saving" class="saving-badge">
          <el-icon class="is-loading"><Loading /></el-icon>
          保存中
        </span>
      </div>
      <div class="toolbar-right">
        <!-- 布局切换 -->
        <el-radio-group
          :model-value="store.layoutMode"
          size="small"
          @change="(v: string | number | boolean) => switchLayout(v as LayoutMode)"
        >
          <el-radio-button value="tree">树形</el-radio-button>
          <el-radio-button value="radial">径向</el-radio-button>
        </el-radio-group>
        <el-button size="small" @click="relayout" title="重新布局">
          <el-icon><Refresh /></el-icon>
        </el-button>
        <el-button size="small" @click="handleZoomIn" title="放大">+</el-button>
        <el-button size="small" @click="handleZoomOut" title="缩小">-</el-button>
        <el-button size="small" @click="handleFitView" title="适应视图">适应</el-button>
        <el-button size="small" @click="handleExpandOneLevel" title="展开1层">展开</el-button>
        <el-button size="small" @click="handleCollapseOneLevel" title="收缩1层">收缩</el-button>
        <el-button
          type="primary"
          size="small"
          @click="handleSave"
          :disabled="!store.currentId"
          :loading="store.saving"
        >
          保存
        </el-button>
        <el-button
          v-if="showSidebarToggle && !sidebarVisible"
          size="small"
          @click="emit('toggle-sidebar')"
          title="显示侧栏"
        >
          侧栏
        </el-button>
      </div>
    </div>

    <!-- 画布主体 -->
    <div
      class="canvas-body"
      :class="{ 'drag-over': dragOverActive }"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <VueFlow
        :nodes="flowNodes"
        :edges="flowEdges"
        :min-zoom="0.01"
        :max-zoom="100"
        :default-viewport="{ zoom: 1 }"
        :select-nodes-on-drag="true"
        :nodes-draggable="true"
        :nodes-connectable="false"
        :elements-selectable="true"
        :multi-selection-key="'shift'"
        @node-drag-stop="onNodeDragStop"
        @node-drag-start="onNodeDragStart"
        @pane-click="onPaneClick"
        @selection-change="onSelectionChange"
        @node-mouse-enter="onNodeMouseEnter"
        @node-mouse-leave="onNodeMouseLeave"
      >
        <template #node-brainstorm="nodeProps">
          <BrainstormNodeComponent
            :id="nodeProps.id"
            :data="nodeProps.data"
            @add-child="handleAddChild"
            @expand="handleExpandNode"
            @refresh="handleRefreshNode"
            @toggle-collapse="handleToggleCollapse"
            @focus-subtree="handleFocusSubtree"
          />
        </template>

        <Background :gap="20" :size="1" pattern-color="var(--border-color)" />
        <Controls :show-interactive="false" />
        <BrainstormMiniMap
          ref="miniMapRef"
          pannable
          zoomable
          :node-color="(node: Node) => {
            const data = node.data as BrainstormNode
            if (data?.status === 'candidate') return '#409eff'
            if (data?.status === 'discarded') return '#909399'
            if (data?.status === 'manual') return '#e6a23c'
            return '#67c23a'
          }"
        />
      </VueFlow>

      <!-- 聚焦子树时右上角显示「返回全貌」按钮 -->
      <transition name="fade">
        <button
          v-if="focusedNodeId"
          class="exit-focus-btn"
          title="退出子树聚焦，返回全貌视图"
          @click="exitFocus"
        >
          <el-icon><Close /></el-icon>
          返回全貌
        </button>
      </transition>

      <!-- 添加子节点输入框（浮动） -->
      <div v-if="addingToParentId" class="add-child-overlay">
        <div class="add-child-dialog">
          <div class="add-child-title">
            添加子节点
            <el-tooltip
              :content="voiceConversationMode ? '语音对话模式已开启（AI 拓展将自动播报）' : '语音对话模式已关闭'"
              placement="top"
            >
              <el-button
                link
                :type="voiceConversationMode ? 'success' : 'default'"
                size="small"
                @click="toggleVoiceConversationMode"
              >
                <el-icon><Microphone /></el-icon>
                {{ voiceConversationMode ? '语音对话：开' : '语音对话：关' }}
              </el-button>
            </el-tooltip>
          </div>
          <input
            ref="addChildInputRef"
            v-model="newChildContent"
            class="add-child-input"
            :placeholder="isRecordingChild ? '正在聆听...' : '输入子节点内容，或输入拓展方向后点击 AI 拓展...'"
            @keydown.enter="confirmAddChild"
            @keydown.escape="cancelAddChild"
          />
          <div class="add-child-hint">
            点击「AI 拓展」将根据输入方向生成 3-5 个候选气泡；点击「语音」可语音输入
          </div>
          <div class="add-child-actions">
            <el-button size="small" @click="cancelAddChild">取消</el-button>
            <el-button
              type="success"
              size="small"
              :loading="aiExpanding"
              :disabled="aiExpanding"
              @click="confirmAddChildWithAI"
            >
              {{ aiExpanding ? 'AI 拓展中...' : 'AI 拓展' }}
            </el-button>
            <el-button
              :type="isRecordingChild ? 'danger' : 'primary'"
              size="small"
              :icon="isRecordingChild ? Close : Microphone"
              @click="toggleChildVoiceRecording"
            >
              {{ isRecordingChild ? '停止' : '语音' }}
            </el-button>
            <el-button type="primary" size="small" @click="confirmAddChild">确定</el-button>
          </div>
        </div>
      </div>

      <!-- 批量操作工具栏（多选时显示） -->
      <transition name="slide-up">
        <div v-if="selectedCount > 0" class="batch-toolbar">
          <span class="batch-info">已选中 {{ selectedCount }} 个节点</span>
          <div class="batch-actions">
            <el-button size="small" type="success" :icon="Check" @click="batchKeep">
              批量保留
            </el-button>
            <el-button size="small" :icon="Close" @click="batchDiscard">
              批量废弃
            </el-button>
            <el-button size="small" type="danger" :icon="Delete" @click="batchDelete">
              批量删除
            </el-button>
          </div>
        </div>
      </transition>

      <!-- 空状态 -->
      <div v-if="store.nodes.length === 0" class="empty-state">
        <div class="empty-icon">💭</div>
        <div class="empty-title">开始头脑风暴</div>
        <div class="empty-desc">从任意入口创建风暴，AI 将帮你拓展思路</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.brainstorm-canvas {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  background-color: var(--bg-color);
  overflow: hidden;
  position: relative;
}

.brainstorm-canvas.dialog {
  height: 70vh;
}

/* 顶部操作栏 */
.canvas-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  background-color: var(--card-bg);
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
  gap: 12px;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.canvas-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dirty-badge {
  font-size: 11px;
  color: #e6a23c;
  background-color: rgba(230, 162, 60, 0.1);
  padding: 2px 8px;
  border-radius: 4px;
}

.saving-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

/* 画布主体 */
.canvas-body {
  flex: 1;
  position: relative;
  overflow: hidden;
}

/* 拖拽悬停高亮 */
.canvas-body.drag-over {
  outline: 2px dashed var(--primary-color);
  outline-offset: -4px;
  background-color: rgba(64, 158, 255, 0.04);
}

/* Vue Flow 样式覆盖 */
.canvas-body :deep(.vue-flow) {
  background-color: var(--bg-color);
}

.canvas-body :deep(.vue-flow__node) {
  padding: 0;
  /* dim/highlight 切换时平滑过渡 */
  transition: opacity 0.2s ease, box-shadow 0.2s ease;
}

/* 悬停路径高亮：路径节点高亮，其他节点 dim 到 opacity:0.2 */
.canvas-body :deep(.vue-flow__node.dimmed) {
  opacity: 0.2;
}

.canvas-body :deep(.vue-flow__node.highlighted) {
  opacity: 1;
}

.canvas-body :deep(.vue-flow__node.selected) {
  box-shadow: none;
}

.canvas-body :deep(.vue-flow__controls) {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
}

.canvas-body :deep(.vue-flow__minimap) {
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
}

/* 返回全貌按钮（聚焦子树时显示在右上角） */
.exit-focus-btn {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 30;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  background: var(--primary-color);
  color: #fff;
  border: none;
  border-radius: 16px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(64, 158, 255, 0.35);
  transition: all 0.2s ease;
}

.exit-focus-btn:hover {
  background: #66b1ff;
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(64, 158, 255, 0.5);
}

/* 添加子节点浮层 */
.add-child-overlay {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 100;
}

.add-child-dialog {
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 16px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  width: 320px;
}

.add-child-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 10px;
}

.add-child-input {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background-color: var(--bg-color);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
  transition: border-color 0.2s;
}

.add-child-input:focus {
  border-color: var(--primary-color);
  box-shadow: 0 0 0 2px rgba(64, 158, 255, 0.15);
}

.add-child-hint {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.4;
}

.add-child-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

/* 空状态 */
.empty-state {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  text-align: center;
  color: var(--text-secondary);
  pointer-events: none;
}

.empty-icon {
  font-size: 64px;
  margin-bottom: 12px;
  opacity: 0.5;
}

.empty-title {
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 8px;
}

.empty-desc {
  font-size: 13px;
}

/* 批量操作工具栏 */
.batch-toolbar {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 24px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.15);
  z-index: 50;
}

.batch-info {
  font-size: 13px;
  color: var(--text-primary);
  font-weight: 600;
  white-space: nowrap;
}

.batch-actions {
  display: flex;
  gap: 6px;
}

/* 滑入动画 */
.slide-up-enter-active,
.slide-up-leave-active {
  transition: all 0.25s ease;
}

.slide-up-enter-from,
.slide-up-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(20px);
}
</style>

<style>
/* Vue Flow 全局样式（非 scoped） */
@import '@vue-flow/core/dist/style.css';
@import '@vue-flow/core/dist/theme-default.css';
@import '@vue-flow/controls/dist/style.css';
@import '@vue-flow/minimap/dist/style.css';

.vue-flow__node {
  font-family: inherit;
}
</style>
