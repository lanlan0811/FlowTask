<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import {
  Clock,
  VideoPlay,
  CircleCheck,
  CircleClose,
  ArrowRight
} from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import type { Task } from '@/api/task'
import { exportProject } from '@/api/task'
import { useTaskStore } from '@/stores/task'
import { contextMenu } from '@/composables/contextMenu'

const router = useRouter()

const props = defineProps<{
  task: Task
  depth: number
}>()

const emit = defineEmits<{
  (e: 'add-child', parentId: string): void
  (e: 'edit', task: Task): void
  (e: 'delete', id: string): void
  (e: 'reset', id: string): void
  (e: 'view-mindmap', task: Task): void
  (e: 'refresh'): void
  (e: 'expand-all'): void
  (e: 'collapse-all'): void
  (e: 'drop', payload: { draggedId: string; targetId: string; position: 'before' | 'after' | 'inside' }): void
}>()

const store = useTaskStore()

const isSelected = computed(() => store.selectedTaskId === props.task.id)
const isExpanded = computed(() => store.expandedIds.has(props.task.id))
const hasChildren = computed(() => (props.task.children?.length ?? 0) > 0)

// 批量选中状态
const isChecked = computed(() => store.isTaskSelected(props.task.id))

// 拖拽放置指示器状态
const dropPosition = ref<'none' | 'before' | 'after' | 'inside'>('none')
const isDragging = computed(() => store.draggedTaskId === props.task.id)

const priorityConfig: Record<string, { label: string; color: string }> = {
  low: { label: '低', color: '#909399' },
  medium: { label: '中', color: '#e6a23c' },
  high: { label: '高', color: '#f56c6c' },
  urgent: { label: '紧急', color: '#e03030' }
}

const statusConfig: Record<string, { icon: typeof Clock; color: string; label: string }> = {
  pending: { icon: Clock, color: '#909399', label: '待开始' },
  in_progress: { icon: VideoPlay, color: '#409eff', label: '进行中' },
  completed: { icon: CircleCheck, color: '#67c23a', label: '已完成' },
  cancelled: { icon: CircleClose, color: '#f56c6c', label: '已取消' }
}

const statusOrder = ['pending', 'in_progress', 'completed', 'cancelled']

const currentPriority = computed(() => priorityConfig[props.task.priority] || priorityConfig.medium)
const currentStatus = computed(() => statusConfig[props.task.status] || statusConfig.pending)

const progressColor = computed(() => {
  switch (props.task.status) {
    case 'completed':
      return '#67c23a'
    case 'in_progress':
      return '#409eff'
    case 'cancelled':
      return '#f56c6c'
    default:
      return '#c0c4cc'
  }
})

const isOverdue = computed(() => {
  if (!props.task.endTime) return false
  return new Date(props.task.endTime) < new Date() && props.task.status !== 'completed'
})

const formatEndTime = computed(() => {
  if (!props.task.endTime) return ''
  const d = new Date(props.task.endTime)
  return `${d.getMonth() + 1}/${d.getDate()}`
})

function handleSelect() {
  // 批量选择模式下，点击切换选中状态
  if (store.selectionMode) {
    store.toggleTaskSelection(props.task.id)
    return
  }
  store.selectTask(props.task.id)
  // 如果有子任务，自动展开
  if (hasChildren.value) {
    store.expandedIds.add(props.task.id)
  }
}

function handleToggle() {
  store.toggleExpand(props.task.id)
}

function handleStatusClick() {
  const idx = statusOrder.indexOf(props.task.status)
  const next = statusOrder[(idx + 1) % statusOrder.length]
  store.changeStatus(props.task.id, next)
}

// checkbox 点击处理
function handleCheckboxChange() {
  store.toggleTaskSelection(props.task.id)
}

function handleCheckboxClick(e: MouseEvent) {
  e.stopPropagation()
}

// ===== 拖拽事件处理 =====

function onDragStart(e: DragEvent) {
  // 批量选择模式下禁用拖拽
  if (store.selectionMode) {
    e.preventDefault()
    return
  }
  store.draggedTaskId = props.task.id
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', props.task.id)
  }
}

function onDragOver(e: DragEvent) {
  if (!store.draggedTaskId || store.draggedTaskId === props.task.id) return
  // 环检测：禁止拖拽到自己的后代上
  if (store.isDescendant(store.draggedTaskId, props.task.id)) return

  e.preventDefault()
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'move'
  }

  // 根据鼠标位置判断放置区域
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const y = e.clientY - rect.top
  const h = rect.height

  if (y < h * 0.25) {
    dropPosition.value = 'before'
  } else if (y > h * 0.75) {
    dropPosition.value = 'after'
  } else {
    dropPosition.value = 'inside'
  }
}

function onDragLeave(e: DragEvent) {
  // 仅当鼠标真正离开当前元素时清除指示器
  const related = e.relatedTarget as HTMLElement | null
  const current = e.currentTarget as HTMLElement
  if (!related || !current.contains(related)) {
    dropPosition.value = 'none'
  }
}

function onDrop(e: DragEvent) {
  e.preventDefault()
  e.stopPropagation()
  const draggedId = store.draggedTaskId
  if (!draggedId || draggedId === props.task.id) {
    dropPosition.value = 'none'
    return
  }
  const position = dropPosition.value
  dropPosition.value = 'none'
  if (position === 'none') return

  // 向上传递 drop 事件，由 TaskTree 处理
  emit('drop', { draggedId, targetId: props.task.id, position })
}

function onDragEnd() {
  store.draggedTaskId = null
  dropPosition.value = 'none'
}

/**
 * 触发浏览器下载 JSON 文件
 */
function downloadJsonFile(data: unknown, filename: string): void {
  const jsonStr = JSON.stringify(data, null, 2)
  const blob = new Blob([jsonStr], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * 导出当前任务（及其子任务）为 JSON 文件
 */
async function handleExportProject(): Promise<void> {
  try {
    ElMessage.info('正在导出项目数据...')
    const data = await exportProject(props.task.id)
    const safeTitle = props.task.title.replace(/[<>:"/\\|?*]/g, '_')
    const dateStr = new Date().toISOString().slice(0, 10)
    const filename = `${safeTitle}_${dateStr}.json`
    downloadJsonFile(data, filename)
    ElMessage.success('项目导出成功')
  } catch (err) {
    const msg = err instanceof Error ? err.message : '未知错误'
    ElMessage.error(`导出失败：${msg}`)
  }
}

async function onContextMenu(e: MouseEvent) {
    const action = await contextMenu.show(e, [
      { label: '复制任务名称', action: 'copy-name' },
      { label: '添加子任务', action: 'add-child' },
      { label: '查看思维导图', action: 'view-mindmap' },
      { label: '基于此任务头脑风暴', action: 'brainstorm-from-task' },
      { label: '导出项目', action: 'export' },
      { label: '编辑', action: 'edit' },
      { label: '重置任务', action: 'reset' },
      { label: '删除', action: 'delete' },
      { type: 'separator' },
      { label: '展开所有节点', action: 'expand-all' },
      { label: '收起所有节点', action: 'collapse-all' },
      { type: 'separator' },
      { label: store.hideCompleted ? '显示已完成任务' : '隐藏已完成任务', action: 'toggle-hide-completed' },
      { type: 'separator' },
      { label: '刷新任务列表', action: 'refresh' }
    ])
    switch (action) {
      case 'add-child':
        emit('add-child', props.task.id)
        break
      case 'view-mindmap':
        emit('view-mindmap', props.task)
        break
      case 'edit':
        emit('edit', props.task)
        break
      case 'delete':
        emit('delete', props.task.id)
        break
      case 'reset':
        emit('reset', props.task.id)
        break
      case 'toggle-hide-completed':
        store.toggleHideCompleted()
        break
      case 'expand-all':
        emit('expand-all')
        break
      case 'collapse-all':
        emit('collapse-all')
        break
      case 'refresh':
        emit('refresh')
        break
      case 'export':
        await handleExportProject()
        break
      case 'brainstorm-from-task':
        // 跳转到头脑风暴页面，携带 fromTask=1 触发自动加载任务树
        router.push({
          path: '/brainstorm',
          query: {
            source: 'task',
            taskId: props.task.id,
            fromTask: '1'
          }
        })
        break
      case 'copy-name':
        try {
          const text = `任务：${props.task.title}(${props.task.id})`
          await navigator.clipboard.writeText(text)
          ElMessage.success('任务名称和ID已复制到剪贴板')
        } catch {
          ElMessage.error('复制失败，请手动复制')
        }
        break
    }
  }

</script>

<template>
  <div
    :class="[
      'task-node',
      {
        selected: isSelected,
        'dragging': isDragging,
        'drop-before': dropPosition === 'before',
        'drop-after': dropPosition === 'after',
        'drop-inside': dropPosition === 'inside'
      }
    ]"
    :style="{ paddingLeft: depth * 24 + 'px' }"
    :draggable="!store.selectionMode"
    @click="handleSelect"
    @contextmenu="onContextMenu"
    @dragstart="onDragStart"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @dragend="onDragEnd"
  >
    <!-- 批量选择模式下显示 checkbox -->
    <el-checkbox
      v-if="store.selectionMode"
      :model-value="isChecked"
      class="task-checkbox"
      @change="handleCheckboxChange"
      @click="handleCheckboxClick"
    />
    <div class="task-node-content">
      <div
        :class="['expand-arrow', { expanded: isExpanded, hidden: !hasChildren }]"
        @click.stop="handleToggle"
      >
        <el-icon :size="14">
          <ArrowRight />
        </el-icon>
      </div>

      <div class="status-icon" @click.stop="handleStatusClick">
        <el-icon :size="16" :color="currentStatus.color">
          <component :is="currentStatus.icon" />
        </el-icon>
      </div>

      <span class="task-title" :class="{ completed: task.status === 'completed' }">
        {{ task.title }}
      </span>

      <span class="priority-tag" :style="{ backgroundColor: currentPriority.color + '20', color: currentPriority.color, borderColor: currentPriority.color + '40' }">
        {{ currentPriority.label }}
      </span>

      <div class="task-meta">
        <span v-if="formatEndTime" :class="['end-time', { overdue: isOverdue }]">
          {{ formatEndTime }}
        </span>
        <el-progress
          :percentage="task.progress"
          :stroke-width="4"
          :show-text="false"
          :color="progressColor"
          class="mini-progress"
        />
      </div>
    </div>
  </div>

</template>

<style scoped>
.task-node {
  display: flex;
  align-items: center;
  padding: 6px 12px;
  cursor: pointer;
  border-radius: 6px;
  transition: background-color 0.15s;
  user-select: none;
  position: relative;
}

.task-node:hover {
  background-color: var(--hover-bg);
}

.task-node.selected {
  background-color: var(--active-bg);
}

/* 拖拽中样式 */
.task-node.dragging {
  opacity: 0.4;
}

/* 放置指示器 - 上方 */
.task-node.drop-before::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background-color: #409eff;
  border-radius: 1px;
  z-index: 10;
}

/* 放置指示器 - 下方 */
.task-node.drop-after::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2px;
  background-color: #409eff;
  border-radius: 1px;
  z-index: 10;
}

/* 放置指示器 - 内部（作为子任务） */
.task-node.drop-inside {
  background-color: rgba(64, 158, 255, 0.12);
  outline: 2px dashed #409eff;
  outline-offset: -2px;
}

.task-checkbox {
  flex-shrink: 0;
  margin-right: 4px;
}

.task-node-content {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.expand-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  transition: transform 0.2s ease;
  color: var(--text-secondary);
}

.expand-arrow.expanded {
  transform: rotate(90deg);
}

.expand-arrow.hidden {
  visibility: hidden;
}

.status-icon {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  cursor: pointer;
  transition: transform 0.15s;
}

.status-icon:hover {
  transform: scale(1.2);
}

.task-title {
  flex: 1;
  font-size: 13px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.task-title.completed {
  text-decoration: line-through;
  color: var(--text-secondary);
}

.priority-tag {
  display: inline-block;
  padding: 1px 6px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid;
  flex-shrink: 0;
  line-height: 1.4;
}

.task-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.end-time {
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
}

.end-time.overdue {
  color: #f56c6c;
  font-weight: 600;
}

.mini-progress {
  width: 48px;
}

.mini-progress :deep(.el-progress-bar__outer) {
  background-color: var(--border-color);
}

</style>
