<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { ArrowRight, ArrowLeft, Refresh, Check } from '@element-plus/icons-vue'
import {
  fetchTaskIssues,
  updateIssueStatus,
  type Issue,
  type IssueStatus,
  STATUS_LABEL,
  STATUS_TAG_TYPE,
  SEVERITY_LABEL,
  SEVERITY_TAG_TYPE
} from '@/api/issue'

const props = defineProps<{
  taskId: string
}>()

const emit = defineEmits<{
  (e: 'allVerified'): void
  (e: 'selectIssue', issue: Issue): void
}>()

// 问题列表（仅待修复和修复中）
const issues = ref<Issue[]>([])
const currentIndex = ref(0)
const loading = ref(false)

// 当前问题
const currentIssue = computed(() => issues.value[currentIndex.value] || null)

// 进度统计
const progress = computed(() => {
  if (issues.value.length === 0) return 0
  const done = issues.value.filter((i) => i.status === 'verified' || i.status === 'completed').length
  return Math.round((done / issues.value.length) * 100)
})

// 加载待修复/修复中的问题
async function loadIssues() {
  loading.value = true
  try {
    const all = await fetchTaskIssues(props.taskId)
    // 仅展示待修复和修复中的问题
    issues.value = all.filter(
      (i) => i.status === 'pending' || i.status === 'fixing'
    )
    // 调整当前索引
    if (currentIndex.value >= issues.value.length) {
      currentIndex.value = Math.max(0, issues.value.length - 1)
    }
    // 全部验证通过时触发回调
    if (issues.value.length === 0 && all.length > 0) {
      emit('allVerified')
    }
  } catch (err) {
    ElMessage.error(`加载问题失败: ${(err as Error).message}`)
  } finally {
    loading.value = false
  }
}

// 开始修复当前问题
async function startFix() {
  if (!currentIssue.value) return
  try {
    await updateIssueStatus(currentIssue.value.id, 'fixing')
    await loadIssues()
    ElMessage.success('已开始修复')
  } catch (err) {
    ElMessage.error(`状态更新失败: ${(err as Error).message}`)
  }
}

// 标记当前问题已验证
async function markVerified() {
  if (!currentIssue.value) return
  try {
    await updateIssueStatus(currentIssue.value.id, 'verified')
    ElMessage.success('已标记为已验证')
    await loadIssues()
  } catch (err) {
    ElMessage.error(`状态更新失败: ${(err as Error).message}`)
  }
}

// 下一个问题
function nextIssue() {
  if (currentIndex.value < issues.value.length - 1) {
    currentIndex.value++
  }
}

// 上一个问题
function prevIssue() {
  if (currentIndex.value > 0) {
    currentIndex.value--
  }
}

onMounted(() => {
  loadIssues()
})

defineExpose({ refresh: loadIssues })
</script>

<template>
  <div class="issue-fix-flow">
    <!-- 流程头部 -->
    <div class="flow-header">
      <div class="flow-title">
        <span>修复流程引导</span>
        <el-tag size="small">{{ currentIndex + 1 }} / {{ issues.length || 0 }}</el-tag>
      </div>
      <el-progress :percentage="progress" :stroke-width="8" status="success" />
    </div>

    <!-- 空状态 -->
    <el-empty
      v-if="issues.length === 0"
      description="暂无待修复问题，所有问题已验证通过"
      :image-size="80"
    >
      <el-button type="primary" :icon="Check" @click="emit('allVerified')">
        触发任务重新验收
      </el-button>
    </el-empty>

    <!-- 当前问题卡片 -->
    <div v-else-if="currentIssue" class="current-issue-card">
      <div class="issue-meta">
        <el-tag :type="SEVERITY_TAG_TYPE[currentIssue.severity]" size="small">
          {{ SEVERITY_LABEL[currentIssue.severity] }}
        </el-tag>
        <el-tag :type="STATUS_TAG_TYPE[currentIssue.status as IssueStatus]" size="small">
          {{ STATUS_LABEL[currentIssue.status as IssueStatus] }}
        </el-tag>
      </div>

      <h4 class="issue-title">{{ currentIssue.title }}</h4>

      <div class="issue-section">
        <div class="section-label">详细描述</div>
        <div class="section-content">{{ currentIssue.description || '(无描述)' }}</div>
      </div>

      <div class="issue-section">
        <div class="section-label">验收标准</div>
        <div class="section-content criteria">{{ currentIssue.acceptanceCriteria }}</div>
      </div>

      <!-- 操作按钮 -->
      <div class="issue-actions">
        <el-button
          v-if="currentIssue.status === 'pending'"
          type="warning"
          @click="startFix"
        >
          开始修复
        </el-button>
        <el-button
          v-if="currentIssue.status === 'fixing'"
          type="success"
          :icon="Check"
          @click="markVerified"
        >
          标记已验证
        </el-button>
        <el-button type="primary" link @click="currentIssue && emit('selectIssue', currentIssue)">
          查看详情
        </el-button>
      </div>
    </div>

    <!-- 导航按钮 -->
    <div v-if="issues.length > 0" class="flow-nav">
      <el-button
        :icon="ArrowLeft"
        :disabled="currentIndex === 0"
        @click="prevIssue"
      >
        上一个
      </el-button>
      <el-button :icon="Refresh" @click="loadIssues">刷新</el-button>
      <el-button
        type="primary"
        :disabled="currentIndex >= issues.length - 1"
        @click="nextIssue"
      >
        下一个
        <el-icon class="el-icon--right"><ArrowRight /></el-icon>
      </el-button>
    </div>
  </div>
</template>

<style scoped>
.issue-fix-flow {
  padding: 8px;
}

.flow-header {
  margin-bottom: 16px;
}

.flow-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 600;
}

.current-issue-card {
  border: 1px solid var(--el-border-color-light);
  border-radius: 6px;
  padding: 16px;
  margin-bottom: 16px;
  background: var(--el-bg-color);
}

.issue-meta {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}

.issue-title {
  margin: 0 0 12px 0;
  font-size: 16px;
  font-weight: 600;
}

.issue-section {
  margin-bottom: 12px;
}

.section-label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 4px;
}

.section-content {
  font-size: 13px;
  color: var(--el-text-color-primary);
  white-space: pre-wrap;
  word-break: break-word;
}

.section-content.criteria {
  color: var(--el-color-success);
  font-weight: 500;
}

.issue-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.flow-nav {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
</style>
