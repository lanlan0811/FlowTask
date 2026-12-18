<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useNotificationStore } from '@/stores/notification'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Delete, Select } from '@element-plus/icons-vue'

const notificationStore = useNotificationStore()

onMounted(() => {
  notificationStore.loadNotifications()
})

const expandedId = ref<string | null>(null)
const filterType = ref('')
const filterSource = ref('')

const typeLabels: Record<string, string> = {
  info: '信息',
  success: '成功',
  warning: '警告',
  error: '错误'
}

const typeTagTypes: Record<string, string> = {
  info: 'info',
  success: 'success',
  warning: 'warning',
  error: 'danger'
}

const sourceLabels: Record<string, string> = {
  mcp: 'MCP',
  task: '任务',
  system: '系统',
  ai: 'AI'
}

const sourceTagTypes: Record<string, string> = {
  mcp: 'warning',
  task: 'primary',
  system: 'info',
  ai: 'success'
}

const filteredNotifications = computed(() => {
  let list = notificationStore.notifications
  if (filterType.value) {
    list = list.filter(n => n.type === filterType.value)
  }
  if (filterSource.value) {
    list = list.filter(n => n.source === filterSource.value)
  }
  return list
})

const totalCount = computed(() => filteredNotifications.value.length)

function formatTime(timestamp: number): string {
  const d = new Date(timestamp)
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  const s = d.getSeconds().toString().padStart(2, '0')
  return `${month}-${day} ${h}:${m}:${s}`
}

function getTypeLabel(type: string): string {
  return typeLabels[type] || type
}

function getTypeTagType(type: string): string {
  return typeTagTypes[type] || 'info'
}

function getSourceLabel(source: string): string {
  return sourceLabels[source] || source
}

function getSourceTagType(source: string): string {
  return sourceTagTypes[source] || 'info'
}

function handleMarkSingleRead(id: string) {
  notificationStore.markAsRead(id)
  // 同步通知悬浮窗：单条已读后强制刷新其 store
  window.api?.notifyWidgetNotificationsChanged?.()
}

function handleRemoveSingle(id: string) {
  notificationStore.removeNotification(id)
  // 同步通知悬浮窗：删除后强制刷新其 store
  window.api?.notifyWidgetNotificationsChanged?.()
}

function toggleExpand(id: string) {
  if (expandedId.value !== id) {
    const notification = notificationStore.notifications.find(n => n.id === id)
    if (notification && !notification.read) {
      notificationStore.markAsRead(id)
      // 同步通知悬浮窗：单条已读后强制刷新其 store，使徽标与列表实时同步
      window.api?.notifyWidgetNotificationsChanged?.()
    }
  }
  expandedId.value = expandedId.value === id ? null : id
}

function handleMarkAllRead() {
  if (notificationStore.unreadCount === 0) {
    ElMessage.info('暂无未读消息')
    return
  }
  notificationStore.markAllAsRead()
  // 同步通知悬浮窗：全部已读后强制刷新其 store，使徽标与列表实时同步
  window.api?.notifyWidgetNotificationsChanged?.()
  ElMessage.success('已全部标记为已读')
}

async function handleClearAll() {
  if (notificationStore.notifications.length === 0) {
    ElMessage.info('暂无消息可清空')
    return
  }
  try {
    await ElMessageBox.confirm(
      '清空后所有消息记录将被永久删除，此操作不可恢复。确定要清空吗？',
      '确认清空',
      {
        confirmButtonText: '确定清空',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger'
      }
    )
  } catch {
    return
  }
  notificationStore.clearAll()
  // 同步通知悬浮窗：清空后强制刷新其 store
  window.api?.notifyWidgetNotificationsChanged?.()
  ElMessage.success('消息已清空')
}
</script>

<template>
  <div class="message-log-tab">
    <div class="log-header">
      <div class="header-left">
        <el-select
          v-model="filterType"
          placeholder="消息类型"
          clearable
          size="default"
          style="width: 110px"
        >
          <el-option label="信息" value="info" />
          <el-option label="成功" value="success" />
          <el-option label="警告" value="warning" />
          <el-option label="错误" value="error" />
        </el-select>
        <el-select
          v-model="filterSource"
          placeholder="消息来源"
          clearable
          size="default"
          style="width: 110px"
        >
          <el-option label="AI" value="ai" />
          <el-option label="任务" value="task" />
          <el-option label="MCP" value="mcp" />
          <el-option label="系统" value="system" />
        </el-select>
        <span class="log-count">共 {{ totalCount }} 条记录</span>
        <el-button :icon="Refresh" text size="small" @click="expandedId = null" />
      </div>
      <div class="header-right">
        <el-button
          :icon="Select"
          text
          size="default"
          type="primary"
          @click="handleMarkAllRead"
          :disabled="notificationStore.unreadCount === 0"
        >
          全部已读
        </el-button>
        <el-button
          :icon="Delete"
          text
          size="default"
          type="danger"
          @click="handleClearAll"
          :disabled="notificationStore.notifications.length === 0"
        >
          清空
        </el-button>
      </div>
    </div>

    <div v-if="filteredNotifications.length === 0" class="empty-state">
      <div class="empty-icon">🔔</div>
      <div class="empty-title">暂无消息日志</div>
      <div class="empty-desc">系统通知和弹窗消息将在这里显示</div>
    </div>

    <div v-else class="log-list">
      <div
        v-for="n in filteredNotifications"
        :key="n.id"
        class="log-item"
        :class="{ expanded: expandedId === n.id, unread: !n.read }"
      >
        <div class="log-main" @click="toggleExpand(n.id)">
          <div class="log-left">
            <span
              class="type-dot"
              :class="'dot-' + n.type"
            />
            <el-tag
              :type="getTypeTagType(n.type)"
              size="small"
              effect="plain"
            >
              {{ getTypeLabel(n.type) }}
            </el-tag>
            <el-tag
              :type="getSourceTagType(n.source)"
              size="small"
              effect="plain"
            >
              {{ getSourceLabel(n.source) }}
            </el-tag>
            <span class="log-title">{{ n.title }}</span>
            <span v-if="!n.read" class="unread-badge">未读</span>
          </div>
          <div class="log-right">
            <span class="log-time">{{ formatTime(n.timestamp) }}</span>
            <el-icon class="expand-icon" :class="{ rotated: expandedId === n.id }">
              <svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M340.864 149.312a30.592 30.592 0 0 0 0 42.752L652.736 512 340.864 831.872a30.592 30.592 0 0 0 0 42.752 29.12 29.12 0 0 0 41.728 0L714.24 534.336a32 32 0 0 0 0-44.672L382.592 149.376a29.12 29.12 0 0 0-41.728 0z"/></svg>
            </el-icon>
          </div>
        </div>

        <div v-if="expandedId === n.id" class="log-detail">
          <div class="detail-row">
            <span class="detail-label">标题</span>
            <span class="detail-value">{{ n.title }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">消息内容</span>
            <pre class="detail-json">{{ n.message || '(空)' }}</pre>
          </div>
          <div class="detail-row">
            <span class="detail-label">消息类型</span>
            <span class="detail-value">{{ getTypeLabel(n.type) }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">消息来源</span>
            <span class="detail-value">{{ getSourceLabel(n.source) }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">时间</span>
            <span class="detail-value">{{ formatTime(n.timestamp) }}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">状态</span>
            <span class="detail-value">{{ n.read ? '已读' : '未读' }}</span>
          </div>
          <div v-if="n.taskId" class="detail-row">
            <span class="detail-label">关联任务</span>
            <span class="detail-value">{{ n.taskId }}</span>
          </div>
          <div class="detail-actions">
            <el-button
              v-if="!n.read"
              type="primary"
              size="small"
              plain
              @click.stop="handleMarkSingleRead(n.id)"
            >
              标记已读
            </el-button>
            <el-button
              type="danger"
              size="small"
              plain
              @click.stop="handleRemoveSingle(n.id)"
            >
              删除
            </el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.message-log-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.log-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0 12px;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 8px;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.log-count {
  font-size: 13px;
  color: var(--text-secondary);
}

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

.log-item.unread {
  border-left: 3px solid var(--el-color-primary);
  background-color: var(--el-color-primary-light-9);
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
  gap: 6px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
}

.type-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dot-info {
  background-color: var(--el-color-info);
}

.dot-success {
  background-color: var(--el-color-success);
}

.dot-warning {
  background-color: var(--el-color-warning);
}

.dot-error {
  background-color: var(--el-color-danger);
}

.log-title {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.unread-badge {
  font-size: 11px;
  color: var(--el-color-primary);
  background-color: var(--el-color-primary-light-9);
  padding: 1px 5px;
  border-radius: 3px;
  flex-shrink: 0;
  font-weight: 600;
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
  max-height: 300px;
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
