<script setup lang="ts">
import { computed, ref, nextTick } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Plus,
  Delete,
  Refresh,
  Check,
  Close,
  Edit,
  Promotion,
  WarningFilled
} from '@element-plus/icons-vue'
import { useBrainstormStore } from '@/stores/brainstorm'
import type { BrainstormNode } from '@/api/brainstorm'

const props = defineProps<{
  id: string
  data: BrainstormNode
}>()

const store = useBrainstormStore()

// 性能优化：使用 store.nodeMap（O(1) 查找）替代 store.nodes.find（O(n) 查找）
// 500+ 节点下，每个节点组件都会触发 find，O(n²) 复杂度
const node = computed(() => store.nodeMap.get(props.id) || null)
const isSelected = computed(() => store.selectedNodeId === props.id)
const isRoot = computed(() => node.value?.isRoot === true)

// 可见节点数（与 BrainstormCanvas 的 flowNodes/autoLayout 同源：总节点数 - 被折叠隐藏的后代数）
const visibleNodeCount = computed(
  () => store.nodes.length - store.hiddenDescendantIds.size
)
// 字号按可见节点数自适应：<50 用 13px，50-200 用 12px，200+ 用 11px
const fontSizePx = computed(() => {
  const n = visibleNodeCount.value
  if (n < 50) return 13
  if (n <= 200) return 12
  return 11
})

// 是否有子节点（决定是否显示折叠按钮）
const hasChildren = computed(() => store.hasChildren(props.id))
// 是否处于折叠状态
const isCollapsed = computed(() => node.value?.collapsed === true)

// 编辑状态
const isEditing = ref(false)
const editContent = ref('')
const editInputRef = ref<HTMLTextAreaElement | null>(null)

// 悬浮操作环显示
const showActions = ref(false)

const statusClass = computed(() => {
  if (!node.value) return ''
  return `node-${node.value.status}`
})

const nodeTag = computed(() => node.value?.tag || '')

function startEdit() {
  if (!node.value || node.value.status === 'discarded') return
  isEditing.value = true
  editContent.value = node.value.content
  nextTick(() => {
    editInputRef.value?.focus()
    editInputRef.value?.select()
  })
}

function saveEdit() {
  if (editContent.value.trim()) {
    store.updateNodeContent(props.id, editContent.value.trim())
  }
  isEditing.value = false
}

function cancelEdit() {
  isEditing.value = false
}

function handleKeep() {
  store.keepCandidate(props.id)
  ElMessage.success('已保留')
}

function handleDiscard() {
  store.discardNode(props.id)
  ElMessage.info('已废弃')
}

function handleRestore() {
  store.restoreDiscarded(props.id)
  ElMessage.success('已恢复')
}

/**
 * 废弃态下的快速删除：不再弹确认框，直接删除节点
 * 用户在候选态已点过一次 X（废弃），此处再次点击 X 视为确认删除
 */
function handleQuickDelete() {
  if (!node.value) return
  store.removeNode(props.id)
  ElMessage.success('已删除')
}

async function handleDelete() {
  if (!node.value) return
  try {
    await ElMessageBox.confirm(
      `确定删除节点「${node.value.content.slice(0, 20)}」及其所有子节点吗？`,
      '删除确认',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
    )
    store.removeNode(props.id)
    ElMessage.success('已删除')
  } catch {
    // 用户取消
  }
}

function handleAddChild() {
  // 触发事件让父组件显示添加子节点输入框
  emit('add-child', props.id)
}

function handleExpand() {
  // 触发事件让父组件调用 AI 生成候选
  emit('expand', props.id)
}

function handleRefresh() {
  // 刷新候选节点（仅对候选节点有效）
  if (node.value?.batchId && node.value?.parentId) {
    emit('refresh', props.id, node.value.batchId)
  }
}

function handleColorMark(color: string) {
  const current = node.value?.color
  store.updateNodeColor(props.id, current === color ? undefined : color)
}

/**
 * 切换折叠/展开状态
 * 仅切换 store 中的 collapsed 字段，视图层会自动过滤后代节点
 * 通过 emit 通知父组件触发增量布局（只重排受影响子树）
 */
function handleToggleCollapse() {
  store.toggleNodeCollapse(props.id)
  emit('toggle-collapse', props.id)
}

/**
 * 双击节点聚焦子树：通知父组件对该节点的子树做局部 fitView
 * 双击事件绑定在外层 wrapper 上，内容区的 @dblclick.stop="startEdit"
 * 已阻止冒泡，避免双击编辑触发聚焦。
 */
function handleFocusSubtree() {
  emit('focus-subtree', props.id)
}

/**
 * 统计当前节点的所有后代数量（递归，用于折叠时显示提示）
 * 仅在折叠状态下显示，帮助用户感知隐藏的节点规模
 *
 * 性能优化：使用 store.childrenMap（Map 查询）替代遍历 store.nodes（O(n)）
 * 500+ 节点下，原实现每次递归都遍历全部节点 O(n²)
 */
function getChildCount(): number {
  let count = 0
  const childMap = store.childrenMap
  const collect = (parentId: string) => {
    const children = childMap.get(parentId) || []
    for (const child of children) {
      count++
      collect(child.id)
    }
  }
  collect(props.id)
  return count
}

const emit = defineEmits<{
  (e: 'add-child', nodeId: string): void
  (e: 'expand', nodeId: string): void
  (e: 'refresh', nodeId: string, batchId: string): void
  (e: 'toggle-collapse', nodeId: string): void
  (e: 'focus-subtree', nodeId: string): void
}>()

const colorMarks = [
  { color: '#409eff', label: '蓝' },
  { color: '#67c23a', label: '绿' },
  { color: '#e6a23c', label: '橙' },
  { color: '#f56c6c', label: '红' },
  { color: '#909399', label: '灰' }
]

const showColorPicker = ref(false)
</script>

<template>
  <div
    :class="['brainstorm-node', statusClass, { selected: isSelected, root: isRoot }]"
    :style="{ fontSize: fontSizePx + 'px' }"
    @mouseenter="showActions = true"
    @mouseleave="showActions = false"
    @click.stop="store.selectNode(id)"
    @dblclick="handleFocusSubtree"
  >
    <!-- Vue Flow 连接点 -->
    <Handle
      v-if="!isRoot"
      type="target"
      :position="Position.Top"
      class="node-handle"
    />
    <Handle
      type="source"
      :position="Position.Bottom"
      class="node-handle"
    />

    <!-- 节点内容 -->
    <div class="node-content-wrapper">
      <!-- 根节点角标 -->
      <div v-if="isRoot" class="root-badge">根节点</div>
      <!-- 手动新增角标 -->
      <div v-else-if="node?.status === 'manual'" class="manual-badge">手写</div>
      <!-- 候选态角标 -->
      <div v-else-if="node?.status === 'candidate'" class="candidate-badge">候选</div>

      <!-- 标签 -->
      <div v-if="nodeTag" class="node-tag">{{ nodeTag }}</div>

      <!-- 颜色标记条 -->
      <div
        v-if="node?.color"
        class="color-bar"
        :style="{ backgroundColor: node.color }"
      ></div>

      <!-- 内容显示/编辑 -->
      <textarea
        v-if="isEditing"
        ref="editInputRef"
        v-model="editContent"
        class="node-edit-input"
        rows="3"
        @mousedown.stop
        @blur="saveEdit"
        @keydown.enter.exact.prevent="saveEdit"
        @keydown.escape.prevent="cancelEdit"
      />
      <div
        v-else
        class="node-content"
        @dblclick.stop="startEdit"
      >
        {{ node?.content || '(空)' }}
      </div>
    </div>

    <!-- 折叠/展开按钮（仅有子节点时显示） -->
    <button
      v-if="hasChildren"
      class="collapse-toggle"
      :class="{ collapsed: isCollapsed }"
      :title="isCollapsed ? '展开子节点' : '折叠子节点'"
      @click.stop="handleToggleCollapse"
    >
      <span class="collapse-arrow">{{ isCollapsed ? '▶' : '▼' }}</span>
      <span v-if="isCollapsed" class="collapse-count">{{ getChildCount() }}</span>
    </button>

    <!-- 悬浮操作环 -->
    <transition name="fade">
      <div v-if="showActions && !isEditing" class="action-ring">
        <!-- 候选态：保留/刷新/废弃 -->
        <template v-if="node?.status === 'candidate'">
          <button class="action-btn keep-btn" title="保留" @click.stop="handleKeep">
            <el-icon><Check /></el-icon>
          </button>
          <button class="action-btn refresh-btn" title="重新生成" @click.stop="handleRefresh">
            <el-icon><Refresh /></el-icon>
          </button>
          <button class="action-btn discard-btn" title="废弃" @click.stop="handleDiscard">
            <el-icon><Close /></el-icon>
          </button>
        </template>

        <!-- 已废弃：恢复 / 彻底删除（无需再次确认） -->
        <template v-else-if="node?.status === 'discarded'">
          <button class="action-btn restore-btn" title="恢复" @click.stop="handleRestore">
            <el-icon><Refresh /></el-icon>
          </button>
          <button class="action-btn delete-btn" title="删除" @click.stop="handleQuickDelete">
            <el-icon><Close /></el-icon>
          </button>
        </template>

        <!-- 已保留/手动/根节点：继续拓展/手动加子节点/删除/标记颜色 -->
        <template v-else>
          <button
            class="action-btn expand-btn"
            title="AI 继续拓展"
            @click.stop="handleExpand"
          >
            <el-icon><Promotion /></el-icon>
          </button>
          <button class="action-btn add-child-btn" title="手动加子节点" @click.stop="handleAddChild">
            <el-icon><Plus /></el-icon>
          </button>
          <button class="action-btn edit-btn" title="编辑" @click.stop="startEdit">
            <el-icon><Edit /></el-icon>
          </button>
          <div class="color-picker-wrapper">
            <button
              class="action-btn color-btn"
              title="标记颜色"
              @click.stop="showColorPicker = !showColorPicker"
            >
              <el-icon><WarningFilled /></el-icon>
            </button>
            <div v-if="showColorPicker" class="color-picker" @click.stop>
              <button
                v-for="cm in colorMarks"
                :key="cm.color"
                class="color-dot"
                :style="{ backgroundColor: cm.color }"
                :title="cm.label"
                @click.stop="handleColorMark(cm.color)"
              />
            </div>
          </div>
          <button
            v-if="!isRoot"
            class="action-btn delete-btn"
            title="删除"
            @click.stop="handleDelete"
          >
            <el-icon><Delete /></el-icon>
          </button>
        </template>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.brainstorm-node {
  position: relative;
  min-width: 200px;
  max-width: 340px;
  height: 170px;
  box-sizing: border-box;
  padding: 12px 16px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.6;
  cursor: pointer;
  transition: all 0.2s ease;
  border: 2px solid transparent;
}

/* 候选态：虚线半透明 */
.node-candidate {
  border: 2px dashed var(--primary-color);
  background-color: rgba(64, 158, 255, 0.08);
  color: var(--text-secondary);
  opacity: 0.85;
}

.node-candidate:hover {
  opacity: 1;
  background-color: rgba(64, 158, 255, 0.12);
}

/* 已保留：实色渐变+阴影 */
.node-active {
  border: 2px solid var(--primary-color);
  background: linear-gradient(135deg, rgba(64, 158, 255, 0.15), rgba(64, 158, 255, 0.05));
  color: var(--text-primary);
  box-shadow: 0 2px 8px rgba(64, 158, 255, 0.2);
}

.node-active:hover {
  box-shadow: 0 4px 12px rgba(64, 158, 255, 0.3);
}

/* 已废弃：灰色半透明+删除线 */
.node-discarded {
  border: 1px solid var(--border-color);
  background-color: rgba(144, 147, 153, 0.1);
  color: var(--text-secondary);
  opacity: 0.6;
}

.node-discarded .node-content {
  text-decoration: line-through;
}

.node-discarded:hover {
  opacity: 0.8;
}

/* 手动新增：手写角标 */
.node-manual {
  border: 2px solid #e6a23c;
  background-color: rgba(230, 162, 60, 0.1);
  color: var(--text-primary);
  box-shadow: 0 2px 6px rgba(230, 162, 60, 0.2);
}

/* 根节点特殊样式 */
.brainstorm-node.root {
  min-width: 240px;
  height: 190px;
  padding: 16px 20px;
  border-width: 3px;
  font-weight: 600;
}

.brainstorm-node.selected {
  border-color: var(--primary-color);
  box-shadow: 0 0 0 3px rgba(64, 158, 255, 0.25);
}

.node-content-wrapper {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.root-badge,
.manual-badge,
.candidate-badge {
  position: absolute;
  top: -8px;
  right: -4px;
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 8px;
  font-weight: 600;
  white-space: nowrap;
}

.root-badge {
  background-color: var(--primary-color);
  color: #fff;
}

.manual-badge {
  background-color: #e6a23c;
  color: #fff;
}

.candidate-badge {
  background-color: rgba(64, 158, 255, 0.2);
  color: var(--primary-color);
}

.node-tag {
  display: inline-block;
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 4px;
  background-color: rgba(230, 162, 60, 0.15);
  color: #e6a23c;
  margin-bottom: 4px;
}

.color-bar {
  height: 3px;
  border-radius: 2px;
  margin-bottom: 6px;
}

.node-content {
  display: -webkit-box;
  -webkit-line-clamp: 5;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.node-edit-input {
  width: 100%;
  border: none;
  background: var(--bg-color);
  color: var(--text-primary);
  font-size: inherit;
  line-height: 1.5;
  padding: 4px 6px;
  border-radius: 4px;
  resize: none;
  font-family: inherit;
  outline: none;
}

.node-edit-input:focus {
  box-shadow: 0 0 0 2px rgba(64, 158, 255, 0.2);
}

/* 悬浮操作环 */
.action-ring {
  position: absolute;
  top: -14px;
  right: 0;
  display: flex;
  gap: 2px;
  padding: 2px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 14px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  z-index: 10;
}

.action-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s;
  padding: 0;
}

.action-btn:hover {
  background: var(--hover-bg);
}

.keep-btn:hover {
  color: #67c23a;
  background: rgba(103, 194, 58, 0.1);
}

.discard-btn:hover {
  color: #f56c6c;
  background: rgba(245, 108, 108, 0.1);
}

.refresh-btn:hover {
  color: var(--primary-color);
  background: rgba(64, 158, 255, 0.1);
}

.restore-btn:hover {
  color: #67c23a;
  background: rgba(103, 194, 58, 0.1);
}

.expand-btn:hover {
  color: var(--primary-color);
  background: rgba(64, 158, 255, 0.1);
}

.add-child-btn:hover {
  color: #e6a23c;
  background: rgba(230, 162, 60, 0.1);
}

.edit-btn:hover {
  color: var(--primary-color);
  background: rgba(64, 158, 255, 0.1);
}

.delete-btn:hover {
  color: #f56c6c;
  background: rgba(245, 108, 108, 0.1);
}

.color-picker-wrapper {
  position: relative;
}

.color-btn:hover {
  color: #e6a23c;
  background: rgba(230, 162, 60, 0.1);
}

.color-picker {
  position: absolute;
  top: 28px;
  right: 0;
  display: flex;
  gap: 4px;
  padding: 6px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  z-index: 20;
}

.color-dot {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid var(--card-bg);
  cursor: pointer;
  padding: 0;
  transition: transform 0.15s;
}

.color-dot:hover {
  transform: scale(1.2);
  border-color: var(--text-primary);
}

/* Vue Flow 连接点 */
.node-handle {
  width: 8px;
  height: 8px;
  background: var(--primary-color);
  border: 2px solid var(--card-bg);
}

/* 折叠/展开按钮 */
.collapse-toggle {
  position: absolute;
  bottom: -10px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--card-bg);
  color: var(--text-secondary);
  font-size: 10px;
  line-height: 1;
  cursor: pointer;
  z-index: 5;
  transition: all 0.15s;
  user-select: none;
}

.collapse-toggle:hover {
  border-color: var(--primary-color);
  color: var(--primary-color);
  background: rgba(64, 158, 255, 0.08);
}

.collapse-toggle.collapsed {
  background: var(--primary-color);
  color: #fff;
  border-color: var(--primary-color);
}

.collapse-toggle.collapsed:hover {
  background: #66b1ff;
  color: #fff;
}

.collapse-arrow {
  font-size: 9px;
  line-height: 1;
}

.collapse-count {
  font-size: 9px;
  font-weight: 600;
  padding: 0 3px;
  background: rgba(255, 255, 255, 0.25);
  border-radius: 6px;
  min-width: 12px;
  text-align: center;
}

/* 过渡动画 */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
