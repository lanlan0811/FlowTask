<script setup lang="ts">
import { ref, reactive, computed, watch, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Close, Check, MagicStick, Promotion, ArrowUp, ArrowDown, Plus, Delete } from '@element-plus/icons-vue'
import { useTaskStore } from '@/stores/task'
import { useAIStore } from '@/stores/ai'
import type { Task, AcceptanceCriterion, AcceptanceCriterionStatus } from '@/api/task'
import {
  fetchAcceptanceCriteria,
  createAcceptanceCriterion,
  updateAcceptanceCriterion,
  deleteAcceptanceCriterion
} from '@/api/task'
import IssuePanel from './IssuePanel.vue'
import TaskOperationLogPanel from './TaskOperationLogPanel.vue'

const store = useTaskStore()
const aiStore = useAIStore()
const router = useRouter()

// 编辑状态
const isEditingTitle = ref(false)
const titleInput = ref('')
const titleInputRef = ref<HTMLInputElement>()
const hasChanges = ref(false)
const saving = ref(false)
const activeTab = ref('basic')

// 执行流程排序中的临时列表（可拖拽调整）
const orderedChildrenIds = ref<string[]>([])
const savingOrder = ref(false)

// ===== 验收标准状态 =====
const acceptanceList = ref<AcceptanceCriterion[]>([])
const acceptanceLoading = ref(false)
const acceptanceEditingId = ref<string | null>(null) // 当前正在编辑的验收标准 ID（'new' 表示新增中）
const acceptanceEditForm = reactive({
  content: '',
  status: 'pending' as AcceptanceCriterionStatus,
  notes: '' as string,
  requireManualReview: false
})

// 表单数据（深拷贝，用于对比变更）
const form = reactive({
  title: '',
  description: '',
  priority: 'medium',
  status: 'pending'
})

const priorityOptions = [
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
  { label: '紧急', value: 'urgent' }
]

const statusOptions = [
  { label: '待开始', value: 'pending' },
  { label: '进行中', value: 'in_progress' },
  { label: '已完成', value: 'completed' },
  { label: '已取消', value: 'cancelled' }
]

const task = computed(() => store.selectedTask)

// 执行流程：按 executionOrder 排序后的子任务列表
const orderedChildren = computed<Task[]>(() => {
  return store.getOrderedChildren(task.value)
})

// 根据 ID 获取子任务对象
function getChildTask(id: string): Task | undefined {
  return task.value?.children?.find((c) => c.id === id)
}

// 执行流程：子任务状态映射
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

// 监听选中任务变化，填充表单
watch(
  () => store.selectedTask,
  (newTask: Task | null) => {
    if (newTask) {
      form.title = newTask.title || ''
      form.description = newTask.description || ''
      form.priority = newTask.priority || 'medium'
      form.status = newTask.status || 'pending'
      hasChanges.value = false
      isEditingTitle.value = false
      activeTab.value = 'basic'
      // 初始化执行流程排序
      orderedChildrenIds.value = orderedChildren.value.map((t) => t.id)
      // 加载验收标准（优先使用 findOne 附带的数据，否则单独请求）
      if (newTask.acceptanceCriteriaList) {
        acceptanceList.value = [...newTask.acceptanceCriteriaList]
      } else {
        loadAcceptanceCriteria(newTask.id)
      }
      // 重置编辑状态
      acceptanceEditingId.value = null
    } else {
      acceptanceList.value = []
      acceptanceEditingId.value = null
    }
  },
  { immediate: true }
)

// 监听子任务列表变化，同步排序
watch(
  () => store.childrenTasks,
  () => {
    orderedChildrenIds.value = orderedChildren.value.map((t) => t.id)
  }
)

// 监听表单变化
watch(
  () => ({ ...form }),
  () => {
    if (!task.value) return
    const t = task.value
    const changed =
      form.title !== (t.title || '') ||
      form.description !== (t.description || '') ||
      form.priority !== (t.priority || 'medium') ||
      form.status !== (t.status || 'pending')
    hasChanges.value = changed
  },
  { deep: true }
)

// 标题编辑
function startEditTitle() {
  isEditingTitle.value = true
  titleInput.value = form.title
  nextTick(() => {
    titleInputRef.value?.focus()
  })
}

function finishEditTitle() {
  form.title = titleInput.value
  isEditingTitle.value = false
}

function cancelEditTitle() {
  isEditingTitle.value = false
  titleInput.value = form.title
}

// 问题清单刷新回调（联动刷新任务数据）
async function handleRefresh() {
  if (task.value) {
    await store.loadTasks()
  }
}

// 保存
async function handleSave() {
  if (!task.value) return
  saving.value = true
  try {
    const data: Partial<Task> = {
      title: form.title,
      description: form.description || undefined,
      priority: form.priority,
      status: form.status
    }
    await store.saveTask(task.value.id, data)
    hasChanges.value = false
    ElMessage.success('保存成功')
  } catch (e: unknown) {
    ElMessage.error('保存失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    saving.value = false
  }
}

// 关闭面板
function handleClose() {
  store.selectTask(null)
}

// 删除任务
async function handleDelete() {
  if (!task.value) return
  try {
    const hasChildren = task.value.children && task.value.children.length > 0
    if (hasChildren) {
      await ElMessageBox.confirm(
        '该任务存在子任务，删除后子任务也将一并删除。确定要删除吗？',
        '删除确认',
        { confirmButtonText: '确定删除', cancelButtonText: '取消', type: 'warning', confirmButtonClass: 'el-button--danger' }
      )
    } else {
      await ElMessageBox.confirm('确定要删除该任务吗？', '删除确认', {
        confirmButtonText: '确定删除',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger'
      })
    }
    await store.removeTask(task.value.id)
    ElMessage.success('任务已删除')
  } catch {
    // 用户取消
  }
}

// 删除任务

// 上移子任务
function handleMoveUp(index: number) {
  if (index <= 0) return
  const list = [...orderedChildrenIds.value]
  ;[list[index - 1], list[index]] = [list[index], list[index - 1]]
  orderedChildrenIds.value = list
}

// 下移子任务
function handleMoveDown(index: number) {
  const list = [...orderedChildrenIds.value]
  if (index >= list.length - 1) return
  ;[list[index], list[index + 1]] = [list[index + 1], list[index]]
  orderedChildrenIds.value = list
}

// 保存执行流程顺序
async function handleSaveExecutionOrder() {
  if (!task.value) return
  savingOrder.value = true
  try {
    await store.saveExecutionOrder(task.value.id, orderedChildrenIds.value)
    ElMessage.success('执行流程已保存')
  } catch (e: unknown) {
    ElMessage.error('保存执行流程失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    savingOrder.value = false
  }
}

// 切换子任务的阻塞深入标记
async function handleToggleBlockDeep(childTask: Task) {
  try {
    await store.toggleBlockDeep(childTask.id, !childTask.blockDeep)
    ElMessage.success(`已${childTask.blockDeep ? '取消阻塞' : '标记为阻塞'}`)
  } catch (e: unknown) {
    ElMessage.error('更新阻塞标记失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

// 重置为默认顺序（按 order 字段）
function handleResetOrder() {
  if (!task.value?.children) return
  const defaultOrdered = [...task.value.children].sort(
    (a, b) => a.order - b.order || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  )
  orderedChildrenIds.value = defaultOrdered.map((t) => t.id)
}

// 判断顺序是否有变化
const hasOrderChanges = computed(() => {
  const current = orderedChildren.value.map((t) => t.id)
  if (current.length !== orderedChildrenIds.value.length) return true
  return orderedChildrenIds.value.some((id, idx) => current[idx] !== id)
})

// ===== 验收标准操作 =====

const acceptanceStatusOptions = [
  { label: '待验收', value: 'pending', type: 'info' },
  { label: '通过', value: 'passed', type: 'success' },
  { label: '未通过', value: 'rejected', type: 'danger' }
]

function getAcceptanceStatusLabel(status: string): string {
  return acceptanceStatusOptions.find((o) => o.value === status)?.label || status
}

function getAcceptanceStatusType(status: string): string {
  return acceptanceStatusOptions.find((o) => o.value === status)?.type || 'info'
}

/** 加载验收标准列表 */
async function loadAcceptanceCriteria(taskId: string) {
  acceptanceLoading.value = true
  try {
    acceptanceList.value = await fetchAcceptanceCriteria(taskId)
  } catch (e: unknown) {
    ElMessage.error('加载验收标准失败：' + (e instanceof Error ? e.message : String(e)))
    acceptanceList.value = []
  } finally {
    acceptanceLoading.value = false
  }
}

/** 开始新增验收标准 */
function handleAddAcceptance() {
  acceptanceEditingId.value = 'new'
  acceptanceEditForm.content = ''
  acceptanceEditForm.status = 'pending'
  acceptanceEditForm.notes = ''
  acceptanceEditForm.requireManualReview = false
}

/** 开始编辑验收标准 */
function handleEditAcceptance(item: AcceptanceCriterion) {
  acceptanceEditingId.value = item.id
  acceptanceEditForm.content = item.content
  acceptanceEditForm.status = item.status
  acceptanceEditForm.notes = item.notes || ''
  acceptanceEditForm.requireManualReview = item.requireManualReview ?? false
}

/** 取消编辑 */
function handleCancelEditAcceptance() {
  acceptanceEditingId.value = null
}

/** 保存验收标准（新增或更新） */
async function handleSaveAcceptance() {
  if (!task.value) return
  const content = acceptanceEditForm.content.trim()
  if (!content) {
    ElMessage.warning('验收标准内容不能为空')
    return
  }

  try {
    if (acceptanceEditingId.value === 'new') {
      // 新增
      await createAcceptanceCriterion(task.value.id, {
        content,
        status: acceptanceEditForm.status,
        notes: acceptanceEditForm.notes.trim() || null,
        requireManualReview: acceptanceEditForm.requireManualReview
      })
      ElMessage.success('验收标准已添加')
    } else if (acceptanceEditingId.value) {
      // 更新
      await updateAcceptanceCriterion(acceptanceEditingId.value, {
        content,
        status: acceptanceEditForm.status,
        notes: acceptanceEditForm.notes.trim() || null,
        requireManualReview: acceptanceEditForm.requireManualReview
      })
      ElMessage.success('验收标准已更新')
    }
    acceptanceEditingId.value = null
    await loadAcceptanceCriteria(task.value.id)
  } catch (e: unknown) {
    ElMessage.error('保存验收标准失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

/** 快速切换验收标准状态 */
async function handleToggleAcceptanceStatus(item: AcceptanceCriterion) {
  // 循环切换：pending → passed → rejected → pending
  const cycle: AcceptanceCriterionStatus[] = ['pending', 'passed', 'rejected']
  const currentIdx = cycle.indexOf(item.status)
  const nextStatus = cycle[(currentIdx + 1) % cycle.length]
  try {
    await updateAcceptanceCriterion(item.id, { status: nextStatus })
    item.status = nextStatus
    ElMessage.success(`已标记为「${getAcceptanceStatusLabel(nextStatus)}」`)
  } catch (e: unknown) {
    ElMessage.error('更新状态失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

/** 删除验收标准 */
async function handleDeleteAcceptance(item: AcceptanceCriterion) {
  try {
    await ElMessageBox.confirm('确定要删除该验收标准吗？', '删除确认', {
      confirmButtonText: '确定删除',
      cancelButtonText: '取消',
      type: 'warning',
      confirmButtonClass: 'el-button--danger'
    })
    await deleteAcceptanceCriterion(item.id)
    ElMessage.success('验收标准已删除')
    if (task.value) {
      await loadAcceptanceCriteria(task.value.id)
    }
  } catch {
    // 用户取消
  }
}

/** 上移验收标准 */
async function handleAcceptanceMoveUp(index: number) {
  if (index <= 0 || !task.value) return
  const list = [...acceptanceList.value]
  const target = list[index]
  const prev = list[index - 1]
  // 交换 order
  const tempOrder = target.order
  target.order = prev.order
  prev.order = tempOrder
  // 交换位置
  ;[list[index - 1], list[index]] = [list[index], list[index - 1]]
  acceptanceList.value = list
  try {
    await updateAcceptanceCriterion(target.id, { order: target.order })
    await updateAcceptanceCriterion(prev.id, { order: prev.order })
  } catch (e: unknown) {
    ElMessage.error('排序失败：' + (e instanceof Error ? e.message : String(e)))
    await loadAcceptanceCriteria(task.value.id)
  }
}

/** 下移验收标准 */
async function handleAcceptanceMoveDown(index: number) {
  if (index >= acceptanceList.value.length - 1 || !task.value) return
  const list = [...acceptanceList.value]
  const target = list[index]
  const next = list[index + 1]
  const tempOrder = target.order
  target.order = next.order
  next.order = tempOrder
  ;[list[index + 1], list[index]] = [list[index], list[index + 1]]
  acceptanceList.value = list
  try {
    await updateAcceptanceCriterion(target.id, { order: target.order })
    await updateAcceptanceCriterion(next.id, { order: next.order })
  } catch (e: unknown) {
    ElMessage.error('排序失败：' + (e instanceof Error ? e.message : String(e)))
    await loadAcceptanceCriteria(task.value.id)
  }
}

// 验收标准统计
const acceptanceStats = computed(() => {
  const total = acceptanceList.value.length
  const passed = acceptanceList.value.filter((i) => i.status === 'passed').length
  const rejected = acceptanceList.value.filter((i) => i.status === 'rejected').length
  const pending = acceptanceList.value.filter((i) => i.status === 'pending').length
  return { total, passed, rejected, pending }
})

// ===== AI 拆解和推荐 =====
const decomposing = ref(false)
const recommending = ref(false)

async function handleAIDecompose() {
  if (!task.value) return
  if (!aiStore.hasApiKey) {
    ElMessage.warning('请先在 AI 对话页面配置 API Key')
    return
  }
  decomposing.value = true
  try {
    // 使用 Tool Call 架构：AI 会自动调用 decompose_task 再调用 create_task
    await aiStore.sendMessage(`请帮我拆解任务：「${task.value.title}」${task.value.description ? `\n描述：${task.value.description}` : ''}`)
    ElMessage.success('已向 AI 发起拆解请求，请在 AI 对话页面查看结果')
  } catch {
    ElMessage.error('AI 拆解请求失败')
  } finally {
    decomposing.value = false
  }
}

async function handleAIRecommend() {
  if (!task.value) return
  if (!aiStore.hasApiKey) {
    ElMessage.warning('请先在 AI 对话页面配置 API Key')
    return
  }
  recommending.value = true
  try {
    // 通过 Tool Call 架构让 AI 分析任务并给出建议
    await aiStore.sendMessage(
      `请分析以下任务并给出优化建议：\n任务：${task.value.title}\n描述：${task.value.description || '无'}\n优先级：${task.value.priority || '中'}\n状态：${task.value.status || '待开始'}`
    )
    ElMessage.success('已向 AI 发起建议请求，请在 AI 对话页面查看结果')
  } catch {
    ElMessage.error('AI 推荐请求失败')
  } finally {
    recommending.value = false
  }
}

// 跳转到头脑风暴页面（任务级入口）
function handleOpenBrainstorm() {
  if (!task.value) return
  router.push({
    path: '/brainstorm',
    query: {
      source: 'task',
      taskId: task.value.id
    }
  })
}
</script>

<template>
  <transition name="slide-right">
    <div v-if="task" class="task-detail-panel">
      <!-- 顶部标题区 -->
      <div class="panel-header">
        <div class="title-area" v-if="!isEditingTitle">
          <h3 class="task-title" @click="startEditTitle">{{ task.title }}</h3>
          <span class="edit-hint" @click="startEditTitle">点击编辑</span>
        </div>
        <div class="title-edit-area" v-else>
          <el-input
            ref="titleInputRef"
            v-model="titleInput"
            size="default"
            @keyup.enter="finishEditTitle"
            @keyup.escape="cancelEditTitle"
            @blur="finishEditTitle"
          />
        </div>
        <div class="header-actions">
          <el-tooltip content="头脑风暴" placement="bottom">
            <el-button
              class="brainstorm-btn"
              :icon="MagicStick"
              text
              @click="handleOpenBrainstorm"
            />
          </el-tooltip>
          <el-button class="close-btn" :icon="Close" text @click="handleClose" />
        </div>
      </div>

      <!-- 标签页内容 -->
      <el-tabs v-model="activeTab" class="detail-tabs">
        <!-- 基础信息 Tab -->
        <el-tab-pane label="基础信息" name="basic">
          <div class="tab-content tab-content-basic">
            <el-form label-position="top" size="default" class="basic-form">
              <el-form-item label="描述" class="desc-form-item">
                <el-input
                  v-model="form.description"
                  type="textarea"
                  placeholder="输入任务描述..."
                  resize="none"
                  class="desc-input"
                />
              </el-form-item>

              <div class="form-row">
                <el-form-item label="优先级" class="form-item-half">
                  <el-select v-model="form.priority" placeholder="选择优先级">
                    <el-option
                      v-for="opt in priorityOptions"
                      :key="opt.value"
                      :label="opt.label"
                      :value="opt.value"
                    />
                  </el-select>
                </el-form-item>

                <el-form-item label="状态" class="form-item-half">
                  <el-select v-model="form.status" placeholder="选择状态">
                    <el-option
                      v-for="opt in statusOptions"
                      :key="opt.value"
                      :label="opt.label"
                      :value="opt.value"
                    />
                  </el-select>
                </el-form-item>
              </div>

              <el-form-item :label="`进度：${task?.progress || 0}%`">
                <div class="progress-wrapper">
                  <el-progress
                    :percentage="task?.progress || 0"
                    :show-text="false"
                    :stroke-width="10"
                  />
                  <span class="progress-hint">进度根据子任务完成情况自动计算</span>
                </div>
              </el-form-item>
            </el-form>
          </div>
        </el-tab-pane>

        <!-- 执行流程 Tab -->
        <el-tab-pane label="执行流程" name="execution">
          <div class="tab-content">
            <div v-if="orderedChildren.length === 0" class="exec-empty">
              <el-empty description="该任务暂无子任务，无需配置执行流程" :image-size="60" />
            </div>

            <div v-else>
              <!-- 说明 -->
              <div class="exec-info">
                <p class="exec-info-text">
                  共 {{ orderedChildren.length }} 个子任务，按以下顺序执行。
                  标记为"阻塞"的子任务将作为整体执行，查找下一个任务时不会深入其子任务。
                </p>
              </div>

              <!-- 子任务排序列表 -->
              <div class="exec-list">
                <div
                  v-for="(childId, index) in orderedChildrenIds"
                  :key="childId"
                  class="exec-item"
                  :class="{ 'exec-item-blocked': getChildTask(childId)?.blockDeep }"
                >
                  <div class="exec-item-index">{{ index + 1 }}</div>
                  <div class="exec-item-content">
                    <div class="exec-item-title">{{ getChildTask(childId)?.title || '(未知任务)' }}</div>
                    <div class="exec-item-meta">
                      <el-tag size="small" :type="getStatusType(getChildTask(childId)?.status || '')">
                        {{ getStatusLabel(getChildTask(childId)?.status || '') }}
                      </el-tag>
                      <el-tag
                        v-if="getChildTask(childId)?.blockDeep"
                        size="small"
                        type="danger"
                        effect="plain"
                      >
                        阻塞深入
                      </el-tag>
                    </div>
                  </div>
                  <div class="exec-item-actions">
                    <el-tooltip content="上移" placement="top">
                      <el-button
                        :icon="ArrowUp"
                        size="small"
                        text
                        :disabled="index === 0"
                        @click="handleMoveUp(index)"
                      />
                    </el-tooltip>
                    <el-tooltip content="下移" placement="top">
                      <el-button
                        :icon="ArrowDown"
                        size="small"
                        text
                        :disabled="index === orderedChildrenIds.length - 1"
                        @click="handleMoveDown(index)"
                      />
                    </el-tooltip>
                    <el-tooltip
                      :content="getChildTask(childId)?.blockDeep ? '取消阻塞' : '标记为阻塞'"
                      placement="top"
                    >
                      <el-button
                        size="small"
                        text
                        :type="getChildTask(childId)?.blockDeep ? 'danger' : 'info'"
                        @click="handleToggleBlockDeep(getChildTask(childId)!)"
                      >
                        {{ getChildTask(childId)?.blockDeep ? '取消阻塞' : '阻塞' }}
                      </el-button>
                    </el-tooltip>
                  </div>
                </div>
              </div>

              <!-- 操作按钮 -->
              <div class="exec-actions">
                <el-button size="small" @click="handleResetOrder" :disabled="!hasOrderChanges">
                  重置顺序
                </el-button>
                <el-button
                  type="primary"
                  size="small"
                  :loading="savingOrder"
                  :disabled="!hasOrderChanges"
                  @click="handleSaveExecutionOrder"
                >
                  保存执行流程
                </el-button>
              </div>
            </div>
          </div>
        </el-tab-pane>

        <!-- 验收标准 Tab -->
        <el-tab-pane label="验收标准" name="acceptance">
          <div class="tab-content">
            <!-- 统计概览 -->
            <div v-if="acceptanceList.length > 0" class="acceptance-stats">
              <span class="stats-item">共 {{ acceptanceStats.total }} 条</span>
              <el-tag size="small" type="success">通过 {{ acceptanceStats.passed }}</el-tag>
              <el-tag size="small" type="danger">未通过 {{ acceptanceStats.rejected }}</el-tag>
              <el-tag size="small" type="info">待验收 {{ acceptanceStats.pending }}</el-tag>
            </div>

            <!-- 验收标准列表 -->
            <div v-loading="acceptanceLoading" class="acceptance-list">
              <div
                v-for="(item, index) in acceptanceList"
                :key="item.id"
                class="acceptance-card"
                :class="{ 'acceptance-card-editing': acceptanceEditingId === item.id }"
              >
                <!-- 查看模式 -->
                <div v-if="acceptanceEditingId !== item.id" class="acceptance-card-view">
                  <div class="acceptance-card-header">
                    <el-tag
                      size="small"
                      :type="getAcceptanceStatusType(item.status)"
                      class="acceptance-status-tag"
                      @click="handleToggleAcceptanceStatus(item)"
                    >
                      {{ getAcceptanceStatusLabel(item.status) }}
                    </el-tag>
                    <el-tag
                      v-if="item.requireManualReview"
                      size="small"
                      type="warning"
                      effect="dark"
                      class="acceptance-manual-tag"
                    >
                      需人工验收
                    </el-tag>
                    <span class="acceptance-index">{{ index + 1 }}</span>
                    <div class="acceptance-card-actions">
                      <el-tooltip content="上移" placement="top">
                        <el-button
                          :icon="ArrowUp"
                          size="small"
                          text
                          :disabled="index === 0"
                          @click="handleAcceptanceMoveUp(index)"
                        />
                      </el-tooltip>
                      <el-tooltip content="下移" placement="top">
                        <el-button
                          :icon="ArrowDown"
                          size="small"
                          text
                          :disabled="index === acceptanceList.length - 1"
                          @click="handleAcceptanceMoveDown(index)"
                        />
                      </el-tooltip>
                      <el-tooltip content="编辑" placement="top">
                        <el-button size="small" text @click="handleEditAcceptance(item)">
                          编辑
                        </el-button>
                      </el-tooltip>
                      <el-tooltip content="删除" placement="top">
                        <el-button
                          :icon="Delete"
                          size="small"
                          text
                          type="danger"
                          @click="handleDeleteAcceptance(item)"
                        />
                      </el-tooltip>
                    </div>
                  </div>
                  <div class="acceptance-content">{{ item.content }}</div>
                  <div v-if="item.notes" class="acceptance-notes">
                    备注：{{ item.notes }}
                  </div>
                </div>

                <!-- 编辑模式 -->
                <div v-else class="acceptance-card-edit">
                  <el-form label-position="top" size="small">
                    <el-form-item label="验收标准内容">
                      <el-input
                        v-model="acceptanceEditForm.content"
                        type="textarea"
                        :autosize="{ minRows: 2, maxRows: 6 }"
                        placeholder="输入验收标准内容"
                      />
                    </el-form-item>
                    <el-form-item label="状态">
                      <el-select v-model="acceptanceEditForm.status" style="width: 100%">
                        <el-option
                          v-for="opt in acceptanceStatusOptions"
                          :key="opt.value"
                          :label="opt.label"
                          :value="opt.value"
                        />
                      </el-select>
                    </el-form-item>
                    <el-form-item label="备注">
                      <el-input
                        v-model="acceptanceEditForm.notes"
                        type="textarea"
                        :autosize="{ minRows: 1, maxRows: 3 }"
                        placeholder="备注说明（可选）"
                      />
                    </el-form-item>
                    <el-form-item label="人工验收">
                      <el-switch
                        v-model="acceptanceEditForm.requireManualReview"
                        active-text="需人工验收"
                        inactive-text="可 AI 代验"
                      />
                      <div class="form-item-hint">标记为「需人工验收」的标准，AI 不可代验，必须由用户人工验收（适用于 UI/UX、界面、交互、视觉、布局等 AI 无法客观判断的标准）</div>
                    </el-form-item>
                  </el-form>
                  <div class="acceptance-edit-actions">
                    <el-button size="small" @click="handleCancelEditAcceptance">取消</el-button>
                    <el-button type="primary" size="small" @click="handleSaveAcceptance">
                      保存
                    </el-button>
                  </div>
                </div>
              </div>

              <!-- 新增表单 -->
              <div v-if="acceptanceEditingId === 'new'" class="acceptance-card acceptance-card-edit">
                <el-form label-position="top" size="small">
                  <el-form-item label="验收标准内容">
                    <el-input
                      v-model="acceptanceEditForm.content"
                      type="textarea"
                      :autosize="{ minRows: 2, maxRows: 6 }"
                      placeholder="输入验收标准内容"
                    />
                  </el-form-item>
                  <el-form-item label="状态">
                    <el-select v-model="acceptanceEditForm.status" style="width: 100%">
                      <el-option
                        v-for="opt in acceptanceStatusOptions"
                        :key="opt.value"
                        :label="opt.label"
                        :value="opt.value"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="备注">
                    <el-input
                      v-model="acceptanceEditForm.notes"
                      type="textarea"
                      :autosize="{ minRows: 1, maxRows: 3 }"
                      placeholder="备注说明（可选）"
                    />
                  </el-form-item>
                  <el-form-item label="人工验收">
                    <el-switch
                      v-model="acceptanceEditForm.requireManualReview"
                      active-text="需人工验收"
                      inactive-text="可 AI 代验"
                    />
                    <div class="form-item-hint">标记为「需人工验收」的标准，AI 不可代验，必须由用户人工验收（适用于 UI/UX、界面、交互、视觉、布局等 AI 无法客观判断的标准）</div>
                  </el-form-item>
                </el-form>
                <div class="acceptance-edit-actions">
                  <el-button size="small" @click="handleCancelEditAcceptance">取消</el-button>
                  <el-button type="primary" size="small" @click="handleSaveAcceptance">
                    添加
                  </el-button>
                </div>
              </div>

              <!-- 空状态 -->
              <el-empty
                v-if="acceptanceList.length === 0 && acceptanceEditingId !== 'new'"
                description="暂无验收标准"
                :image-size="48"
              />

              <!-- 添加按钮 -->
              <el-button
                v-if="acceptanceEditingId !== 'new'"
                :icon="Plus"
                type="primary"
                text
                @click="handleAddAcceptance"
              >
                添加验收标准
              </el-button>
            </div>
          </div>
        </el-tab-pane>

        <el-tab-pane label="问题清单" name="issues">
          <div class="tab-content tab-content-issues">
            <IssuePanel
              v-if="task && activeTab === 'issues'"
              :task-id="task.id"
              @refresh="handleRefresh"
            />
          </div>
        </el-tab-pane>

        <el-tab-pane label="操作日志" name="operation-logs">
          <div class="tab-content tab-content-op-log">
            <TaskOperationLogPanel
              v-if="task && activeTab === 'operation-logs'"
              :task-id="task.id"
              @refresh="handleRefresh"
            />
          </div>
        </el-tab-pane>
      </el-tabs>

      <!-- 底部操作区 -->
      <div class="panel-footer">
        <div class="footer-left">
          <el-button
            :icon="MagicStick"
            :loading="decomposing"
            @click="handleAIDecompose"
          >
            AI 拆解
          </el-button>
          <el-button
            :icon="Promotion"
            :loading="recommending"
            @click="handleAIRecommend"
          >
            AI 推荐
          </el-button>
        </div>
        <div class="footer-right">
          <el-button
            v-if="hasChanges"
            type="primary"
            :icon="Check"
            :loading="saving"
            @click="handleSave"
          >
            保存修改
          </el-button>
          <el-button type="danger" @click="handleDelete">删除任务</el-button>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped>
.task-detail-panel {
  width: 100%;
  min-width: 0;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background-color: var(--card-bg);
  border-radius: 8px;
  border: 1px solid var(--border-color);
  overflow: hidden;
  transition: background-color 0.3s;
}

.panel-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
  min-height: 60px;
}

.title-area {
  flex: 1;
  min-width: 0;
  cursor: pointer;
}

.task-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
  word-break: break-word;
  line-height: 1.4;
}

.edit-hint {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
  display: block;
}

.title-edit-area {
  flex: 1;
  min-width: 0;
}

.header-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  margin-left: 8px;
}

.brainstorm-btn {
  color: var(--text-secondary);
}

.brainstorm-btn:hover {
  color: var(--primary-color);
}

.close-btn {
  flex-shrink: 0;
  margin-left: 4px;
  color: var(--text-secondary);
}

.detail-tabs {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* 使用 > 直接子元素选择器，避免影响嵌套子组件 IssuePanel 内部的二级 tabs */
.detail-tabs > :deep(.el-tabs__header) {
  padding: 0 20px;
  margin-bottom: 0;
}

.detail-tabs > :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0;
}

/* 激活的 tab-pane 成为 flex 容器，撑满 content 区域 */
/* 用 > 限定只作用于一级 tabs 的直接子 tab-pane，不影响 IssuePanel 二级 tabs */
.detail-tabs > :deep(.el-tabs__content > .el-tab-pane) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.tab-content {
  padding: 16px 20px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* 问题清单 Tab：减小上 padding，让二级选项卡更贴近一级选项卡 */
.tab-content-issues {
  padding-top: 8px;
}

/* 操作日志 Tab：减小上 padding，时间轴铺满 */
.tab-content-op-log {
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ===== 基础信息 Tab：描述框铺满剩余空间，禁止滚动条 ===== */
/* 注意：tab-content-basic 必须覆盖 tab-content 的 overflow-y:auto */
.tab-content-basic {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}

.basic-form {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* 描述 form-item 占据剩余空间，移除默认 margin 避免破坏 flex 链路 */
.desc-form-item {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
}

.desc-form-item :deep(.el-form-item__label) {
  padding-bottom: 6px;
  flex-shrink: 0;
}

.desc-form-item :deep(.el-form-item__content) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  flex-wrap: nowrap;
  line-height: normal;
  align-items: stretch;
}

/* desc-input 本身就是 el-textarea（Element Plus textarea 模式下根元素 class 包含 el-textarea） */
.desc-input {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  width: 100%;
}

.desc-input :deep(.el-textarea__inner) {
  height: 100% !important;
  min-height: 80px !important;
  resize: none !important;
}

.form-row {
  display: flex;
  gap: 12px;
}

.form-item-half {
  flex: 1;
  min-width: 0;
}

.form-item-half :deep(.el-select) {
  width: 100%;
}

/* ===== 进度条只读展示样式 ===== */
.progress-wrapper {
  width: 100%;
}

.progress-hint {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.4;
}

.dep-section {
  margin-bottom: 8px;
}

.dep-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.dep-empty {
  font-size: 13px;
  color: var(--text-secondary);
  margin: 0 0 8px;
}

.dep-add-row {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

/* ===== 执行流程 Tab 样式 ===== */
.exec-empty {
  padding: 24px 0;
}

.exec-info {
  background-color: var(--bg-secondary, rgba(0, 0, 0, 0.04));
  border-radius: 6px;
  padding: 10px 12px;
  margin-bottom: 12px;
}

.exec-info-text {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.exec-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 16px;
}

.exec-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  transition: all 0.2s;
}

.exec-item:hover {
  border-color: var(--primary-color, #409eff);
}

.exec-item-blocked {
  border-color: var(--el-color-danger, #f56c6c);
  background-color: rgba(245, 108, 108, 0.04);
}

.exec-item-index {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background-color: var(--primary-color, #409eff);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}

.exec-item-content {
  flex: 1;
  min-width: 0;
}

.exec-item-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  margin-bottom: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.exec-item-meta {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.exec-item-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 2px;
}

.exec-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

/* ===== 验收标准 Tab 样式 ===== */
.acceptance-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 12px;
  background-color: var(--bg-secondary, rgba(0, 0, 0, 0.04));
  border-radius: 6px;
  margin-bottom: 12px;
}

.acceptance-stats .stats-item {
  font-size: 12px;
  color: var(--text-secondary);
}

.acceptance-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 60px;
}

.acceptance-card {
  padding: 10px 12px;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  transition: all 0.2s;
}

.acceptance-card:hover {
  border-color: var(--primary-color, #409eff);
}

.acceptance-card-editing {
  border-color: var(--primary-color, #409eff);
  background-color: rgba(64, 158, 255, 0.04);
}

.acceptance-card-view {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.acceptance-card-header {
  display: flex;
  align-items: center;
  gap: 8px;
}

.acceptance-status-tag {
  cursor: pointer;
  flex-shrink: 0;
  user-select: none;
}

.acceptance-manual-tag {
  flex-shrink: 0;
  user-select: none;
}

.form-item-hint {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  margin-top: 4px;
}

.acceptance-index {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background-color: var(--bg-secondary, rgba(0, 0, 0, 0.08));
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}

.acceptance-card-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 2px;
}

.acceptance-content {
  font-size: 13px;
  color: var(--text-primary);
  line-height: 1.6;
  word-break: break-word;
  padding-left: 30px;
}

.acceptance-notes {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  word-break: break-word;
  padding-left: 30px;
  margin-top: 2px;
}

.acceptance-card-edit {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.acceptance-edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.panel-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 20px;
  border-top: 1px solid var(--border-color);
  background-color: var(--card-bg);
  transition: background-color 0.3s;
}

.footer-left {
  display: flex;
  gap: 8px;
}

.footer-right {
  display: flex;
  gap: 8px;
}

/* 滑入动画 */
.slide-right-enter-active,
.slide-right-leave-active {
  transition: transform 0.3s ease, opacity 0.3s ease;
}

.slide-right-enter-from,
.slide-right-leave-to {
  transform: translateX(100%);
  opacity: 0;
}

@media (max-width: 900px) {
  .task-detail-panel {
    width: 100%;
    min-width: 0;
    margin-top: 12px;
    min-height: 400px;
  }
}
</style>
