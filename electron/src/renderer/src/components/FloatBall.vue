<template>
  <div
    class="float-ball-container"
    :class="{ dark: isDark, expanded: panelExpanded }"
  >
    <!-- 悬浮球：始终存在于 DOM，通过 CSS transition 在收缩态/展开态之间平滑过渡 -->
    <div
      class="float-ball"
      :style="ballStyle"
      @mousedown="handleMouseDown"
      @contextmenu.prevent="handleBallContextMenu"
    >
      <div class="ball-inner" :class="{ embedded: panelExpanded }">
        <div class="ball-icon">
          <svg viewBox="0 0 24 24" :width="panelExpanded ? 14 : 28" :height="panelExpanded ? 14 : 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 11l3 3L22 4" />
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
          </svg>
        </div>
        <span v-if="unreadCount > 0" class="ball-badge" :class="{ embedded: panelExpanded }">{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
      </div>
    </div>

    <!-- 面板容器：始终存在于 DOM，通过 .visible 类控制显示 -->
    <div class="float-panel" :class="{ visible: panelExpanded }">
        <!-- 顶部标题栏（双击展开面板时显示主界面并收缩） -->
        <div class="panel-header" @mousedown="handleHeaderMouseDown" @dblclick="handlePanelDoubleClick">
          <span class="panel-title">{{ activeNavTitle }}</span>
        </div>

        <!-- 主体区域：左侧导航 + 右侧内容 -->
        <div class="panel-body">
          <!-- 左侧导航栏 -->
          <nav class="panel-sidebar">
            <button
              v-for="item in navItems"
              :key="item.key"
              class="nav-item"
              :class="{ active: activeNav === item.key, 'nav-action': item.type === 'action' }"
              :title="item.label"
              @click="handleNavClick(item.key)"
            >
              <span class="nav-icon" v-html="item.icon" />
              <span v-if="item.key === 'notification' && unreadCount > 0" class="nav-badge">
                {{ unreadCount > 99 ? '99+' : unreadCount }}
              </span>
            </button>
          </nav>

          <!-- 右侧内容区：随导航切换对应模块 -->
          <main class="panel-content">
            <!-- 任务列表模块 -->
            <div v-if="activeNav === 'tasks'" class="content-module task-module">
              <div class="module-header">
                <span class="module-title">任务列表</span>
                <span v-if="taskTotal > taskList.length" class="module-count">{{ taskList.length }}/{{ taskTotal }}</span>
              </div>
              <div class="task-list" v-if="!taskLoading">
                <div v-if="taskList.length === 0" class="task-empty">
                  <span class="empty-icon">🎉</span>
                  <span class="empty-text">暂无未完成任务</span>
                </div>
                <div
                  v-for="task in taskList"
                  :key="task.id"
                  class="task-item"
                  @click="openTaskDetail(task)"
                >
                  <span class="task-status-dot" :class="`status-${task.status}`"></span>
                  <span class="task-title">{{ task.title }}</span>
                  <span class="task-priority" :class="`priority-${task.priority}`">
                    {{ priorityLabel(task.priority) }}
                  </span>
                </div>
              </div>
              <div v-else class="task-loading">
                <span class="loading-text">加载中...</span>
              </div>
              <div v-if="taskTotal > taskList.length" class="task-more" @click="openMainForMore">
                查看全部 {{ taskTotal }} 条任务 →
              </div>
            </div>

            <!-- 通知模块 -->
            <div v-else-if="activeNav === 'notification'" class="content-module notification-module">
              <div class="module-header">
                <span class="module-title">系统通知</span>
                <div class="module-actions">
                  <button class="action-btn" @click="markAllRead" title="全部已读">全部已读</button>
                  <button class="action-btn" @click="clearAllNotifications" title="清空">清空</button>
                </div>
              </div>
              <div class="notif-list">
                <div v-if="notifList.length === 0" class="task-empty">
                  <span class="empty-icon">📭</span>
                  <span class="empty-text">暂无通知</span>
                </div>
                <div
                  v-for="item in notifList"
                  :key="item.id"
                  class="notif-item"
                  :class="[`notif-${item.type}`, { unread: !item.read }]"
                  @click="markSingleRead(item)"
                >
                  <div class="notif-main">
                    <div class="notif-title-row">
                      <span class="notif-dot" v-if="!item.read"></span>
                      <span class="notif-title">{{ item.title }}</span>
                    </div>
                    <div class="notif-message">{{ item.message }}</div>
                    <div class="notif-meta">
                      <span class="notif-source">{{ sourceLabel(item.source) }}</span>
                      <span class="notif-time">{{ formatTime(item.timestamp) }}</span>
                    </div>
                  </div>
                  <button
                    class="notif-delete"
                    title="删除"
                    @click.stop="removeSingleNotification(item.id)"
                  >×</button>
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useNotificationStore, type AppNotification } from '@/stores/notification'
import { fetchTasks, type Task } from '@/api/task'

const BALL_SIZE = 60              // 球本体视觉尺寸
const PANEL_WIDTH = 400           // 窗口宽度（固定）
// 收缩态：球在窗口右上角 (315, 25)，必须与主进程 WIDGET_SHAPE_COLLAPSED 完全重合，
// 否则 setShape 裁剪会导致球被切掉。球区域 (315,25)~(375,85)，距窗口右边缘 25px
const BALL_COLLAPSED_X = 315
const BALL_COLLAPSED_Y = 25
const BALL_RADIUS = 30
const EMBEDDED_BALL_SIZE = 32
const ANIMATION_DURATION_MS = 250
const TASK_MAX_DISPLAY = 10

type NavKey = 'tasks' | 'notification' | 'ai' | 'brainstorm'
type TabKey = 'tasks' | 'notification'

const panelExpanded = ref(false)
const isDark = ref(false)
const activeNav = ref<TabKey>('tasks')

// 动画锁定，防止同时触发多次展开/收缩
let isAnimating = false

// ===== 任务列表模块状态 =====
const taskList = ref<Task[]>([])
const taskLoading = ref(false)
const taskTotal = ref(0)

// 导航项：前两项为内容标签，后两项为动作按钮（点击后收起并跳转主窗口）
const navItems: { key: NavKey; label: string; icon: string; type: 'tab' | 'action' }[] = [
  {
    key: 'tasks',
    label: '任务列表',
    type: 'tab',
    icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>'
  },
  {
    key: 'notification',
    label: '通知',
    type: 'tab',
    icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>'
  },
  {
    key: 'ai',
    label: 'AI 对话',
    type: 'action',
    icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><line x1="8" y1="16" x2="8" y2="16"/><line x1="16" y1="16" x2="16" y2="16"/></svg>'
  },
  {
    key: 'brainstorm',
    label: '头脑风暴',
    type: 'action',
    icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/></svg>'
  }
]

const navLabelMap: Record<TabKey, string> = {
  tasks: '任务列表',
  notification: '系统通知'
}

const activeNavTitle = computed(() => navLabelMap[activeNav.value])

// 球的样式计算：根据状态决定在容器内的位置和大小
// - 收缩态：球在窗口右上角 (315, 25)，setShape 只暴露球区域
// - 展开态：球缩小嵌入面板右上角
const ballStyle = computed(() => {
  if (panelExpanded.value) {
    // 展开态：球缩小嵌入面板右上角
    const left = PANEL_WIDTH - EMBEDDED_BALL_SIZE - 4
    return {
      left: `${left}px`,
      top: '4px',
      width: `${EMBEDDED_BALL_SIZE}px`,
      height: `${EMBEDDED_BALL_SIZE}px`
    }
  }
  // 收缩态：球在窗口右上角 (315, 25)
  return {
    left: `${BALL_COLLAPSED_X}px`,
    top: `${BALL_COLLAPSED_Y}px`,
    width: `${BALL_SIZE}px`,
    height: `${BALL_SIZE}px`
  }
})

const notificationStore = useNotificationStore()

// ===== 通知模块 =====
// 直接绑定 store 的响应式状态：通知新增/已读时，未读数与列表自动更新
const { notifications: notifList, unreadCount } = storeToRefs(notificationStore)

// ===== 自定义拖拽（圆形区域命中检测） + 单击/双击区分 =====
const DRAG_THRESHOLD = 5
let isDragging = false
let dragStartX = 0
let dragStartY = 0
let mouseDownInsideCircle = false

/**
 * 悬浮球右键菜单：仅在收缩态弹出与托盘右键菜单一致的原生菜单。
 * 展开态下不响应，避免在面板操作时误触发；收缩态下做圆形命中检测，
 * 球外透明辉光区域不弹出菜单（与左键命中规则保持一致）。
 */
function handleBallContextMenu(e: MouseEvent): void {
  if (panelExpanded.value) return
  const target = e.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const cx = rect.width / 2
  const cy = rect.height / 2
  const distance = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)
  if (distance > BALL_RADIUS) return
  window.api.widgetShowContextMenu()
}

function handleMouseDown(e: MouseEvent): void {
  // 仅响应左键，右键交由 contextmenu 事件处理，避免右键触发主进程拖拽循环
  if (e.button !== 0) return
  const target = e.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const cx = rect.width / 2
  const cy = rect.height / 2
  const distance = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)

  if (distance > BALL_RADIUS) {
    mouseDownInsideCircle = false
    return
  }

  mouseDownInsideCircle = true
  isDragging = false
  dragStartX = e.screenX
  dragStartY = e.screenY

  // 新方案：窗口尺寸已动态调整到贴合内容（收缩态 110×110 仅覆盖球，展开态 400×500 覆盖面板）
  // 不再需要 setIgnoreMouseEvents 穿透切换，整个窗口正常接收鼠标事件
  // 立即通知主进程接管拖拽：主进程用 screen.getCursorScreenPoint() 持续 setPosition，
  // 全程无 IPC 往返，避免 mousemove IPC 延迟（接近 Windows 原生窗口拖动体验）
  window.api.widgetStartDrag()

  document.addEventListener('mousemove', handleMouseMove)
  document.addEventListener('mouseup', handleMouseUp)
}

function handleMouseMove(e: MouseEvent): void {
  if (!mouseDownInsideCircle) return

  // 仅用于区分单击/拖拽：累积位移超过阈值则标记为拖拽
  // 实际窗口移动由主进程接管，渲染进程不发送任何 IPC
  if (!isDragging) {
    const dx = e.screenX - dragStartX
    const dy = e.screenY - dragStartY
    if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
      isDragging = true
    }
  }
}

function handleMouseUp(_e: MouseEvent): void {
  // 通知主进程结束拖拽循环
  window.api.widgetEndDrag()
  endDragInteraction()
}

function endDragInteraction(): void {
  document.removeEventListener('mousemove', handleMouseMove)
  document.removeEventListener('mouseup', handleMouseUp)

  if (mouseDownInsideCircle && !isDragging) {
    handleClick()
  }

  isDragging = false
  mouseDownInsideCircle = false
}

// 面板标题栏拖拽（窗口移动）
let isHeaderDragging = false

function handleHeaderMouseDown(e: MouseEvent): void {
  isHeaderDragging = true
  isDragging = false
  dragStartX = e.screenX
  dragStartY = e.screenY
  // 主进程接管拖拽，无 IPC 往返
  window.api.widgetStartDrag()
  document.addEventListener('mousemove', handleHeaderMouseMove)
  document.addEventListener('mouseup', handleHeaderMouseUp)
}

function handleHeaderMouseMove(e: MouseEvent): void {
  if (!isHeaderDragging) return
  // 仅用于区分点击/拖拽（避免与双击冲突），实际窗口移动由主进程接管
  if (!isDragging) {
    const dx = e.screenX - dragStartX
    const dy = e.screenY - dragStartY
    if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
      isDragging = true
    }
  }
}

function handleHeaderMouseUp(): void {
  document.removeEventListener('mousemove', handleHeaderMouseMove)
  document.removeEventListener('mouseup', handleHeaderMouseUp)
  // 通知主进程结束拖拽循环
  window.api.widgetEndDrag()
  isHeaderDragging = false
  isDragging = false
}

// 单击/双击区分：通过 250ms 延迟判断
let clickTimer: ReturnType<typeof setTimeout> | null = null
const DOUBLE_CLICK_DELAY = 250

function handleClick(): void {
  // 展开态下点击球直接收起，无需单击/双击区分
  if (panelExpanded.value) {
    collapsePanel()
    return
  }
  if (clickTimer) {
    clearTimeout(clickTimer)
    clickTimer = null
    handleDoubleClick()
  } else {
    clickTimer = setTimeout(() => {
      clickTimer = null
      handleSingleClick()
    }, DOUBLE_CLICK_DELAY)
  }
}

async function handleSingleClick(): Promise<void> {
  if (isAnimating) return
  isAnimating = true

  try {
    if (!panelExpanded.value) {
      // === 展开流程 ===
      // 1. setShape 扩展窗口可见区域到全窗口（无需 setBounds/setOpacity，无闪烁）
      //    此时面板 opacity=0 不可见，球在 (315, 25) 正确位置
      await window.api.widgetResize({ expanded: true })
      // 2. 触发展开动画：球从 (315, 25) 缩小移动到嵌入位置，面板淡入
      panelExpanded.value = true
    } else {
      // === 收缩流程：由 collapsePanel 处理 ===
      await collapsePanel()
    }
  } finally {
    isAnimating = false
  }
}

function handleDoubleClick(): void {
  window.api.widgetBallDoubleClick()
}

// 双击展开面板标题栏：显示主界面并收缩悬浮窗
function handlePanelDoubleClick(): void {
  window.api.widgetBallDoubleClick()
  collapsePanel()
}

// 收缩面板：触发收缩动画，动画完成后 setShape 缩小可见区域
async function collapsePanel(): Promise<void> {
  if (isAnimating || !panelExpanded.value) return
  isAnimating = true

  try {
    // 1. 触发收缩动画：面板淡出，球从嵌入位置 transition 回 (315, 25)
    panelExpanded.value = false
    // 等待动画完成
    await new Promise(resolve => setTimeout(resolve, ANIMATION_DURATION_MS))
    // 2. setShape 缩小窗口可见区域到只球区域（无需 setBounds/setOpacity，无闪烁）
    //    此时面板已 opacity=0 不可见，裁剪掉的区域是透明的，无视觉变化
    await window.api.widgetResize({ expanded: false })
  } finally {
    isAnimating = false
  }
}

// 导航点击：内容标签切换面板内容，动作按钮收起并跳转主窗口
function handleNavClick(key: NavKey): void {
  if (key === 'ai') {
    // AI：收起悬浮窗并跳转主窗口 AI 对话页，聚焦输入框
    collapsePanel()
    window.api.widgetNavigateRoute('/ai-chat')
    return
  }
  if (key === 'brainstorm') {
    // 头脑风暴：收起悬浮窗并跳转主窗口头脑风暴页
    collapsePanel()
    window.api.widgetNavigateRoute('/brainstorm')
    return
  }
  activeNav.value = key as TabKey
}

// ===== 任务列表模块逻辑 =====

function priorityLabel(priority: string): string {
  switch (priority) {
    case 'high':
      return '高'
    case 'low':
      return '低'
    default:
      return '中'
  }
}

// 加载任务列表（未完成的任务，最多展示 10 条）
async function loadTasks(): Promise<void> {
  taskLoading.value = true
  try {
    const allTasks = await fetchTasks('')
    // 过滤出未完成的任务（pending / in_progress）
    const pending = allTasks.filter(
      (t) => t.status === 'pending' || t.status === 'in_progress'
    )
    taskTotal.value = pending.length
    // 排序：in_progress 优先，然后按优先级 high > medium > low
    const priorityWeight: Record<string, number> = { high: 0, medium: 1, low: 2 }
    pending.sort((a, b) => {
      if (a.status === 'in_progress' && b.status !== 'in_progress') return -1
      if (b.status === 'in_progress' && a.status !== 'in_progress') return 1
      return (priorityWeight[a.priority] ?? 1) - (priorityWeight[b.priority] ?? 1)
    })
    taskList.value = pending.slice(0, TASK_MAX_DISPLAY)
  } catch (err) {
    console.error('[FloatBall] 加载任务列表失败:', err)
    taskList.value = []
    taskTotal.value = 0
  } finally {
    taskLoading.value = false
  }
}

// 点击任务条目：收起悬浮窗并跳转主窗口任务详情
function openTaskDetail(task: Task): void {
  collapsePanel()
  window.api.widgetNavigateTask(task.id)
}

// 查看更多：打开主程序窗口
function openMainForMore(): void {
  window.api.widgetOpenMain()
}

// ===== 通知模块方法 =====

function markAllRead(): void {
  notificationStore.markAllAsRead()
  window.api.widgetNotificationsMarkAllRead()
}

function clearAllNotifications(): void {
  notificationStore.clearAll()
}

function markSingleRead(item: AppNotification): void {
  if (!item.read) {
    notificationStore.markAsRead(item.id)
  }
}

function removeSingleNotification(id: string): void {
  notificationStore.removeNotification(id)
}

function sourceLabel(source: string): string {
  switch (source) {
    case 'mcp':
      return 'MCP'
    case 'task':
      return '任务'
    case 'ai':
      return 'AI'
    default:
      return '系统'
  }
}

function formatTime(timestamp: number): string {
  if (!timestamp) return ''
  const d = new Date(timestamp)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`
  if (d.toDateString() === now.toDateString()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function initTheme(): void {
  const stored = localStorage.getItem('theme-isDark')
  if (stored !== null) {
    isDark.value = stored === 'true'
  } else {
    // 未手动设置时，跟随系统主题
    isDark.value = window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  document.documentElement.classList.toggle('dark', isDark.value)
}

// 系统主题变化时（若用户未手动设置），自动切换暗色/亮色
let themeMediaQuery: MediaQueryList | null = null
function handleSystemThemeChange(e: MediaQueryListEvent): void {
  // 用户已手动设置主题时，不跟随系统
  if (localStorage.getItem('theme-isDark') !== null) return
  isDark.value = e.matches
  document.documentElement.classList.toggle('dark', isDark.value)
}

// 用于在卸载时移除监听器
let cleanupMcpTasksChanged: (() => void) | null = null
let cleanupStorageListener: (() => void) | null = null
let cleanupWidgetNotificationsChanged: (() => void) | null = null
let cleanupWidgetRefresh: (() => void) | null = null

onMounted(() => {
  initTheme()

  // 加载任务列表
  loadTasks()
  // 加载通知历史
  notificationStore.loadNotifications()

  // 新方案：窗口固定 400×500，主进程通过 setShape 控制可见可点击区域
  // 收缩态 setShape 只暴露球区域，等效于鼠标穿透但无 forward 模式光标闪烁
  // 不需要动态鼠标穿透，不需要 resize 事件监听

  // 监听主进程任务变更事件，刷新任务列表（未读数已通过 store 响应式自动更新）
  cleanupWidgetRefresh = window.api.onWidgetRefresh(() => {
    loadTasks()
  })

  // 监听 MCP 任务变更（主窗口或 MCP 工具调用修改任务后自动刷新）
  if (window.api?.onMcpTasksChanged) {
    cleanupMcpTasksChanged = window.api.onMcpTasksChanged(() => {
      loadTasks()
    })
  }

  // 监听主窗口通知数据变更事件：主窗口执行「全部已读 / 标记单条已读 / 删除 / 清空」
  // 等操作后通过 IPC 转发到此，强制重新拉取数据库，使徽标、列表、状态实时同步
  // 同时覆盖主窗口 addNotification 产生新通知的场景（addNotification 内部会调用
  // notifyWidgetNotificationsChanged），因此无需再单独监听 onMcpNotification
  if (window.api?.onWidgetNotificationsChanged) {
    cleanupWidgetNotificationsChanged = window.api.onWidgetNotificationsChanged(() => {
      // 延迟以等待主窗口完成数据库写入，避免拉取到旧数据
      setTimeout(() => {
        notificationStore.loadNotifications(true)
      }, 500)
    })
  }

  // 监听主题变化（与主窗口同步）
  const storageHandler = (e: StorageEvent): void => {
    if (e.key === 'theme-isDark') {
      initTheme()
    }
  }
  window.addEventListener('storage', storageHandler)
  cleanupStorageListener = () => window.removeEventListener('storage', storageHandler)

  // 监听系统主题实时变化（暗色/亮色自动切换）
  themeMediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
  themeMediaQuery.addEventListener('change', handleSystemThemeChange)
})

// 切换内容标签时按需加载数据
watch(activeNav, (val) => {
  if (val === 'tasks') {
    loadTasks()
  } else if (val === 'notification') {
    notificationStore.loadNotifications()
  }
})

onUnmounted(() => {
  if (clickTimer) {
    clearTimeout(clickTimer)
  }
  if (cleanupMcpTasksChanged) {
    cleanupMcpTasksChanged()
  }
  if (cleanupStorageListener) {
    cleanupStorageListener()
  }
  if (cleanupWidgetNotificationsChanged) {
    cleanupWidgetNotificationsChanged()
  }
  if (cleanupWidgetRefresh) {
    cleanupWidgetRefresh()
  }
  if (themeMediaQuery) {
    themeMediaQuery.removeEventListener('change', handleSystemThemeChange)
  }
})
</script>

<style scoped>
.float-ball-container {
  width: 100%;
  height: 100%;
  overflow: hidden;
  position: relative;
  font-family: 'Helvetica Neue', Helvetica, 'PingFang SC', 'Hiragino Sans GB',
    'Microsoft YaHei', '微软雅黑', Arial, sans-serif;
  user-select: none;
}

/* ===== 悬浮球形态 ===== */
.float-ball {
  position: absolute;
  border-radius: 50%;
  cursor: pointer;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 提升合成层，让球的 left/top/width/height 变化走 GPU 合成，动画更流畅 */
  will-change: left, top, width, height;
  transition: left 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              top 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              width 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              height 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}


.float-ball::before {
  content: '';
  position: absolute;
  top: -2px;
  left: -2px;
  right: -2px;
  bottom: -2px;
  border-radius: 50%;
  border: 2px solid transparent;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.35s ease, border-color 0.35s ease;
  z-index: -1;
}

.float-ball:hover::before {
  opacity: 1;
  border-color: rgba(64, 158, 255, 0.5);
  animation: glow-ring-pulse 2s ease-in-out infinite;
  box-shadow:
    0 0 8px rgba(64, 158, 255, 0.25),
    0 0 20px rgba(64, 158, 255, 0.15),
    inset 0 0 8px rgba(64, 158, 255, 0.1);
}

.ball-inner {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: linear-gradient(135deg, rgba(64, 158, 255, 0.85), rgba(102, 177, 255, 0.75));
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  box-shadow: inset 0 0 1px rgba(255, 255, 255, 0.3);
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  border: 1px solid rgba(255, 255, 255, 0.2);
  transition: box-shadow 0.35s ease, background 0.35s ease;
}

.float-ball:hover .ball-inner {
  background: linear-gradient(135deg, rgba(64, 158, 255, 0.95), rgba(102, 177, 255, 0.88));
  box-shadow:
    inset 0 0 1px rgba(255, 255, 255, 0.5),
    0 0 12px rgba(64, 158, 255, 0.45),
    0 0 28px rgba(64, 158, 255, 0.25);
}

.ball-icon {
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.ball-badge {
  position: absolute;
  top: -2px;
  right: -2px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  background: #f56c6c;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  text-align: center;
  border-radius: 9px;
  border: 2px solid rgba(255, 255, 255, 0.9);
  pointer-events: none;
  transition: min-width 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              height 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              font-size 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              line-height 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.ball-badge.embedded {
  top: -4px;
  right: -4px;
  min-width: 14px;
  height: 14px;
  font-size: 8px;
  line-height: 14px;
  padding: 0 3px;
  border-radius: 7px;
}

/* ===== 暗色主题 - 悬浮球 ===== */
.float-ball-container.dark .ball-inner {
  background: linear-gradient(135deg, rgba(64, 158, 255, 0.9), rgba(48, 102, 176, 0.85));
  box-shadow: inset 0 0 1px rgba(255, 255, 255, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.15);
}

.float-ball-container.dark .float-ball:hover .ball-inner {
  background: linear-gradient(135deg, rgba(64, 158, 255, 1), rgba(72, 126, 200, 0.95));
  box-shadow:
    inset 0 0 1px rgba(255, 255, 255, 0.4),
    0 0 14px rgba(64, 158, 255, 0.55),
    0 0 35px rgba(64, 158, 255, 0.3);
}

.float-ball-container.dark .float-ball:hover::before {
  border-color: rgba(102, 177, 255, 0.6);
  box-shadow:
    0 0 10px rgba(64, 158, 255, 0.35),
    0 0 25px rgba(64, 158, 255, 0.2),
    inset 0 0 10px rgba(64, 158, 255, 0.15);
}

/* ===== 展开态：面板容器 ===== */
.float-panel {
  width: 100%;
  height: 100%;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  box-shadow:
    0 8px 32px rgba(0, 0, 0, 0.12),
    0 2px 8px rgba(0, 0, 0, 0.08),
    inset 0 0 1px rgba(255, 255, 255, 0.4);
  border: 1px solid rgba(255, 255, 255, 0.3);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  /* 窗口拖拽：由 JS mousedown 手动处理（详见 handleHeaderMouseDown） */
  /* 动画：从右上角（球的位置）向外生长 */
  opacity: 0;
  transform: scale(0.85);
  transform-origin: top right;
  pointer-events: none;
  transition: opacity 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.float-panel.visible {
  opacity: 1;
  transform: scale(1);
  pointer-events: auto;
}

.float-ball-container.dark .float-panel {
  background: rgba(30, 30, 54, 0.94);
  box-shadow:
    0 8px 32px rgba(0, 0, 0, 0.4),
    0 2px 8px rgba(0, 0, 0, 0.3),
    inset 0 0 1px rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

/* ===== 面板顶部标题栏 ===== */
.panel-header {
  height: 40px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px 0 16px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
  /* 标题栏可拖拽：由 handleHeaderMouseDown JS 处理 */
}

.panel-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  letter-spacing: 0.3px;
}

.float-ball-container.dark .panel-header {
  border-bottom-color: rgba(255, 255, 255, 0.08);
}

.float-ball-container.dark .panel-title {
  color: #e0e0e8;
}

/* ===== 面板主体：左侧导航 + 右侧内容 ===== */
.panel-body {
  flex: 1;
  display: flex;
  overflow: hidden;
}

/* ===== 左侧导航栏 ===== */
.panel-sidebar {
  width: 56px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px 0;
  gap: 8px;
  border-right: 1px solid rgba(0, 0, 0, 0.06);
  background: rgba(0, 0, 0, 0.02);
}

.nav-item {
  width: 40px;
  height: 40px;
  border: none;
  background: transparent;
  color: #606266;
  cursor: pointer;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  transition: all 0.18s ease;
}

.nav-item:hover {
  background: rgba(64, 158, 255, 0.1);
  color: #409eff;
}

.nav-item.active {
  background: linear-gradient(135deg, rgba(64, 158, 255, 0.18), rgba(102, 177, 255, 0.12));
  color: #409eff;
  box-shadow: inset 0 0 0 1px rgba(64, 158, 255, 0.25);
}

/* 动作按钮（AI、头脑风暴）与内容标签之间添加分隔线 */
.nav-item.nav-action {
  margin-top: 4px;
  position: relative;
}

.nav-item.nav-action::before {
  content: '';
  position: absolute;
  top: -6px;
  left: 8px;
  right: 8px;
  height: 1px;
  background: rgba(0, 0, 0, 0.08);
}

.nav-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.nav-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 14px;
  height: 14px;
  padding: 0 4px;
  background: #f56c6c;
  color: #fff;
  font-size: 9px;
  font-weight: 600;
  line-height: 14px;
  text-align: center;
  border-radius: 7px;
  border: 1.5px solid rgba(255, 255, 255, 0.9);
  pointer-events: none;
}

.float-ball-container.dark .panel-sidebar {
  border-right-color: rgba(255, 255, 255, 0.06);
  background: rgba(255, 255, 255, 0.03);
}

.float-ball-container.dark .nav-item {
  color: #a0a0b0;
}

.float-ball-container.dark .nav-item:hover {
  background: rgba(64, 158, 255, 0.18);
  color: #66b1ff;
}

.float-ball-container.dark .nav-item.active {
  background: linear-gradient(135deg, rgba(64, 158, 255, 0.25), rgba(102, 177, 255, 0.15));
  color: #66b1ff;
  box-shadow: inset 0 0 0 1px rgba(64, 158, 255, 0.4);
}

.float-ball-container.dark .nav-item.nav-action::before {
  background: rgba(255, 255, 255, 0.08);
}

/* ===== 右侧内容区 ===== */
.panel-content {
  flex: 1;
  overflow: hidden;
  position: relative;
}

.content-module {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ===== 模块通用样式 ===== */
.module-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px 6px;
}

.module-title {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  letter-spacing: 0.3px;
}

.module-count {
  font-size: 11px;
  color: #909399;
  background: rgba(0, 0, 0, 0.05);
  padding: 1px 6px;
  border-radius: 8px;
}

/* ===== 内嵌悬浮式滚动条（默认透明，hover 显示） ===== */
.task-list,
.notif-list {
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}

.task-list:hover,
.notif-list:hover {
  scrollbar-color: rgba(0, 0, 0, 0.2) transparent;
}

.task-list::-webkit-scrollbar,
.notif-list::-webkit-scrollbar {
  width: 6px;
}

.task-list::-webkit-scrollbar-track,
.notif-list::-webkit-scrollbar-track {
  background: transparent;
}

.task-list::-webkit-scrollbar-thumb,
.notif-list::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 3px;
}

.task-list:hover::-webkit-scrollbar-thumb,
.notif-list:hover::-webkit-scrollbar-thumb {
  background: rgba(0, 0, 0, 0.2);
}

/* ===== 任务列表模块 ===== */
.task-list {
  padding: 0 10px;
}

.task-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 40px 0;
  color: #909399;
}

.empty-icon {
  font-size: 28px;
  opacity: 0.6;
}

.empty-text {
  font-size: 12px;
}

.task-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s ease;
}

.task-item:hover {
  background: rgba(64, 158, 255, 0.08);
}

.task-status-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #909399;
}

.task-status-dot.status-pending {
  background: #e6a23c;
}

.task-status-dot.status-in_progress {
  background: #409eff;
}

.task-title {
  flex: 1;
  font-size: 12px;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}

.task-priority {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  line-height: 1.4;
}

.priority-high {
  color: #f56c6c;
  background: rgba(245, 108, 108, 0.1);
}

.priority-medium {
  color: #e6a23c;
  background: rgba(230, 162, 60, 0.1);
}

.priority-low {
  color: #909399;
  background: rgba(144, 147, 153, 0.1);
}

.task-loading {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #909399;
  font-size: 12px;
}

.task-more {
  flex-shrink: 0;
  text-align: center;
  padding: 8px;
  font-size: 11px;
  color: #409eff;
  cursor: pointer;
  border-top: 1px solid rgba(0, 0, 0, 0.04);
  transition: background 0.15s ease;
}

.task-more:hover {
  background: rgba(64, 158, 255, 0.06);
}

/* ===== 任务模块暗色主题 ===== */
.float-ball-container.dark .module-title {
  color: #e0e0e8;
}

.float-ball-container.dark .module-count {
  background: rgba(255, 255, 255, 0.08);
  color: #90909a;
}

.float-ball-container.dark .task-list:hover,
.float-ball-container.dark .notif-list:hover {
  scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.float-ball-container.dark .task-list:hover::-webkit-scrollbar-thumb,
.float-ball-container.dark .notif-list:hover::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
}

.float-ball-container.dark .task-item:hover {
  background: rgba(64, 158, 255, 0.12);
}

.float-ball-container.dark .task-title {
  color: #e0e0e8;
}

.float-ball-container.dark .task-more {
  border-top-color: rgba(255, 255, 255, 0.06);
}

.float-ball-container.dark .task-more:hover {
  background: rgba(64, 158, 255, 0.1);
}

/* ===== 通知模块 ===== */
.module-actions {
  display: flex;
  gap: 4px;
}

.action-btn {
  border: none;
  background: rgba(0, 0, 0, 0.04);
  color: #606266;
  font-size: 10px;
  padding: 3px 8px;
  border-radius: 5px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.action-btn:hover {
  background: rgba(64, 158, 255, 0.12);
  color: #409eff;
}

.notif-list {
  padding: 0 10px 8px;
}

.notif-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  margin-bottom: 6px;
  border-radius: 8px;
  border-left: 3px solid #909399;
  background: rgba(0, 0, 0, 0.02);
  cursor: pointer;
  transition: all 0.15s ease;
}

.notif-item:hover {
  background: rgba(0, 0, 0, 0.04);
}

.notif-item.unread {
  background: rgba(64, 158, 255, 0.06);
}

.notif-info {
  border-left-color: #409eff;
}
.notif-success {
  border-left-color: #67c23a;
}
.notif-warning {
  border-left-color: #e6a23c;
}
.notif-error {
  border-left-color: #f56c6c;
}

.notif-main {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.notif-title-row {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 2px;
}

.notif-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #409eff;
  flex-shrink: 0;
}

.notif-title {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notif-item.unread .notif-title {
  color: #409eff;
}

.notif-message {
  font-size: 11px;
  color: #606266;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  margin-bottom: 4px;
}

.notif-meta {
  display: flex;
  gap: 8px;
  font-size: 10px;
  color: #909399;
}

.notif-source {
  padding: 0 4px;
  background: rgba(0, 0, 0, 0.05);
  border-radius: 3px;
}

.notif-delete {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border: none;
  background: transparent;
  color: #c0c4cc;
  font-size: 16px;
  cursor: pointer;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  transition: all 0.15s ease;
}

.notif-delete:hover {
  background: rgba(245, 108, 108, 0.12);
  color: #f56c6c;
}

/* ===== 通知模块暗色主题 ===== */
.float-ball-container.dark .action-btn {
  background: rgba(255, 255, 255, 0.06);
  color: #a0a0b0;
}

.float-ball-container.dark .action-btn:hover {
  background: rgba(64, 158, 255, 0.18);
  color: #66b1ff;
}

.float-ball-container.dark .notif-item {
  background: rgba(255, 255, 255, 0.03);
}

.float-ball-container.dark .notif-item:hover {
  background: rgba(255, 255, 255, 0.06);
}

.float-ball-container.dark .notif-item.unread {
  background: rgba(64, 158, 255, 0.1);
}

.float-ball-container.dark .notif-title {
  color: #e0e0e8;
}

.float-ball-container.dark .notif-message {
  color: #a0a0b0;
}

.float-ball-container.dark .notif-source {
  background: rgba(255, 255, 255, 0.08);
}

.float-ball-container.dark .notif-delete:hover {
  background: rgba(245, 108, 108, 0.2);
}

/* ===== 辉光脉冲动画 ===== */
@keyframes glow-ring-pulse {
  0%, 100% {
    transform: scale(1);
    border-color: rgba(64, 158, 255, 0.45);
    box-shadow:
      0 0 6px rgba(64, 158, 255, 0.2),
      0 0 16px rgba(64, 158, 255, 0.12);
  }
  50% {
    transform: scale(1.06);
    border-color: rgba(64, 158, 255, 0.7);
    box-shadow:
      0 0 12px rgba(64, 158, 255, 0.35),
      0 0 28px rgba(64, 158, 255, 0.2),
      0 0 40px rgba(64, 158, 255, 0.1);
  }
}

/* 悬浮球非 hover 时, 光环微弱的呼吸起伏让小球感觉有生命力 */
.float-ball::before {
  animation: glow-breathe 4s ease-in-out infinite;
}

@keyframes glow-breathe {
  0%, 100% {
    opacity: 0;
    box-shadow: none;
  }
  50% {
    opacity: 0.25;
    border-color: rgba(64, 158, 255, 0.15);
    box-shadow: 0 0 4px rgba(64, 158, 255, 0.06);
  }
}

/* ===== 平滑过渡动画（由 .float-ball 和 .float-panel 上的 CSS transition 驱动） ===== */
</style>
