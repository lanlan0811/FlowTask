<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useMcpStore, LOG_TYPE_LABELS } from '@/stores/mcp'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Delete } from '@element-plus/icons-vue'

const mcpStore = useMcpStore()

// ===== 视图状态 =====
const expandedLogId = ref<string | null>(null)
const filterLogType = ref('')
const filterLogConfigId = ref('')

// ===== 计算属性 =====
const filteredLogs = computed(() => {
  let logs = mcpStore.logs
  if (filterLogType.value) {
    logs = logs.filter((l) => l.logType === filterLogType.value)
  }
  if (filterLogConfigId.value) {
    logs = logs.filter((l) => l.configId === filterLogConfigId.value)
  }
  return logs
})

// ===== 工具方法 =====
function formatTime(timestamp: string): string {
  const d = new Date(timestamp)
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${month}-${day} ${h}:${m}:${s}`
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '-'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(2)}s`
}

function getLogTypeLabel(type: string): string {
  return LOG_TYPE_LABELS[type] || type
}

function getLogLevelType(level: string): string {
  const map: Record<string, string> = {
    info: 'info',
    warn: 'warning',
    error: 'danger'
  }
  return map[level] || 'info'
}

function getConfigName(configId: string): string {
  return mcpStore.configs.find((c) => c.id === configId)?.name || configId
}

function formatJsonData(data: string | null): string {
  if (!data) return '-'
  try {
    return JSON.stringify(JSON.parse(data), null, 2)
  } catch {
    return data
  }
}

// ===== 日志操作 =====
function toggleExpandLog(id: string) {
  expandedLogId.value = expandedLogId.value === id ? null : id
}

async function handleRefreshLogs() {
  await mcpStore.loadLogs()
}

async function handleClearLogs() {
  if (mcpStore.logs.length === 0) {
    ElMessage.info('暂无日志可清空')
    return
  }
  try {
    await ElMessageBox.confirm(
      '清空后所有 MCP 服务日志将被永久删除，此操作不可恢复。确定要清空吗？',
      '确认清空',
      {
        confirmButtonText: '确定清空',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger'
      }
    )
    await mcpStore.clearLogs()
    ElMessage.success('日志已清空')
  } catch (e: any) {
    if (e !== 'cancel') {
      ElMessage.error(e?.message || '清空失败')
    }
  }
}

// ===== 生命周期 =====
let refreshTimer: ReturnType<typeof setInterval> | null = null

onMounted(async () => {
  await Promise.all([
    mcpStore.loadConfigs(),
    mcpStore.loadLogs()
  ])
  // 每 5 秒刷新一次日志
  refreshTimer = setInterval(async () => {
    await mcpStore.loadLogs(
      filterLogConfigId.value || undefined,
      filterLogType.value || undefined
    )
  }, 5000)
})

onUnmounted(() => {
  if (refreshTimer) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
})
</script>

<template>
  <div class="mcp-log-tab">
    <!-- 日志工具栏 -->
    <div class="log-header">
      <div class="header-left">
        <el-select
          v-model="filterLogConfigId"
          placeholder="全部配置"
          clearable
          size="default"
          style="width: 160px"
          @change="handleRefreshLogs"
        >
          <el-option
            v-for="config in mcpStore.configs"
            :key="config.id"
            :label="config.name"
            :value="config.id"
          />
        </el-select>
        <el-select
          v-model="filterLogType"
          placeholder="日志类型"
          clearable
          size="default"
          style="width: 120px"
          @change="handleRefreshLogs"
        >
          <el-option label="连接" value="connection" />
          <el-option label="工具调用" value="tool_call" />
          <el-option label="错误" value="error" />
          <el-option label="信息" value="info" />
        </el-select>
        <span class="log-count">共 {{ mcpStore.logsTotal }} 条记录</span>
        <el-button :icon="Refresh" text size="small" @click="handleRefreshLogs" :loading="mcpStore.logsLoading" />
      </div>
      <el-button :icon="Delete" text size="default" type="danger" @click="handleClearLogs" :disabled="mcpStore.logs.length === 0">
        清空
      </el-button>
    </div>

    <!-- 日志列表 -->
    <div v-if="mcpStore.logsLoading && mcpStore.logs.length === 0" class="loading-state">
      <el-icon class="is-loading" :size="24"><Refresh /></el-icon>
      <span>加载中...</span>
    </div>

    <div v-else-if="filteredLogs.length === 0" class="empty-state">
      <div class="empty-icon">📋</div>
      <div class="empty-title">暂无 MCP 服务日志</div>
      <div class="empty-desc">MCP 工具调用和连接事件将在这里显示</div>
    </div>

    <div v-else class="log-list">
      <div
        v-for="log in filteredLogs"
        :key="log.id"
        class="log-item"
        :class="{ expanded: expandedLogId === log.id, error: log.level === 'error' }"
      >
        <div class="log-main" @click="toggleExpandLog(log.id)">
          <div class="log-left">
            <el-tag :type="getLogLevelType(log.level)" size="small" effect="plain">
              {{ getLogTypeLabel(log.logType) }}
            </el-tag>
            <span class="log-config">{{ getConfigName(log.configId) }}</span>
            <span class="log-msg">{{ log.message }}</span>
          </div>
          <div class="log-right">
            <span v-if="log.duration !== null" class="log-duration">{{ formatDuration(log.duration) }}</span>
            <span class="log-time">{{ formatTime(log.timestamp) }}</span>
            <el-icon class="expand-icon" :class="{ rotated: expandedLogId === log.id }">
              <svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M340.864 149.312a30.592 30.592 0 0 0 0 42.752L652.736 512 340.864 831.872a30.592 30.592 0 0 0 0 42.752 29.12 29.12 0 0 0 41.728 0L714.24 534.336a32 32 0 0 0 0-44.672L382.592 149.376a29.12 29.12 0 0 0-41.728 0z"/></svg>
            </el-icon>
          </div>
        </div>

        <div v-if="expandedLogId === log.id" class="log-detail">
          <div class="detail-row">
            <span class="detail-label">日志 ID</span>
            <span class="detail-value">{{ log.id }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">配置</span>
            <span class="detail-value">{{ getConfigName(log.configId) }}</span>
          </div>
          <div v-if="log.clientInfo" class="detail-row">
            <span class="detail-label">客户端</span>
            <span class="detail-value">{{ log.clientInfo }}</span>
          </div>
          <div v-if="log.details" class="detail-row">
            <span class="detail-label">详细信息</span>
            <pre class="detail-json">{{ formatJsonData(log.details) }}</pre>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mcp-log-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

/* 工具栏 */
.log-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0 12px;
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

/* Loading & Empty */
.loading-state,
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 14px;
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

/* 日志列表 */
.log-list {
  flex: 1;
  overflow-y: auto;
  padding-right: 4px;
}

.log-item {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 6px;
  transition: all 0.2s;
  overflow: hidden;
  background-color: var(--content-bg);
}

.log-item:hover {
  border-color: var(--primary-color-light);
}

.log-item.error {
  border-color: var(--el-color-danger-light-5);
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

.log-config {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.log-msg {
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

.log-duration {
  font-size: 12px;
  color: var(--primary-color);
  padding: 2px 6px;
  background-color: var(--active-bg);
  border-radius: 4px;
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

.log-detail {
  padding: 0 12px 12px;
  border-top: 1px solid var(--border-color);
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
  font-family: monospace;
  background-color: var(--hover-bg);
  padding: 8px;
  border-radius: 4px;
  overflow-x: auto;
  color: var(--text-primary);
  margin-top: 4px;
  max-height: 240px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.5;
}
</style>
