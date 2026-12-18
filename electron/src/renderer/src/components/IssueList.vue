<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh, Delete, Document } from '@element-plus/icons-vue'
import {
  fetchIssues,
  deleteIssue,
  updateIssueStatus,
  fetchTaskIssueStats,
  type Issue,
  type IssueSeverity,
  type IssueStatus,
  type IssueStats,
  SEVERITY_LABEL,
  SEVERITY_TAG_TYPE,
  STATUS_LABEL,
  STATUS_TAG_TYPE
} from '@/api/issue'
import { contextMenu } from '@/composables/contextMenu'

const props = defineProps<{
  /** 关联任务 ID（可选，传入则只显示该任务的问题） */
  taskId?: string
  /** 是否显示创建按钮 */
  showCreate?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', issue: Issue): void
  (e: 'create'): void
  (e: 'refresh'): void
}>()

// 列表数据
const issues = ref<Issue[]>([])
const total = ref(0)
const loading = ref(false)

// 筛选条件
const filters = reactive({
  status: '' as IssueStatus | '',
  severity: '' as IssueSeverity | '',
  page: 1,
  pageSize: 20
})

// 全量统计（对齐验收标准，基于全部数据而非当前页）
const statsData = ref<IssueStats | null>(null)

// 统计信息（优先使用全量统计，回退到当前页）
const stats = computed(() => {
  if (statsData.value) {
    return {
      total: statsData.value.total,
      pending: statsData.value.pending,
      fixing: statsData.value.fixing,
      verified: statsData.value.verified,
      fatal: statsData.value.fatalCount,
      serious: statsData.value.seriousCount
    }
  }
  const list = issues.value
  return {
    total: total.value,
    pending: list.filter((i) => i.status === 'pending').length,
    fixing: list.filter((i) => i.status === 'fixing').length,
    verified: list.filter((i) => i.status === 'verified').length,
    fatal: list.filter((i) => i.severity === 'fatal').length,
    serious: list.filter((i) => i.severity === 'serious').length
  }
})

// 加载列表
async function loadIssues() {
  loading.value = true
  try {
    const params: Record<string, unknown> = {
      sortBy: 'severity',
      order: 'ASC',
      page: filters.page,
      pageSize: filters.pageSize
    }
    if (props.taskId) params.taskId = props.taskId
    if (filters.status) params.status = filters.status
    if (filters.severity) params.severity = filters.severity

    const res = await fetchIssues(params)
    issues.value = res.items
    total.value = res.total
    // 同步加载全量统计
    if (props.taskId) {
      loadStats()
    }
  } catch (err) {
    ElMessage.error(`加载问题列表失败: ${(err as Error).message}`)
  } finally {
    loading.value = false
  }
}

// 加载全量统计
async function loadStats() {
  if (!props.taskId) return
  try {
    statsData.value = await fetchTaskIssueStats(props.taskId)
  } catch {
    // 忽略统计加载失败，回退到当前页统计
  }
}

// 状态流转操作
async function handleStatusChange(issue: Issue, targetStatus: IssueStatus) {
  try {
    await updateIssueStatus(issue.id, targetStatus)
    ElMessage.success(`状态已更新为：${STATUS_LABEL[targetStatus]}`)
    await loadIssues()
    emit('refresh')
  } catch (err) {
    ElMessage.error(`状态更新失败: ${(err as Error).message}`)
  }
}

// 删除问题
async function handleDelete(issue: Issue) {
  try {
    await ElMessageBox.confirm(
      `确定要删除问题「${issue.title}」吗？`,
      '删除确认',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
    await deleteIssue(issue.id)
    ElMessage.success('问题已删除')
    await loadIssues()
    emit('refresh')
  } catch (err) {
    if (err !== 'cancel') {
      ElMessage.error(`删除失败: ${(err as Error).message}`)
    }
  }
}

// 右键菜单：复制问题名称
async function onContextMenu(e: MouseEvent, issue: Issue) {
  const action = await contextMenu.show(e, [
    { label: '复制问题名称', action: 'copy-name-id' }
  ])
  if (action === 'copy-name-id') {
    try {
      const text = `问题：${issue.title}(${issue.id})`
      await navigator.clipboard.writeText(text)
      ElMessage.success('问题名称和ID已复制到剪贴板')
    } catch {
      ElMessage.error('复制失败，请手动复制')
    }
  }
}

// 筛选变化
function handleFilterChange() {
  filters.page = 1
  loadIssues()
}

// 分页变化
function handlePageChange(page: number) {
  filters.page = page
  loadIssues()
}

// 监听 taskId 变化
watch(() => props.taskId, () => {
  filters.page = 1
  loadIssues()
})

onMounted(() => {
  loadIssues()
})

defineExpose({ refresh: loadIssues })
</script>

<template>
  <div class="issue-list">
    <!-- 统计概览（对齐验收标准 acceptance-stats） -->
    <div v-if="stats.total > 0" class="issue-stats">
      <span class="stats-item">共 {{ stats.total }} 条</span>
      <el-tag size="small" type="warning">待修复 {{ stats.pending }}</el-tag>
      <el-tag size="small" type="primary">修复中 {{ stats.fixing }}</el-tag>
      <el-tag size="small" type="success">已验证 {{ stats.verified }}</el-tag>
      <el-tag v-if="stats.fatal > 0" size="small" type="danger">致命 {{ stats.fatal }}</el-tag>
      <el-tag v-if="stats.serious > 0" size="small" type="warning" effect="light">严重 {{ stats.serious }}</el-tag>
    </div>

    <!-- 筛选栏 -->
    <div class="filter-bar">
      <el-select
        v-model="filters.status"
        placeholder="按状态筛选"
        clearable
        size="small"
        style="width: 140px"
        @change="handleFilterChange"
      >
        <el-option label="待修复" value="pending" />
        <el-option label="修复中" value="fixing" />
        <el-option label="已验证" value="verified" />
        <el-option label="完成" value="completed" />
      </el-select>

      <el-select
        v-model="filters.severity"
        placeholder="按严重级别筛选"
        clearable
        size="small"
        style="width: 140px"
        @change="handleFilterChange"
      >
        <el-option label="致命" value="fatal" />
        <el-option label="严重" value="serious" />
        <el-option label="一般" value="normal" />
        <el-option label="建议" value="suggestion" />
      </el-select>

      <el-button :icon="Refresh" size="small" text @click="loadIssues">刷新</el-button>
    </div>

    <!-- 问题卡片列表（对齐验收标准 acceptance-list） -->
    <div v-loading="loading" class="issue-cards">
      <div
        v-for="(item, index) in issues"
        :key="item.id"
        class="issue-card"
        @click="emit('select', item)"
        @contextmenu="onContextMenu($event, item)"
      >
        <div class="issue-card-view">
          <div class="issue-card-header">
            <el-tag
              size="small"
              :type="SEVERITY_TAG_TYPE[item.severity as IssueSeverity]"
              class="issue-severity-tag"
            >
              {{ SEVERITY_LABEL[item.severity as IssueSeverity] }}
            </el-tag>
            <el-tag
              size="small"
              :type="STATUS_TAG_TYPE[item.status as IssueStatus]"
              effect="plain"
              class="issue-status-tag"
            >
              {{ STATUS_LABEL[item.status as IssueStatus] }}
            </el-tag>
            <span class="issue-index">{{ index + 1 }}</span>
            <div class="issue-card-actions" @click.stop>
              <el-button
                v-if="item.status === 'pending'"
                type="warning"
                size="small"
                text
                @click="handleStatusChange(item, 'fixing')"
              >
                开始修复
              </el-button>
              <el-button
                v-if="item.status === 'fixing'"
                type="success"
                size="small"
                text
                @click="handleStatusChange(item, 'verified')"
              >
                标记已验证
              </el-button>
              <el-button
                v-if="item.status === 'verified'"
                type="primary"
                size="small"
                text
                @click="handleStatusChange(item, 'completed')"
              >
                完成
              </el-button>
              <el-tooltip content="查看详情" placement="top">
                <el-button
                  :icon="Document"
                  size="small"
                  text
                  @click="emit('select', item)"
                />
              </el-tooltip>
              <el-tooltip content="删除" placement="top">
                <el-button
                  :icon="Delete"
                  size="small"
                  text
                  type="danger"
                  @click="handleDelete(item)"
                />
              </el-tooltip>
            </div>
          </div>
          <div class="issue-title">{{ item.title }}</div>
          <div v-if="item.description" class="issue-description">
            {{ item.description }}
          </div>
        </div>
      </div>

      <!-- 空状态 -->
      <el-empty
        v-if="issues.length === 0 && !loading"
        description="暂无问题"
        :image-size="48"
      />

      <!-- 分页 -->
      <div v-if="total > filters.pageSize" class="pagination-bar">
        <el-pagination
          v-model:current-page="filters.page"
          :page-size="filters.pageSize"
          :total="total"
          layout="prev, pager, next, total"
          small
          @current-change="handlePageChange"
        />
      </div>

      <!-- 新建问题按钮（对齐验收标准底部"添加验收标准"） -->
      <el-button
        v-if="showCreate"
        :icon="Plus"
        type="primary"
        text
        @click="emit('create')"
      >
        新建问题
      </el-button>
    </div>
  </div>
</template>

<style scoped>
.issue-list {
  width: 100%;
}

/* 统计概览（对齐 acceptance-stats） */
.issue-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 12px;
  background-color: var(--bg-secondary, rgba(0, 0, 0, 0.04));
  border-radius: 6px;
  margin-bottom: 12px;
}

.issue-stats .stats-item {
  font-size: 12px;
  color: var(--text-secondary);
}

/* 筛选栏 */
.filter-bar {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

/* 卡片列表（对齐 acceptance-list） */
.issue-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 60px;
}

.issue-card {
  padding: 10px 12px;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  transition: all 0.2s;
  cursor: pointer;
}

.issue-card:hover {
  border-color: var(--primary-color, #409eff);
}

.issue-card-view {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.issue-card-header {
  display: flex;
  align-items: center;
  gap: 8px;
}

.issue-severity-tag {
  flex-shrink: 0;
}

.issue-status-tag {
  flex-shrink: 0;
}

.issue-index {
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

.issue-card-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 2px;
}

.issue-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  line-height: 1.6;
  word-break: break-word;
  padding-left: 30px;
}

.issue-description {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  word-break: break-word;
  padding-left: 30px;
  margin-top: 2px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* 分页 */
.pagination-bar {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
}
</style>
