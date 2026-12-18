<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useVueFlow, getTransformForBounds, type GraphNode } from '@vue-flow/core'
import { zoomIdentity } from 'd3-zoom'

/**
 * 自定义 MiniMap：
 * 1. boundingRect 仅基于节点边界，不与视口取并集 → MiniMap 范围始终为节点包围盒
 * 2. 通过 setTranslateExtent 约束平移 → 视口框碰到 MiniMap 边缘就停住
 * 3. 通过 setMinZoom 约束缩放 → 缩到刚好能看到全部节点就不能再缩小
 * 4. 节点增减时 bb 自动重算 → 限制范围自动适配
 */
const props = withDefaults(defineProps<{
  width?: number
  height?: number
  pannable?: boolean
  zoomable?: boolean
  nodeColor?: (node: GraphNode) => string
  nodeStrokeColor?: string | ((node: GraphNode) => string)
  nodeStrokeWidth?: number
  nodeBorderRadius?: number
  maskColor?: string
  maskStrokeColor?: string
  maskStrokeWidth?: number
  maskBorderRadius?: number
  offsetScale?: number
  zoomStep?: number
  maxZoom?: number
}>(), {
  width: 200,
  height: 150,
  pannable: false,
  zoomable: false,
  nodeStrokeWidth: 5,
  nodeBorderRadius: 5,
  maskColor: 'rgba(10, 10, 10, 0.5)',
  maskStrokeColor: 'none',
  maskStrokeWidth: 1,
  maskBorderRadius: 0,
  offsetScale: 5,
  zoomStep: 1,
  maxZoom: 2.5
})

const {
  viewport,
  dimensions,
  getNodes,
  panBy,
  zoomTo,
  d3Zoom,
  d3Selection
} = useVueFlow()

/**
 * centerView（主画布 fitView）的缩放上下限：
 * - 与 BrainstormCanvas 的 safeFitView 保持一致
 * - FIT_MAX_ZOOM=1.0：节点少时（如新建空风暴）避免 zoom 过大撑满屏幕
 * - FIT_MIN_ZOOM=0.2：节点多时避免缩到看不清
 */
const FIT_MAX_ZOOM = 1.0
const FIT_MIN_ZOOM = 0.2

/**
 * 注意：不使用 setViewport / fitView 设置视口位置。
 * vue-flow 的 setViewport / fitView 内部调用 transformViewport → clampPosition，
 * clampPosition 不考虑 zoom，直接把 -x 限制在 translateExtent 内，
 * 导致 fitView 居中结果被错误拉到 translateExtent 边界，视口框偏移。
 * 改用 d3Zoom.transform / panBy / zoomTo，它们走 d3Zoom.constrain()（defaultConstrain），
 * 正确考虑 zoom 与 translateExtent 的关系。
 */
const hasCenteredInitially = ref(false)

const isPanning = ref(false)

// ===== 点击导航状态 =====
// SVG 元素引用（用于计算点击位置 → flow 坐标映射）
const svgRef = ref<SVGSVGElement | null>(null)
// 拖拽/点击起始位置和时间（用于区分点击 vs 拖拽）
let mouseDownPos: { x: number; y: number } | null = null
let mouseDownTime = 0
// 移动阈值（px）和时长阈值（ms）：未超过则视为点击
const CLICK_MOVE_THRESHOLD = 3
const CLICK_TIME_THRESHOLD = 300

// 节点包围盒（仅基于可见、已初始化节点）
const bb = computed(() => {
  const nodes = getNodes.value.filter(n => !n.hidden && n.dimensions && n.dimensions.width > 0)
  if (!nodes.length) return { x: 0, y: 0, width: 1, height: 1 }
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
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
})

// 视口边界（用于绘制遮罩框）
const viewBB = computed(() => ({
  x: -viewport.value.x / viewport.value.zoom,
  y: -viewport.value.y / viewport.value.zoom,
  width: (dimensions.value.width || 1) / viewport.value.zoom,
  height: (dimensions.value.height || 1) / viewport.value.zoom
}))

// boundingRect：有节点时仅基于节点边界（不与视口取并集），
// 无节点时基于视口边界（确保空状态下视口框居中显示在 MiniMap 内，不偏移）
const boundingRect = computed(() => {
  if (!hasNodes.value) {
    return viewBB.value
  }
  return bb.value
})

// MiniMap 视图范围最小宽高（flow 单位）
// 当节点包围盒小于此值时（如新建风暴只有根节点），viewBox 扩展到该尺寸，
// 节点居中四周留白，避免 MiniMap 中节点缩略图显示过大。
const MIN_VIEWBOX_WIDTH = 800
const MIN_VIEWBOX_HEIGHT = 600

const viewScale = computed(() => {
  const sw = boundingRect.value.width / props.width
  const sh = boundingRect.value.height / props.height
  let scale = Math.max(sw, sh) || 1
  // 应用最小 viewBox 限制：内容过少时缩小 viewScale 使 viewBox 达到最小尺寸
  const minScale = Math.max(MIN_VIEWBOX_WIDTH / props.width, MIN_VIEWBOX_HEIGHT / props.height)
  if (scale < minScale) scale = minScale
  return scale
})

const viewBox = computed(() => {
  const vw = viewScale.value * props.width
  const vh = viewScale.value * props.height
  const offset = props.offsetScale * viewScale.value
  return {
    offset,
    x: boundingRect.value.x - (vw - boundingRect.value.width) / 2 - offset,
    y: boundingRect.value.y - (vh - boundingRect.value.height) / 2 - offset,
    width: vw + offset * 2,
    height: vh + offset * 2
  }
})

const viewBoxStr = computed(() =>
  `${viewBox.value.x} ${viewBox.value.y} ${viewBox.value.width} ${viewBox.value.height}`
)

// 遮罩路径：外框减去视口框
const maskD = computed(() => {
  const vb = viewBox.value
  const r = props.maskBorderRadius
  const v = viewBB.value
  return `M${vb.x - vb.offset},${vb.y - vb.offset} h${vb.width + vb.offset * 2} v${vb.height + vb.offset * 2} h${-(vb.width + vb.offset * 2)}z M${v.x + r},${v.y} h${v.width - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${v.height - 2 * r} a${r},${r} 0 0 1 ${-r},${r} h${-(v.width - 2 * r)} a${r},${r} 0 0 1 ${-r},${-r} v${-(v.height - 2 * r)} a${r},${r} 0 0 1 ${r},${-r}z`
})

const visibleNodes = computed(() =>
  getNodes.value.filter(n => !n.hidden && n.dimensions && n.dimensions.width > 0)
)

const nodeColorFn = computed(() =>
  typeof props.nodeColor === 'function' ? props.nodeColor : () => '#67c23a'
)
const nodeStrokeColorFn = computed(() =>
  typeof props.nodeStrokeColor === 'function'
    ? props.nodeStrokeColor
    : () => (props.nodeStrokeColor as string) || 'transparent'
)

/**
 * 最小缩放：保证视口框完全包含在 MiniMap 显示范围（viewBox）内
 * viewBB.width = dw / zoom <= viewBox.width  →  zoom >= dw / viewBox.width
 * viewBB.height = dh / zoom <= viewBox.height  →  zoom >= dh / viewBox.height
 * 缩到视口框 = viewBox（占满 MiniMap）时即不能再缩小
 * 此时 viewBox 包含 bb，全部节点仍可见
 */
const hasNodes = computed(() =>
  getNodes.value.some(n => !n.hidden && n.dimensions && n.dimensions.width > 0)
)

const minZoom = computed(() => {
  if (!hasNodes.value) return 0.01
  const dw = dimensions.value.width || 1
  const dh = dimensions.value.height || 1
  return Math.max(dw / viewBox.value.width, dh / viewBox.value.height)
})

// 实际最大缩放：确保 >= minZoom，避免视口框超出 MiniMap 范围
const realMaxZoom = computed(() => Math.max(props.maxZoom, minZoom.value))

// 注意：不在此处调用 setMinZoom / setMaxZoom / setTranslateExtent。
// 这些是 VueFlow 全局方法，会直接影响主画布的缩放和平移范围。
// 当节点较少时（如新建风暴只有根节点），minZoom 会被计算得很大（如 5.71），
// 导致主画布缩放范围被锁定为 [minZoom, minZoom]，完全无法缩放。
// MiniMap 的滚轮缩放（onWheel）已通过本地 minZoom / realMaxZoom 进行 clamp，
// 不需要修改全局缩放范围。主画布的缩放范围由 VueFlow 组件的
// :min-zoom="0.01" :max-zoom="100" 配置控制。

/**
 * 居中视口到节点包围盒。
 * d3Zoom.transform 内部不调用 constrain，直接设置 transform，
 * 所以不会被 translateExtent 限制，能正确居中。
 * 返回 true 表示成功执行，false 表示条件不满足。
 *
 * 节点过多时的降级策略：
 * 当可见节点包围盒过大，完整显示所需的 zoom < FIT_MIN_ZOOM 时，
 * 不再强缩到看不清，改为聚焦根节点，以 FIT_MAX_ZOOM 显示。
 */
function centerView(): boolean {
  if (!d3Zoom.value || !d3Selection.value) return false
  const dw = dimensions.value.width
  const dh = dimensions.value.height
  if (!dw || !dh) return false
  if (!hasNodes.value) return false
  if (bb.value.width <= 0 || bb.value.height <= 0) return false

  const bounds = {
    x: bb.value.x,
    y: bb.value.y,
    width: bb.value.width,
    height: bb.value.height
  }
  // 计算完整显示所需的理论 zoom（不经过 clamp）
  // 若理论 zoom < FIT_MIN_ZOOM，说明节点过多无法清晰完整显示，改为聚焦根节点
  const naturalZoom = Math.min(dw / Math.max(bounds.width, 1), dh / Math.max(bounds.height, 1))
  if (naturalZoom < FIT_MIN_ZOOM) {
    return focusOnRootNode()
  }
  const { x, y, zoom } = getTransformForBounds(
    bounds,
    dw,
    dh,
    FIT_MIN_ZOOM,
    FIT_MAX_ZOOM,
    0.2
  )
  const transform = zoomIdentity.translate(x, y).scale(zoom)
  d3Zoom.value.transform(d3Selection.value, transform)
  return true
}

/**
 * 聚焦根节点：以根节点为中心，以 FIT_MAX_ZOOM 显示。
 * 用于节点过多时 centerView 的降级策略，保证根节点清晰可见。
 */
function focusOnRootNode(): boolean {
  if (!d3Zoom.value || !d3Selection.value) return false
  const dw = dimensions.value.width
  const dh = dimensions.value.height
  if (!dw || !dh) return false
  const rootNode = getNodes.value.find(
    (n) => !n.hidden && n.dimensions && n.dimensions.width > 0 && (n.data as any)?.isRoot
  )
  if (!rootNode || !rootNode.dimensions) return false
  const rootCenterX = rootNode.computedPosition.x + rootNode.dimensions.width / 2
  const rootCenterY = rootNode.computedPosition.y + rootNode.dimensions.height / 2
  const targetZoom = FIT_MAX_ZOOM
  const tx = dw / 2 - rootCenterX * targetZoom
  const ty = dh / 2 - rootCenterY * targetZoom
  const transform = zoomIdentity.translate(tx, ty).scale(targetZoom)
  d3Zoom.value.transform(d3Selection.value, transform)
  return true
}

/**
 * 初始居中：用 debounce 方式监听 bb 变化。
 *
 * 为什么用 debounce：
 * - autoLayout 改变节点位置后，bb 会变化
 * - 节点 dimensions 逐步初始化时，bb 也会变化
 * - 用 debounce 确保 bb 稳定后才 centerView，避免在 autoLayout 之前居中
 *
 * 为什么不用 fitView：
 * - fitView 内部 transformViewport → clampPosition，clampPosition 混淆了
 *   screen 坐标系（-x）和 flow 坐标系（translateExtent），
 *   当节点在正坐标区域时，-x（负数）被 clamp 到 translateExtent[0]（正数），
 *   导致视口严重偏移到右下角
 * - d3Zoom.transform 直接设置 transform，不经过 clampPosition
 */
let centerDebounceTimer: ReturnType<typeof setTimeout> | null = null
function scheduleCenter() {
  if (hasCenteredInitially.value) return
  if (!hasNodes.value || !d3Zoom.value || !d3Selection.value) return
  if (bb.value.width <= 0 || bb.value.height <= 0) return

  // 取消之前的定时器，debounce 效果
  if (centerDebounceTimer) clearTimeout(centerDebounceTimer)
  // 延迟 100ms，确保 autoLayout 已执行且 bb 已稳定
  centerDebounceTimer = setTimeout(() => {
    if (hasCenteredInitially.value) return
    if (centerView()) {
      hasCenteredInitially.value = true
    }
    centerDebounceTimer = null
  }, 100)
}

// 监听 bb 和初始化条件，条件满足时 debounce 居中
watch(
  [hasNodes, d3Zoom, d3Selection, dimensions, bb],
  () => {
    if (hasCenteredInitially.value) return
    scheduleCenter()
  },
  { flush: 'post' }
)

// 拖拽视口：panBy 内部走 d3Zoom.constrain()，正确考虑 zoom
// 视口框碰到 MiniMap（viewBox）边缘即停住
// 同时记录起始位置和时间，用于在 mouseup 时区分点击 vs 拖拽
function onSvgMouseDown(e: MouseEvent) {
  // 即使非 pannable 也要记录，用于点击导航检测
  mouseDownPos = { x: e.clientX, y: e.clientY }
  mouseDownTime = Date.now()
  if (props.pannable) {
    isPanning.value = true
    e.preventDefault()
  }
}

function onWindowMouseMove(e: MouseEvent) {
  if (!isPanning.value) return
  const moveScale = viewScale.value * Math.max(1, viewport.value.zoom)
  panBy({
    x: -e.movementX * moveScale,
    y: -e.movementY * moveScale
  })
}

function onWindowMouseUp(e: MouseEvent) {
  // 拖拽结束：清除 panning 状态
  isPanning.value = false
  // 判断是否为点击（短距离+短时间）→ 触发导航
  if (mouseDownPos) {
    const dx = e.clientX - mouseDownPos.x
    const dy = e.clientY - mouseDownPos.y
    const elapsed = Date.now() - mouseDownTime
    const isClick =
      Math.abs(dx) < CLICK_MOVE_THRESHOLD &&
      Math.abs(dy) < CLICK_MOVE_THRESHOLD &&
      elapsed < CLICK_TIME_THRESHOLD
    if (isClick) {
      navigateToClick(e)
    }
  }
  mouseDownPos = null
  mouseDownTime = 0
}

/**
 * 点击导航：将主视图中心移动到 minimap 上点击的位置
 * 流程：
 * 1. 通过 svgRef.getBoundingClientRect() 获取 SVG 屏幕矩形
 * 2. 将点击的屏幕坐标映射到 SVG viewBox 坐标（即 flow 坐标系）
 * 3. 计算新的 transform：使该 flow 坐标点位于主视口中心
 *    targetX_screen = dw/2，flow 点的屏幕坐标 = flowX * zoom + transformX
 *    → transformX = dw/2 - flowX * zoom
 * 4. 用 d3Zoom.transform 直接设置（绕过 clampPosition 的 bug）
 */
function navigateToClick(e: MouseEvent) {
  if (!svgRef.value || !d3Zoom.value || !d3Selection.value) return
  const rect = svgRef.value.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const vb = viewBox.value
  // 屏幕 → viewBox 坐标映射
  const scaleX = vb.width / rect.width
  const scaleY = vb.height / rect.height
  const flowX = vb.x + (e.clientX - rect.left) * scaleX
  const flowY = vb.y + (e.clientY - rect.top) * scaleY

  const dw = dimensions.value.width
  const dh = dimensions.value.height
  if (!dw || !dh) return
  // 保持当前 zoom，仅平移使点击点居中
  const zoom = viewport.value.zoom
  const x = dw / 2 - flowX * zoom
  const y = dh / 2 - flowY * zoom
  const transform = zoomIdentity.translate(x, y).scale(zoom)
  d3Zoom.value.transform(d3Selection.value, transform)
}

// 滚轮缩放：zoomTo 内部走 d3Zoom.scaleTo → constrain，正确考虑 zoom
// 缩到刚好能看到全部节点（视口框 = viewBox）即停
function onWheel(e: WheelEvent) {
  if (!props.zoomable) return
  e.preventDefault()
  const delta = -e.deltaY * 0.001 * props.zoomStep
  const cur = viewport.value.zoom
  const nextZoom = Math.max(minZoom.value, Math.min(realMaxZoom.value, cur * (1 + delta)))
  if (nextZoom === cur) return
  zoomTo(nextZoom)
}

onMounted(() => {
  window.addEventListener('mousemove', onWindowMouseMove)
  window.addEventListener('mouseup', onWindowMouseUp)

  // 兜底：如果 1s 后仍未居中，强制执行一次
  setTimeout(() => {
    if (hasCenteredInitially.value) return
    if (centerView()) {
      hasCenteredInitially.value = true
    }
  }, 1000)
})
onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onWindowMouseMove)
  window.removeEventListener('mouseup', onWindowMouseUp)
  if (centerDebounceTimer) clearTimeout(centerDebounceTimer)
})

/**
 * 重置居中状态：允许加载新风暴后再次自动 centerView
 * 由父组件在 currentId 变化时调用
 */
/**
 * 标记已居中：阻止 MiniMap 自动 centerView
 * 由父组件在组件重建恢复视口时调用（如切换页面回来）
 */
defineExpose({
  resetCenter: () => {
    hasCenteredInitially.value = false
  },
  markCentered: () => {
    hasCenteredInitially.value = true
  }
})
</script>

<template>
  <div
    class="vue-flow__minimap"
    :class="{ pannable, dragging: isPanning }"
    style="position: absolute; bottom: 16px; right: 16px; z-index: 5; pointer-events: all;"
  >
    <svg
      ref="svgRef"
      :width="width"
      :height="height"
      :viewBox="viewBoxStr"
      role="img"
      aria-label="Vue Flow mini map"
      @mousedown="onSvgMouseDown"
      @wheel="onWheel"
    >
      <rect
        v-for="node in visibleNodes"
        :key="node.id"
        :x="node.computedPosition.x"
        :y="node.computedPosition.y"
        :width="node.dimensions?.width || 0"
        :height="node.dimensions?.height || 0"
        :fill="nodeColorFn(node)"
        :stroke="nodeStrokeColorFn(node)"
        :stroke-width="nodeStrokeWidth"
        :rx="nodeBorderRadius"
        shape-rendering="crispEdges"
      />
      <path
        class="vue-flow__minimap-mask"
        :d="maskD"
        :fill="maskColor"
        :stroke="maskStrokeColor"
        :stroke-width="maskStrokeWidth"
        fill-rule="evenodd"
      />
    </svg>
  </div>
</template>
