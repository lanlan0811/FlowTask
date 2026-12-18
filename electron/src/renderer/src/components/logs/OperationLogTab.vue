<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Back, ArrowDown, Warning } from '@element-plus/icons-vue'
import {
  fetchOperationLogs,
  rollbackOperationLog,
  checkOperationLogHealth,
  type OperationLog,
  type OperationLogSource,
  type OperationLogHealth
} from '@/api/operation-log'

// ===== 状态 =====
const logs = ref<OperationLog[]>([])
const loading = ref(false)
const rolling = ref<string | null>(null)
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const hasMore = computed(() => logs.value.length < total.value)

// 健康检查状态
const health = ref<OperationLogHealth | null>(null)
const healthLoading = ref(false)
let healthCheckTimer: ReturnType<typeof setInterval> | null = null
let sseUnsubscribe: (() => void) | null = null

// 筛选器
const filterSource = ref<OperationLogSource | ''>('')
const filterOperationType = ref('')
const filterTaskId = ref('')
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
  issue_change: '问题/验收标准变更',
  progress_recalc: '进度重算'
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
    issue_change: 'info',
    progress_recalc: 'info'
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
      taskId: filterTaskId.value || undefined,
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
watch([filterSource, filterOperationType, filterDateRange, filterTaskId], () => {
  loadLogs(true)
})

// ===== 健康检查 =====
async function loadHealth() {
  healthLoading.value = true
  try {
    health.value = await checkOperationLogHealth()
  } catch {
    // 健康检查失败不弹错误，仅静默
  } finally {
    healthLoading.value = false
  }
}

function startHealthCheckTimer() {
  // 每 60 秒探测一次健康状态
  healthCheckTimer = setInterval(loadHealth, 60000)
}

function stopHealthCheckTimer() {
  if (healthCheckTimer) {
    clearInterval(healthCheckTimer)
    healthCheckTimer = null
  }
}

/** SSE 实时告警：日志写入失败时立即刷新健康状态并提示 */
function handleOperationLogError() {
  loadHealth()
  ElMessage.warning('操作日志写入失败，请检查日志系统健康状态')
}

function subscribeSseError() {
  const api = (window as any).api
  if (api?.onOperationLogError) {
    sseUnsubscribe = api.onOperationLogError(handleOperationLogError)
  }
}

function unsubscribeSseError() {
  if (sseUnsubscribe) {
    sseUnsubscribe()
    sseUnsubscribe = null
  }
}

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
      const err = action as any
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
  } catch (e: any) {
    // 检查是否为需要二次确认的错误
    try {
      const errData = JSON.parse(e?.message?.replace(/^API Error \d+: /, '') || '{}')
      if (errData.changedCoreFields) {
        const fieldLabels = errData.changedCoreFields
          .map((f: string) => CORE_FIELD_LABELS[f] || f)
          .join('、')
        ElMessage.warning(`回滚涉及核心字段变更：${fieldLabels}，请在确认弹窗中再次确认`)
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
        rolling.value = logId
        await rollbackOperationLog(logId, { requireConfirm: true })
        ElMessage.success('回滚成功')
        await loadLogs(true)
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
  loadHealth()
  startHealthCheckTimer()
  subscribeSseError()
})

onUnmounted(() => {
  stopHealthCheckTimer()
  unsubscribeSseError()
})
</script>

<template>
  <div class="operation-log-tab">
    <!-- 健康状态告警 -->
    <div v-if="health && !health.healthy" class="health-alert">
      <el-icon><Warning /></el-icon>
      <span class="alert-text">
        操作日志系统异常：
        <template v-if="!health.tableExists">日志表不存在</template>
        <template v-else-if="!health.lastWriteOk">最近写入失败：{{ health.lastError || '未知错误' }}</template>
        <template v-else>状态异常</template>
      </span>
      <el-button text size="small" :loading="healthLoading" @click="loadHealth">重新检查</el-button>
    </div>

    <!-- 筛选器 -->
    <div class="filter-bar">
      <el-input
        v-model="filterTaskId"
        placeholder="任务 ID 筛选"
        clearable
        size="small"
        style="width: 200px"
      />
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
        style="width: 140px"
      >
        <el-option label="创建" value="create" />
        <el-option label="更新" value="update" />
        <el-option label="删除" value="delete" />
        <el-option label="验收" value="accept" />
        <el-option label="状态变更" value="status_change" />
        <el-option label="回滚" value="rollback" />
        <el-option label="问题变更" value="issue_change" />
        <el-option label="进度重算" value="progress_recalc" />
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
      <div class="empty-desc">所有操作记录将在这里展示（来源：MCP / 用户 / AI）</div>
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
            <el-tag
              :type="getSourceInfo(log.source as OperationLogSource).type as any"
              size="small"
              effect="dark"
            >
              {{ getSourceInfo(log.source as OperationLogSource).label }}
            </el-tag>
            <el-tag :type="getOperationTypeTagType(log.operationType)" size="small" effect="plain">
              {{ getOperationTypeLabel(log.operationType) }}
            </el-tag>
            <span v-if="log.operator" class="log-operator">{{ log.operator }}</span>
            <span v-if="log.description" class="log-desc">{{ log.description }}</span>
          </div>
          <div class="log-meta">
            <span class="log-task-id" :title="log.taskId">任务: {{ log.taskId.slice(0, 8) }}...</span>
            <span class="log-time">{{ formatTime(log.createdAt) }}</span>
            <el-icon class="expand-icon" :class="{ rotated: expandedId === log.id }">
              <svg viewBox="0 0 1024 1024" width="12" height="12"><path fill="currentColor" d="M340.864 149.312a30.592 30.592 0 0 0 0 42.752L652.736 512 340.864 831.872a30.592 30.592 0 0 0 0 42.752 29.12 29.12 0 0 0 41.728 0L714.24 534.336a32 32 0 0 0 0-44.672L382.592 149.376a29.12 29.12 0 0 0-41.728 0z"/></svg>
            </el-icon>
          </div>
        </div>

        <!-- 展开详情：字段级 diff -->
        <div v-if="expandedId === log.id" class="log-detail">
          <div class="detail-row">
            <span class="detail-label">完整任务 ID</span>
            <span class="detail-value">{{ log.taskId }}</span>
          </div>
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
.operation-log-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

/* 健康告警 */
.health-alert {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 8px;
  background: var(--el-color-danger-light-9);
  border: 1px solid var(--el-color-danger-light-5);
  border-radius: 4px;
  color: var(--el-color-danger);
  font-size: 13px;
}

.health-alert .alert-text {
  flex: 1;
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
  gap: 12px;
}

.log-task-id {
  font-size: 11px;
  color: var(--text-secondary);
  font-family: monospace;
}

.log-time {
  font-size: 11px;
  color: var(--text-secondary);
  margin-left: auto;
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

.detail-row {
  margin-bottom: 8px;
}

.detail-label {
  font-size: 12px;
  color: var(--text-secondary);
  display: block;
  margin-bottom: 4px;
}

.detail-value {
  font-size: 12px;
  color: var(--text-primary);
  font-family: monospace;
  word-break: break-all;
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
  .filter-bar .el-date-picker,
  .filter-bar .el-input {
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
