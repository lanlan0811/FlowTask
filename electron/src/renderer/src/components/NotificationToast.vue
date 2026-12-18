<template>
  <div class="notification-toast-container">
    <TransitionGroup name="toast" tag="div" class="toast-list">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="toast-item"
        :class="[`toast-${toast.type}`, { dark: isDark }]"
        @click="handleClick(toast)"
      >
        <div class="toast-icon">
          <el-icon :size="18">
            <component :is="getIcon(toast.type)" />
          </el-icon>
        </div>
        <div class="toast-content">
          <div class="toast-title">{{ toast.title }}</div>
          <div v-if="toast.message" class="toast-message">{{ toast.message }}</div>
        </div>
        <button class="toast-close" @click.stop="handleClose(toast.id)">
          <el-icon :size="14"><Close /></el-icon>
        </button>
        <div class="toast-progress">
          <div class="toast-progress-bar" :style="{ animationDuration: `${progressDuration}ms` }"></div>
        </div>
      </div>
    </TransitionGroup>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ElIcon } from 'element-plus'
import {
  CircleCheckFilled,
  WarningFilled,
  CircleCloseFilled,
  InfoFilled,
  Close
} from '@element-plus/icons-vue'
import { useNotificationStore, type AppNotification, type NotificationType } from '@/stores/notification'
import { useThemeStore } from '@/stores/theme'

const notificationStore = useNotificationStore()
const themeStore = useThemeStore()

const toasts = computed(() => notificationStore.toasts)
const isDark = computed(() => themeStore.isDark)

/** 进度条动画时长，与 store 中的自动消失时间保持一致 */
const progressDuration = 4000

/** 根据通知类型获取对应图标 */
function getIcon(type: NotificationType) {
  const iconMap: Record<NotificationType, typeof InfoFilled> = {
    success: CircleCheckFilled,
    warning: WarningFilled,
    error: CircleCloseFilled,
    info: InfoFilled
  }
  return iconMap[type] || InfoFilled
}

/** 点击通知：标记为已读并关闭 Toast */
function handleClick(toast: AppNotification): void {
  notificationStore.markAsRead(toast.id)
  notificationStore.dismissToast(toast.id)
}

/** 关闭按钮：仅关闭 Toast，不标记已读 */
function handleClose(id: string): void {
  notificationStore.dismissToast(id)
}
</script>

<style scoped>
.notification-toast-container {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 9999;
  pointer-events: none;
  width: 360px;
}

.toast-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 360px;
}

.toast-item {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  padding-right: 32px;
  background: #ffffff;
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08), 0 1px 4px rgba(0, 0, 0, 0.04);
  border-left: 4px solid #909399;
  cursor: pointer;
  pointer-events: auto;
  overflow: hidden;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}

.toast-item:hover {
  transform: translateX(-2px);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.06);
}

.toast-item.dark {
  background: #1e1e36;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3), 0 1px 4px rgba(0, 0, 0, 0.2);
}

/* 四种通知类型样式 */
.toast-info {
  border-left-color: #409eff;
}
.toast-info .toast-icon {
  color: #409eff;
}

.toast-success {
  border-left-color: #67c23a;
}
.toast-success .toast-icon {
  color: #67c23a;
}

.toast-warning {
  border-left-color: #e6a23c;
}
.toast-warning .toast-icon {
  color: #e6a23c;
}

.toast-error {
  border-left-color: #f56c6c;
}
.toast-error .toast-icon {
  color: #f56c6c;
}

.toast-icon {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

.toast-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.toast-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  line-height: 1.4;
  word-break: break-word;
}

.toast-item.dark .toast-title {
  color: #e0e0e0;
}

.toast-message {
  font-size: 12px;
  color: #606266;
  line-height: 1.4;
  word-break: break-word;
}

.toast-item.dark .toast-message {
  color: #a0a0b0;
}

.toast-close {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 20px;
  height: 20px;
  border: none;
  background: transparent;
  color: #909399;
  cursor: pointer;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s;
  padding: 0;
}

.toast-close:hover {
  background: rgba(0, 0, 0, 0.06);
  color: #606266;
}

.toast-item.dark .toast-close:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #c0c0d0;
}

/* 底部进度条 */
.toast-progress {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: rgba(0, 0, 0, 0.04);
}

.toast-item.dark .toast-progress {
  background: rgba(255, 255, 255, 0.06);
}

.toast-progress-bar {
  height: 100%;
  width: 100%;
  transform-origin: left;
  animation: toast-progress-shrink linear forwards;
}

.toast-info .toast-progress-bar {
  background: #409eff;
}
.toast-success .toast-progress-bar {
  background: #67c23a;
}
.toast-warning .toast-progress-bar {
  background: #e6a23c;
}
.toast-error .toast-progress-bar {
  background: #f56c6c;
}

@keyframes toast-progress-shrink {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}

/* TransitionGroup 动画 */
.toast-enter-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}

.toast-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease;
  position: absolute;
  width: 100%;
}

.toast-enter-from {
  opacity: 0;
  transform: translateX(100%);
}

.toast-leave-to {
  opacity: 0;
  transform: translateX(100%);
}

.toast-move {
  transition: transform 0.3s ease;
}
</style>
