<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRouter } from 'vue-router'
import { useBrainstormStore } from '@/stores/brainstorm'
import { useTaskStore } from '@/stores/task'
import { mapSchemeToTasks, buildCreateTaskParams, type TaskMappingPreview } from '@/utils/brainstormMapper'
import type { BrainstormFinalScheme } from '@/api/brainstorm'
import { fetchTask, type AcceptanceCriterionInput } from '@/api/task'
import { ensureAIConfig } from '@/utils/aiGuard'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void
  (e: 'mapped', taskIds: string[]): void
}>()

const store = useBrainstormStore()
const taskStore = useTaskStore()
const router = useRouter()

const visible = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val)
})

// 当前视图：scheme 梳理结果 / mapping 映射预览
const currentView = ref<'scheme' | 'mapping'>('scheme')

// 可编辑的梳理结果副本
const editableScheme = ref<BrainstormFinalScheme | null>(null)

// 映射预览
const mappingPreview = ref<TaskMappingPreview | null>(null)

// 映射中状态
const mapping = ref(false)

// 是否为「补充到原任务」模式（风暴来源为 task 且关联 taskId 时启用）
const isAppendToTask = computed(
  () => store.source === 'task' && !!store.taskId
)

// 原任务标题（用于提示文案）
const sourceTaskTitle = ref<string>('')

// 监听对话框打开，初始化可编辑副本 + 加载原任务标题
watch(
  () => props.modelValue,
  async (open) => {
    if (open) {
      currentView.value = 'scheme'
      if (store.finalScheme) {
        // 深拷贝避免直接修改 store
        editableScheme.value = JSON.parse(JSON.stringify(store.finalScheme))
      } else {
        editableScheme.value = null
      }
      mappingPreview.value = null
      // 若为补充到原任务模式，加载原任务标题
      sourceTaskTitle.value = ''
      if (isAppendToTask.value && store.taskId) {
        try {
          const task = await fetchTask(store.taskId)
          sourceTaskTitle.value = task.title
        } catch {
          sourceTaskTitle.value = '原任务'
        }
      }
    }
  }
)

const hasScheme = computed(() => editableScheme.value !== null)
const isMultiCompare = computed(() => store.mode === 'multi_compare')

// ===== 梳理结果编辑 =====

// 模块拖拽
const draggingModuleIndex = ref<number | null>(null)

function onModuleDragStart(idx: number) {
  draggingModuleIndex.value = idx
}

function onModuleDragOver(e: DragEvent) {
  e.preventDefault()
}

function onModuleDrop(idx: number) {
  if (draggingModuleIndex.value === null || draggingModuleIndex.value === idx) return
  const modules = editableScheme.value!.modules
  const [moved] = modules.splice(draggingModuleIndex.value, 1)
  modules.splice(idx, 0, moved)
  draggingModuleIndex.value = null
}

function removeModule(idx: number) {
  editableScheme.value!.modules.splice(idx, 1)
}

function addModule() {
  editableScheme.value!.modules.push({
    name: '新模块',
    description: '',
    nodeIds: []
  })
}

// 步骤拖拽
const draggingStepIndex = ref<number | null>(null)

function onStepDragStart(idx: number) {
  draggingStepIndex.value = idx
}

function onStepDragOver(e: DragEvent) {
  e.preventDefault()
}

function onStepDrop(idx: number) {
  if (draggingStepIndex.value === null || draggingStepIndex.value === idx) return
  const steps = editableScheme.value!.steps
  const [moved] = steps.splice(draggingStepIndex.value, 1)
  steps.splice(idx, 0, moved)
  draggingStepIndex.value = null
}

function removeStep(idx: number) {
  editableScheme.value!.steps.splice(idx, 1)
}

function addStep() {
  editableScheme.value!.steps.push({
    name: '新步骤',
    description: '',
    nodeIds: []
  })
}

// 验收标准编辑
function removeCriterion(idx: number) {
  editableScheme.value!.acceptanceCriteria.splice(idx, 1)
}

function addCriterion() {
  editableScheme.value!.acceptanceCriteria.push('新验收标准')
}

// 风险编辑
function removeRisk(idx: number) {
  editableScheme.value!.risks.splice(idx, 1)
}

function addRisk() {
  editableScheme.value!.risks.push({
    name: '新风险',
    level: 'medium',
    mitigation: ''
  })
}

// ===== 映射预览 =====

function generateMapping() {
  if (!editableScheme.value) return
  mappingPreview.value = mapSchemeToTasks(editableScheme.value)
  currentView.value = 'mapping'
}

function toggleSubTaskEnabled(idx: number) {
  const sub = mappingPreview.value!.subTasks[idx]
  sub.enabled = !sub.enabled
}

function removeSubTask(idx: number) {
  mappingPreview.value!.subTasks.splice(idx, 1)
}

// 子任务拖拽排序
const draggingSubTaskIndex = ref<number | null>(null)

function onSubTaskDragStart(idx: number) {
  draggingSubTaskIndex.value = idx
}

function onSubTaskDragOver(e: DragEvent) {
  e.preventDefault()
}

function onSubTaskDrop(idx: number) {
  if (draggingSubTaskIndex.value === null || draggingSubTaskIndex.value === idx) return
  const subs = mappingPreview.value!.subTasks
  const [moved] = subs.splice(draggingSubTaskIndex.value, 1)
  subs.splice(idx, 0, moved)
  draggingSubTaskIndex.value = null
}

// ===== 创建任务 =====

async function confirmCreateTasks() {
  if (!mappingPreview.value) return
  mapping.value = true
  const createdIds: string[] = []
  try {
    const mainTaskData = buildCreateTaskParams(mappingPreview.value)[0]
    const enabledSubs = mappingPreview.value.subTasks.filter((s) => s.enabled)

    if (isAppendToTask.value && store.taskId) {
      // ===== 补充到原任务模式 =====
      // 不新建主任务，子任务 parentId 指向原任务，验收标准追加到原任务
      const parentId = store.taskId

      // 1. 追加验收标准到原任务（增量 add，不覆盖原验收标准）
      if (mainTaskData.acceptanceCriteria && mainTaskData.acceptanceCriteria.length > 0) {
        await taskStore.saveTask(parentId, {
          acceptanceCriteriaOps: mainTaskData.acceptanceCriteria.map((c) => ({
            op: 'add' as const,
            content: c.content
          }))
        } as any)
      }

      // 2. 创建子任务（parentId 指向原任务）
      for (const sub of enabledSubs) {
        const subTask = await taskStore.addTask({
          title: sub.title,
          description: sub.description,
          priority: sub.priority,
          parentId
        })
        createdIds.push(subTask.id)
      }

      // 3. 更新风暴的 mappedTaskIds
      if (store.currentId) {
        await store.updateMappedTasks([...store.mappedTaskIds, ...createdIds])
      }

      const criteriaCount = mainTaskData.acceptanceCriteria?.length || 0
      ElMessage.success(
        `已向任务「${sourceTaskTitle.value || '原任务'}」补充 ${enabledSubs.length} 个子任务` +
          (criteriaCount > 0 ? ` + ${criteriaCount} 条验收标准` : '')
      )
    } else {
      // ===== 新建独立任务树模式（原有逻辑） =====
      // 1. 创建主任务
      const mainTask = await taskStore.addTask({
        title: mainTaskData.title || '未命名任务',
        description: mainTaskData.description,
        priority: mainTaskData.priority || 'medium'
      })
      createdIds.push(mainTask.id)

      // 2. 添加验收标准（通过 saveTask）
      if (mainTaskData.acceptanceCriteria && mainTaskData.acceptanceCriteria.length > 0) {
        await taskStore.saveTask(mainTask.id, {
          acceptanceCriteriaList: mainTaskData.acceptanceCriteria as AcceptanceCriterionInput[]
        } as any)
      }

      // 3. 创建子任务
      for (const sub of enabledSubs) {
        const subTask = await taskStore.addTask({
          title: sub.title,
          description: sub.description,
          priority: sub.priority,
          parentId: mainTask.id
        })
        createdIds.push(subTask.id)
      }

      // 4. 更新风暴的 mappedTaskIds
      if (store.currentId) {
        await store.updateMappedTasks([...store.mappedTaskIds, ...createdIds])
      }

      ElMessage.success(`已创建 1 个主任务 + ${enabledSubs.length} 个子任务`)
    }

    emit('mapped', createdIds)
    visible.value = false
  } catch (e: unknown) {
    ElMessage.error('创建任务失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    mapping.value = false
  }
}

// ===== AI 梳理 =====

const generating = ref(false)

async function handleGenerateScheme() {
  if (store.generating) {
    ElMessage.warning('AI 正在处理中，请稍候')
    return
  }
  // 未配置 AI 模型时跳转到设置页面并提示
  if (!ensureAIConfig(router)) return
  generating.value = true
  try {
    const scheme = await store.generateScheme()
    editableScheme.value = JSON.parse(JSON.stringify(scheme))
    ElMessage.success('AI 梳理完成')
  } catch (e: unknown) {
    ElMessage.error('梳理失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    generating.value = false
  }
}

// 保存梳理结果到后端
async function handleSaveScheme() {
  if (!editableScheme.value || !store.currentId) return
  try {
    await store.saveFinalScheme(editableScheme.value)
    ElMessage.success('梳理结果已保存')
  } catch (e: unknown) {
    ElMessage.error('保存失败：' + (e instanceof Error ? e.message : String(e)))
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="currentView === 'scheme' ? 'AI 梳理结果' : '映射为任务预览'"
    width="80%"
    top="5vh"
    :close-on-click-modal="false"
    class="scheme-dialog"
  >
    <!-- 梳理结果视图 -->
    <div v-if="currentView === 'scheme'" class="scheme-view">
      <!-- 无梳理结果时 -->
      <div v-if="!hasScheme" class="empty-scheme">
        <el-icon :size="48"><MagicStick /></el-icon>
        <div class="empty-text">暂无梳理结果</div>
        <el-button type="primary" :loading="generating" @click="handleGenerateScheme">
          {{ generating ? 'AI 梳理中...' : 'AI 一键梳理' }}
        </el-button>
      </div>

      <!-- 有梳理结果时 -->
      <div v-else class="scheme-content">
        <!-- 顶部操作 -->
        <div class="scheme-toolbar">
          <el-button type="primary" :loading="generating" @click="handleGenerateScheme">
            重新梳理
          </el-button>
          <el-button @click="handleSaveScheme">保存梳理结果</el-button>
          <el-button type="success" @click="generateMapping">映射为任务</el-button>
        </div>

        <!-- 核心目标 -->
        <div class="scheme-section">
          <div class="section-title">核心目标</div>
          <el-input
            v-model="editableScheme!.coreGoal"
            type="textarea"
            :rows="2"
            placeholder="核心目标"
          />
        </div>

        <!-- 功能模块 -->
        <div class="scheme-section">
          <div class="section-title-row">
            <span class="section-title">功能模块 ({{ editableScheme!.modules.length }})</span>
            <el-button text size="small" @click="addModule">+ 添加模块</el-button>
          </div>
          <div
            v-for="(m, idx) in editableScheme!.modules"
            :key="idx"
            class="drag-item"
            draggable="true"
            @dragstart="onModuleDragStart(idx)"
            @dragover="onModuleDragOver"
            @drop="onModuleDrop(idx)"
          >
            <div class="drag-handle">⋮⋮</div>
            <div class="drag-content">
              <el-input v-model="m.name" size="small" placeholder="模块名" />
              <el-input
                v-model="m.description"
                type="textarea"
                :rows="2"
                size="small"
                placeholder="模块描述"
                style="margin-top: 6px"
              />
            </div>
            <el-button text type="danger" size="small" @click="removeModule(idx)">删除</el-button>
          </div>
        </div>

        <!-- 执行步骤 -->
        <div class="scheme-section">
          <div class="section-title-row">
            <span class="section-title">执行步骤 ({{ editableScheme!.steps.length }})</span>
            <el-button text size="small" @click="addStep">+ 添加步骤</el-button>
          </div>
          <div
            v-for="(s, idx) in editableScheme!.steps"
            :key="idx"
            class="drag-item"
            draggable="true"
            @dragstart="onStepDragStart(idx)"
            @dragover="onStepDragOver"
            @drop="onStepDrop(idx)"
          >
            <div class="drag-handle">⋮⋮</div>
            <div class="drag-content">
              <div class="step-index">{{ idx + 1 }}</div>
              <el-input v-model="s.name" size="small" placeholder="步骤名" />
              <el-input
                v-model="s.description"
                type="textarea"
                :rows="2"
                size="small"
                placeholder="步骤描述"
                style="margin-top: 6px"
              />
            </div>
            <el-button text type="danger" size="small" @click="removeStep(idx)">删除</el-button>
          </div>
        </div>

        <!-- 验收标准 -->
        <div class="scheme-section">
          <div class="section-title-row">
            <span class="section-title">验收标准 ({{ editableScheme!.acceptanceCriteria.length }})</span>
            <el-button text size="small" @click="addCriterion">+ 添加标准</el-button>
          </div>
          <div
            v-for="(_, idx) in editableScheme!.acceptanceCriteria"
            :key="idx"
            class="criterion-item"
          >
            <span class="criterion-index">{{ idx + 1 }}.</span>
            <el-input v-model="editableScheme!.acceptanceCriteria[idx]" size="small" />
            <el-button text type="danger" size="small" @click="removeCriterion(idx)">删除</el-button>
          </div>
        </div>

        <!-- 风险与依赖 -->
        <div class="scheme-section">
          <div class="section-title-row">
            <span class="section-title">风险与依赖 ({{ editableScheme!.risks.length }})</span>
            <el-button text size="small" @click="addRisk">+ 添加风险</el-button>
          </div>
          <div v-for="(r, idx) in editableScheme!.risks" :key="idx" class="risk-item">
            <div class="risk-header">
              <el-input v-model="r.name" size="small" placeholder="风险名" />
              <el-select v-model="r.level" size="small" style="width: 100px">
                <el-option label="高" value="high" />
                <el-option label="中" value="medium" />
                <el-option label="低" value="low" />
              </el-select>
              <el-button text type="danger" size="small" @click="removeRisk(idx)">删除</el-button>
            </div>
            <el-input
              v-model="r.mitigation"
              type="textarea"
              :rows="1"
              size="small"
              placeholder="应对措施"
              style="margin-top: 6px"
            />
          </div>
          <div v-if="editableScheme!.dependencies.length > 0" class="dependencies">
            <span class="dep-label">外部依赖：</span>
            <el-tag v-for="(d, idx) in editableScheme!.dependencies" :key="idx" size="small" style="margin-right: 4px">
              {{ d }}
            </el-tag>
          </div>
        </div>

        <!-- 方案对比表（多方案模式） -->
        <div v-if="isMultiCompare && editableScheme!.comparison" class="scheme-section">
          <div class="section-title">方案对比表</div>
          <el-table :data="editableScheme!.comparison" border size="small">
            <el-table-column prop="scheme" label="方案" width="120" />
            <el-table-column prop="cost" label="成本" />
            <el-table-column prop="speed" label="速度" />
            <el-table-column prop="risk" label="风险" />
            <el-table-column prop="benefit" label="收益" />
            <el-table-column label="推荐" width="70">
              <template #default="{ row }">
                <el-tag v-if="row.recommended" type="success" size="small">推荐</el-tag>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>
    </div>

    <!-- 映射预览视图 -->
    <div v-else class="mapping-view">
      <div v-if="mappingPreview" class="mapping-content">
        <!-- 补充到原任务模式提示横幅 -->
        <el-alert
          v-if="isAppendToTask"
          type="warning"
          :closable="false"
          show-icon
          class="append-mode-alert"
        >
          <template #title>
            补充到原任务模式：将向任务「{{ sourceTaskTitle || '原任务' }}」补充
            {{ mappingPreview.subTasks.filter(s => s.enabled).length }} 个子任务
            <template v-if="mappingPreview.mainTask.acceptanceCriteria.length > 0">
              + {{ mappingPreview.mainTask.acceptanceCriteria.length }} 条验收标准
            </template>
            ，不会新建主任务。下方"主任务"信息仅作梳理参考，不会创建。
          </template>
        </el-alert>

        <!-- 主任务预览 -->
        <div class="mapping-section">
          <div class="section-title">
            {{ isAppendToTask ? '核心目标（仅参考，不创建主任务）' : '主任务' }}
          </div>
          <div class="mapping-card main-task-card">
            <div class="mapping-row">
              <span class="mapping-label">标题：</span>
              <el-input v-model="mappingPreview.mainTask.title" size="small" :disabled="isAppendToTask" />
            </div>
            <div class="mapping-row">
              <span class="mapping-label">优先级：</span>
              <el-select v-model="mappingPreview.mainTask.priority" size="small" style="width: 120px" :disabled="isAppendToTask">
                <el-option label="高" value="high" />
                <el-option label="中" value="medium" />
                <el-option label="低" value="low" />
              </el-select>
            </div>
            <div class="mapping-row">
              <span class="mapping-label">描述：</span>
              <el-input
                v-model="mappingPreview.mainTask.description"
                type="textarea"
                :rows="3"
                size="small"
                :disabled="isAppendToTask"
              />
            </div>
            <div class="mapping-row">
              <span class="mapping-label">
                {{ isAppendToTask ? `验收标准（将追加到原任务）(${mappingPreview.mainTask.acceptanceCriteria.length})：` : `验收标准 (${mappingPreview.mainTask.acceptanceCriteria.length})：` }}
              </span>
            </div>
            <div
              v-for="(c, idx) in mappingPreview.mainTask.acceptanceCriteria"
              :key="idx"
              class="criterion-item"
            >
              <span class="criterion-index">{{ idx + 1 }}.</span>
              <el-input v-model="c.content" size="small" />
            </div>
          </div>
        </div>

        <!-- 子任务预览 -->
        <div class="mapping-section">
          <div class="section-title-row">
            <span class="section-title">子任务 ({{ mappingPreview.subTasks.filter(s => s.enabled).length }}/{{ mappingPreview.subTasks.length }})</span>
            <span class="hint-text">可拖拽调整顺序，可取消勾选</span>
          </div>
          <div
            v-for="(sub, idx) in mappingPreview.subTasks"
            :key="sub.id"
            class="drag-item"
            :class="{ disabled: !sub.enabled }"
            draggable="true"
            @dragstart="onSubTaskDragStart(idx)"
            @dragover="onSubTaskDragOver"
            @drop="onSubTaskDrop(idx)"
          >
            <div class="drag-handle">⋮⋮</div>
            <el-checkbox :model-value="sub.enabled" @change="toggleSubTaskEnabled(idx)" />
            <div class="drag-content">
              <div class="sub-task-index">{{ idx + 1 }}</div>
              <el-input v-model="sub.title" size="small" placeholder="子任务标题" :disabled="!sub.enabled" />
              <el-input
                v-model="sub.description"
                type="textarea"
                :rows="2"
                size="small"
                placeholder="子任务描述"
                style="margin-top: 6px"
                :disabled="!sub.enabled"
              />
            </div>
            <el-button text type="danger" size="small" @click="removeSubTask(idx)">移除</el-button>
          </div>
        </div>

        <!-- 备注（风险点） -->
        <div v-if="mappingPreview.notes" class="mapping-section">
          <div class="section-title">备注（风险点汇总）</div>
          <div class="notes-content">{{ mappingPreview.notes }}</div>
        </div>
      </div>

      <!-- 映射视图操作 -->
      <div class="mapping-actions">
        <el-button @click="currentView = 'scheme'">返回梳理结果</el-button>
        <el-button type="primary" :loading="mapping" @click="confirmCreateTasks">
          {{ isAppendToTask ? '确认补充到原任务' : '确认创建任务' }}
        </el-button>
      </div>
    </div>
  </el-dialog>
</template>

<script lang="ts">
import { MagicStick } from '@element-plus/icons-vue'
export default { components: { MagicStick } }
</script>

<style scoped>
.scheme-dialog :deep(.el-dialog__body) {
  max-height: 70vh;
  overflow-y: auto;
}

.empty-scheme {
  text-align: center;
  padding: 60px 20px;
  color: var(--text-secondary);
}

.empty-scheme .el-icon {
  margin-bottom: 12px;
  opacity: 0.4;
}

.empty-text {
  font-size: 14px;
  margin-bottom: 16px;
}

.scheme-toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.scheme-section {
  margin-bottom: 20px;
}

.section-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 10px;
}

.section-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.drag-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 8px;
  background: var(--card-bg);
  transition: all 0.2s;
}

.drag-item:hover {
  border-color: var(--primary-color);
  background: var(--hover-bg);
}

.drag-item.disabled {
  opacity: 0.5;
  background: var(--bg-color);
}

.drag-handle {
  cursor: grab;
  color: var(--text-secondary);
  font-size: 16px;
  padding: 4px 2px;
  user-select: none;
}

.drag-handle:active {
  cursor: grabbing;
}

.drag-content {
  flex: 1;
  min-width: 0;
}

.step-index,
.sub-task-index {
  display: inline-block;
  width: 24px;
  height: 24px;
  line-height: 24px;
  text-align: center;
  background: var(--primary-color);
  color: #fff;
  border-radius: 50%;
  font-size: 12px;
  margin-bottom: 6px;
}

.criterion-item {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.criterion-index {
  font-size: 13px;
  color: var(--text-secondary);
  flex-shrink: 0;
  width: 24px;
}

.risk-item {
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 8px;
}

.risk-header {
  display: flex;
  gap: 8px;
  align-items: center;
}

.dependencies {
  margin-top: 10px;
  padding: 8px;
  background: var(--hover-bg);
  border-radius: 4px;
  font-size: 12px;
}

.dep-label {
  color: var(--text-secondary);
  margin-right: 6px;
}

/* 映射预览 */
.append-mode-alert {
  margin-bottom: 16px;
}

.mapping-section {
  margin-bottom: 20px;
}

.mapping-card {
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--card-bg);
}

.main-task-card {
  border-color: var(--primary-color);
  background: rgba(64, 158, 255, 0.04);
}

.mapping-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 10px;
}

.mapping-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
  width: 80px;
  line-height: 32px;
}

.hint-text {
  font-size: 12px;
  color: var(--text-secondary);
}

.notes-content {
  padding: 10px;
  background: var(--hover-bg);
  border-radius: 4px;
  font-size: 12px;
  white-space: pre-wrap;
  color: var(--text-secondary);
}

.mapping-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 16px;
  border-top: 1px solid var(--border-color);
}
</style>
