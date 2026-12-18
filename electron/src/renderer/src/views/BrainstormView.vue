<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Plus, Close, Sort, Microphone } from '@element-plus/icons-vue'
import { useBrainstormStore } from '@/stores/brainstorm'
import { useTaskStore } from '@/stores/task'
import { fetchTaskTree } from '@/api/task'
import { mapTaskTreeToBrainstormNodes } from '@/utils/brainstormTaskMapper'
import type { BrainstormMode, BrainstormSource } from '@/api/brainstorm'
import BrainstormCanvas from '@/components/brainstorm/BrainstormCanvas.vue'
import BrainstormSidebar from '@/components/brainstorm/BrainstormSidebar.vue'
import BrainstormSchemeDialog from '@/components/brainstorm/BrainstormSchemeDialog.vue'
import BrainstormVoicePanel from '@/components/brainstorm/BrainstormVoicePanel.vue'
import FeatureTipsButton from '@/components/FeatureTipsButton.vue'

const route = useRoute()
const store = useBrainstormStore()
const taskStore = useTaskStore()

// 侧边栏开关（默认显示）
const sidebarVisible = ref(true)

// 头脑风暴操作提示
const brainstormTips = [
  { title: '新建风暴', desc: '点击左上角「新建风暴」创建一个空白画布，开始你的创意梳理。' },
  { title: '节点操作', desc: '在画布上双击空白处创建节点；右键节点可编辑、删除、关联任务。' },
  { title: 'AI 梳理', desc: '点击「AI 梳理」让智能助手帮你整理节点关系、生成方案。' },
  { title: '节点转任务', desc: '节点可一键转换为 FlowTask 任务，让创意直接落地为待办。' },
  { title: '侧边栏', desc: '右侧侧边栏可调整宽度，展示节点详情与方案对比。' }
]

// 侧边栏宽度百分比（持久化到 localStorage）
// 值为 0~1 的小数，表示占 view-body 的百分比
const SIDEBAR_WIDTH_KEY = 'brainstorm:sidebarWidthRatio'
const SIDEBAR_MIN_RATIO = 0.2
const SIDEBAR_MAX_RATIO = 0.5
const SIDEBAR_DEFAULT_RATIO = 0.25

function loadSidebarRatio(): number {
  const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
  if (!Number.isNaN(saved) && saved >= SIDEBAR_MIN_RATIO && saved <= SIDEBAR_MAX_RATIO) {
    return saved
  }
  return SIDEBAR_DEFAULT_RATIO
}

const sidebarRatio = ref(loadSidebarRatio())

function persistSidebarRatio(ratio: number) {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(ratio))
  } catch {
    // 忽略存储错误
  }
}

// view-body 元素引用，用于拖拽时获取实际宽度
const viewBodyRef = ref<HTMLElement | null>(null)

// 拖拽调整侧栏宽度
const resizing = ref(false)

function onResizeMove(e: MouseEvent) {
  if (!resizing.value) return
  const viewBodyWidth = viewBodyRef.value?.clientWidth || window.innerWidth
  // 侧栏贴右，宽度 = 视口右侧 - 鼠标 x 位置 → 换算为占 view-body 的百分比
  const newWidth = window.innerWidth - e.clientX
  const newRatio = newWidth / viewBodyWidth
  if (newRatio >= SIDEBAR_MIN_RATIO && newRatio <= SIDEBAR_MAX_RATIO) {
    sidebarRatio.value = newRatio
  }
}

function onResizeUp() {
  if (!resizing.value) return
  resizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  persistSidebarRatio(sidebarRatio.value)
  window.removeEventListener('mousemove', onResizeMove)
  window.removeEventListener('mouseup', onResizeUp)
}

function startResize(e: MouseEvent) {
  e.preventDefault()
  resizing.value = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('mousemove', onResizeMove)
  window.addEventListener('mouseup', onResizeUp)
}

// 切换侧栏显隐
function toggleSidebar() {
  sidebarVisible.value = !sidebarVisible.value
}

// 基于任务创建风暴的处理中状态（避免重复触发）
const creatingFromTask = ref(false)

// 新建风暴对话框
const createDialogVisible = ref(false)
const createForm = ref({
  title: '',
  description: '',
  mode: 'expand_refine' as BrainstormMode,
  source: 'navigation' as BrainstormSource,
  referenceBrainstormId: '' as string
})

// 梳理结果对话框
const schemeDialogVisible = ref(false)

// AI 语音对话面板（右侧抽屉）
const voicePanelVisible = ref(false)

// 当前来源（从路由 query 读取）
const currentSource = computed<BrainstormSource>(() => {
  const s = route.query.source as BrainstormSource
  return s || 'navigation'
})

const currentTaskId = computed(() => (route.query.taskId as string) || null)
const currentConversationId = computed(() => (route.query.conversationId as string) || null)
// 是否基于任务创建风暴（携带 fromTask=1 时自动加载任务树并创建风暴）
const fromTaskFlag = computed(() => route.query.fromTask === '1')

/**
 * 基于任务（含递归子任务）创建头脑风暴
 * 1. 拉取完整任务树
 * 2. 转换为气泡节点加载到画布
 * 3. 调用 store.createBrainstorm 创建风暴
 */
async function createBrainstormFromTask(taskId: string) {
  if (creatingFromTask.value) return
  creatingFromTask.value = true
  try {
    // 1. 拉取完整任务树（含递归子任务）
    const taskTree = await fetchTaskTree(taskId)
    // 2. 转换为气泡节点
    const initialNodes = mapTaskTreeToBrainstormNodes(taskTree)
    // 3. 创建风暴（标题使用任务标题，描述附带来源说明）
    const title = `${taskTree.title} - 头脑风暴`
    const description = taskTree.description
      ? `基于任务「${taskTree.title}」发起的头脑风暴。\n\n原任务描述：${taskTree.description}`
      : `基于任务「${taskTree.title}」发起的头脑风暴。`
    await store.createBrainstorm({
      title,
      description,
      taskId,
      mode: 'expand_refine',
      source: 'task',
      tags: [],
      initialNodeTree: initialNodes
    })
    ElMessage.success(`已基于任务「${taskTree.title}」创建风暴，画布已加载任务结构（含 ${initialNodes.length} 个节点）`)
  } catch (e: unknown) {
    ElMessage.error('基于任务创建风暴失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    creatingFromTask.value = false
  }
}

// 模式选项
const modeOptions: Array<{ value: BrainstormMode; label: string; desc: string }> = [
  { value: 'expand_refine', label: '拓展细化', desc: '向下拆解为子节点递进' },
  { value: 'multi_compare', label: '多方案对比', desc: '平级生成并列分支' },
  { value: 'risk_complete', label: '风险补全', desc: '补充遗漏点和风险' }
]

// ===== 新建风暴 =====
async function openCreateDialog() {
  createForm.value = {
    title: '',
    description: '',
    mode: 'expand_refine',
    source: currentSource.value,
    referenceBrainstormId: ''
  }
  // 如果来自任务，预填标题
  if (currentTaskId.value) {
    const task = taskStore.tasks.find((t) => t.id === currentTaskId.value)
    if (task) {
      createForm.value.title = `${task.title} - 头脑风暴`
    }
  }
  // 如果来自项目级入口，预填标题和描述
  const queryTitle = route.query.title as string
  const queryDesc = route.query.description as string
  if (queryTitle) {
    createForm.value.title = queryTitle
  }
  if (queryDesc) {
    createForm.value.description = queryDesc
  }
  // 加载历史方案列表供关联引用
  try {
    await store.loadHistory()
  } catch {
    // 加载失败忽略
  }
  createDialogVisible.value = true
}

async function handleCreateBrainstorm() {
  const title = createForm.value.title.trim()
  if (!title) {
    ElMessage.warning('请输入风暴标题')
    return
  }
  try {
    await store.createBrainstorm({
      title,
      description: createForm.value.description.trim() || undefined,
      taskId: currentTaskId.value,
      conversationId: currentConversationId.value,
      mode: createForm.value.mode,
      source: createForm.value.source,
      tags: [],
      referenceBrainstormId: createForm.value.referenceBrainstormId || null
    })
    ElMessage.success('已创建新风暴')
    createDialogVisible.value = false
  } catch (e: unknown) {
    ElMessage.error('创建失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

// ===== 加载历史风暴 =====
async function handleLoadBrainstorm(id: string) {
  try {
    await store.loadBrainstorm(id)
    ElMessage.success('已加载风暴')
  } catch (e: unknown) {
    ElMessage.error('加载失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

// ===== 关闭当前风暴 =====
function handleCloseCurrent() {
  store.reset()
}

// 监听路由 query 变化，自动加载任务关联风暴 或 基于任务创建新风暴
watch(
  () => route.query,
  async (query) => {
    // 如果带有 brainstormId，直接加载
    const brainstormId = query.brainstormId as string
    if (brainstormId && brainstormId !== store.currentId) {
      await store.loadBrainstorm(brainstormId)
      return
    }
    // 如果带有 fromTask=1 且 taskId，自动基于任务创建风暴
    if (query.fromTask === '1' && query.taskId && !store.currentId && !creatingFromTask.value) {
      await createBrainstormFromTask(query.taskId as string)
    }
  },
  { immediate: true }
)

// 监听 AI 拓展状态：触发拓展时自动打开侧栏，确保用户能看到流式输出
watch(
  () => store.aiExpandParentId,
  (parentId) => {
    if (parentId && !sidebarVisible.value) {
      sidebarVisible.value = true
    }
  }
)

onMounted(() => {
  // 确保任务列表已加载（用于任务级入口预填标题）
  if (taskStore.tasks.length === 0) {
    taskStore.loadTasks()
  }
  // 如果来自项目级入口且带有标题，自动打开新建对话框
  const queryTitle = route.query.title as string
  if (queryTitle && !store.currentId && !fromTaskFlag.value) {
    openCreateDialog()
  }
})
</script>

<template>
  <div class="brainstorm-view">
    <!-- 顶部操作栏 -->
    <div class="view-header">
      <div class="header-left">
        <el-button type="primary" :icon="Plus" size="small" @click="openCreateDialog">
          新建风暴
        </el-button>
        <el-button
          type="success"
          :icon="Sort"
          size="small"
          :disabled="!store.currentId"
          @click="schemeDialogVisible = true"
        >
          AI 梳理
        </el-button>
        <el-button
          :icon="Microphone"
          size="small"
          :disabled="!store.currentId"
          @click="voicePanelVisible = true"
        >
          语音对话
        </el-button>
      </div>
      <div class="header-center">
        <span v-if="store.currentId" class="current-title">
          {{ store.title || '未命名风暴' }}
          <span v-if="store.dirty" class="dirty-dot">●</span>
        </span>
        <span v-else class="no-current">未选择风暴</span>
      </div>
      <div class="header-right">
        <FeatureTipsButton :tips="brainstormTips" />
        <el-button v-if="store.currentId" size="small" :icon="Close" @click="handleCloseCurrent">
          关闭
        </el-button>
      </div>
    </div>

    <!-- 主体区域 -->
    <div ref="viewBodyRef" class="view-body" :class="{ 'is-resizing': resizing }">
      <div class="canvas-wrapper">
        <BrainstormCanvas
          :show-toolbar="true"
          :show-sidebar="false"
          :show-sidebar-toggle="true"
          :sidebar-visible="sidebarVisible"
          @toggle-sidebar="toggleSidebar"
        />
      </div>

      <!-- 右侧侧边栏（flex 布局挤压式，不拦截画布事件） -->
      <div
        v-show="sidebarVisible"
        class="sidebar-wrapper"
        :style="{ width: (sidebarRatio * 100) + '%' }"
      >
        <BrainstormSidebar
          v-model="sidebarVisible"
          @load-brainstorm="handleLoadBrainstorm"
          @create-brainstorm="openCreateDialog"
          @close="toggleSidebar"
        />
        <!-- 拖拽调整宽度手柄 -->
        <div
          class="sidebar-resize-handle"
          title="拖拽调整宽度"
          @mousedown="startResize"
        ></div>
      </div>
    </div>

    <!-- 新建风暴对话框 -->
    <el-dialog
      v-model="createDialogVisible"
      title="新建头脑风暴"
      width="480px"
      :close-on-click-modal="false"
    >
      <el-form label-position="top">
        <el-form-item label="风暴标题" required>
          <el-input
            v-model="createForm.title"
            placeholder="请输入风暴标题"
            maxlength="100"
            show-word-limit
          />
        </el-form-item>
        <el-form-item label="描述">
          <el-input
            v-model="createForm.description"
            type="textarea"
            :rows="3"
            placeholder="描述风暴目标或背景（可选）"
          />
        </el-form-item>
        <el-form-item label="风暴模式">
          <el-radio-group v-model="createForm.mode">
            <el-radio-button
              v-for="opt in modeOptions"
              :key="opt.value"
              :value="opt.value"
            >
              {{ opt.label }}
            </el-radio-button>
          </el-radio-group>
          <div class="mode-desc">
            {{ modeOptions.find((m) => m.value === createForm.mode)?.desc }}
          </div>
        </el-form-item>
        <el-form-item label="来源">
          <el-tag>{{ createForm.source }}</el-tag>
          <span v-if="currentTaskId" class="source-hint">关联任务：{{ currentTaskId }}</span>
        </el-form-item>
        <el-form-item label="关联历史方案">
          <el-select
            v-model="createForm.referenceBrainstormId"
            placeholder="不关联（从空白开始）"
            clearable
            filterable
            size="default"
            style="width: 100%"
          >
            <el-option
              v-for="item in store.historyList"
              :key="item.id"
              :label="`${item.title}（v${item.version}）`"
              :value="item.id"
            />
          </el-select>
          <div class="mode-desc">关联后将以该方案的节点树作为初始内容（节点 ID 重新生成）</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="store.loading" @click="handleCreateBrainstorm">
          创建
        </el-button>
      </template>
    </el-dialog>

    <!-- AI 梳理结果对话框 -->
    <BrainstormSchemeDialog v-model="schemeDialogVisible" />

    <!-- AI 语音对话面板（右侧抽屉） -->
    <BrainstormVoicePanel v-model:visible="voicePanelVisible" />
  </div>
</template>

<style scoped>
.brainstorm-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background-color: var(--bg-color);
}

/* 顶部操作栏 */
.view-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  background-color: var(--card-bg);
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
  gap: 12px;
}

.header-left,
.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.header-center {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
}

.current-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.dirty-dot {
  color: #e6a23c;
  font-size: 10px;
}

.no-current {
  font-size: 13px;
  color: var(--text-secondary);
}

/* 主体区域 */
.view-body {
  flex: 1;
  display: flex;
  overflow: hidden;
  min-height: 0;
}

/* 拖拽调整宽度时禁用画布交互，避免误触发 */
.view-body.is-resizing {
  user-select: none;
  cursor: col-resize;
}

.view-body.is-resizing * {
  pointer-events: none !important;
}

.canvas-wrapper {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

/* 右侧侧栏容器：flex 布局挤压式，不再浮层覆盖画布 */
.sidebar-wrapper {
  position: relative;
  flex-shrink: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background-color: var(--card-bg);
  border-left: 1px solid var(--border-color);
}

/* 拖拽手柄 */
.sidebar-resize-handle {
  position: absolute;
  top: 0;
  left: -3px;
  width: 6px;
  height: 100%;
  cursor: col-resize;
  z-index: 10;
  transition: background-color 0.2s;
}

.sidebar-resize-handle:hover {
  background-color: rgba(64, 158, 255, 0.3);
}

.sidebar-resize-handle:active {
  background-color: rgba(64, 158, 255, 0.5);
}

/* 新建对话框 */
.mode-desc {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.source-hint {
  margin-left: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
</style>
