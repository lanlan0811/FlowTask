<script setup lang="ts">
import { ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { List } from '@element-plus/icons-vue'
import IssueList from './IssueList.vue'
import IssueDetail from './IssueDetail.vue'
import IssueFixFlow from './IssueFixFlow.vue'
import IssueVerify from './IssueVerify.vue'
import IssueCreateDialog from './IssueCreateDialog.vue'
import {
  fetchIssue,
  checkTaskReacceptance,
  type Issue
} from '@/api/issue'

const props = defineProps<{
  taskId: string
  /** 是否显示修复流程引导（默认显示） */
  showFixFlow?: boolean
}>()

const emit = defineEmits<{
  (e: 'refresh'): void
}>()

// 当前激活的标签页
const activeTab = ref('list')

// 选中的问题
const selectedIssue = ref<Issue | null>(null)

// 创建/编辑对话框
const dialogVisible = ref(false)
const dialogMode = ref<'create' | 'edit'>('create')
const editingIssue = ref<Issue | null>(null)

// 打开编辑对话框
function handleOpenEdit(issue: Issue) {
  dialogMode.value = 'edit'
  editingIssue.value = issue
  dialogVisible.value = true
}

// 打开新建对话框
function handleOpenCreate() {
  dialogMode.value = 'create'
  editingIssue.value = null
  dialogVisible.value = true
}

// 编辑完成后的处理
async function handleUpdated() {
  // 如果当前选中的问题正是被编辑的问题，刷新其详情
  if (selectedIssue.value && editingIssue.value && selectedIssue.value.id === editingIssue.value.id) {
    try {
      selectedIssue.value = await fetchIssue(selectedIssue.value.id)
    } catch {
      // 忽略，详情刷新失败不影响主流程
    }
  }
  editingIssue.value = null
  emit('refresh')
}

// 加载问题详情
async function loadIssueDetail(issue: Issue) {
  try {
    const detail = await fetchIssue(issue.id)
    selectedIssue.value = detail
    activeTab.value = 'detail'
  } catch (err) {
    ElMessage.error(`加载问题详情失败: ${(err as Error).message}`)
  }
}

// 刷新
async function handleRefresh() {
  emit('refresh')
}

// 所有问题验证通过
async function handleAllVerified() {
  try {
    const result = await checkTaskReacceptance(props.taskId)
    if (result.triggered) {
      ElMessage.success(result.message)
    } else {
      ElMessage.info(result.message)
    }
    emit('refresh')
  } catch (err) {
    ElMessage.error(`触发重新验收失败: ${(err as Error).message}`)
  }
}

// 验收完成
function handleVerified(issue: Issue) {
  selectedIssue.value = issue
  activeTab.value = 'detail'
  emit('refresh')
}

// 监听 taskId 变化
watch(
  () => props.taskId,
  () => {
    selectedIssue.value = null
    activeTab.value = 'list'
  },
  { immediate: true }
)
</script>

<template>
  <div class="issue-panel">
    <!-- 标签页（对齐验收标准的简洁布局，无重复标题） -->
    <el-tabs v-model="activeTab" class="panel-tabs">
      <el-tab-pane name="list">
        <template #label>
          <span class="tab-label"><el-icon><List /></el-icon> 问题列表</span>
        </template>
        <IssueList
          :task-id="taskId"
          :show-create="true"
          @select="loadIssueDetail"
          @create="handleOpenCreate"
          @refresh="handleRefresh"
        />
      </el-tab-pane>

      <el-tab-pane v-if="showFixFlow !== false" name="flow">
        <template #label>
          <span class="tab-label">修复流程</span>
        </template>
        <IssueFixFlow
          :task-id="taskId"
          @all-verified="handleAllVerified"
          @select-issue="loadIssueDetail"
        />
      </el-tab-pane>

      <el-tab-pane name="detail" :disabled="!selectedIssue">
        <template #label>
          <span class="tab-label">问题详情</span>
        </template>
        <IssueDetail
          v-if="selectedIssue"
          :issue="selectedIssue"
          @verify="activeTab = 'verify'"
          @edit="handleOpenEdit"
        />
      </el-tab-pane>

      <el-tab-pane name="verify" :disabled="!selectedIssue">
        <template #label>
          <span class="tab-label">验收操作</span>
        </template>
        <IssueVerify
          v-if="selectedIssue"
          :issue="selectedIssue"
          @verified="handleVerified"
          @cancel="activeTab = 'detail'"
        />
      </el-tab-pane>
    </el-tabs>

    <!-- 创建/编辑对话框 -->
    <IssueCreateDialog
      v-model:visible="dialogVisible"
      :task-id="taskId"
      :mode="dialogMode"
      :editing-issue="editingIssue"
      @created="handleRefresh"
      @updated="handleUpdated"
    />
  </div>
</template>

<style scoped>
.issue-panel {
  width: 100%;
}

.panel-tabs {
  width: 100%;
}

/* 二级选项卡 header 与内容之间增加空隙，并去除默认左侧 padding 让内容与一级 tabs 对齐 */
.panel-tabs :deep(.el-tabs__header) {
  margin-bottom: 12px;
}

.panel-tabs :deep(.el-tabs__content) {
  padding-top: 4px;
}

.tab-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
</style>
