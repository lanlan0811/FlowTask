<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Refresh, Clock, Document, Setting, Search, Close, Aim, Check, Loading as LoadingIcon } from '@element-plus/icons-vue'
import { useBrainstormStore } from '@/stores/brainstorm'
import { type BrainstormMode, type Brainstorm, type BrainstormSource, type BrainstormNode, brainstormApi } from '@/api/brainstorm'

defineProps<{
  /** 是否显示（由父组件通过 v-show 控制，保留 modelValue 以兼容 v-model 调用） */
  modelValue?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void
  (e: 'load-brainstorm', id: string): void
  (e: 'create-brainstorm'): void
  (e: 'close'): void
}>()

const store = useBrainstormStore()

// 关闭侧栏：通知父级隐藏（父级用 v-show 控制实际显隐）
function handleClose() {
  emit('close')
  emit('update:modelValue', false)
}

// 当前激活的标签页
const activeTab = ref<'properties' | 'history' | 'settings'>('properties')

// 模式选项
const modeOptions: Array<{ value: BrainstormMode; label: string; desc: string }> = [
  { value: 'expand_refine', label: '拓展细化', desc: '向下拆解为子节点递进' },
  { value: 'multi_compare', label: '多方案对比', desc: '平级生成并列分支' },
  { value: 'risk_complete', label: '风险补全', desc: '补充遗漏点和风险' }
]

// 当前选中节点
const selectedNode = computed(() => store.selectedNode)

// 根节点（用于空状态跳转）
const rootNode = computed(() => store.rootNode)

// ===== AI 拓展流式展示状态 =====
// 是否对当前选中节点进行 AI 拓展（进行中或已完成）
// 仅当 selectedNode.id === aiExpandParentId 时，节点属性面板切换为 AI 输出视图
const isAIExpandingCurrent = computed(
  () =>
    !!selectedNode.value &&
    store.aiExpandParentId === selectedNode.value.id
)
// AI 拓展进行中（流式接收 reasoning/content）
const aiExpanding = computed(() => isAIExpandingCurrent.value && store.generating)
// AI 拓展完成（显示「重新生成」按钮与候选列表）
const aiExpandDone = computed(() => isAIExpandingCurrent.value && store.aiExpandDone)
// 当前父节点下的候选子节点列表（显示所有候选态子节点，包括历次重新生成留下的旧批次候选）
// 这样单个重新生成后，旧批次候选仍可在列表中管理，不会成为孤儿
const aiExpandCandidates = computed(() => {
  if (!selectedNode.value) return []
  const parentId = selectedNode.value.id
  return store.nodes.filter(
    (n): n is BrainstormNode => n.parentId === parentId && n.status === 'candidate'
  )
})
// 思考过程折叠状态（默认展开）
const reasoningCollapsed = ref(false)
// AI 输出区域滚动容器引用（用于流式输出时自动滚动到底部）
const aiOutputRef = ref<HTMLDivElement | null>(null)

// 监听 AI 拓展状态变化：触发时自动切换到「节点属性」tab
watch(
  () => store.aiExpandParentId,
  (parentId) => {
    if (parentId) {
      activeTab.value = 'properties'
      reasoningCollapsed.value = false
    }
  }
)

// 监听 AI 输出内容变化：自动滚动到底部，确保流式输出可见
// 滚动容器为外层 .tab-panel（具有 overflow-y: auto），ai-expand-panel 本身不可滚动
watch(
  () => [store.aiExpandReasoning, store.aiExpandContent],
  () => {
    if (!isAIExpandingCurrent.value) return
    nextTick(() => {
      const el = aiOutputRef.value
      if (!el) return
      const scrollContainer = el.closest('.tab-panel') as HTMLElement | null
      if (scrollContainer) scrollContainer.scrollTop = scrollContainer.scrollHeight
    })
  }
)

// 关闭 AI 输出展示（恢复原节点属性面板）
function handleCloseAIExpand() {
  store.clearAIExpandState()
}

// 整批重新生成
async function handleRegenerateBatch() {
  if (!selectedNode.value || !store.aiExpandBatchId) return
  if (store.generating) {
    ElMessage.warning('AI 正在生成中，请稍候')
    return
  }
  try {
    await store.regenerateBatch(selectedNode.value.id, store.aiExpandBatchId)
    ElMessage.success('已重新生成候选节点')
  } catch (e: unknown) {
    ElMessage.error('重新生成失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

// 单个候选重新生成
async function handleRegenerateSingle(candidateId: string) {
  if (!selectedNode.value) return
  if (store.generating) {
    ElMessage.warning('AI 正在生成中，请稍候')
    return
  }
  try {
    await store.regenerateSingle(selectedNode.value.id, candidateId)
    ElMessage.success('已重新生成')
  } catch (e: unknown) {
    ElMessage.error('重新生成失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

// 快速确认候选（转为已保留态）
function handleQuickKeep(candidateId: string) {
  store.keepCandidate(candidateId)
  ElMessage.success('已保留')
}

// 直接删除候选（不进废弃态）
function handleQuickDelete(candidateId: string) {
  store.removeNode(candidateId)
  ElMessage.success('已删除')
}

// 跳转到根节点：折叠所有深层节点（只保留根+直接子节点）+ 展开根节点 + 聚焦到根节点子树
function handleJumpToRoot() {
  const root = rootNode.value
  if (!root) {
    ElMessage.warning('当前画布无根节点')
    return
  }
  // 折叠所有深度 >= 1 的节点，只显示根节点和直接子节点
  store.applyDefaultCollapseDepth(1, true)
  // 展开根节点并聚焦到根节点子树（会触发画布重新布局）
  store.selectChildAndFocus(root.id)
}

// 编辑状态
const editingContent = ref(false)
const editContentValue = ref('')
const editingTag = ref(false)
const editTagValue = ref('')

// 历史方案列表
const historyList = computed(() => store.historyList)

// 筛选状态
const filterKeyword = ref('')
const filterTag = ref('')
const filterSource = ref<BrainstormSource | ''>('')
const allTags = ref<string[]>([])

// 来源选项
const sourceOptions: Array<{ value: BrainstormSource; label: string }> = [
  { value: 'project', label: '项目' },
  { value: 'task', label: '任务' },
  { value: 'conversation', label: '对话' },
  { value: 'navigation', label: '导航' }
]

// 加载历史（带筛选）
async function loadHistory() {
  await store.loadHistory({
    keyword: filterKeyword.value.trim() || undefined,
    tag: filterTag.value || undefined,
    source: filterSource.value || undefined
  })
}

// 加载所有标签
async function loadAllTags() {
  try {
    allTags.value = await brainstormApi.fetchAllTags()
  } catch {
    allTags.value = []
  }
}

// 筛选条件变化时重新加载
watch([filterKeyword, filterTag, filterSource], () => {
  loadHistory()
})

// 切换标签页
function switchTab(tab: 'properties' | 'history' | 'settings') {
  activeTab.value = tab
  if (tab === 'history') {
    if (historyList.value.length === 0) {
      loadHistory()
    }
    loadAllTags()
  }
}

// 节点属性编辑
function startEditContent() {
  if (!selectedNode.value) return
  editingContent.value = true
  editContentValue.value = selectedNode.value.content
}

function saveEditContent() {
  if (editContentValue.value.trim() && selectedNode.value) {
    store.updateNodeContent(selectedNode.value.id, editContentValue.value.trim())
  }
  editingContent.value = false
}

function cancelEditContent() {
  editingContent.value = false
}

function startEditTag() {
  if (!selectedNode.value) return
  editingTag.value = true
  editTagValue.value = selectedNode.value.tag || ''
}

function saveEditTag() {
  if (selectedNode.value) {
    store.updateNodeTag(
      selectedNode.value.id,
      editTagValue.value.trim() || undefined
    )
  }
  editingTag.value = false
}

function cancelEditTag() {
  editingTag.value = false
}

// 模式切换
function handleModeChange(mode: BrainstormMode) {
  store.setMode(mode)
  ElMessage.success(`已切换为${modeOptions.find((m) => m.value === mode)?.label}模式`)
}

// 加载历史方案
async function handleLoadHistory(item: Brainstorm) {
  try {
    await ElMessageBox.confirm(
      `加载方案「${item.title}」将替换当前画布内容，是否继续？`,
      '加载确认',
      { confirmButtonText: '加载', cancelButtonText: '取消', type: 'warning' }
    )
    emit('load-brainstorm', item.id)
  } catch {
    // 用户取消
  }
}

// 拖拽历史方案到画布（过程中拖拽插入）
function handleDragStart(e: DragEvent, item: Brainstorm) {
  if (!e.dataTransfer) return
  e.dataTransfer.setData('application/brainstorm-id', item.id)
  e.dataTransfer.effectAllowed = 'copy'
  // 提示用户拖拽行为
  ElMessage.info(`拖拽「${item.title}」到画布以插入节点`)
}

// 插入到当前画布（点击按钮触发，等同于拖拽到根节点）
async function handleInsertToCanvas(item: Brainstorm) {
  if (!store.currentId) {
    ElMessage.warning('请先创建或加载一个风暴后再插入')
    return
  }
  try {
    const newIds = await store.insertFromBrainstorm(item.id)
    if (newIds.length > 0) {
      ElMessage.success('已插入历史方案节点')
    }
  } catch (e: unknown) {
    ElMessage.error('插入失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

// 删除历史方案
async function handleDeleteHistory(item: Brainstorm) {
  try {
    await ElMessageBox.confirm(
      `确定删除方案「${item.title}」吗？此操作不可恢复。`,
      '删除确认',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
    )
    await store.deleteBrainstorm(item.id)
    ElMessage.success('已删除')
  } catch {
    // 用户取消
  }
}

// 衍生新版本
async function handleFork(item: Brainstorm) {
  try {
    const { value: newTitle } = await ElMessageBox.prompt(
      '请输入新方案标题',
      '衍生新版本',
      {
        confirmButtonText: '创建',
        cancelButtonText: '取消',
        inputValue: `${item.title} (副本)`,
        inputValidator: (v: string) => v.trim().length > 0 || '标题不能为空'
      }
    )
    // 先加载原方案，再 fork
    await store.loadBrainstorm(item.id)
    const newId = await store.forkCurrent(newTitle)
    if (newId) {
      ElMessage.success('已创建新版本')
      emit('load-brainstorm', newId)
    }
  } catch {
    // 用户取消
  }
}

// 格式化时间
function formatTime(isoStr: string): string {
  try {
    const d = new Date(isoStr)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    const oneDay = 24 * 60 * 60 * 1000
    if (diff < oneDay && now.getDate() === d.getDate()) {
      return `今天 ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
    }
    if (diff < 2 * oneDay) return '昨天'
    if (diff < 7 * oneDay) return `${Math.floor(diff / oneDay)}天前`
    return `${d.getMonth() + 1}/${d.getDate()}`
  } catch {
    return ''
  }
}

// 获取模式标签
function getModeLabel(mode: BrainstormMode): string {
  return modeOptions.find((m) => m.value === mode)?.label || mode
}

// 获取来源标签
function getSourceLabel(source: string | null): string {
  const labels: Record<string, string> = {
    project: '项目',
    task: '任务',
    conversation: '对话',
    navigation: '导航'
  }
  return source ? labels[source] || source : '自由'
}

// 监听选中节点变化
watch(
  () => store.selectedNodeId,
  (id) => {
    if (id) {
      activeTab.value = 'properties'
    }
    editingContent.value = false
    editingTag.value = false
  }
)
</script>

<template>
  <aside class="brainstorm-sidebar">
    <!-- 侧栏头部 -->
    <div class="sidebar-header">
      <span class="sidebar-title">风暴面板</span>
      <el-button
        text
        size="small"
        :icon="Close"
        class="sidebar-close-btn"
        title="隐藏侧栏"
        @click="handleClose"
      />
    </div>

    <div class="sidebar-content">
      <!-- 标签页切换 -->
      <div class="tab-header">
        <button
          :class="['tab-btn', { active: activeTab === 'properties' }]"
          @click="switchTab('properties')"
        >
          <el-icon><Setting /></el-icon>
          节点属性
        </button>
        <button
          :class="['tab-btn', { active: activeTab === 'history' }]"
          @click="switchTab('history')"
        >
          <el-icon><Clock /></el-icon>
          历史方案
        </button>
        <button
          :class="['tab-btn', { active: activeTab === 'settings' }]"
          @click="switchTab('settings')"
        >
          <el-icon><Document /></el-icon>
          风暴设置
        </button>
      </div>

      <!-- 节点属性面板 -->
      <div v-if="activeTab === 'properties'" class="tab-panel">
        <div v-if="!selectedNode" class="empty-tip">
          <div class="empty-icon">👆</div>
          <div class="empty-text">点击画布上的节点查看属性</div>
          <el-button
            v-if="rootNode"
            type="primary"
            size="small"
            :icon="Aim"
            class="jump-root-btn"
            @click="handleJumpToRoot"
          >
            跳转到根节点
          </el-button>
        </div>

        <!-- ===== AI 拓展流式展示视图（清空原属性，显示 reasoning + content + 候选列表）===== -->
        <div v-else-if="isAIExpandingCurrent" ref="aiOutputRef" class="ai-expand-panel">
          <!-- 头部：标题 + 关闭按钮 -->
          <div class="ai-expand-header">
            <div class="ai-expand-title">
              <el-icon v-if="aiExpanding" class="is-loading"><LoadingIcon /></el-icon>
              <span>{{ aiExpanding ? 'AI 拓展中...' : 'AI 拓展结果' }}</span>
            </div>
            <el-button
              v-if="!aiExpanding"
              text
              size="small"
              :icon="Close"
              class="ai-expand-close"
              title="关闭 AI 输出展示"
              @click="handleCloseAIExpand"
            />
          </div>

          <!-- 思考过程（可折叠） -->
          <div v-if="store.aiExpandReasoning" class="ai-reasoning-section">
            <div class="reasoning-header" @click="reasoningCollapsed = !reasoningCollapsed">
              <span class="reasoning-label">思考过程</span>
              <el-icon class="reasoning-arrow" :class="{ collapsed: reasoningCollapsed }">
                <svg viewBox="0 0 24 24" width="14" height="14">
                  <path d="M7 10l5 5 5-5z" fill="currentColor"/>
                </svg>
              </el-icon>
            </div>
            <div v-show="!reasoningCollapsed" class="ai-reasoning-content">
              {{ store.aiExpandReasoning }}
            </div>
          </div>

          <!-- AI 完成后：重新生成按钮 + 候选子节点列表 -->
          <template v-if="aiExpandDone">
            <div class="ai-candidates-section">
              <div class="candidates-header">
                <span class="candidates-label">
                  可选子节点 ({{ aiExpandCandidates.length }})
                </span>
                <el-button
                  type="primary"
                  size="small"
                  :icon="Refresh"
                  :loading="store.generating"
                  :disabled="store.generating"
                  @click="handleRegenerateBatch"
                >
                  重新生成
                </el-button>
              </div>
              <div v-if="aiExpandCandidates.length === 0" class="prop-placeholder">
                当前批次无候选节点（可能已被全部确认或删除）
              </div>
              <div v-else class="ai-candidate-list">
                <div
                  v-for="candidate in aiExpandCandidates"
                  :key="candidate.id"
                  class="ai-candidate-item"
                >
                  <div class="candidate-content">{{ candidate.content }}</div>
                  <div v-if="candidate.tag" class="candidate-tag">{{ candidate.tag }}</div>
                  <div class="candidate-actions">
                    <el-button
                      text
                      size="small"
                      type="success"
                      :icon="Check"
                      title="快速确认（转为已保留态）"
                      @click="handleQuickKeep(candidate.id)"
                    />
                    <el-button
                      text
                      size="small"
                      type="primary"
                      :icon="Refresh"
                      title="单个重新生成"
                      @click="handleRegenerateSingle(candidate.id)"
                    />
                    <el-button
                      text
                      size="small"
                      type="danger"
                      :icon="Delete"
                      title="删除该候选"
                      @click="handleQuickDelete(candidate.id)"
                    />
                  </div>
                </div>
              </div>
            </div>
          </template>
        </div>

        <!-- ===== 默认节点属性视图 ===== -->
        <div v-else class="node-properties">
          <!-- 节点状态 -->
          <div class="prop-section">
            <div class="prop-label">节点状态</div>
            <div class="prop-value">
              <span :class="['status-tag', `status-${selectedNode.status}`]">
                {{ { candidate: '候选', active: '已保留', discarded: '已废弃', manual: '手动' }[selectedNode.status] }}
              </span>
              <span v-if="selectedNode.isRoot" class="root-tag">根节点</span>
            </div>
          </div>

          <!-- 节点内容 -->
          <div class="prop-section">
            <div class="prop-label-row">
              <span class="prop-label">内容</span>
              <el-button
                v-if="!editingContent"
                text
                size="small"
                @click="startEditContent"
              >
                编辑
              </el-button>
            </div>
            <div v-if="!editingContent" class="prop-content">
              {{ selectedNode.content }}
            </div>
            <div v-else class="edit-area">
              <el-input
                v-model="editContentValue"
                type="textarea"
                :rows="3"
                size="small"
              />
              <div class="edit-actions">
                <el-button size="small" @click="cancelEditContent">取消</el-button>
                <el-button type="primary" size="small" @click="saveEditContent">保存</el-button>
              </div>
            </div>
          </div>

          <!-- 节点标签 -->
          <div class="prop-section">
            <div class="prop-label-row">
              <span class="prop-label">标签</span>
              <el-button
                v-if="!editingTag"
                text
                size="small"
                @click="startEditTag"
              >
                {{ selectedNode.tag ? '编辑' : '添加' }}
              </el-button>
            </div>
            <div v-if="!editingTag" class="prop-content">
              <span v-if="selectedNode.tag" class="node-tag-display">{{ selectedNode.tag }}</span>
              <span v-else class="prop-placeholder">无标签</span>
            </div>
            <div v-else class="edit-area">
              <el-input
                v-model="editTagValue"
                size="small"
                placeholder="输入标签..."
              />
              <div class="edit-actions">
                <el-button size="small" @click="cancelEditTag">取消</el-button>
                <el-button type="primary" size="small" @click="saveEditTag">保存</el-button>
              </div>
            </div>
          </div>

          <!-- 颜色标记 -->
          <div class="prop-section">
            <div class="prop-label">颜色标记</div>
            <div class="color-marks">
              <button
                v-for="color in ['#409eff', '#67c23a', '#e6a23c', '#f56c6c', '#909399']"
                :key="color"
                :class="['color-mark', { active: selectedNode.color === color }]"
                :style="{ backgroundColor: color }"
                @click="store.updateNodeColor(selectedNode.id, selectedNode.color === color ? undefined : color)"
              />
            </div>
          </div>

          <!-- 子节点列表（候选态子节点额外显示确认/删除操作按钮） -->
          <div class="prop-section">
            <div class="prop-label">子节点 ({{ selectedNode.childrenIds?.length || 0 }})</div>
            <div v-if="selectedNode.childrenIds && selectedNode.childrenIds.length > 0" class="children-list">
              <div
                v-for="childId in selectedNode.childrenIds"
                :key="childId"
                :class="['child-item', { 'is-candidate': store.nodeMap.get(childId)?.status === 'candidate' }]"
              >
                <div class="child-main" @click="store.selectChildAndFocus(childId)">
                  <span :class="['child-status', `status-${store.nodeMap.get(childId)?.status}`]"></span>
                  <span class="child-content">{{ store.nodeMap.get(childId)?.content || '(已删除)' }}</span>
                </div>
                <!-- 候选态子节点：快速确认 + 删除 -->
                <div v-if="store.nodeMap.get(childId)?.status === 'candidate'" class="child-actions">
                  <el-button
                    text
                    size="small"
                    type="success"
                    :icon="Check"
                    title="快速确认（转为已保留态）"
                    @click.stop="handleQuickKeep(childId)"
                  />
                  <el-button
                    text
                    size="small"
                    type="danger"
                    :icon="Delete"
                    title="删除该候选"
                    @click.stop="handleQuickDelete(childId)"
                  />
                </div>
              </div>
            </div>
            <div v-else class="prop-placeholder">暂无子节点</div>
          </div>
        </div>
      </div>

      <!-- 历史方案面板 -->
      <div v-if="activeTab === 'history'" class="tab-panel">
        <div class="panel-header">
          <span class="panel-title">历史方案 ({{ historyList.length }})</span>
          <el-button text size="small" :icon="Refresh" @click="loadHistory" :loading="store.historyLoading">
            刷新
          </el-button>
        </div>

        <!-- 筛选区 -->
        <div class="filter-section">
          <el-input
            v-model="filterKeyword"
            size="small"
            placeholder="搜索标题/描述"
            clearable
            :prefix-icon="Search"
          />
          <div class="filter-row">
            <el-select
              v-model="filterTag"
              size="small"
              placeholder="按标签筛选"
              clearable
              filterable
              class="filter-select"
            >
              <el-option
                v-for="tag in allTags"
                :key="tag"
                :label="tag"
                :value="tag"
              />
            </el-select>
            <el-select
              v-model="filterSource"
              size="small"
              placeholder="按来源筛选"
              clearable
              class="filter-select"
            >
              <el-option
                v-for="opt in sourceOptions"
                :key="opt.value"
                :label="opt.label"
                :value="opt.value"
              />
            </el-select>
          </div>
        </div>

        <div v-if="historyList.length === 0 && !store.historyLoading" class="empty-tip">
          <div class="empty-icon">📋</div>
          <div class="empty-text">暂无历史方案</div>
        </div>

        <div class="history-list">
          <div
            v-for="item in historyList"
            :key="item.id"
            :class="['history-item', { active: item.id === store.currentId }]"
            draggable="true"
            @dragstart="handleDragStart($event, item)"
          >
            <div class="history-header">
              <span class="history-title" :title="item.title">{{ item.title }}</span>
              <span class="history-version">v{{ item.version }}</span>
            </div>
            <div class="history-meta">
              <span :class="['mode-tag', `mode-${item.mode}`]">{{ getModeLabel(item.mode) }}</span>
              <span class="source-tag">{{ getSourceLabel(item.source) }}</span>
              <span class="history-time">{{ formatTime(item.updatedAt) }}</span>
            </div>
            <div class="history-actions">
              <el-button text size="small" type="primary" @click="handleLoadHistory(item)">
                加载
              </el-button>
              <el-button text size="small" type="success" @click="handleInsertToCanvas(item)">
                插入
              </el-button>
              <el-button text size="small" @click="handleFork(item)">
                衍生
              </el-button>
              <el-button text size="small" type="danger" :icon="Delete" @click="handleDeleteHistory(item)" />
            </div>
            <div class="drag-hint">可拖拽到画布</div>
          </div>
        </div>
      </div>

      <!-- 风暴设置面板 -->
      <div v-if="activeTab === 'settings'" class="tab-panel">
        <!-- 风暴模式 -->
        <div class="prop-section">
          <div class="prop-label">风暴模式</div>
          <div class="mode-list">
            <div
              v-for="opt in modeOptions"
              :key="opt.value"
              :class="['mode-item', { active: store.mode === opt.value }]"
              @click="handleModeChange(opt.value)"
            >
              <div class="mode-item-header">
                <span class="mode-item-label">{{ opt.label }}</span>
                <span v-if="store.mode === opt.value" class="mode-check">✓</span>
              </div>
              <div class="mode-item-desc">{{ opt.desc }}</div>
            </div>
          </div>
        </div>

        <!-- 风暴信息 -->
        <div class="prop-section">
          <div class="prop-label">风暴信息</div>
          <div class="info-list">
            <div class="info-item">
              <span class="info-label">标题</span>
              <span class="info-value">{{ store.title || '未命名' }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">来源</span>
              <span class="info-value">{{ getSourceLabel(store.source) }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">版本</span>
              <span class="info-value">v{{ store.version }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">节点数</span>
              <span class="info-value">{{ store.nodes.length }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">已保留</span>
              <span class="info-value">{{ store.activeNodes.length }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">候选</span>
              <span class="info-value">{{ store.candidateNodes.length }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">已废弃</span>
              <span class="info-value">{{ store.discardedNodes.length }}</span>
            </div>
          </div>
        </div>

        <!-- 标签管理 -->
        <div class="prop-section">
          <div class="prop-label">标签</div>
          <div class="tags-display">
            <span v-for="tag in store.tags" :key="tag" class="tag-item">
              {{ tag }}
              <el-icon class="tag-remove" @click="store.tags = store.tags.filter(t => t !== tag); store.dirty = true">
                <Delete />
              </el-icon>
            </span>
            <span v-if="store.tags.length === 0" class="prop-placeholder">无标签</span>
          </div>
        </div>

        <!-- 最终方案状态 -->
        <div class="prop-section">
          <div class="prop-label">最终方案</div>
          <div v-if="store.hasFinalScheme" class="scheme-status done">
            ✅ 已生成方案
          </div>
          <div v-else class="scheme-status pending">
            ⏳ 尚未生成方案
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.brainstorm-sidebar {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  background-color: var(--card-bg);
  border-left: 1px solid var(--border-color);
  overflow: hidden;
}

/* 侧栏头部 */
.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
  background-color: var(--card-bg);
}

.sidebar-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.sidebar-close-btn {
  color: var(--text-secondary);
}

.sidebar-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

/* 标签页头部 */
.tab-header {
  display: flex;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}

.tab-btn {
  flex: 1;
  padding: 10px 8px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  transition: all 0.2s;
  border-bottom: 2px solid transparent;
}

.tab-btn:hover {
  color: var(--primary-color);
  background-color: var(--hover-bg);
}

.tab-btn.active {
  color: var(--primary-color);
  border-bottom-color: var(--primary-color);
}

.tab-btn .el-icon {
  font-size: 16px;
}

/* 标签页面板 */
.tab-panel {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  min-height: 0;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.panel-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

/* 筛选区 */
.filter-section {
  margin-bottom: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.filter-row {
  display: flex;
  gap: 8px;
}

.filter-select {
  flex: 1;
}

/* 空状态 */
.empty-tip {
  text-align: center;
  padding: 40px 16px;
  color: var(--text-secondary);
}

.empty-icon {
  font-size: 36px;
  margin-bottom: 8px;
  opacity: 0.5;
}

.empty-text {
  font-size: 13px;
}

/* 跳转到根节点按钮 */
.jump-root-btn {
  margin-top: 16px;
}

/* 属性面板 */
.prop-section {
  margin-bottom: 16px;
  padding-bottom: 16px;
  border-bottom: 1px dashed var(--border-color);
}

.prop-section:last-child {
  border-bottom: none;
  margin-bottom: 0;
}

.prop-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.prop-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.prop-label-row .prop-label {
  margin-bottom: 0;
}

.prop-value {
  display: flex;
  align-items: center;
  gap: 6px;
}

.status-tag {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 600;
}

.status-candidate {
  background-color: rgba(64, 158, 255, 0.15);
  color: var(--primary-color);
}

.status-active {
  background-color: rgba(103, 194, 58, 0.15);
  color: #67c23a;
}

.status-discarded {
  background-color: rgba(144, 147, 153, 0.15);
  color: var(--text-secondary);
}

.status-manual {
  background-color: rgba(230, 162, 60, 0.15);
  color: #e6a23c;
}

.root-tag {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 4px;
  background-color: var(--primary-color);
  color: #fff;
}

.prop-content {
  font-size: 13px;
  color: var(--text-primary);
  line-height: 1.6;
  word-break: break-word;
  padding: 8px 10px;
  background-color: var(--bg-color);
  border-radius: 6px;
}

.prop-placeholder {
  font-size: 12px;
  color: var(--text-secondary);
  font-style: italic;
}

.node-tag-display {
  display: inline-block;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 4px;
  background-color: rgba(230, 162, 60, 0.15);
  color: #e6a23c;
}

.edit-area {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

/* 颜色标记 */
.color-marks {
  display: flex;
  gap: 8px;
}

.color-mark {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  padding: 0;
  transition: transform 0.15s;
}

.color-mark:hover {
  transform: scale(1.15);
}

.color-mark.active {
  border-color: var(--text-primary);
  box-shadow: 0 0 0 2px var(--card-bg), 0 0 0 4px var(--text-primary);
}

/* 子节点列表 */
.children-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.child-item {
  padding: 6px 8px;
  border-radius: 4px;
  border: 1px solid transparent;
  font-size: 12px;
  transition: all 0.15s;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.child-item:hover {
  background-color: var(--hover-bg);
}

.child-item.is-candidate {
  border-color: rgba(64, 158, 255, 0.25);
  background-color: rgba(64, 158, 255, 0.04);
}

.child-item.is-candidate:hover {
  background-color: rgba(64, 158, 255, 0.08);
}

.child-main {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  min-width: 0;
}

.child-actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
  padding-left: 16px;
}

.child-status {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.child-status.status-candidate {
  background-color: var(--primary-color);
}

.child-status.status-active {
  background-color: #67c23a;
}

.child-status.status-discarded {
  background-color: var(--text-secondary);
}

.child-status.status-manual {
  background-color: #e6a23c;
}

.child-content {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

/* 模式列表 */
.mode-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mode-item {
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s;
}

.mode-item:hover {
  border-color: var(--primary-color);
  background-color: var(--hover-bg);
}

.mode-item.active {
  border-color: var(--primary-color);
  background-color: rgba(64, 158, 255, 0.08);
}

.mode-item-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.mode-item-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.mode-check {
  color: var(--primary-color);
  font-weight: 600;
}

.mode-item-desc {
  font-size: 11px;
  color: var(--text-secondary);
}

/* 信息列表 */
.info-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.info-item {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  padding: 4px 0;
}

.info-label {
  color: var(--text-secondary);
}

.info-value {
  color: var(--text-primary);
  font-weight: 500;
}

/* 标签 */
.tags-display {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 4px;
  background-color: rgba(64, 158, 255, 0.1);
  color: var(--primary-color);
}

.tag-remove {
  cursor: pointer;
  font-size: 12px;
  opacity: 0.6;
}

.tag-remove:hover {
  opacity: 1;
}

/* 方案状态 */
.scheme-status {
  font-size: 13px;
  padding: 8px 12px;
  border-radius: 6px;
}

.scheme-status.done {
  background-color: rgba(103, 194, 58, 0.1);
  color: #67c23a;
}

.scheme-status.pending {
  background-color: rgba(230, 162, 60, 0.1);
  color: #e6a23c;
}

/* 历史列表 */
.history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-item {
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  cursor: grab;
  transition: all 0.2s;
  position: relative;
}

.history-item:active {
  cursor: grabbing;
}

.history-item:hover {
  border-color: var(--primary-color);
  background-color: var(--hover-bg);
}

.history-item.active {
  border-color: var(--primary-color);
  background-color: rgba(64, 158, 255, 0.08);
}

/* 拖拽提示 */
.drag-hint {
  margin-top: 6px;
  font-size: 10px;
  color: var(--text-secondary);
  text-align: right;
  opacity: 0.6;
}

.history-item:hover .drag-hint {
  opacity: 1;
  color: var(--primary-color);
}

.history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.history-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}

.history-version {
  font-size: 11px;
  color: var(--text-secondary);
  background-color: var(--hover-bg);
  padding: 1px 6px;
  border-radius: 3px;
  flex-shrink: 0;
  margin-left: 6px;
}

.history-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 11px;
}

.mode-tag {
  padding: 1px 6px;
  border-radius: 3px;
  font-weight: 600;
}

.mode-tag.mode-expand_refine {
  background-color: rgba(64, 158, 255, 0.15);
  color: var(--primary-color);
}

.mode-tag.mode-multi_compare {
  background-color: rgba(230, 162, 60, 0.15);
  color: #e6a23c;
}

.mode-tag.mode-risk_complete {
  background-color: rgba(245, 108, 108, 0.15);
  color: #f56c6c;
}

.source-tag {
  color: var(--text-secondary);
}

.history-time {
  color: var(--text-secondary);
  opacity: 0.7;
  margin-left: auto;
}

.history-actions {
  display: flex;
  gap: 4px;
  justify-content: flex-end;
}

/* ===== AI 拓展流式展示视图 ===== */
.ai-expand-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ai-expand-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  background-color: rgba(64, 158, 255, 0.08);
  border-radius: 6px;
  border-left: 3px solid var(--primary-color);
}

.ai-expand-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--primary-color);
}

.ai-expand-close {
  color: var(--text-secondary);
}

/* 思考过程 */
.ai-reasoning-section {
  border: 1px dashed var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}

.reasoning-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  background-color: var(--bg-color);
  cursor: pointer;
  user-select: none;
  font-size: 12px;
}

.reasoning-header:hover {
  background-color: var(--hover-bg);
}

.reasoning-label {
  font-weight: 600;
  color: var(--text-secondary);
  letter-spacing: 0.5px;
}

.reasoning-arrow {
  color: var(--text-secondary);
  transition: transform 0.2s;
}

.reasoning-arrow.collapsed {
  transform: rotate(-90deg);
}

.ai-reasoning-content {
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 240px;
  overflow-y: auto;
  background-color: var(--bg-color);
}

/* 候选子节点列表 */
.ai-candidates-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border-color);
}

.candidates-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.candidates-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.ai-candidate-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-candidate-item {
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background-color: var(--bg-color);
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: border-color 0.15s;
}

.ai-candidate-item:hover {
  border-color: var(--primary-color);
}

.candidate-content {
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-primary);
  word-break: break-word;
}

.candidate-tag {
  display: inline-block;
  align-self: flex-start;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background-color: rgba(230, 162, 60, 0.15);
  color: #e6a23c;
}

.candidate-actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
  margin-top: 2px;
}
</style>
