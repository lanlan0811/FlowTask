<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { ArrowLeft, Loading } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useTaskStore } from '@/stores/task'
import { contextMenu } from '@/composables/contextMenu'
import TaskDetail from '@/components/TaskDetail.vue'
import TaskTree from '@/components/TaskTree.vue'
import TaskCreateDialog from '@/components/TaskCreateDialog.vue'
import TaskMindMapDialog from '@/components/TaskMindMapDialog.vue'
import { fetchTaskTree, fetchTask, type Task } from '@/api/task'

const router = useRouter()
const route = useRoute()
const store = useTaskStore()

// 主任务 ID（来自路由参数）
const taskId = computed(() => route.params.id as string)

// 主任务详情（含完整子任务树，用于 TaskTree 组件渲染）
const mainTask = ref<Task | null>(null)
const loading = ref(false)
// 当前选中的子任务 ID（用于右侧详情展示）
const selectedChildId = ref<string | null>(null)

// 新建子任务对话框
const showCreateDialog = ref(false)
// 用于新建子任务对话框的父任务 ID
const createParentIdForChild = ref<string>('')

// 思维导图 Dialog
const showMindMapDialog = ref(false)
const mindMapTaskId = ref('')

// SSE 任务变更监听的取消函数（组件卸载时调用以清理监听）
let unregisterTasksChanged: (() => void) | null = null

// 用于 TaskTree 渲染的数组（包含主任务及其完整子任务树）
const treeData = computed<Task[]>(() => {
  if (!mainTask.value) return []
  return [mainTask.value]
})

// ===== 左右分栏拖拽（参考 TaskView 任务列表实现） =====
const STORAGE_KEY = 'flowtask:task-detail-view:split-ratio'
const DEFAULT_RATIO = 0.32
const MIN_RATIO = 0.2
const MAX_RATIO = 0.6

const splitRatio = ref(DEFAULT_RATIO)
const isDragging = ref(false)
const detailLayoutRef = ref<HTMLElement>()

function loadSplitRatio() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw !== null) {
      const v = parseFloat(raw)
      if (!Number.isNaN(v) && v >= MIN_RATIO && v <= MAX_RATIO) {
        splitRatio.value = v
      }
    }
  } catch {
    // 忽略读取异常
  }
}

function saveSplitRatio() {
  try {
    localStorage.setItem(STORAGE_KEY, String(splitRatio.value))
  } catch {
    // 忽略写入异常
  }
}

function onDividerMouseDown(e: MouseEvent) {
  e.preventDefault()
  isDragging.value = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}

function onMouseMove(e: MouseEvent) {
  if (!isDragging.value || !detailLayoutRef.value) return
  const rect = detailLayoutRef.value.getBoundingClientRect()
  if (rect.width <= 0) return
  let ratio = (e.clientX - rect.left) / rect.width
  ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio))
  splitRatio.value = ratio
}

function onMouseUp() {
  if (isDragging.value) {
    isDragging.value = false
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
    saveSplitRatio()
  }
}

onBeforeUnmount(() => {
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('mouseup', onMouseUp)
  // 清理 SSE 任务变更监听，避免组件卸载后回调残留导致内存泄漏
  if (unregisterTasksChanged) {
    unregisterTasksChanged()
    unregisterTasksChanged = null
  }
  // 清理静默更新定时器，避免组件卸载后回调残留
  if (silentUpdateTimer) {
    clearTimeout(silentUpdateTimer)
    silentUpdateTimer = null
  }
})

// 加载主任务及其完整子任务树（递归获取所有层级子任务）
// 如果传入的是子任务 ID，会向上查找其根主任务，然后显示根主任务的完整树
async function loadData() {
  if (!taskId.value) return
  loading.value = true
  try {
    // 先获取当前任务，判断是否为主任务（parentId 为空）
    const currentTask = await fetchTask(taskId.value)
    let rootTaskId = taskId.value

    // 如果有 parentId，向上递归查找根主任务
    if (currentTask.parentId) {
      rootTaskId = await findRootTaskId(currentTask.parentId)
    }

    // 使用 fetchTaskTree 获取根主任务及其所有子孙任务（递归）
    const task = await fetchTaskTree(rootTaskId)
    mainTask.value = task
    // 默认展开主任务节点及当前任务的所有祖先节点，确保子任务可见
    store.expandedIds.add(rootTaskId)
    if (currentTask.parentId) {
      await expandAncestors(currentTask.parentId, rootTaskId)
    }
    // 默认选中路由传入的任务（可能是子任务）
    await store.selectTask(taskId.value)
    selectedChildId.value = taskId.value
  } catch (err) {
    ElMessage.error(`加载任务失败: ${(err as Error).message}`)
    mainTask.value = null
  } finally {
    loading.value = false
  }
}

// ===== 静默更新（SSE tasks-changed 事件触发） =====
// 与 loadData 的区别：不显示 loading、不重置选中/展开状态，通过增量 diff 合并树，
// 最大化保留 Vue 组件状态（避免 TaskTree 闪烁、滚动位置丢失、展开/选中重置）
let silentUpdateTimer: ReturnType<typeof setTimeout> | null = null

// 需要参与 diff 同步的字段（排除 children / acceptanceCriteriaList，单独处理）
const TASK_SYNC_KEYS: (keyof Task)[] = [
  'title', 'description', 'priority', 'status', 'progress', 'order',
  'startTime', 'endTime', 'actualStartTime', 'actualEndTime', 'duration',
  'executionOrder', 'blockDeep', 'parentId'
]

/**
 * 增量合并任务树：按 id 递归比对，未变化的节点保留旧引用（不触发响应式更新），
 * 仅对发生变化的节点创建新对象并更新字段，新增/删除的子节点会被正确处理。
 */
function mergeTaskTree(oldTask: Task, newTask: Task): Task {
  let fieldsChanged = false
  for (const k of TASK_SYNC_KEYS) {
    if (oldTask[k] !== newTask[k]) {
      fieldsChanged = true
      break
    }
  }

  // 递归合并 children
  const oldChildren = oldTask.children ?? []
  const newChildren = newTask.children ?? []
  const oldMap = new Map(oldChildren.map((c) => [c.id, c]))
  let childrenChanged = oldChildren.length !== newChildren.length
  const mergedChildren = newChildren.map((nc) => {
    const oc = oldMap.get(nc.id)
    if (oc) {
      const merged = mergeTaskTree(oc, nc)
      // 子任务字段或其子树发生变化时，merged 会是新引用，需标记 childrenChanged
      if (merged !== oc) childrenChanged = true
      return merged
    }
    childrenChanged = true
    return nc
  })
  if (!childrenChanged) {
    const newIds = new Set(newChildren.map((c) => c.id))
    if (oldChildren.some((c) => !newIds.has(c.id))) childrenChanged = true
  }

  // 完全没变则返回旧引用，避免触发任何响应式更新
  if (!fieldsChanged && !childrenChanged) {
    return oldTask
  }

  const merged: Task = { ...oldTask }
  if (fieldsChanged) {
    for (const k of TASK_SYNC_KEYS) {
      ;(merged as unknown as Record<string, unknown>)[k as string] = newTask[k]
    }
  }
  merged.children = childrenChanged ? mergedChildren : oldTask.children
  return merged
}

/**
 * 从合并后的树中查找选中任务，将其字段浅合并到 store.selectedTask。
 * 仅更新树中明确提供的字段，保留 acceptanceCriteriaList 等树中不包含的字段，
 * 避免右侧详情面板数据过期，同时不触发 detailLoading 闪烁。
 *
 * 注意：使用 store.selectedTaskId（真实选中 ID）而非 selectedChildId，
 * 因为 TaskNode 点击时直接调用 store.selectTask，不经过 handleSelectTask，
 * 导致 selectedChildId 可能过时（仍为 loadData 初始值）。
 */
function syncSelectedTaskFromTree(tree: Task | null) {
  const selectedId = store.selectedTaskId
  if (!tree || !selectedId || !store.selectedTask) return
  const findInTree = (t: Task): Task | null => {
    if (t.id === selectedId) return t
    if (t.children) {
      for (const c of t.children) {
        const r = findInTree(c)
        if (r) return r
      }
    }
    return null
  }
  const found = findInTree(tree)
  if (!found) return
  let changed = false
  const patch: Partial<Task> = {}
  for (const k of TASK_SYNC_KEYS) {
    if (found[k] !== undefined && store.selectedTask[k] !== found[k]) {
      ;(patch as unknown as Record<string, unknown>)[k as string] = found[k]
      changed = true
    }
  }
  if (changed) {
    store.selectedTask = { ...store.selectedTask, ...patch }
  }
}

/**
 * 静默刷新任务树：拉取最新整棵树后做增量 diff 合并。
 * - 不切换 loading 状态
 * - 不重置 store.expandedIds（保留展开节点）
 * - 不重置 selectedChildId / 不调用 store.selectTask（保留当前选中）
 * - 合并后同步更新 store.selectedTask 的字段（避免右侧详情面板数据过期）
 * - 永不回退到 loadData：即使 mainTask 为 null（首次加载未完成 / 路由切换瞬间），
 *   也只静默 fetch 并填充 mainTask，避免重置选中导致右侧详情跳回根任务。
 *   仅当 selectedChildId 为空时，才默认选中路由任务。
 */
async function silentUpdate() {
  if (!taskId.value) return
  try {
    if (!mainTask.value) {
      // mainTask 丢失：静默重建整棵树，但不重置已选中的子任务
      const currentTask = await fetchTask(taskId.value)
      let rootTaskId = taskId.value
      if (currentTask.parentId) {
        rootTaskId = await findRootTaskId(currentTask.parentId)
      }
      const newTree = await fetchTaskTree(rootTaskId)
      mainTask.value = newTree
      store.expandedIds.add(rootTaskId)
      // 仅在没有任何选中时，才默认选中路由任务；否则保留用户当前选中
      if (!store.selectedTaskId) {
        selectedChildId.value = taskId.value
        await store.selectTask(taskId.value)
      }
      syncSelectedTaskFromTree(mainTask.value)
      return
    }
    // mainTask 存在：根任务 id 即 mainTask.value.id，直接 fetchTaskTree 做增量合并
    const newTree = await fetchTaskTree(mainTask.value.id)
    mainTask.value = mergeTaskTree(mainTask.value, newTree)
    syncSelectedTaskFromTree(mainTask.value)
  } catch (err) {
    // 静默失败，不打扰用户（避免 SSE 抖动时弹出错误 Toast）
    console.error('[TaskDetailView] silentUpdate failed:', err)
  }
}

/**
 * 防抖调度静默更新：SSE 事件可能在短时间内连续触发，合并 300ms 内的多次事件。
 */
function scheduleSilentUpdate() {
  if (silentUpdateTimer) clearTimeout(silentUpdateTimer)
  silentUpdateTimer = setTimeout(() => {
    silentUpdateTimer = null
    silentUpdate()
  }, 300)
}

// 递归向上查找根任务 ID（parentId 为空的任务）
async function findRootTaskId(taskId: string): Promise<string> {
  const task = await fetchTask(taskId)
  if (!task.parentId) {
    return taskId
  }
  return findRootTaskId(task.parentId)
}

// 展开当前任务的所有祖先节点（从根任务到当前任务的父节点）
async function expandAncestors(parentId: string, rootId: string): Promise<void> {
  let currentId = parentId
  while (currentId && currentId !== rootId) {
    store.expandedIds.add(currentId)
    try {
      const task = await fetchTask(currentId)
      if (!task.parentId || task.parentId === rootId) {
        break
      }
      currentId = task.parentId
    } catch {
      break
    }
  }
}

// 返回任务看板
function handleBack() {
  router.push('/')
}

// 选中子任务（或主任务）
async function handleSelectTask(id: string) {
  selectedChildId.value = id
  await store.selectTask(id)
}

// 编辑任务（TaskTree edit 事件：选中该任务以在右侧详情面板展示）
function handleEdit(task: Task) {
  handleSelectTask(task.id)
}

// 新建子任务（TaskTree 组件内部按钮触发）
function handleAddChild(parentId?: string) {
  if (parentId) {
    createParentIdForChild.value = parentId
  } else {
    createParentIdForChild.value = taskId.value
  }
  showCreateDialog.value = true
}

function handleTaskCreated() {
  ElMessage.success('子任务创建成功')
  loadData()
}

// 删除子任务
async function handleDeleteChild(id: string) {
  try {
    await ElMessageBox.confirm('确定要删除该任务及其所有子任务吗？', '删除确认', {
      confirmButtonText: '确定删除',
      cancelButtonText: '取消',
      type: 'warning',
      confirmButtonClass: 'el-button--danger'
    })
    await store.removeTask(id)
    ElMessage.success('任务已删除')
    // 如果删除的是当前选中的，回退到主任务
    if (selectedChildId.value === id) {
      selectedChildId.value = null
      await store.selectTask(taskId.value)
    }
    await loadData()
  } catch {
    // 用户取消
  }
}

// 重置子任务（高危操作，需二次确认）
async function handleResetChild(id: string) {
  try {
    await ElMessageBox.confirm(
      '确定要重置该任务吗？<br/><br/>重置将执行以下操作（不可撤销）：<br/>• 状态回退为「待开始」<br/>• 进度重置为 0%<br/>• 清空实际开始/结束时间<br/>• 所有验收标准状态重置为「待验证」<br/><br/>注意：将递归重置当前任务及其所有子任务。',
      '重置任务确认',
      {
        confirmButtonText: '确定重置',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger',
        dangerouslyUseHTMLString: true
      }
    )
    await store.resetTask(id)
    ElMessage.success('任务已重置为初始待办状态')
    // 如果重置的是当前选中的，刷新右侧详情面板
    if (selectedChildId.value === id) {
      await store.selectTask(id)
    }
    await loadData()
  } catch {
    // 用户取消
  }
}

// 监听路由参数变化
watch(
  () => taskId.value,
  () => {
    selectedChildId.value = null
    mainTask.value = null
    loadData()
  }
)

// ===== 右键菜单（任务列表空白区域） =====

// 递归收集所有有子任务的节点 ID
function collectAllExpandableIds(tasks: Task[]): string[] {
  const ids: string[] = []
  const collect = (taskList: Task[]) => {
    for (const t of taskList) {
      if (t.children && t.children.length > 0) {
        ids.push(t.id)
        collect(t.children)
      }
    }
  }
  collect(tasks)
  return ids
}

// 展开所有节点
function handleExpandAll() {
  if (!mainTask.value) return
  const ids = collectAllExpandableIds([mainTask.value])
  store.expandedIds = new Set(ids)
  ElMessage.success('已展开所有节点')
}

// 收起所有节点（保留根节点展开以显示其直接子任务，收起第 3 层及之后的所有层级）
function handleCollapseAll() {
  if (!mainTask.value) return
  store.expandedIds = new Set([mainTask.value.id])
  ElMessage.success('已收起所有节点')
}

async function handleTaskListContextMenu(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (target.closest('.task-node')) return
  const action = await contextMenu.show(e, [
    { label: '新建任务', action: 'new' },
    { type: 'separator' },
    { label: '展开所有节点', action: 'expand-all' },
    { label: '收起所有节点', action: 'collapse-all' },
    { type: 'separator' },
    { label: store.hideCompleted ? '显示已完成任务' : '隐藏已完成任务', action: 'toggle-hide-completed' },
    { type: 'separator' },
    { label: '刷新任务列表', action: 'refresh' }
  ])
  switch (action) {
    case 'new':
      handleAddChild()
      break
    case 'expand-all':
      handleExpandAll()
      break
    case 'collapse-all':
      handleCollapseAll()
      break
    case 'toggle-hide-completed':
      store.toggleHideCompleted()
      break
    case 'refresh':
      await loadData()
      ElMessage.success('已刷新任务列表')
      break
  }
}

// 任务树节点右键刷新
async function handleRefreshFromTree() {
  await loadData()
  ElMessage.success('已刷新任务列表')
}

// 查看思维导图
function handleViewMindMap(task: Task) {
  mindMapTaskId.value = task.id
  showMindMapDialog.value = true
}

onMounted(() => {
  loadSplitRatio()
  loadData()
  // 监听 SSE 任务变更事件（MCP/AI 修改或验收任务时触发），静默刷新左侧任务树
  // 采用防抖 + 增量 diff，避免 loading 闪烁、展开/选中状态丢失
  // 返回的取消监听函数在 onBeforeUnmount 中调用
  unregisterTasksChanged = window.api.onMcpTasksChanged(() => {
    scheduleSilentUpdate()
  })
})
</script>

<template>
  <div class="task-detail-view">
    <!-- 顶部导航栏 -->
    <div class="detail-header">
      <el-button :icon="ArrowLeft" text @click="handleBack">返回看板</el-button>
      <div class="header-title">
        <span v-if="mainTask">{{ mainTask.title }}</span>
        <span v-else class="header-placeholder">任务详情</span>
      </div>
    </div>

    <!-- 主体内容：左右分栏（完全参考任务管理任务列表实现） -->
    <div
      ref="detailLayoutRef"
      class="detail-layout"
      :class="{ 'is-dragging': isDragging }"
    >
      <!-- 左侧：任务列表（仅显示当前主任务及其所有子任务） -->
      <div
        v-if="mainTask"
        class="children-panel"
        :style="{ flexBasis: (splitRatio * 100) + '%', flexGrow: 0, flexShrink: 0 }"
      >
        <!-- 任务列表主体 -->
        <div class="task-list-body" @contextmenu="handleTaskListContextMenu">
          <div v-if="loading" class="loading-state">
            <el-icon class="is-loading" :size="24"><Loading /></el-icon>
            <span>加载中...</span>
          </div>
          <div v-else class="task-list-scroll">
            <TaskTree
              :tasks="treeData"
              @add-child="handleAddChild"
              @edit="handleEdit"
              @delete="handleDeleteChild"
              @reset="handleResetChild"
              @view-mindmap="handleViewMindMap"
              @refresh="handleRefreshFromTree"
              @expand-all="handleExpandAll"
              @collapse-all="handleCollapseAll"
            />
          </div>
        </div>
      </div>

      <!-- 可拖拽分隔条 -->
      <div
        v-if="mainTask"
        class="split-divider"
        :class="{ 'is-dragging': isDragging }"
        @mousedown="onDividerMouseDown"
        title="拖拽调整左右比例"
      >
        <div class="split-divider-handle"></div>
      </div>

      <!-- 右侧：任务详情 -->
      <div
        v-if="mainTask"
        class="detail-panel"
        :style="{ flexBasis: ((1 - splitRatio) * 100) + '%', flexGrow: 0, flexShrink: 0 }"
      >
        <TaskDetail v-if="store.selectedTask" />
        <div v-else class="detail-empty">
          <el-empty description="选择一个任务查看详情" :image-size="80" />
        </div>
      </div>

      <!-- 任务不存在的兜底 -->
      <div v-else-if="!loading" class="detail-empty full-empty">
        <el-empty description="任务不存在" />
      </div>
    </div>

    <!-- 新建子任务对话框 -->
    <TaskCreateDialog
      v-model="showCreateDialog"
      :parent-id="createParentIdForChild || taskId"
      @created="handleTaskCreated"
    />

    <!-- 思维导图对话框 -->
    <TaskMindMapDialog
      v-model="showMindMapDialog"
      :task-id="mindMapTaskId"
    />
  </div>
</template>

<style scoped>
.task-detail-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  min-height: 0;
  width: 100%;
  animation: fadeIn 0.2s ease;
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* 顶部导航栏 */
.detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-color);
  background-color: var(--card-bg);
  flex-shrink: 0;
}

.header-title {
  flex: 1;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-placeholder {
  color: var(--text-secondary);
  font-weight: 400;
}

/* 主体内容：左右分栏布局（参考任务列表页面，添加外边距） */
.detail-layout {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 0;
  position: relative;
  overflow: hidden;
  padding: 0 12px 12px;
}

.detail-layout.is-dragging {
  pointer-events: none;
}

/* 左侧任务列表面板 */
.children-panel {
  min-width: 0;
  background-color: var(--card-bg);
  border-radius: 8px;
  border: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: background-color 0.3s;
}

/* 工具栏（与任务列表页面一致） */
.list-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 12px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
  flex-wrap: wrap;
}

.search-input {
  flex: 1;
  min-width: 140px;
}

.filter-popover {
  padding: 4px 0;
}

.filter-group {
  margin-bottom: 12px;
}

.filter-group:last-child {
  margin-bottom: 0;
}

.filter-label {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 6px;
}

.filter-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.filter-tag {
  padding: 2px 10px;
  font-size: 12px;
  border-radius: 4px;
  cursor: pointer;
  background-color: var(--bg-secondary, rgba(0, 0, 0, 0.04));
  color: var(--text-secondary);
  transition: all 0.2s;
  user-select: none;
}

.filter-tag:hover {
  background-color: var(--bg-hover, rgba(64, 158, 255, 0.1));
  color: var(--primary-color, #409eff);
}

.filter-tag.active {
  background-color: var(--primary-color, #409eff);
  color: #fff;
}

.filter-footer {
  margin-top: 8px;
  text-align: right;
}

/* 任务列表主体 */
.task-list-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.task-list-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}

.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px;
  gap: 12px;
  color: var(--text-secondary);
}

.empty-state {
  padding: 48px 24px;
}

/* 可拖拽分隔条 */
.split-divider {
  flex-shrink: 0;
  width: 6px;
  position: relative;
  cursor: col-resize;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 5;
  margin: 0 -2px;
  padding: 0 2px;
}

.split-divider::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1px;
  background-color: var(--border-color);
  transform: translateX(-50%);
  transition: background-color 0.2s, width 0.2s;
}

.split-divider:hover::before,
.split-divider.is-dragging::before {
  background-color: var(--primary-color, #409eff);
  width: 2px;
}

.split-divider-handle {
  width: 4px;
  height: 32px;
  border-radius: 2px;
  background-color: var(--border-color);
  opacity: 0;
  transition: opacity 0.2s, background-color 0.2s;
  pointer-events: none;
}

.split-divider:hover .split-divider-handle,
.split-divider.is-dragging .split-divider-handle {
  opacity: 1;
  background-color: var(--primary-color, #409eff);
}

/* 右侧详情面板 */
.detail-panel {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-self: stretch;
  min-height: 0;
}

.detail-empty {
  flex: 1;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.full-empty {
  flex: 1;
  margin: 12px;
}

@media (max-width: 900px) {
  .detail-layout {
    flex-direction: column;
  }

  .children-panel,
  .detail-panel {
    flex-basis: auto !important;
    width: 100%;
  }

  .split-divider {
    display: none;
  }

  .detail-panel {
    margin-top: 12px;
    min-height: 300px;
  }
}
</style>
