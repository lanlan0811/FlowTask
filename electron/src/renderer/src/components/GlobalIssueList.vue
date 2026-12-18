<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh, Delete, Edit, Link } from '@element-plus/icons-vue'
import { useTaskStore } from '@/stores/task'
import { contextMenu } from '@/composables/contextMenu'
import {
  fetchIssues,
  createIssue,
  updateIssue,
  deleteIssue,
  updateIssueStatus,
  type Issue,
  type IssueSeverity,
  type IssueStatus,
  type IssueListResponse,
  SEVERITY_LABEL,
  SEVERITY_TAG_TYPE,
  STATUS_LABEL,
  STATUS_TAG_TYPE
} from '@/api/issue'
import { fetchTask, type Task } from '@/api/task'

const router = useRouter()
const store = useTaskStore()

// 列表数据
const issues = ref<Issue[]>([])
const total = ref(0)
const loading = ref(false)

// 任务标题缓存（taskId -> task）
const taskCache = ref(new Map<string, Task>())

// 筛选条件
const filters = reactive({
  mainTaskId: '' as string,
  status: '' as IssueStatus | '',
  severity: '' as IssueSeverity | '',
  taskId: '' as string,
  page: 1,
  pageSize: 50
})

// 创建/编辑对话框
const dialogVisible = ref(false)
const dialogMode = ref<'create' | 'edit'>('create')
const editingIssue = ref<Issue | null>(null)
const submitting = ref(false)

const form = reactive({
  taskId: '' as string,
  title: '',
  description: '',
  severity: 'normal' as IssueSeverity,
  acceptanceCriteria: '',
  acceptanceMode: 'ai_self' as 'ai_self' | 'user_spot' | 'user_manual'
})

// 严重级别选项
const severityOptions = [
  { label: '致命（阻断核心流程）', value: 'fatal' },
  { label: '严重（影响核心功能）', value: 'serious' },
  { label: '一般（影响次要功能）', value: 'normal' },
  { label: '建议（改进性建议）', value: 'suggestion' }
]

// 验收模式选项
const modeOptions = [
  { label: 'AI 自验（高效模式）', value: 'ai_self' },
  { label: '用户抽查', value: 'user_spot' },
  { label: '人工验收（可信模式）', value: 'user_manual' }
]

// 扁平化所有任务（用于关联任务选择）
const allTasksFlat = computed(() => {
  const result: Task[] = []
  const flatten = (taskList: Task[]) => {
    for (const t of taskList) {
      result.push(t)
      if (t.children?.length) flatten(t.children)
    }
  }
  flatten(store.tasks)
  return result
})

// 主任务列表（parentId 为空的顶层任务，用于主任务筛选）
const mainTasks = computed(() => store.tasks)

// 任务树数据（用于新建问题对话框的关联任务树形选择）
const taskTreeData = computed(() => store.tasks)

// el-tree-select 的属性映射
const treeProps = {
  label: 'title',
  children: 'children'
}

// 统计信息
const stats = computed(() => {
  const list = issues.value
  return {
    total: total.value,
    pending: list.filter((i) => i.status === 'pending').length,
    fixing: list.filter((i) => i.status === 'fixing').length,
    verified: list.filter((i) => i.status === 'verified').length,
    completed: list.filter((i) => i.status === 'completed').length,
    fatal: list.filter((i) => i.severity === 'fatal').length,
    serious: list.filter((i) => i.severity === 'serious').length
  }
})

// 获取关联任务标题
function getTaskTitle(taskId: string): string {
  // 先从缓存取
  if (taskCache.value.has(taskId)) {
    return taskCache.value.get(taskId)!.title
  }
  // 再从 store 扁平列表取
  const task = allTasksFlat.value.find((t) => t.id === taskId)
  if (task) {
    taskCache.value.set(taskId, task)
    return task.title
  }
  return '(已删除任务)'
}

// 加载列表
async function loadIssues() {
  loading.value = true
  try {
    const params: Record<string, unknown> = {
      sortBy: 'createdAt',
      order: 'DESC',
      page: filters.page,
      pageSize: filters.pageSize
    }
    if (filters.mainTaskId) params.mainTaskId = filters.mainTaskId
    if (filters.status) params.status = filters.status
    if (filters.severity) params.severity = filters.severity
    if (filters.taskId) params.taskId = filters.taskId

    const res: IssueListResponse = await fetchIssues(params)
    issues.value = res.items
    total.value = res.total
    // 预加载关联任务标题
    await preloadTaskTitles()
  } catch (err) {
    ElMessage.error(`加载问题列表失败: ${(err as Error).message}`)
  } finally {
    loading.value = false
  }
}

// 预加载关联任务标题
async function preloadTaskTitles() {
  const taskIds = new Set(issues.value.map((i) => i.taskId))
  for (const taskId of taskIds) {
    if (!taskCache.value.has(taskId)) {
      // 先从 store 查
      const localTask = allTasksFlat.value.find((t) => t.id === taskId)
      if (localTask) {
        taskCache.value.set(taskId, localTask)
        continue
      }
      // store 没有则请求 API
      try {
        const task = await fetchTask(taskId)
        taskCache.value.set(taskId, task)
      } catch {
        // 忽略，标题显示为(已删除任务)
      }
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

// 状态流转
async function handleStatusChange(issue: Issue, targetStatus: IssueStatus) {
  try {
    await updateIssueStatus(issue.id, targetStatus)
    ElMessage.success(`状态已更新为：${STATUS_LABEL[targetStatus]}`)
    await loadIssues()
  } catch (err) {
    ElMessage.error(`状态更新失败: ${(err as Error).message}`)
  }
}

// 跳转到关联任务
function handleGotoTask(taskId: string) {
  router.push(`/tasks/${taskId}`)
}

// 打开新建对话框
function handleOpenCreate() {
  dialogMode.value = 'create'
  editingIssue.value = null
  form.taskId = ''
  form.title = ''
  form.description = ''
  form.severity = 'normal'
  form.acceptanceCriteria = ''
  form.acceptanceMode = 'ai_self'
  dialogVisible.value = true
}

// 打开编辑对话框
function handleOpenEdit(issue: Issue) {
  dialogMode.value = 'edit'
  editingIssue.value = issue
  form.taskId = issue.taskId
  form.title = issue.title
  form.description = issue.description
  form.severity = issue.severity
  form.acceptanceCriteria = issue.acceptanceCriteria
  form.acceptanceMode = issue.acceptanceMode
  dialogVisible.value = true
}

// 提交表单
async function handleSubmit() {
  if (!form.title.trim()) {
    ElMessage.warning('请输入问题标题')
    return
  }
  if (!form.acceptanceCriteria.trim()) {
    ElMessage.warning('请输入验收标准')
    return
  }
  if (dialogMode.value === 'create' && !form.taskId) {
    ElMessage.warning('请选择关联任务')
    return
  }

  submitting.value = true
  try {
    if (dialogMode.value === 'create') {
      await createIssue({
        taskId: form.taskId,
        title: form.title,
        description: form.description,
        severity: form.severity,
        acceptanceCriteria: form.acceptanceCriteria,
        acceptanceMode: form.acceptanceMode
      })
      ElMessage.success('问题已创建')
    } else if (editingIssue.value) {
      await updateIssue(editingIssue.value.id, {
        title: form.title,
        description: form.description,
        severity: form.severity,
        acceptanceCriteria: form.acceptanceCriteria
      })
      ElMessage.success('问题已更新')
    }
    dialogVisible.value = false
    await loadIssues()
  } catch (err) {
    ElMessage.error(`操作失败: ${(err as Error).message}`)
  } finally {
    submitting.value = false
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

onMounted(() => {
  // 确保任务树已加载（用于主任务筛选和关联任务树形选择）
  if (store.tasks.length === 0) {
    store.loadTasks()
  }
  loadIssues()
})
</script>

<template>
  <div class="global-issue-list">
    <!-- 统计概览 -->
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
        v-model="filters.mainTaskId"
        placeholder="按主任务筛选"
        clearable
        filterable
        size="small"
        style="width: 220px"
        @change="handleFilterChange"
      >
        <el-option
          v-for="t in mainTasks"
          :key="t.id"
          :label="t.title"
          :value="t.id"
        />
      </el-select>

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
      <el-button type="primary" :icon="Plus" size="small" @click="handleOpenCreate">
        新建问题
      </el-button>
    </div>

    <!-- 问题卡片列表 -->
    <div v-loading="loading" class="issue-cards">
      <div
        v-for="(item, index) in issues"
        :key="item.id"
        class="issue-card"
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
            <div class="issue-card-actions">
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
              <el-tooltip content="编辑" placement="top">
                <el-button
                  :icon="Edit"
                  size="small"
                  text
                  @click="handleOpenEdit(item)"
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
          <!-- 关联任务 -->
          <div class="issue-task-link" @click="handleGotoTask(item.taskId)">
            <el-icon><Link /></el-icon>
            <span>{{ getTaskTitle(item.taskId) }}</span>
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
    </div>

    <!-- 新建/编辑对话框 -->
    <el-dialog
      v-model="dialogVisible"
      :title="dialogMode === 'create' ? '新建问题' : '编辑问题'"
      width="600px"
    >
      <el-form :model="form" label-width="100px" label-position="right">
        <el-form-item v-if="dialogMode === 'create'" label="关联任务" required>
          <el-tree-select
            v-model="form.taskId"
            :data="taskTreeData"
            :props="treeProps"
            node-key="id"
            filterable
            check-strictly
            default-expand-all
            placeholder="请选择关联任务"
            style="width: 100%"
          />
        </el-form-item>

        <el-form-item v-else label="关联任务">
          <el-input :model-value="getTaskTitle(form.taskId)" disabled />
        </el-form-item>

        <el-form-item label="问题标题" required>
          <el-input v-model="form.title" placeholder="请输入问题简要描述" />
        </el-form-item>

        <el-form-item label="严重级别">
          <el-select v-model="form.severity" style="width: 100%">
            <el-option
              v-for="opt in severityOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="详细描述">
          <el-input
            v-model="form.description"
            type="textarea"
            :rows="4"
            placeholder="请输入问题的完整上下文"
          />
        </el-form-item>

        <el-form-item label="验收标准" required>
          <el-input
            v-model="form.acceptanceCriteria"
            type="textarea"
            :rows="3"
            placeholder="判定修复是否成功的具体条件"
          />
        </el-form-item>

        <el-form-item v-if="dialogMode === 'create'" label="验收模式">
          <el-select v-model="form.acceptanceMode" style="width: 100%">
            <el-option
              v-for="opt in modeOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="handleSubmit">
          {{ dialogMode === 'create' ? '创建' : '保存' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.global-issue-list {
  width: 100%;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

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

.filter-bar {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.issue-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 60px;
  flex: 1;
  overflow-y: auto;
}

.issue-card {
  padding: 10px 12px;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  transition: all 0.2s;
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

.issue-task-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  margin-left: 30px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--primary-color, #409eff);
  background-color: rgba(64, 158, 255, 0.08);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.2s;
  align-self: flex-start;
}

.issue-task-link:hover {
  background-color: rgba(64, 158, 255, 0.16);
  text-decoration: underline;
}

.pagination-bar {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
}
</style>
