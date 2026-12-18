<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Back, ArrowDown } from '@element-plus/icons-vue'
import {
  fetchOperationLogs,
  rollbackOperationLog,
  type OperationLog,
  type OperationLogSource
} from '@/api/operation-log'

const props = defineProps<{
  taskId: string
}>()

const emit = defineEmits<{
  (e: 'refresh'): void
}>()

// ===== 状态 =====
const logs = ref<OperationLog[]>([])
const loading = ref(false)
const rolling = ref<string | null>(null)
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const hasMore = computed(() => logs.value.length < total.value)

// 筛选器
const filterSource = ref<OperationLogSource | ''>('')
const filterOperationType = ref('')
const filterDateRange = ref<[string, string] | null>(null)

// 展开详情
const expandedId = ref<string | null>(null)

// ===== 映射 =====
const operationTypeMap: Record<string, string> = {
  create: '创建',
  update: '更新',
  delete: '删除',
  accept: '验收',
  status_change: '状态变更',
  rollback: '回滚',
  issue_change: '问题/验收标准变更'
}

const sourceMap: Record<OperationLogSource, { label: string; type: string }> = {
  mcp: { label: 'MCP', type: 'primary' },
  user: { label: '用户', type: 'success' },
  ai: { label: 'AI', type: 'warning' }
}

function getOperationTypeLabel(type: string): string {
  return operationTypeMap[type] || type
}

function getOperationTypeTagType(type: string): string {
  const map: Record<string, string> = {
    create: 'success',
    update: 'warning',
    delete: 'danger',
    accept: 'success',
    status_change: 'warning',
    rollback: 'danger',
    issue_change: 'info'
  }
  return map[type] || 'info'
}

function getSourceInfo(source: OperationLogSource) {
  return sourceMap[source] || { label: source, type: 'info' }
}

function formatTime(timestamp: string): string {
  const d = new Date(timestamp)
  const y = d.getFullYear()
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${y}-${month}-${day} ${h}:${m}:${s}`
}

function formatSnapshot(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** 计算字段级 diff（仅展示有差异的字段） */
function computeDiff(log: OperationLog): { field: string; before: unknown; after: unknown }[] {
  const before = formatSnapshot(log.beforeSnapshot)
  const after = formatSnapshot(log.afterSnapshot)
  if (!before && !after) return []
  if (!before) {
    return Object.entries(after!).map(([k, v]) => ({ field: k, before: null, after: v }))
  }
  if (!after) {
    return Object.entries(before).map(([k, v]) => ({ field: k, before: v, after: null }))
  }
  const allKeys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))
  const result: { field: string; before: unknown; after: unknown }[] = []
  for (const k of allKeys) {
    const b = before[k]
    const a = after[k]
    if (JSON.stringify(b) !== JSON.stringify(a)) {
      result.push({ field: k, before: b, after: a })
    }
  }
  return result
}

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id
}

// ===== 加载数据 =====
async function loadLogs(reset = false) {
  if (reset) {
    page.value = 1
    logs.value = []
  }
  loading.value = true
  try {
    const res = await fetchOperationLogs({
      taskId: props.taskId,
      source: filterSource.value || undefined,
      operationType: filterOperationType.value || undefined,
      startTime: filterDateRange.value?.[0] || undefined,
      endTime: filterDateRange.value?.[1] || undefined,
      page: page.value,
      pageSize: pageSize.value
    })
    if (reset) {
      logs.value = res.items
    } else {
      logs.value.push(...res.items)
    }
    total.value = res.total
  } catch (e: any) {
    ElMessage.error(e?.message || '加载操作日志失败')
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (!hasMore.value || loading.value) return
  page.value += 1
  await loadLogs(false)
}

// 筛选变化时重新加载
watch([filterSource, filterOperationType, filterDateRange], () => {
  loadLogs(true)
})

// 任务 ID 变化时重新加载
watch(
  () => props.taskId,
  () => loadLogs(true)
)

// ===== 回滚 =====
const CORE_FIELDS = ['title', 'parentId', 'acceptanceCriteria', 'executionOrder']
const CORE_FIELD_LABELS: Record<string, string> = {
  title: '任务标题',
  parentId: '父任务归属',
  acceptanceCriteria: '验收标准',
  executionOrder: '执行顺序'
}

async function handleRollback(log: OperationLog) {
  // delete 类型日志不可回滚
  if (log.operationType === 'delete') {
    ElMessage.warning('删除类型的日志不可回滚')
    return
  }
  if (!log.afterSnapshot) {
    ElMessage.warning('该日志无变更后快照，无法回滚')
    return
  }

  // 计算核心字段差异
  const diff = computeDiff(log)
  const changedCoreFields = diff
    .filter((d) => CORE_FIELDS.includes(d.field))
    .map((d) => d.field)

  try {
    if (changedCoreFields.length > 0) {
      // 核心字段变更需二次确认
      const fieldLabels = changedCoreFields.map((f) => CORE_FIELD_LABELS[f] || f).join('、')
      await ElMessageBox.confirm(
        `即将变更核心字段：${fieldLabels}，此操作可能影响任务结构，请二次确认是否回滚？`,
        '核心字段回滚确认',
        {
          confirmButtonText: '确认回滚',
          cancelButtonText: '取消',
          type: 'warning',
          confirmButtonClass: 'el-button--danger'
        }
      )
      // 二次确认通过，执行回滚（带 requireConfirm=true）
      await doRollback(log.id, true)
    } else {
      // 非核心字段变更，普通确认
      await ElMessageBox.confirm(
        `确定要将任务回滚到「${getOperationTypeLabel(log.operationType)}」操作后的状态吗？当前数据将被覆盖。`,
        '确认回滚',
        {
          confirmButtonText: '确定回滚',
          cancelButtonText: '取消',
          type: 'warning'
        }
      )
      await doRollback(log.id, false)
    }
  } catch (action) {
    // 用户取消
    if (action !== 'cancel' && action !== 'close') {
      // 实际请求错误
      const err = action as any
      // 检查是否为需要二次确认的错误
      if (err?.changedCoreFields) {
        ElMessage.warning(`需二次确认的核心字段: ${err.changedCoreFields.join(', ')}`)
      } else {
        ElMessage.error(err?.message || '回滚失败')
      }
    }
  }
}

async function doRollback(logId: string, requireConfirm: boolean) {
  rolling.value = logId
  try {
    await rollbackOperationLog(logId, { requireConfirm })
    ElMessage.success('回滚成功')
    await loadLogs(true)
    emit('refresh')
  } catch (e: any) {
    // 检查是否为需要二次确认的错误
    try {
      const errData = JSON.parse(e?.message?.replace(/^API Error \d+: /, '') || '{}')
      if (errData.changedCoreFields) {
        const fieldLabels = errData.changedCoreFields
          .map((f: string) => CORE_FIELD_LABELS[f] || f)
          .join('、')
        ElMessage.warning(`回滚涉及核心字段变更：${fieldLabels}，请在确认弹窗中再次确认`)
        // 重新弹窗要求二次确认
        await ElMessageBox.confirm(
          `即将变更核心字段：${fieldLabels}，此操作可能影响任务结构，请二次确认是否回滚？`,
          '核心字段回滚确认',
          {
            confirmButtonText: '确认回滚',
            cancelButtonText: '取消',
            type: 'warning',
            confirmButtonClass: 'el-button--danger'
          }
        )
        // 二次确认通过，再次调用
        rolling.value = logId
        await rollbackOperationLog(logId, { requireConfirm: true })
        ElMessage.success('回滚成功')
        await loadLogs(true)
        emit('refresh')
      } else {
        ElMessage.error(e?.message || '回滚失败')
      }
    } catch {
      ElMessage.error(e?.message || '回滚失败')
    }
  } finally {
    rolling.value = null
  }
}

onMounted(() => {
  loadLogs(true)
})
</script>

<template>
  <div class="task-op-log-panel">
    <!-- 筛选器 -->
    <div class="filter-bar">
      <el-select
        v-model="filterSource"
        placeholder="来源"
        clearable
        size="small"
        style="width: 100px"
      >
        <el-option label="MCP" value="mcp" />
        <el-option label="用户" value="user" />
        <el-option label="AI" value="ai" />
      </el-select>
      <el-select
        v-model="filterOperationType"
        placeholder="操作类型"
        clearable
        size="small"
        style="width: 130px"
      >
        <el-option label="创建" value="create" />
        <el-option label="更新" value="update" />
        <el-option label="删除" value="delete" />
        <el-option label="验收" value="accept" />
        <el-option label="状态变更" value="status_change" />
        <el-option label="回滚" value="rollback" />
        <el-option label="问题变更" value="issue_change" />
      </el-select>
      <el-date-picker
        v-model="filterDateRange"
        type="datetimerange"
        range-separator="至"
        start-placeholder="开始时间"
        end-placeholder="结束时间"
        size="small"
        style="width: 340px"
      />
      <span class="log-count">共 {{ total }} 条</span>
      <el-button
        :icon="Refresh"
        text
        size="small"
        :loading="loading"
        @click="loadLogs(true)"
      />
    </div>

    <!-- 加载中（首次加载） -->
    <div v-if="loading && logs.length === 0" class="state-block">
      <el-icon class="is-loading" :size="24"><Refresh /></el-icon>
      <span>加载中...</span>
    </div>

    <!-- 空状态 -->
    <div v-else-if="logs.length === 0" class="state-block empty">
      <div class="empty-icon">📋</div>
      <div class="empty-title">暂无操作日志</div>
      <div class="empty-desc">该任务的所有操作记录将在这里展示</div>
    </div>

    <!-- 时间轴列表 -->
    <div v-else class="log-timeline">
      <div
        v-for="log in logs"
        :key="log.id"
        class="log-item"
        :class="{ expanded: expandedId === log.id }"
      >
        <!-- 时间轴节点 -->
        <div class="timeline-dot" :class="`dot-${getOperationTypeTagType(log.operationType)}`" />

        <!-- 主内容 -->
        <div class="log-main" @click="toggleExpand(log.id)">
          <div class="log-header-row">
            <el-tag :type="getOperationTypeTagType(log.operationType)" size="small" effect="plain">
              {{ getOperationTypeLabel(log.operationType) }}
            </el-tag>
            <el-tag
              :type="getSourceInfo(log.source as OperationLogSource).type as any"
              size="small"
              effect="dark"
            >
              {{ getSourceInfo(log.source as OperationLogSource).label }}
            </el-tag>
            <span v-if="log.operator" class="log-operator">{{ log.operator }}</span>
            <span v-if="log.description" class="log-desc">{{ log.description }}</span>
          </div>
          <div class="log-meta">
            <span class="log-time">{{ formatTime(log.createdAt) }}</span>
            <el-icon class="expand-icon" :class="{ rotated: expandedId === log.id }">
              <svg viewBox="0 0 1024 1024" width="12" height="12"><path fill="currentColor" d="M340.864 149.312a30.592 30.592 0 0 0 0 42.752L652.736 512 340.864 831.872a30.592 30.592 0 0 0 0 42.752 29.12 29.12 0 0 0 41.728 0L714.24 534.336a32 32 0 0 0 0-44.672L382.592 149.376a29.12 29.12 0 0 0-41.728 0z"/></svg>
            </el-icon>
          </div>
        </div>

        <!-- 展开详情：字段级 diff -->
        <div v-if="expandedId === log.id" class="log-detail">
          <div v-if="computeDiff(log).length === 0" class="no-diff">无字段级变更</div>
          <div v-else class="diff-list">
            <div v-for="d in computeDiff(log)" :key="d.field" class="diff-item">
              <span class="diff-field" :class="{ 'core-field': CORE_FIELDS.includes(d.field) }">
                {{ CORE_FIELD_LABELS[d.field] || d.field }}
                <span v-if="CORE_FIELDS.includes(d.field)" class="core-badge">核心</span>
              </span>
              <div class="diff-values">
                <div class="diff-before">
                  <span class="diff-label">前:</span>
                  <code>{{ d.before === null ? 'null' : JSON.stringify(d.before) }}</code>
                </div>
                <div class="diff-after">
                  <span class="diff-label">后:</span>
                  <code>{{ d.after === null ? 'null' : JSON.stringify(d.after) }}</code>
                </div>
              </div>
            </div>
          </div>

          <!-- 回滚按钮 -->
          <div class="detail-actions">
            <el-button
              v-if="log.operationType !== 'delete' && log.afterSnapshot"
              type="danger"
              size="small"
              plain
              :icon="Back"
              :loading="rolling === log.id"
              @click.stop="handleRollback(log)"
            >
              回滚到此版本
            </el-button>
          </div>
        </div>
      </div>

      <!-- 加载更多 -->
      <div v-if="hasMore" class="load-more">
        <el-button
          :icon="ArrowDown"
          text
          size="small"
          :loading="loading"
          @click="loadMore"
        >
          加载更多
        </el-button>
      </div>
      <div v-else-if="logs.length > 0" class="no-more">没有更多了</div>
    </div>
  </div>
</template>

<style scoped>
.task-op-log-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

/* 筛选器 */
.filter-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0 12px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.log-count {
  font-size: 12px;
  color: var(--text-secondary);
  margin-left: auto;
}

/* 状态块 */
.state-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 14px;
}

.state-block.empty {
  gap: 4px;
}

.empty-icon {
  font-size: 40px;
  margin-bottom: 4px;
}

.empty-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 12px;
}

/* 时间轴 */
.log-timeline {
  flex: 1;
  overflow-y: auto;
  padding-right: 4px;
  position: relative;
}

.log-item {
  position: relative;
  padding: 8px 12px 8px 24px;
  margin-bottom: 4px;
  border-radius: 6px;
  transition: background 0.2s;
}

.log-item:hover {
  background: var(--bg-color);
}

.log-item.expanded {
  background: var(--bg-color);
}

/* 时间轴竖线 */
.log-item::before {
  content: '';
  position: absolute;
  left: 7px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--border-color);
}

.log-item:first-child::before {
  top: 12px;
}

.log-item:last-child::before {
  bottom: auto;
  height: 12px;
}

/* 时间轴节点 */
.timeline-dot {
  position: absolute;
  left: 4px;
  top: 14px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--primary-color);
  z-index: 1;
}

.dot-success { background: var(--el-color-success); }
.dot-warning { background: var(--el-color-warning); }
.dot-danger { background: var(--el-color-danger); }
.dot-info { background: var(--el-color-info); }

/* 主内容 */
.log-main {
  cursor: pointer;
}

.log-header-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.log-operator {
  font-size: 12px;
  color: var(--text-secondary);
}

.log-desc {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.log-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.log-time {
  font-size: 11px;
  color: var(--text-secondary);
}

.expand-icon {
  transition: transform 0.2s;
  color: var(--text-secondary);
}

.expand-icon.rotated {
  transform: rotate(90deg);
}

/* 详情展开 */
.log-detail {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border-color);
  animation: slide-down 0.2s ease;
}

@keyframes slide-down {
  from { opacity: 0; max-height: 0; }
  to { opacity: 1; max-height: 600px; }
}

.no-diff {
  font-size: 12px;
  color: var(--text-secondary);
  font-style: italic;
}

.diff-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.diff-item {
  display: flex;
  gap: 8px;
  font-size: 12px;
}

.diff-field {
  flex-shrink: 0;
  width: 110px;
  color: var(--text-primary);
  font-weight: 500;
  padding-top: 2px;
}

.diff-field.core-field {
  color: var(--el-color-danger);
}

.core-badge {
  display: inline-block;
  font-size: 10px;
  padding: 1px 4px;
  margin-left: 4px;
  background: var(--el-color-danger);
  color: #fff;
  border-radius: 2px;
  font-weight: normal;
}

.diff-values {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.diff-before,
.diff-after {
  display: flex;
  gap: 4px;
  align-items: flex-start;
}

.diff-label {
  flex-shrink: 0;
  color: var(--text-secondary);
  font-size: 11px;
}

.diff-before code {
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}

.diff-after code {
  color: var(--el-color-success);
  background: var(--el-color-success-light-9);
}

code {
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 3px;
  word-break: break-all;
  white-space: pre-wrap;
}

.detail-actions {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
}

/* 加载更多 */
.load-more,
.no-more {
  text-align: center;
  padding: 12px 0;
  color: var(--text-secondary);
  font-size: 12px;
}

/* 响应式 */
@media (max-width: 768px) {
  .filter-bar {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }
  .filter-bar .el-select,
  .filter-bar .el-date-picker {
    width: 100% !important;
  }
  .log-count {
    margin-left: 0;
    text-align: center;
  }
  .diff-item {
    flex-direction: column;
    gap: 4px;
  }
  .diff-field {
    width: auto;
  }
}
</style>
