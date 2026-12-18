<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useAILogStore } from '@/stores/ai-log'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Warning, Back, Delete } from '@element-plus/icons-vue'

const logStore = useAILogStore()

const expandedId = ref<string | null>(null)
const filterType = ref('')

const operationTypeMap: Record<string, string> = {
  create: '创建',
  update: '更新',
  query: '查询',
  decompose: '拆解',
  recommend: '推荐',
  rollback: '回滚',
  undo: '撤回'
}

const targetTypeMap: Record<string, string> = {
  task: '任务',
  project: '项目'
}

const filteredLogs = computed(() => {
  if (!filterType.value) return logStore.logs
  return logStore.logs.filter(log => log.operationType === filterType.value)
})

function formatTime(timestamp: string): string {
  const d = new Date(timestamp)
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${month}-${day} ${h}:${m}:${s}`
}

function getTypeLabel(type: string): string {
  return operationTypeMap[type] || type
}

function getTargetLabel(type: string): string {
  return targetTypeMap[type] || type
}

function getTypeTagType(type: string): string {
  const map: Record<string, string> = {
    create: 'success',
    update: 'warning',
    query: 'info',
    decompose: '',
    recommend: '',
    rollback: 'danger',
    undo: 'danger'
  }
  return map[type] || 'info'
}

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id
}

function formatJsonData(data: string | null): string {
  if (!data) return '-'
  try {
    return JSON.stringify(JSON.parse(data), null, 2)
  } catch {
    return data
  }
}

async function handleRollback(logId: string) {
  try {
    await ElMessageBox.confirm(
      '回滚将恢复到操作前的状态，当前数据可能被覆盖。确定要回滚吗？',
      '确认回滚',
      {
        confirmButtonText: '确定回滚',
        cancelButtonText: '取消',
        type: 'warning'
      }
    )
    await logStore.rollback(logId)
    ElMessage.success('回滚成功')
  } catch {
    // cancelled
  }
}

async function handleUndo(logId: string) {
  try {
    await ElMessageBox.confirm(
      '撤回操作会记录一条撤回日志，但不会修改任务数据。确定要撤回吗？',
      '确认撤回',
      {
        confirmButtonText: '确定撤回',
        cancelButtonText: '取消',
        type: 'warning'
      }
    )
    await logStore.undo(logId)
    ElMessage.success('撤回成功')
  } catch {
    // cancelled
  }
}

async function handleRefresh() {
  await logStore.loadLogs()
}

async function handleClearAll() {
  if (logStore.logs.length === 0) {
    ElMessage.info('暂无日志可清空')
    return
  }
  try {
    await ElMessageBox.confirm(
      '清空后所有操作日志和关联快照将被永久删除，此操作不可恢复。确定要清空吗？',
      '确认清空',
      {
        confirmButtonText: '确定清空',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger'
      }
    )
  } catch {
    return // 用户取消
  }
  try {
    await logStore.clearAll()
    ElMessage.success('日志已清空')
  } catch (e: any) {
    ElMessage.error(e?.message || '清空失败')
  }
}

onMounted(() => {
  logStore.loadLogs()
})
</script>

<template>
  <div class="ai-log-view">
    <!-- Header -->
    <div class="log-header">
      <div class="header-left">
        <el-select
          v-model="filterType"
          placeholder="操作类型"
          clearable
          size="default"
          style="width: 120px"
        >
          <el-option label="创建" value="create" />
          <el-option label="更新" value="update" />
          <el-option label="查询" value="query" />
          <el-option label="拆解" value="decompose" />
          <el-option label="推荐" value="recommend" />
          <el-option label="回滚" value="rollback" />
          <el-option label="撤回" value="undo" />
        </el-select>
        <span class="log-count">共 {{ logStore.total }} 条记录</span>
        <el-button :icon="Refresh" text size="small" @click="handleRefresh" :loading="logStore.loading" />
      </div>
      <el-button :icon="Delete" text size="default" type="danger" @click="handleClearAll" :disabled="logStore.logs.length === 0">
        清空
      </el-button>
    </div>

    <!-- Loading -->
    <div v-if="logStore.loading && logStore.logs.length === 0" class="loading-state">
      <el-icon class="is-loading" :size="24"><Refresh /></el-icon>
      <span>加载中...</span>
    </div>

    <!-- Empty -->
    <div v-else-if="filteredLogs.length === 0" class="empty-state">
      <div class="empty-icon">📋</div>
      <div class="empty-title">暂无操作日志</div>
      <div class="empty-desc">AI 操作记录将在这里显示</div>
    </div>

    <!-- Log List -->
    <div v-else class="log-list">
      <div
        v-for="log in filteredLogs"
        :key="log.id"
        class="log-item"
        :class="{ expanded: expandedId === log.id, rollback: log.isRollback }"
      >
        <div class="log-main" @click="toggleExpand(log.id)">
          <div class="log-left">
            <el-tag
              :type="getTypeTagType(log.operationType)"
              size="small"
              effect="plain"
            >
              {{ getTypeLabel(log.operationType) }}
            </el-tag>
            <span class="log-target">{{ getTargetLabel(log.targetType) }}</span>
            <span v-if="log.description" class="log-desc">{{ log.description }}</span>
          </div>
          <div class="log-right">
            <span class="log-time">{{ formatTime(log.timestamp) }}</span>
            <el-tag
              v-if="log.isRollback"
              type="danger"
              size="small"
              effect="dark"
            >
              已回滚
            </el-tag>
            <el-icon class="expand-icon" :class="{ rotated: expandedId === log.id }">
              <svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M340.864 149.312a30.592 30.592 0 0 0 0 42.752L652.736 512 340.864 831.872a30.592 30.592 0 0 0 0 42.752 29.12 29.12 0 0 0 41.728 0L714.24 534.336a32 32 0 0 0 0-44.672L382.592 149.376a29.12 29.12 0 0 0-41.728 0z"/></svg>
            </el-icon>
          </div>
        </div>

        <!-- Expanded Detail -->
        <div v-if="expandedId === log.id" class="log-detail">
          <div class="detail-row">
            <span class="detail-label">目标 ID</span>
            <span class="detail-value">{{ log.targetId }}</span>
          </div>
          <div v-if="log.beforeData" class="detail-row">
            <span class="detail-label">操作前数据</span>
            <pre class="detail-json">{{ formatJsonData(log.beforeData) }}</pre>
          </div>
          <div v-if="log.afterData" class="detail-row">
            <span class="detail-label">操作后数据</span>
            <pre class="detail-json">{{ formatJsonData(log.afterData) }}</pre>
          </div>
          <div v-if="log.snapshotId" class="detail-row">
            <span class="detail-label">快照 ID</span>
            <span class="detail-value">{{ log.snapshotId }}</span>
          </div>
          <div class="detail-actions">
            <el-button
              v-if="log.operationType !== 'undo' && !log.isRollback"
              type="warning"
              size="small"
              plain
              :icon="Back"
              @click.stop="handleUndo(log.id)"
            >
              撤回
            </el-button>
            <el-button
              v-if="log.snapshotId && !log.isRollback"
              type="danger"
              size="small"
              plain
              :icon="Warning"
              @click.stop="handleRollback(log.id)"
            >
              回滚此操作
            </el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-log-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: var(--card-bg);
  border-radius: 8px;
  border: 1px solid var(--border-color);
  overflow: hidden;
}

.log-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.log-count {
  font-size: 13px;
  color: var(--text-secondary);
}

/* Loading */
.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 14px;
}

/* Empty */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-secondary);
  gap: 8px;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 8px;
}

.empty-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 13px;
}

/* Log List */
.log-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}

.log-item {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 6px;
  transition: all 0.2s;
  overflow: hidden;
}

.log-item:hover {
  border-color: var(--primary-color-light);
}

.log-item.rollback {
  opacity: 0.65;
}

.log-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  cursor: pointer;
  gap: 8px;
  min-width: 0;
}

.log-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
}

.log-target {
  font-size: 13px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.log-desc {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.log-time {
  font-size: 12px;
  color: var(--text-secondary);
}

.expand-icon {
  transition: transform 0.2s;
  color: var(--text-secondary);
}

.expand-icon.rotated {
  transform: rotate(90deg);
}

/* Detail */
.log-detail {
  padding: 0 12px 12px;
  border-top: 1px solid var(--border-color);
  animation: slide-down 0.2s ease;
}

@keyframes slide-down {
  from { opacity: 0; max-height: 0; }
  to { opacity: 1; max-height: 500px; }
}

.detail-row {
  margin-top: 10px;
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

.detail-json {
  font-size: 12px;
  background-color: var(--bg-color);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 8px;
  margin: 0;
  max-height: 200px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.5;
  color: var(--text-primary);
}

.detail-actions {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
