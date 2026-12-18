<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { Plus, Search, Filter, Loading, Refresh, Delete, Check, Close, ArrowDown, Operation } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useTaskStore } from '@/stores/task'
import TaskTree from '@/components/TaskTree.vue'
import TaskBoard from '@/components/TaskBoard.vue'
import TaskCreateDialog from '@/components/TaskCreateDialog.vue'
import TaskDetail from '@/components/TaskDetail.vue'
import TaskMindMapDialog from '@/components/TaskMindMapDialog.vue'
import GlobalIssueList from '@/components/GlobalIssueList.vue'
import FeatureTipsButton from '@/components/FeatureTipsButton.vue'
import type { Task } from '@/api/task'
import { contextMenu } from '@/composables/contextMenu'

const store = useTaskStore()

// 顶部选项卡：任务看板（默认）/ 任务列表 / 问题清单
const activeTopTab = ref<'board' | 'list' | 'issues'>('board')

const showCreateDialog = ref(false)
const createParentId = ref<string | undefined>(undefined)

// 思维导图 Dialog
const showMindMapDialog = ref(false)
const mindMapTaskId = ref('')

// ===== 左右分栏拖拽（任务列表选项卡使用） =====
const STORAGE_KEY = 'flowtask:task-view:split-ratio'
const DEFAULT_RATIO = 0.5
const MIN_RATIO = 0.2
const MAX_RATIO = 0.8

const splitRatio = ref(DEFAULT_RATIO)
const isDragging = ref(false)
const taskLayoutRef = ref<HTMLElement>()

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
  if (!isDragging.value || !taskLayoutRef.value) return
  const rect = taskLayoutRef.value.getBoundingClientRect()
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
  // 清理 IPC 监听器，防止反复进出页面导致监听器叠加
  if (cleanupNewTask) {
    cleanupNewTask()
    cleanupNewTask = null
  }
})

const statusOptions = [
  { label: '待处理', value: 'pending' },
  { label: '进行中', value: 'in_progress' },
  { label: '已完成', value: 'completed' },
  { label: '已取消', value: 'cancelled' }
]

const priorityOptions = [
  { label: '高', value: 'high' },
  { label: '中', value: 'medium' },
  { label: '低', value: 'low' }
]

// IPC 监听器清理函数：组件卸载时清理，防止反复进出页面导致监听器叠加
let cleanupNewTask: (() => void) | null = null

onMounted(() => {
  loadSplitRatio()
  store.loadTasks()

  cleanupNewTask = window.api.onNewTask(() => {
    createParentId.value = undefined
    showCreateDialog.value = true
  })
})

// 监听悬浮窗导航请求，自动切换到对应选项卡
watch(() => store.requestedTab, (tab) => {
  if (tab) {
    activeTopTab.value = tab
    store.requestedTab = ''
  }
})

function handleCreateTask() {
  createParentId.value = undefined
  showCreateDialog.value = true
}

function handleAddChild(parentId: string) {
  createParentId.value = parentId
  showCreateDialog.value = true
}

function handleEdit(task: Task) {
  store.selectTask(task.id)
}

async function handleDelete(id: string) {
  try {
    await ElMessageBox.confirm('确定要删除该任务及其所有子任务吗？', '删除确认', {
      confirmButtonText: '确定删除',
      cancelButtonText: '取消',
      type: 'warning',
      confirmButtonClass: 'el-button--danger'
    })
    await store.removeTask(id)
    ElMessage.success('任务已删除')
  } catch {
    // 用户取消
  }
}

async function handleReset(id: string) {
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
  } catch {
    // 用户取消
  }
}

function handleTaskCreated() {
  ElMessage.success('任务创建成功')
}

function handleSearch(query: string) {
  store.searchQuery = query
}

function clearFilter() {
  store.searchQuery = ''
  store.filterStatus = ''
  store.filterPriority = ''
}

async function handleContextMenu(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (target.closest('.task-node')) return
  const action = await contextMenu.show(e, [
    { label: '新建任务', action: 'new' },
    { type: 'separator' },
    { label: store.hideCompleted ? '显示已完成任务' : '隐藏已完成任务', action: 'toggle-hide-completed' },
    { type: 'separator' },
    { label: '刷新任务列表', action: 'refresh' }
  ])
  switch (action) {
    case 'new':
      handleCreateTask()
      break
    case 'toggle-hide-completed':
      store.toggleHideCompleted()
      break
    case 'refresh':
      await store.loadTasks()
      if (store.selectedTaskId) {
        await store.selectTask(store.selectedTaskId)
      }
      ElMessage.success('已刷新任务列表')
      break
  }
}

async function handleRefresh() {
  await store.loadTasks()
}

async function handleRefreshFromTree() {
  await store.loadTasks()
  if (store.selectedTaskId) {
    await store.selectTask(store.selectedTaskId)
  }
  ElMessage.success('已刷新任务列表')
}

// 查看思维导图
function handleViewMindMap(task: Task) {
  mindMapTaskId.value = task.id
  showMindMapDialog.value = true
}

// ===== 批量操作 =====

const batchPriorityOptions = [
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
  { label: '紧急', value: 'urgent' }
]

const batchStatusOptions = [
  { label: '待处理', value: 'pending' },
  { label: '进行中', value: 'in_progress' },
  { label: '已完成', value: 'completed' },
  { label: '已取消', value: 'cancelled' }
]

// 批量移动目标
const batchMoveTarget = ref<string | null | undefined>(undefined)
// 批量标签输入
const batchTagsInput = ref<string[]>([])
// 批量标签模式
const batchTagsMode = ref<'add' | 'remove' | 'replace'>('add')

/** 扁平化任务列表（用于批量移动目标选择，排除已选中的任务） */
const flatTaskList = computed(() => {
  const result: { id: string; title: string; depth: number }[] = []
  const flatten = (taskList: Task[], depth: number) => {
    for (const t of taskList) {
      if (!store.selectedTaskIds.has(t.id)) {
        result.push({ id: t.id, title: t.title, depth })
      }
      if (t.children?.length) flatten(t.children, depth + 1)
    }
  }
  flatten(store.tasks, 0)
  return result
})

function handleToggleSelectMode() {
  store.toggleSelectMode()
  if (!store.selectionMode) {
    batchMoveTarget.value = undefined
    batchTagsInput.value = []
  }
}

function handleSelectAll() {
  store.selectAll()
}

function handleDeselectAll() {
  store.deselectAll()
}

async function handleBatchPriority(priority: string) {
  if (!store.hasSelection) {
    ElMessage.warning('请先选择任务')
    return
  }
  try {
    await store.batchSetPriority(priority)
    ElMessage.success('批量修改优先级成功')
  } catch {
    ElMessage.error('批量修改优先级失败')
  }
}

async function handleBatchStatus(status: string) {
  if (!store.hasSelection) {
    ElMessage.warning('请先选择任务')
    return
  }
  try {
    await store.batchChangeStatus(status)
    const statusLabel: Record<string, string> = {
      pending: '待处理',
      in_progress: '进行中',
      completed: '已完成',
      cancelled: '已取消'
    }
    ElMessage.success(`批量修改状态为「${statusLabel[status] || status}」成功`)
  } catch {
    ElMessage.error('批量修改状态失败')
  }
}

async function handleBatchDelete() {
  if (!store.hasSelection) {
    ElMessage.warning('请先选择任务')
    return
  }
  try {
    await ElMessageBox.confirm(
      `确定要删除选中的 ${store.selectedCount} 个任务及其所有子任务吗？此操作不可撤销。`,
      '批量删除确认',
      {
        confirmButtonText: '确定删除',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger'
      }
    )
    await store.batchRemove()
    ElMessage.success('批量删除成功')
  } catch {
    // 用户取消或操作失败
  }
}

async function handleBatchMove() {
  if (!store.hasSelection) {
    ElMessage.warning('请先选择任务')
    return
  }
  if (batchMoveTarget.value === undefined) {
    ElMessage.warning('请选择目标父任务')
    return
  }
  try {
    await store.batchMove(batchMoveTarget.value)
    ElMessage.success('批量移动成功')
    batchMoveTarget.value = undefined
  } catch {
    ElMessage.error('批量移动失败')
  }
}

async function handleBatchTags() {
  if (!store.hasSelection) {
    ElMessage.warning('请先选择任务')
    return
  }
  if (batchTagsInput.value.length === 0) {
    ElMessage.warning('请输入标签')
    return
  }
  try {
    await store.batchSetTags(batchTagsInput.value, batchTagsMode.value)
    ElMessage.success('批量调整标签成功')
    batchTagsInput.value = []
  } catch {
    ElMessage.error('批量调整标签失败')
  }
}

// 任务管理操作提示
const taskTips = [
  { title: '创建任务', desc: '点击「任务看板」顶部的 + 按钮，或右键已有任务选择「添加子任务」。' },
  { title: '拆解与依赖', desc: '在任务详情中可拆解子任务、设置执行顺序与阻塞标记，构建结构化任务树。' },
  { title: '切换视图', desc: '顶部切换「任务看板」「任务列表」「问题清单」三种视图，列表视图支持搜索与筛选。' },
  { title: '右键菜单', desc: '右键任务可查看更多操作：编辑、移动、转换思维导图、批量处理等。' },
  { title: '思维导图', desc: '点击任务的思维导图按钮，可将任务树可视化为脑图。' }
]
</script>

<template>
  <div class="task-view">
    <!-- 操作提示（右上角浮动） -->
    <div class="tips-wrap">
      <FeatureTipsButton :tips="taskTips" />
    </div>
    <!-- 顶部选项卡 -->
    <el-tabs v-model="activeTopTab" class="top-tabs">
      <el-tab-pane label="任务看板" name="board">
        <TaskBoard @create="handleCreateTask" @add-child="handleAddChild" @view-mindmap="handleViewMindMap" />
      </el-tab-pane>

      <el-tab-pane label="任务列表" name="list">
        <div class="list-tab-content">
          <div
            ref="taskLayoutRef"
            class="task-layout"
            :class="{ 'is-dragging': isDragging }"
          >
            <div
              class="task-list-panel"
              :style="{ flexBasis: (splitRatio * 100) + '%', flexGrow: 0, flexShrink: 0 }"
            >
              <div class="list-toolbar">
                <el-input
                  :model-value="store.searchQuery"
                  placeholder="搜索任务..."
                  :prefix-icon="Search"
                  size="default"
                  class="search-input"
                  clearable
                  @update:model-value="handleSearch"
                />
                <el-popover placement="bottom" :width="220" trigger="click">
                  <template #reference>
                    <el-button size="default" :type="store.hasActiveFilter ? 'primary' : 'default'">
                      <el-icon style="margin-right: 4px"><Filter /></el-icon>
                      筛选
                    </el-button>
                  </template>
                  <div class="filter-popover">
                    <div class="filter-group">
                      <div class="filter-label">状态</div>
                      <div class="filter-options">
                        <span
                          v-for="opt in statusOptions"
                          :key="opt.value"
                          class="filter-tag"
                          :class="{ active: store.filterStatus === opt.value }"
                          @click="store.filterStatus = store.filterStatus === opt.value ? '' : opt.value"
                        >{{ opt.label }}</span>
                      </div>
                    </div>
                    <div class="filter-group">
                      <div class="filter-label">优先级</div>
                      <div class="filter-options">
                        <span
                          v-for="opt in priorityOptions"
                          :key="opt.value"
                          class="filter-tag"
                          :class="{ active: store.filterPriority === opt.value }"
                          @click="store.filterPriority = store.filterPriority === opt.value ? '' : opt.value"
                        >{{ opt.label }}</span>
                      </div>
                    </div>
                    <div v-if="store.hasActiveFilter" class="filter-footer">
                      <el-button size="small" text type="info" @click="clearFilter">清除筛选</el-button>
                    </div>
                  </div>
                </el-popover>
                <el-button type="primary" :icon="Plus" size="default" @click="handleCreateTask">
                  新建任务
                </el-button>
                <el-button
                  :icon="Operation"
                  size="default"
                  :type="store.selectionMode ? 'warning' : 'default'"
                  :title="store.selectionMode ? '退出批量操作' : '批量操作'"
                  @click="handleToggleSelectMode"
                >
                  {{ store.selectionMode ? '退出选择' : '批量操作' }}
                </el-button>
                <el-button
                  :icon="Refresh"
                  size="default"
                  :loading="store.loading"
                  title="刷新任务列表"
                  @click="handleRefresh"
                />
              </div>
              <!-- 批量操作工具栏 -->
              <div v-if="store.selectionMode" class="batch-toolbar">
                <span class="batch-info">
                  已选 <strong>{{ store.selectedCount }}</strong> 项
                </span>
                <el-button size="small" :icon="Check" @click="handleSelectAll">全选</el-button>
                <el-button size="small" :icon="Close" @click="handleDeselectAll">取消全选</el-button>
                <el-divider direction="vertical" />
                <!-- 批量修改优先级 -->
                <el-dropdown trigger="click" @command="handleBatchPriority">
                  <el-button size="small" :disabled="!store.hasSelection">
                    批量优先级<el-icon class="el-icon--right"><ArrowDown /></el-icon>
                  </el-button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item
                        v-for="opt in batchPriorityOptions"
                        :key="opt.value"
                        :command="opt.value"
                      >{{ opt.label }}</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
                <!-- 批量修改状态 -->
                <el-dropdown trigger="click" @command="handleBatchStatus">
                  <el-button size="small" :disabled="!store.hasSelection">
                    批量状态<el-icon class="el-icon--right"><ArrowDown /></el-icon>
                  </el-button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item
                        v-for="opt in batchStatusOptions"
                        :key="opt.value"
                        :command="opt.value"
                      >{{ opt.label }}</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
                <!-- 批量移动 -->
                <el-select
                  v-model="batchMoveTarget"
                  size="small"
                  placeholder="批量移动到..."
                  :disabled="!store.hasSelection"
                  style="width: 200px"
                  @change="handleBatchMove"
                >
                  <el-option label="（根级别）" :value="null" />
                  <el-option
                    v-for="t in flatTaskList"
                    :key="t.id"
                    :label="'  '.repeat(t.depth) + t.title"
                    :value="t.id"
                  />
                </el-select>
                <!-- 批量标签 -->
                <el-select
                  v-model="batchTagsInput"
                  size="small"
                  multiple
                  allow-create
                  filterable
                  default-first-option
                  placeholder="输入标签..."
                  :disabled="!store.hasSelection"
                  style="width: 200px"
                />
                <el-select v-model="batchTagsMode" size="small" style="width: 90px">
                  <el-option label="添加" value="add" />
                  <el-option label="移除" value="remove" />
                  <el-option label="替换" value="replace" />
                </el-select>
                <el-button size="small" :disabled="!store.hasSelection" @click="handleBatchTags">应用标签</el-button>
                <el-divider direction="vertical" />
                <!-- 批量删除 -->
                <el-button
                  size="small"
                  type="danger"
                  :icon="Delete"
                  :disabled="!store.hasSelection"
                  @click="handleBatchDelete"
                >批量删除</el-button>
              </div>
              <div
                class="task-list-body"
                @contextmenu="handleContextMenu"
              >
                <div v-if="store.loading" class="loading-state">
                  <el-icon class="is-loading" :size="24"><Loading /></el-icon>
                  <span>加载中...</span>
                </div>
                <div v-else-if="store.tasks.length === 0" class="empty-state">
                  <el-empty description="暂无任务，点击新建任务开始吧" />
                </div>
                <div v-else-if="store.filteredTasks.length === 0" class="empty-state">
                  <el-empty description="没有匹配的任务" />
                </div>
                <div v-else class="task-list-scroll">
                  <TaskTree
                    :tasks="store.filteredTasks"
                    @add-child="handleAddChild"
                    @edit="handleEdit"
                    @delete="handleDelete"
                    @reset="handleReset"
                    @view-mindmap="handleViewMindMap"
                    @refresh="handleRefreshFromTree"
                  />
                </div>
              </div>
            </div>

            <!-- 可拖拽分隔条 -->
            <div
              class="split-divider"
              :class="{ 'is-dragging': isDragging }"
              @mousedown="onDividerMouseDown"
              title="拖拽调整左右比例"
            >
              <div class="split-divider-handle"></div>
            </div>

            <div
              class="task-detail-wrapper"
              :style="{ flexBasis: ((1 - splitRatio) * 100) + '%', flexGrow: 0, flexShrink: 0 }"
            >
              <div v-if="!store.selectedTask" class="task-detail-empty-panel">
                <el-empty description="选择一个任务查看详情" :image-size="80" />
              </div>
              <TaskDetail v-else />
            </div>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="问题清单" name="issues">
        <div class="issues-tab-content">
          <GlobalIssueList />
        </div>
      </el-tab-pane>
    </el-tabs>

    <TaskCreateDialog
      v-model="showCreateDialog"
      :parent-id="createParentId"
      @created="handleTaskCreated"
    />

    <TaskMindMapDialog
      v-model="showMindMapDialog"
      :task-id="mindMapTaskId"
    />
  </div>
</template>

<style scoped>
.task-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  position: relative;
}

.tips-wrap {
  position: absolute;
  top: 8px;
  right: 12px;
  z-index: 10;
}

/* 顶部选项卡撑满 */
.top-tabs {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.top-tabs > :deep(.el-tabs__header) {
  padding: 12px 12px 0;
  margin-bottom: 0;
  flex-shrink: 0;
}

.top-tabs > :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.top-tabs > :deep(.el-tabs__content > .el-tab-pane) {
  flex: 1;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}

/* 任务列表选项卡内容 */
.list-tab-content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0 12px 12px;
}

/* 问题清单选项卡内容 */
.issues-tab-content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 12px;
  overflow: hidden;
}

.task-layout {
  display: flex;
  gap: 0;
  flex: 1;
  min-height: 0;
  position: relative;
}

.task-layout.is-dragging {
  pointer-events: none;
}

.task-list-panel {
  min-width: 0;
  background-color: var(--card-bg);
  border-radius: 8px;
  border: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: background-color 0.3s;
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

.task-detail-wrapper {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-self: stretch;
  min-height: 0;
}

.list-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 12px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
  flex-wrap: wrap;
}

/* 批量操作工具栏 */
.batch-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color);
  background-color: var(--hover-bg, rgba(64, 158, 255, 0.04));
  flex-shrink: 0;
  flex-wrap: wrap;
}

.batch-info {
  font-size: 13px;
  color: var(--text-primary);
  white-space: nowrap;
}

.batch-info strong {
  color: #409eff;
  font-size: 14px;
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
  display: inline-block;
  padding: 3px 10px;
  font-size: 12px;
  border-radius: 4px;
  cursor: pointer;
  border: 1px solid var(--border-color);
  color: var(--text-primary);
  background-color: var(--card-bg);
  transition: all 0.2s;
  user-select: none;
}

.filter-tag:hover {
  border-color: var(--primary-color);
  color: var(--primary-color);
}

.filter-tag.active {
  background-color: var(--primary-color);
  border-color: var(--primary-color);
  color: #fff;
}

.filter-footer {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--border-color);
  text-align: right;
}

.task-list-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}

.task-list-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.task-list-body .task-list-scroll,
.task-list-body .loading-state,
.task-list-body .empty-state {
  flex: 1;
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

.task-detail-empty-panel {
  flex: 1;
  background-color: var(--card-bg);
  border-radius: 8px;
  border: 1px solid var(--border-color);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.3s;
}

@media (max-width: 900px) {
  .task-layout {
    flex-direction: column;
  }

  .task-list-panel,
  .task-detail-wrapper {
    flex-basis: auto !important;
    width: 100%;
  }

  .split-divider {
    display: none;
  }

  .task-detail-empty-panel {
    min-height: 200px;
    margin-top: 12px;
  }
}
</style>
