<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRequestLogStore } from '@/stores/request-log'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Delete } from '@element-plus/icons-vue'

const logStore = useRequestLogStore()

const expandedId = ref<string | null>(null)
const filterStatus = ref('')
const filterCategory = ref('')

const filteredLogs = computed(() => {
  return logStore.logs.filter(log => {
    if (filterStatus.value && log.status !== filterStatus.value) return false
    if (filterCategory.value && (log.category || 'other') !== filterCategory.value) return false
    return true
  })
})

function formatTime(timestamp: number): string {
  const d = new Date(timestamp)
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${month}-${day} ${h}:${m}:${s}`
}

function getStatusLabel(status: string): string {
  const map: Record<string, string> = {
    pending: '进行中',
    success: '成功',
    error: '错误',
    timeout: '超时'
  }
  return map[status] || status
}

function getStatusTagType(status: string): string {
  const map: Record<string, string> = {
    pending: 'info',
    success: 'success',
    error: 'danger',
    timeout: 'warning'
  }
  return map[status] || 'info'
}

function getCategoryLabel(category: string | undefined): string {
  const map: Record<string, string> = {
    ai_chat: 'AI 对话',
    brainstorm: '头脑风暴',
    ai_task: 'AI 调度',
    other: '其他'
  }
  return map[category || 'other'] || '其他'
}

function getCategoryTagType(category: string | undefined): string {
  const map: Record<string, string> = {
    ai_chat: '',
    brainstorm: 'warning',
    ai_task: 'success',
    other: 'info'
  }
  return map[category || 'other'] ?? 'info'
}

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id
}

function formatJson(data: unknown): string {
  if (data === null || data === undefined) return '-'
  try {
    return JSON.stringify(data, null, 2)
  } catch {
    return String(data)
  }
}

function handleClearAll() {
  if (logStore.logs.length === 0) {
    ElMessage.info('暂无日志可清空')
    return
  }
  ElMessageBox.confirm(
    '清空后所有请求日志将被永久删除，此操作不可恢复。确定要清空吗？',
    '确认清空',
    {
      confirmButtonText: '确定清空',
      cancelButtonText: '取消',
      type: 'warning',
      confirmButtonClass: 'el-button--danger'
    }
  ).then(() => {
    logStore.clearAll()
    ElMessage.success('日志已清空')
  }).catch(() => {})
}
</script>

<template>
  <div class="request-log-view">
    <!-- Header -->
    <div class="log-header">
      <div class="header-left">
        <el-select
          v-model="filterStatus"
          placeholder="状态筛选"
          clearable
          size="default"
          style="width: 120px"
        >
          <el-option label="进行中" value="pending" />
          <el-option label="成功" value="success" />
          <el-option label="错误" value="error" />
          <el-option label="超时" value="timeout" />
        </el-select>
        <el-select
          v-model="filterCategory"
          placeholder="类别筛选"
          clearable
          size="default"
          style="width: 130px"
        >
          <el-option label="AI 对话" value="ai_chat" />
          <el-option label="头脑风暴" value="brainstorm" />
          <el-option label="AI 调度" value="ai_task" />
          <el-option label="其他" value="other" />
        </el-select>
        <span class="log-count">共 {{ logStore.total }} 条记录</span>
        <el-button :icon="Refresh" text size="small" />
      </div>
      <el-button :icon="Delete" text size="default" type="danger" @click="handleClearAll" :disabled="logStore.logs.length === 0">
        清空
      </el-button>
    </div>

    <!-- Empty -->
    <div v-if="filteredLogs.length === 0" class="empty-state">
      <div class="empty-icon">📡</div>
      <div class="empty-title">暂无请求日志</div>
      <div class="empty-desc">AI 请求记录将在这里显示</div>
    </div>

    <!-- Log List -->
    <div v-else class="log-list">
      <div
        v-for="log in filteredLogs"
        :key="log.id"
        class="log-item"
        :class="{ expanded: expandedId === log.id }"
      >
        <div class="log-main" @click="toggleExpand(log.id)">
          <div class="log-left">
            <el-tag :type="getStatusTagType(log.status)" size="small" effect="plain">
              {{ getStatusLabel(log.status) }}
            </el-tag>
            <el-tag :type="getCategoryTagType(log.category)" size="small" effect="plain">
              {{ getCategoryLabel(log.category) }}
            </el-tag>
            <span class="log-method">{{ log.method }}</span>
            <span class="log-url">{{ log.url }}</span>
            <span v-if="log.statusCode" class="log-status-code">{{ log.statusCode }}</span>
            <span v-if="log.duration !== undefined" class="log-duration">{{ log.duration }}ms</span>
          </div>
          <div class="log-right">
            <span v-if="log.toolCalls && log.toolCalls.length > 0" class="log-tools">
              {{ log.toolCalls.join(', ') }}
            </span>
            <span class="log-time">{{ formatTime(log.timestamp) }}</span>
            <el-icon class="expand-icon" :class="{ rotated: expandedId === log.id }">
              <svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M340.864 149.312a30.592 30.592 0 0 0 0 42.752L652.736 512 340.864 831.872a30.592 30.592 0 0 0 0 42.752 29.12 29.12 0 0 0 41.728 0L714.24 534.336a32 32 0 0 0 0-44.672L382.592 149.376a29.12 29.12 0 0 0-41.728 0z"/></svg>
            </el-icon>
          </div>
        </div>

        <!-- Expanded Detail -->
        <div v-if="expandedId === log.id" class="log-detail">
          <div class="detail-row">
            <span class="detail-label">请求地址</span>
            <span class="detail-value">{{ log.method }} {{ log.url }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">请求类别</span>
            <span class="detail-value">{{ getCategoryLabel(log.category) }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">状态码</span>
            <span class="detail-value">{{ log.statusCode || '-' }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">耗时</span>
            <span class="detail-value">{{ log.duration !== undefined ? `${log.duration}ms` : '-' }}</span>
          </div>
          <div v-if="log.toolCalls && log.toolCalls.length > 0" class="detail-row">
            <span class="detail-label">工具调用</span>
            <span class="detail-value">{{ log.toolCalls.join(', ') }}</span>
          </div>
          <div v-if="log.error" class="detail-row">
            <span class="detail-label">错误信息</span>
            <pre class="detail-json error-json">{{ log.error }}</pre>
          </div>
          <div class="detail-row">
            <span class="detail-label">请求体</span>
            <pre class="detail-json">{{ formatJson(log.requestBody) }}</pre>
          </div>
          <div v-if="log.response" class="detail-row">
            <span class="detail-label">响应内容</span>
            <pre class="detail-json">{{ formatJson(log.response) }}</pre>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.request-log-view {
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

.log-method {
  font-size: 12px;
  font-weight: 600;
  color: var(--el-color-primary);
  flex-shrink: 0;
}

.log-url {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: monospace;
}

.log-status-code {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.log-duration {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.log-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.log-tools {
  font-size: 12px;
  color: var(--el-color-primary);
  background-color: var(--el-color-primary-light-9);
  padding: 2px 6px;
  border-radius: 3px;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  to { opacity: 1; max-height: 600px; }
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
  max-height: 300px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.5;
  color: var(--text-primary);
}

.error-json {
  color: var(--el-color-danger);
}
</style>
