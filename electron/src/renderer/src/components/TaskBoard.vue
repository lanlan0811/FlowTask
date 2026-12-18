<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Search, Filter, Loading, Refresh, Document, Upload } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useTaskStore } from '@/stores/task'
import { contextMenu } from '@/composables/contextMenu'
import { exportProject } from '@/api/task'
import type { Task } from '@/api/task'
import TaskImportDialog from './TaskImportDialog.vue'

const router = useRouter()
const store = useTaskStore()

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

// 看板仅展示根任务（主任务）
const boardTasks = computed(() => store.filteredTasks)

// 状态显示
function getStatusLabel(status: string): string {
  const map: Record<string, string> = {
    pending: '待开始',
    in_progress: '进行中',
    completed: '已完成',
    cancelled: '已取消'
  }
  return map[status] || status
}

function getStatusType(status: string): string {
  const map: Record<string, string> = {
    pending: 'info',
    in_progress: 'warning',
    completed: 'success',
    cancelled: 'info'
  }
  return map[status] || 'info'
}

function getPriorityLabel(priority: string): string {
  const map: Record<string, string> = {
    high: '高',
    medium: '中',
    low: '低',
    urgent: '紧急'
  }
  return map[priority] || priority
}

function getPriorityType(priority: string): string {
  const map: Record<string, string> = {
    high: 'danger',
    urgent: 'danger',
    medium: 'warning',
    low: 'info'
  }
  return map[priority] || 'info'
}

// 子任务完成统计
function getChildStats(task: Task): { completed: number; total: number } {
  const children = task.children || []
  return {
    completed: children.filter((c) => c.status === 'completed').length,
    total: children.length
  }
}

// 进度条颜色
function getProgressColor(progress: number): string {
  if (progress >= 100) return '#67c23a'
  if (progress >= 50) return '#409eff'
  if (progress > 0) return '#e6a23c'
  return '#909399'
}

function handleSearch(query: string) {
  store.searchQuery = query
}

function clearFilter() {
  store.searchQuery = ''
  store.filterStatus = ''
  store.filterPriority = ''
}

function handleCardClick(task: Task) {
  router.push(`/tasks/${task.id}`)
}

async function handleRefresh() {
  await store.loadTasks()
}

function handleCreateTask() {
  // 触发新建任务对话框（由父组件监听）
  emitCreate()
}

// ===== 导入项目 =====

const showImportDialog = ref(false)

function handleImportTask() {
  showImportDialog.value = true
}

async function handleImported() {
  await store.loadTasks()
}

// ===== 右键菜单 =====

/**
 * 触发浏览器下载 JSON 文件
 * @param data JSON 数据
 * @param filename 文件名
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
 * 导出项目为 JSON 文件
 * @param task 根任务
 */
async function handleExportProject(task: Task): Promise<void> {
  try {
    ElMessage.info('正在导出项目数据...')
    const data = await exportProject(task.id)
    // 文件名：项目标题（去除非法字符）+ 日期
    const safeTitle = task.title.replace(/[<>:"/\\|?*]/g, '_')
    const dateStr = new Date().toISOString().slice(0, 10)
    const filename = `${safeTitle}_${dateStr}.json`
    downloadJsonFile(data, filename)
    ElMessage.success('项目导出成功')
  } catch (err) {
    const msg = err instanceof Error ? err.message : '未知错误'
    ElMessage.error(`导出失败：${msg}`)
  }
}

/**
 * 发送合并任务请求到 AI 对话
 * 将当前任务的子任务列表格式化为 Markdown 表格，发送到 AI 对话页面让 AI 智能分组合并
 */
async function handleMergeTasks(task: Task): Promise<void> {
  const children = task.children || []
  if (children.length === 0) {
    ElMessage.warning('该任务下没有子任务，无需合并')
    return
  }

  const statusLabel: Record<string, string> = {
    pending: '⏳ 待开始',
    in_progress: '🔄 进行中',
    completed: '✅ 已完成',
    cancelled: '❌ 已取消'
  }
  const priorityLabel: Record<string, string> = {
    low: '低',
    medium: '中',
    high: '高',
    urgent: '紧急'
  }

  const rows = children
    .sort((a, b) => a.order - b.order)
    .map((c, i) => `| ${i + 1} | ${c.title} | ${statusLabel[c.status] || c.status} | ${c.progress}% | ${priorityLabel[c.priority] || c.priority} |`)
    .join('\n')

  const message = [
    '# 🤖 任务合并请求',
    '',
    `需要对「**${task.title}**」下的子任务进行智能分组合并。`,
    '',
    '## 当前概况',
    '',
    `- **子任务数量**：${children.length} 个`,
    `- **任务描述**：${task.description || '无'}`,
    '',
    '## 子任务列表',
    '',
    '| # | 任务名称 | 状态 | 进度 | 优先级 |',
    '|---|---------|------|:----:|:------:|',
    rows,
    '',
    '## 要求',
    '',
    '1. 按内容语义相似度对这些子任务进行智能分组合并',
    '2. 已完成的小型优化/修复类任务自动归入「优化与修复」归档组',
    '3. 每个分组的名称由你根据内容自动生成',
    '4. 先展示分组建议，**经我确认后再执行合并**',
    '5. 合并后子任务保持原状态/进度不变，仅移动归属到新建的组任务下'
  ].join('\n')

  const { useAIStore } = await import('@/stores/ai')
  const aiStore = useAIStore()
  aiStore.sendMessage(message)
  ElMessage.success('已发送合并请求到 AI 对话')

  const router = useRouter()
  router.push('/ai-chat')
}

async function handleCardContextMenu(e: MouseEvent, task: Task): Promise<void> {
  const statusItems = statusOptions.map((opt) => ({
    label: `标记为${opt.label}`,
    action: `status:${opt.value}`
  }))

  const action = await contextMenu.show(e, [
    { label: '打开任务详情', action: 'open' },
    { label: '查看思维导图', action: 'view-mindmap' },
    { label: '打开头脑风暴', action: 'brainstorm' },
    { type: 'separator' },
    ...statusItems,
    { type: 'separator' },
    { label: '复制任务名称', action: 'copy' },
    { label: '添加子任务', action: 'add-child' },
    { label: '导出项目', action: 'export' },
    { label: '合并任务', action: 'merge' },
    { type: 'separator' },
    { label: store.hideCompleted ? '显示已完成任务' : '隐藏已完成任务', action: 'toggle-hide-completed' },
    { type: 'separator' },
    { label: '重置任务', action: 'reset' },
    { label: '删除任务', action: 'delete' }
  ])

  switch (action) {
    case 'open':
      handleCardClick(task)
      break
    case 'view-mindmap':
      emit('view-mindmap', task)
      break
    case 'brainstorm':
      // 跳转到头脑风暴页面，携带 fromTask=1 触发自动加载任务树
      router.push({
        path: '/brainstorm',
        query: {
          source: 'task',
          taskId: task.id,
          fromTask: '1'
        }
      })
      break
    case 'copy':
      try {
        await navigator.clipboard.writeText(`任务：${task.title}(${task.id})`)
        ElMessage.success('任务名称已复制到剪贴板')
      } catch {
        ElMessage.error('复制失败')
      }
      break
    case 'add-child':
      emit('add-child', task.id)
      break
    case 'export':
      await handleExportProject(task)
      break
    case 'merge':
      await handleMergeTasks(task)
      break
    case 'toggle-hide-completed':
      store.toggleHideCompleted()
      break
    case 'reset':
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
        await store.resetTask(task.id)
        ElMessage.success('任务已重置为初始待办状态')
      } catch {
        // 用户取消
      }
      break
    case 'delete':
      try {
        await ElMessageBox.confirm('确定要删除该任务及其所有子任务吗？', '删除确认', {
          confirmButtonText: '确定删除',
          cancelButtonText: '取消',
          type: 'warning',
          confirmButtonClass: 'el-button--danger'
        })
        await store.removeTask(task.id)
        ElMessage.success('任务已删除')
      } catch {
        // 用户取消
      }
      break
    default:
      if (action?.startsWith('status:')) {
        const status = action.slice(7)
        await store.changeStatus(task.id, status)
        ElMessage.success(`已标记为「${getStatusLabel(status)}」`)
      }
      break
  }
}

async function handleBoardContextMenu(e: MouseEvent): Promise<void> {
  const action = await contextMenu.show(e, [
    { label: '新建任务', action: 'new' },
    { type: 'separator' },
    { label: store.hideCompleted ? '显示已完成任务' : '隐藏已完成任务', action: 'toggle-hide-completed' },
    { type: 'separator' },
    { label: '刷新任务列表', action: 'refresh' }
  ])

  switch (action) {
    case 'new':
      emitCreate()
      break
    case 'toggle-hide-completed':
      store.toggleHideCompleted()
      break
    case 'refresh':
      await store.loadTasks()
      ElMessage.success('已刷新任务列表')
      break
  }
}

// ===== Emits =====

const emit = defineEmits<{
  (e: 'create'): void
  (e: 'add-child', parentId: string): void
  (e: 'view-mindmap', task: Task): void
}>()
function emitCreate() {
  emit('create')
}
</script>

<template>
  <div class="task-board">
    <!-- 工具栏 -->
    <div class="board-toolbar">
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
      <el-button :icon="Upload" size="default" @click="handleImportTask">
        导入任务
      </el-button>
      <el-button
        :icon="Refresh"
        size="default"
        :loading="store.loading"
        title="刷新任务列表"
        @click="handleRefresh"
      />
    </div>

    <!-- 卡片网格 -->
    <div class="board-body" @contextmenu="handleBoardContextMenu">
      <div v-if="store.loading" class="loading-state">
        <el-icon class="is-loading" :size="24"><Loading /></el-icon>
        <span>加载中...</span>
      </div>
      <div v-else-if="boardTasks.length === 0" class="empty-state">
        <el-empty :description="store.hasActiveFilter ? '没有匹配的任务' : '暂无任务，点击新建任务开始吧'" />
      </div>
      <div v-else class="card-grid">
        <div
          v-for="task in boardTasks"
          :key="task.id"
          class="task-card"
          @click="handleCardClick(task)"
          @contextmenu="(e) => handleCardContextMenu(e, task)"
        >
          <!-- 卡片头部 -->
          <div class="card-header">
            <h3 class="card-title">{{ task.title }}</h3>
            <div class="card-tags">
              <el-tag size="small" :type="getPriorityType(task.priority)">
                {{ getPriorityLabel(task.priority) }}
              </el-tag>
              <el-tag size="small" :type="getStatusType(task.status)" effect="plain">
                {{ getStatusLabel(task.status) }}
              </el-tag>
            </div>
          </div>

          <!-- 描述（截断） -->
          <div v-if="task.description" class="card-desc">
            {{ task.description }}
          </div>

          <!-- 进度条 -->
          <div class="card-progress">
            <div class="progress-info">
              <span class="progress-label">进度</span>
              <span class="progress-value">{{ task.progress || 0 }}%</span>
            </div>
            <el-progress
              :percentage="task.progress || 0"
              :color="getProgressColor(task.progress || 0)"
              :show-text="false"
              :stroke-width="6"
            />
          </div>

          <!-- 子任务统计 -->
          <div class="card-footer">
            <span class="child-stats">
              <el-icon><Document /></el-icon>
              子任务：{{ getChildStats(task).completed }}/{{ getChildStats(task).total }}
            </span>
            <span class="enter-hint">点击查看 →</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 导入项目弹窗 -->
    <TaskImportDialog v-model="showImportDialog" @imported="handleImported" />
  </div>
</template>

<style scoped>
.task-board {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  width: 100%;
}

.board-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.search-input {
  flex: 1;
  min-width: 200px;
  max-width: 360px;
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

.board-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 0 12px;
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

.card-grid {
  display: grid;
  /* 最小宽度 340px，让标题、描述、进度条等内容舒展不拥挤；
     大屏自动多列，小屏自动单列 */
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 16px;
  /* 顶部预留 12px 间距，避免卡片 hover 上移时遮挡筛选栏 */
  padding: 12px 12px 0;
}

.task-card {
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 16px 18px;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 168px;
}

.task-card:hover {
  border-color: var(--primary-color, #409eff);
  box-shadow: 0 4px 16px rgba(64, 158, 255, 0.15);
  transform: translateY(-2px);
}

.card-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-tags {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.card-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  flex: 1;
}

.card-progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.progress-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-secondary);
}

.progress-value {
  font-weight: 600;
  color: var(--text-primary);
}

.card-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 8px;
  border-top: 1px solid var(--border-color);
  font-size: 12px;
  color: var(--text-secondary);
}

.child-stats {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.enter-hint {
  color: var(--primary-color, #409eff);
  font-weight: 500;
}

@media (max-width: 768px) {
  .card-grid {
    /* 平板及以下：2 列布局 */
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  }
}

@media (max-width: 600px) {
  .card-grid {
    /* 手机：单列布局 */
    grid-template-columns: 1fr;
  }
}
</style>
