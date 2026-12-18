<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import {
  List,
  ChatDotRound,
  Connection,
  Document,
  Setting,
  Sunny,
  Moon,
  MagicStick
} from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { useThemeStore } from '@/stores/theme'
import { useTaskStore } from '@/stores/task'
import { useAIStore } from '@/stores/ai'
import { useAppStore } from '@/stores/app'
import { useNotificationStore } from '@/stores/notification'
import { useOnboardingStore } from '@/stores/onboarding'
import { TOOL_LABELS } from '@/stores/mcp'
import ContextMenu from '@/components/ContextMenu.vue'
import NotificationToast from '@/components/NotificationToast.vue'
import OnboardingDialog from '@/components/OnboardingDialog.vue'
import UpdatePromptDialog from '@/components/UpdatePromptDialog.vue'

const router = useRouter()
const route = useRoute()
const themeStore = useThemeStore()
const taskStore = useTaskStore()
const aiStore = useAIStore()
const appStore = useAppStore()
const notificationStore = useNotificationStore()
const onboardingStore = useOnboardingStore()

/** 顶部通知防抖：用 ElMessage 实例引用控制，通知保持期间忽略重复触发 */
const TOP_NOTIFY_DURATION = 3000
let currentTopMessage: ReturnType<typeof ElMessage.success> | null = null

/** IPC 监听器清理函数集合：组件卸载时统一调用，防止 HMR/重挂载导致监听器叠加 */
const ipcCleanups: Array<() => void> = []

// A4.3: 状态栏更新指示器状态
const updateAvailableVersion = ref('')
const updateAvailableNotes = ref('')
const updateAvailableCritical = ref(false)
const showUpdatePromptFromIndicator = ref(false)

function handleIndicatorUpdateAction(action: 'download' | 'later' | 'skip'): void {
  if (action === 'download') {
    window.api.startDownload({
      url: '',
      version: updateAvailableVersion.value,
      expectedSha256: ''
    })
  }
}

onMounted(() => {
  themeStore.initTheme()

  // 首次启动检测：未完成引导则自动显示引导页
  onboardingStore.checkAndShow()

  // 初始化应用：获取服务端口、检查网络、同步持久化的数据库配置到主进程
  // 修复 PostgreSQL 配置重启后失效的问题（主进程启动时仅设置 isOnline，未恢复用户保存的配置）
  appStore.initApp()

  // 加载多厂商 AI 配置（厂商列表 + 持久化 Key 配置）
  aiStore.loadProviderConfig()

  // 加载通知设置（确保通知过滤在应用启动后立即生效）
  notificationStore.loadSettings()

  // 监听悬浮窗通知已读同步事件
  ipcCleanups.push(
    window.api.onWidgetNotificationsMarkAllRead(() => {
      notificationStore.markAllAsRead()
    })
  )

  // 监听悬浮窗点击任务后的导航事件
  ipcCleanups.push(
    window.api.onNavigateTask((taskId: string) => {
      router.push(`/tasks/${taskId}`)
    })
  )

  // 监听悬浮球路由跳转事件（AI 对话、头脑风暴等动作按钮触发）
  ipcCleanups.push(
    window.api.onNavigateRoute((path: string) => {
      router.push(path)
    })
  )

  // 监听更新通知点击事件，跳转到设置页
  ipcCleanups.push(
    window.api.onNavigateToUpdate(() => {
      if (route.path !== '/settings') {
        router.push('/settings')
      }
    })
  )

  // A4.3: 状态栏更新指示器
  ipcCleanups.push(
    window.api.onUpdateAvailable((info: any) => {
      const version = info.version || (info.manifest && info.manifest.version)
      if (version) {
        updateAvailableVersion.value = version
        updateAvailableNotes.value = (info.manifest && info.manifest.releaseNotes) || ''
        updateAvailableCritical.value = (info.manifest && info.manifest.isCritical) || false
      }
    })
  )
  ipcCleanups.push(
    window.api.onUpdateNotAvailable(() => {
      updateAvailableVersion.value = ''
    })
  )

  // 监听 MCP 任务变更事件，自动刷新任务列表和当前详情
  // 注意：TaskDetailView (/tasks/:id) 有自己的静默更新机制（silentUpdate），
  // 会在该路由下跳过 refreshCurrentTask 以避免选中状态被覆盖导致跳回根任务
  ipcCleanups.push(
    window.api.onMcpTasksChanged(() => {
      taskStore.loadTasks()
      // TaskDetailView 活跃时由其 silentUpdate 负责更新 selectedTask，
      // 此处跳过 refreshCurrentTask 避免两者并行覆盖产生竞态
      if (!route.path.startsWith('/tasks/')) {
        taskStore.refreshCurrentTask()
      }
      // 顶部提示：防抖，显示时长与 ElMessage 自动关闭时长一致
      // 用实例引用控制：通知持续期间忽略重复触发，通知消失后才可再次弹出
      if (!currentTopMessage) {
        currentTopMessage = ElMessage.success({
          message: '任务已更新',
          duration: TOP_NOTIFY_DURATION,
          onClose: () => {
            currentTopMessage = null
          }
        })
      }
    })
  )

  // 监听 MCP 工具调用通知，显示消息通知（仅变更类工具：create_task/update_task/submit_acceptance）
  ipcCleanups.push(
    window.api.onMcpNotification((data) => {
      const toolLabel = TOOL_LABELS[data.toolName] || data.toolName
      notificationStore.notifyMcpCall(
        toolLabel,
        data.success,
        data.message
      )
    })
  )

  // 监听应用更新可用事件，统一通过消息通知中心触发系统通知
  ipcCleanups.push(
    window.api.onUpdateAvailable((info) => {
      notificationStore.notifySystem(
        '发现新版本',
        `新版本 v${info.version} 已发布，请前往设置更新`,
        'info'
      )
    })
  )

  // 监听任务到期提醒事件，统一通过消息通知中心触发系统通知
  ipcCleanups.push(
    window.api.onTaskDueReminder((data) => {
      notificationStore.addNotification({
        type: 'warning',
        title: '任务即将到期',
        message: `「${data.title}」将在 ${data.endTime} 到期`,
        source: 'task',
        taskId: data.taskId
      })
    })
  )
})

onUnmounted(() => {
  // 清理所有 IPC 监听器，防止组件重挂载（HMR/路由切换）导致监听器叠加
  // 这是「一条消息显示多次」的核心修复点
  while (ipcCleanups.length > 0) {
    const cleanup = ipcCleanups.pop()
    try {
      cleanup?.()
    } catch {
      // 清理失败静默处理
    }
  }
  // 关闭顶部消息实例，避免卸载后回调残留
  if (currentTopMessage) {
    currentTopMessage.close()
    currentTopMessage = null
  }
})

const navItems = [
  { path: '/', icon: List, label: '任务管理' },
  { path: '/ai-chat', icon: ChatDotRound, label: 'AI 对话' },
  { path: '/brainstorm', icon: MagicStick, label: '头脑风暴' },
  { path: '/mcp', icon: Connection, label: 'MCP 服务' },
  { path: '/logs', icon: Document, label: '日志' },
  { path: '/settings', icon: Setting, label: '设置' }
]

const activeNav = computed(() => route.path)

const currentPageTitle = computed(() => {
  // 任务详情页（/tasks/:id）单独显示"任务详情"
  if (route.path.startsWith('/tasks/')) {
    return '任务详情'
  }
  const item = navItems.find((n) => n.path === route.path)
  return item ? item.label : 'FlowTask'
})

const handleNavClick = (path: string): void => {
  if (route.path !== path) {
    router.push(path)
  }
}
</script>

<template>
  <div class="app-container">
    <aside class="sidebar">
      <div class="sidebar-logo">
        <span class="logo-text">F</span>
      </div>
      <nav class="sidebar-nav">
        <div
          v-for="item in navItems"
          :key="item.path"
          :class="['nav-item', { active: activeNav === item.path }]"
          :title="item.label"
          @click="handleNavClick(item.path)"
        >
          <el-icon :size="22">
            <component :is="item.icon" />
          </el-icon>
        </div>
      </nav>
      <div class="sidebar-footer">
        <el-switch
          :model-value="themeStore.isDark"
          :active-action-icon="Moon"
          :inactive-action-icon="Sunny"
          inline-prompt
          @change="themeStore.toggleTheme()"
        />
      </div>
    </aside>
    <div class="main-wrapper">
      <header class="top-bar">
        <h2 class="page-title">{{ currentPageTitle }}</h2>
        <div class="top-bar-actions">
          <el-tooltip
            v-if="updateAvailableVersion"
            :content="`发现新版本 v${updateAvailableVersion}，点击查看`"
            placement="bottom"
            effect="dark"
          >
            <el-badge :is-dot="true" class="update-badge">
              <el-button
                text
                size="small"
                class="update-indicator-btn"
                @click="showUpdatePromptFromIndicator = true"
              >
                <el-icon><component :is="Setting" /></el-icon>
              </el-button>
            </el-badge>
          </el-tooltip>
        </div>
      </header>
      <main class="main-content">
        <router-view v-slot="{ Component }">
          <transition name="fade-slide" mode="out-in">
            <component :is="Component" />
          </transition>
        </router-view>
      </main>
    </div>
  </div>
  <ContextMenu />
  <NotificationToast />
  <OnboardingDialog
    v-model="onboardingStore.visible"
    @complete="onboardingStore.complete()"
    @skip="onboardingStore.skip()"
  />
  <UpdatePromptDialog
    v-model:visible="showUpdatePromptFromIndicator"
    :version="updateAvailableVersion"
    :release-notes="updateAvailableNotes"
    :is-critical="updateAvailableCritical"
    @action="handleIndicatorUpdateAction"
  />
</template>

<style scoped>
.app-container {
  display: flex;
  height: 100vh;
  width: 100vw;
  overflow: hidden;
}

.sidebar {
  display: flex;
  flex-direction: column;
  width: 64px;
  min-width: 64px;
  background-color: var(--sidebar-bg);
  border-right: 1px solid var(--border-color);
  transition: background-color 0.3s;
  user-select: none;
}

.sidebar-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 56px;
  border-bottom: 1px solid var(--border-color);
}

.logo-text {
  font-size: 24px;
  font-weight: 800;
  color: var(--primary-color);
  letter-spacing: 1px;
}

.sidebar-nav {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 12px;
  gap: 4px;
}

.nav-item {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 8px;
  cursor: pointer;
  color: var(--text-secondary);
  transition: all 0.2s ease;
}

.nav-item:hover {
  background-color: var(--hover-bg);
  color: var(--text-primary);
}

.nav-item.active {
  background-color: var(--active-bg);
  color: var(--primary-color);
}

/* 暗夜模式：--primary-color 与 --active-bg 同为 #0f3460，图标会与背景融合不可见，覆盖为亮色 */
html.dark .nav-item.active {
  color: #66b1ff;
}

.sidebar-footer {
  display: flex;
  justify-content: center;
  padding: 12px 0 16px;
  border-top: 1px solid var(--border-color);
}

.main-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 56px;
  min-height: 56px;
  padding: 0 24px;
  background-color: var(--header-bg);
  border-bottom: 1px solid var(--border-color);
  transition: background-color 0.3s;
}

.top-bar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.update-badge {
  display: flex;
  align-items: center;
}

.update-indicator-btn {
  padding: 4px;
  font-size: 16px;
  color: var(--text-secondary);
}

.update-indicator-btn:hover {
  color: var(--primary-color);
}

.page-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.main-content {
  flex: 1;
  overflow: hidden;
  padding: 0;
  background-color: var(--content-bg);
  transition: background-color 0.3s;
  display: flex;
  flex-direction: column;
}

/* 确保 router-view 渲染的组件根元素撑满 main-content */
.main-content > :deep(*) {
  flex: 1;
  min-height: 0;
  height: 100%;
}

</style>
