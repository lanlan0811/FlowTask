import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { Task } from '@/api/task'
import { useNotificationStore } from './notification'
import {
  fetchTasks,
  fetchTask,
  createTask,
  updateTask,
  deleteTask,
  batchUpdatePriority,
  batchUpdateStatus,
  batchDeleteTasks,
  batchUpdateTags,
  batchMoveTasks,
  fetchAcceptanceCriteria,
  batchSaveAcceptanceCriteria
} from '@/api/task'

export const useTaskStore = defineStore('task', () => {
  const tasks = ref<Task[]>([])
  const selectedTaskId = ref<string | null>(null)
  const selectedTask = ref<Task | null>(null)
  const childrenTasks = ref<Task[]>([])
  const expandedIds = ref(new Set<string>())
  const loading = ref(false)
  const detailLoading = ref(false)
  const searchQuery = ref('')
  const filterStatus = ref('')
  const filterPriority = ref('')

  // ===== 显示/隐藏已完成任务 =====
  const hideCompleted = ref(false)

  function toggleHideCompleted() {
    hideCompleted.value = !hideCompleted.value
  }

  // ===== 批量操作选中状态 =====
  const selectionMode = ref(false)
  const selectedTaskIds = ref(new Set<string>())

  // ===== 拖拽排序状态 =====
  const draggedTaskId = ref<string | null>(null)

  // 悬浮窗导航请求：通知 TaskView 切换到指定选项卡
  const requestedTab = ref<'board' | 'list' | 'issues' | ''>('')

  const isSelected = computed(() => selectedTaskId.value !== null)
  const selectedCount = computed(() => selectedTaskIds.value.size)
  const hasSelection = computed(() => selectedTaskIds.value.size > 0)

  const otherTasks = computed(() => {
    const allTasks: Task[] = []
    const flatten = (taskList: Task[]) => {
      for (const t of taskList) {
        allTasks.push(t)
        if (t.children?.length) flatten(t.children)
      }
    }
    flatten(tasks.value)
    if (!selectedTaskId.value) return allTasks
    return allTasks.filter((t) => t.id !== selectedTaskId.value)
  })

  const filteredTasks = computed(() => {
    const query = searchQuery.value.trim().toLowerCase()
    const statusFilter = filterStatus.value
    const priorityFilter = filterPriority.value

    if (!query && !statusFilter && !priorityFilter) return tasks.value

    const filterTask = (task: Task): Task | null => {
      const matchesSelf =
        (!query || task.title.toLowerCase().includes(query) || (task.description || '').toLowerCase().includes(query)) &&
        (!statusFilter || task.status === statusFilter) &&
        (!priorityFilter || task.priority === priorityFilter)

      const filteredChildren = (task.children || [])
        .map(filterTask)
        .filter((t): t is Task => t !== null)

      if (matchesSelf) {
        return { ...task, children: filteredChildren.length > 0 ? filteredChildren : task.children }
      }
      if (filteredChildren.length > 0) {
        return { ...task, children: filteredChildren }
      }
      return null
    }

    return tasks.value.map(filterTask).filter((t): t is Task => t !== null)
  })

  const hasActiveFilter = computed(() => !!searchQuery.value.trim() || !!filterStatus.value || !!filterPriority.value)

  async function loadTasks() {
    loading.value = true
    try {
      const flatTasks = await fetchTasks()
      const taskMap = new Map<string, Task>()
      flatTasks.forEach((t) => {
        t.children = []
        taskMap.set(t.id, t)
      })
      const rootTasks: Task[] = []
      flatTasks.forEach((t) => {
        if (t.parentId && taskMap.has(t.parentId)) {
          taskMap.get(t.parentId)!.children!.push(t)
        } else {
          rootTasks.push(t)
        }
      })
      tasks.value = rootTasks
    } finally {
      loading.value = false
    }
  }

  /**
   * 刷新当前选中任务的详情和子任务数据
   * 在外部（如 MCP 工具调用）修改任务后，确保详情面板数据同步
   */
  async function refreshCurrentTask() {
    if (!selectedTaskId.value) return
    detailLoading.value = true
    try {
      selectedTask.value = await fetchTask(selectedTaskId.value)
      await loadChildrenTasks(selectedTaskId.value)
    } finally {
      detailLoading.value = false
    }
  }

  async function selectTask(id: string | null) {
    selectedTaskId.value = id
    if (id) {
      expandToTask(id)
      detailLoading.value = true
      try {
        selectedTask.value = await fetchTask(id)
        await loadChildrenTasks(id)
      } finally {
        detailLoading.value = false
      }
    } else {
      selectedTask.value = null
      childrenTasks.value = []
    }
  }

  function expandToTask(taskId: string) {
    const expandRecursive = (taskList: Task[]): boolean => {
      for (const task of taskList) {
        if (task.id === taskId) {
          return true
        }
        if (task.children?.length) {
          if (expandRecursive(task.children)) {
            expandedIds.value.add(task.id)
            return true
          }
        }
      }
      return false
    }
    expandRecursive(tasks.value)
    expandedIds.value.add(taskId)
  }

  async function addTask(data: Partial<Task>): Promise<Task> {
    const created = await createTask(data)
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    // 前端 UI 创建任务通知（MCP 工具调用场景由后端 task.service.ts 统一触发，不在此处重复）
    const notificationStore = useNotificationStore()
    notificationStore.notifyTaskCreate(created.title, created.id)
    return created
  }

  async function saveTask(id: string, data: Partial<Task>) {
    const updated = await updateTask(id, data)
    selectedTask.value = updated
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    return updated
  }

  function findTaskInTree(taskList: Task[], id: string): Task | undefined {
    for (const task of taskList) {
      if (task.id === id) return task
      if (task.children && task.children.length > 0) {
        const found = findTaskInTree(task.children, id)
        if (found) return found
      }
    }
    return undefined
  }

  async function removeTask(id: string) {
    const taskTitle = findTaskInTree(tasks.value, id)?.title || ''
    await deleteTask(id)
    if (selectedTaskId.value === id) {
      selectedTaskId.value = null
      selectedTask.value = null
      childrenTasks.value = []
    }
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    // 添加任务删除通知
    const notificationStore = useNotificationStore()
    notificationStore.addNotification({
      type: 'warning',
      title: '任务已删除',
      message: `「${taskTitle}」已删除`,
      source: 'task',
      taskId: id
    })
  }

  async function changeStatus(id: string, status: string) {
    const oldStatus = tasks.value.find((t) => t.id === id)?.status
    const taskTitle = tasks.value.find((t) => t.id === id)?.title || ''
    await updateTask(id, { status })
    await loadTasks()
    if (selectedTaskId.value === id && selectedTask.value) {
      selectedTask.value = { ...selectedTask.value, status }
    }
    window.api?.notifyTasksChanged?.()
    if (oldStatus && oldStatus !== status) {
      // 统一通过消息通知中心触发通知（持久化 + Toast + 系统通知）
      // 注意：后端 task.service.ts 已 emit MCP_NOTIFICATION，但那是 MCP 工具调用场景；
      // 此处是用户手动变更状态，需独立通知
      const notificationStore = useNotificationStore()
      notificationStore.notifyTaskChange(taskTitle, oldStatus, status, id)
    }
  }

  /**
   * 递归收集任务树中所有后代任务 ID（含自身）
   */
  function collectDescendantIds(taskList: Task[], id: string): string[] {
    const result: string[] = []
    const findAndCollect = (list: Task[]): boolean => {
      for (const t of list) {
        if (t.id === id) {
          result.push(t.id)
          if (t.children?.length) {
            const collectChildren = (children: Task[]) => {
              for (const c of children) {
                result.push(c.id)
                if (c.children?.length) collectChildren(c.children)
              }
            }
            collectChildren(t.children)
          }
          return true
        }
        if (t.children?.length && findAndCollect(t.children)) return true
      }
      return false
    }
    findAndCollect(taskList)
    return result
  }

  /**
   * 重置任务到初始待办状态（高危操作，递归重置自身及所有子任务）
   * - 状态回退为 pending
   * - 进度重置为 0
   * - 清空实际开始/结束时间
   * - 所有验收标准状态重置为 pending
   */
  async function resetTask(id: string) {
    const taskTitle = findTaskInTree(tasks.value, id)?.title || ''
    // 1. 递归收集自身及所有后代任务 ID
    const allIds = collectDescendantIds(tasks.value, id)
    // 2. 逐个重置（并行执行 updateTask，验收标准需先 fetch 再 save）
    await Promise.all(
      allIds.map(async (taskId) => {
        // 重置任务状态、进度、时间
        await updateTask(taskId, {
          status: 'pending',
          progress: 0,
          actualStartTime: undefined,
          actualEndTime: undefined
        })
        // 重置所有验收标准状态为 pending（保留 content）
        try {
          const criteria = await fetchAcceptanceCriteria(taskId)
          if (criteria.length > 0) {
            await batchSaveAcceptanceCriteria(
              taskId,
              criteria.map((c) => ({
                content: c.content,
                status: 'pending' as const,
                order: c.order,
                notes: null
              }))
            )
          }
        } catch {
          // 验收标准重置失败不阻断主流程（可能任务无验收标准）
        }
      })
    )
    // 3. 同步选中态（若选中的任务在重置范围内）
    if (selectedTaskId.value && allIds.includes(selectedTaskId.value) && selectedTask.value) {
      selectedTask.value = {
        ...selectedTask.value,
        status: 'pending',
        progress: 0,
        actualStartTime: undefined,
        actualEndTime: undefined
      }
    }
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    // 4. 推送通知
    const notificationStore = useNotificationStore()
    const count = allIds.length
    notificationStore.addNotification({
      type: 'warning',
      title: '任务已重置',
      message:
        count > 1
          ? `「${taskTitle}」及其 ${count - 1} 个子任务已重置为初始待办状态`
          : `「${taskTitle}」已重置为初始待办状态`,
      source: 'task',
      taskId: id
    })
  }

  function toggleExpand(id: string) {
    if (expandedIds.value.has(id)) {
      expandedIds.value.delete(id)
    } else {
      expandedIds.value.add(id)
    }
  }

  async function loadChildrenTasks(taskId: string) {
    const children = await fetchTasks(taskId)
    childrenTasks.value = children
  }

  function getOrderedChildren(parentTask: Task | null): Task[] {
    if (!parentTask || !parentTask.children) return []

    const children = [...parentTask.children]
    if (!parentTask.executionOrder || parentTask.executionOrder === '[]') {
      return children.sort(
        (a, b) => a.order - b.order || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      )
    }

    let orderedIds: string[]
    try {
      orderedIds = JSON.parse(parentTask.executionOrder) as string[]
      if (!Array.isArray(orderedIds)) throw new Error('not array')
    } catch {
      return children.sort(
        (a, b) => a.order - b.order || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      )
    }

    const result: Task[] = []
    const remaining = [...children]

    for (const id of orderedIds) {
      const idx = remaining.findIndex((c) => c.id === id)
      if (idx >= 0) {
        result.push(remaining[idx])
        remaining.splice(idx, 1)
      }
    }

    if (remaining.length > 0) {
      remaining.sort(
        (a, b) => a.order - b.order || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      )
      result.push(...remaining)
    }

    return result
  }

  /**
   * 获取子任务，按状态优先级排序（进行中 > 待开始 > 已取消 > 已完成），
   * 同一状态内保持执行流程顺序
   */
  function getChildrenSortedByStatus(parentTask: Task | null): Task[] {
    const ordered = getOrderedChildren(parentTask)
    const statusPriority: Record<string, number> = {
      in_progress: 0,
      pending: 1,
      cancelled: 2,
      completed: 3
    }
    return [...ordered].sort((a, b) => {
      const pa = statusPriority[a.status] ?? 99
      const pb = statusPriority[b.status] ?? 99
      if (pa !== pb) return pa - pb
      const ai = ordered.findIndex((t) => t.id === a.id)
      const bi = ordered.findIndex((t) => t.id === b.id)
      return ai - bi
    })
  }

  /**
   * 递归过滤已完成的任务（当 hideCompleted 为 true 时）
   * 规则：
   * - 未完成的任务始终显示
   * - 已完成但还有未完成子任务的任务：显示，但只显示未完成的子任务
   * - 已完成且所有子任务也已完成的任务：隐藏
   */
  function filterVisibleTasks(taskList: Task[]): Task[] {
    if (!hideCompleted.value) return taskList
    const result: Task[] = []
    for (const task of taskList) {
      const filteredChildren = task.children?.length ? filterVisibleTasks(task.children) : []
      if (task.status === 'completed') {
        if (filteredChildren.length > 0) {
          result.push({ ...task, children: filteredChildren })
        }
      } else {
        result.push({ ...task, children: filteredChildren })
      }
    }
    return result
  }

  /**
   * 获取经排序+隐藏已完成过滤后的子任务列表
   */
  function getSortedVisibleChildren(parentTask: Task | null): Task[] {
    const sorted = getChildrenSortedByStatus(parentTask)
    if (!hideCompleted.value) return sorted
    return filterVisibleTasks(sorted)
  }

  async function saveExecutionOrder(parentId: string, orderedChildrenIds: string[]) {
    const executionOrderJson = JSON.stringify(orderedChildrenIds)
    const updated = await updateTask(parentId, { executionOrder: executionOrderJson })
    selectedTask.value = updated
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    return updated
  }

  async function toggleBlockDeep(taskId: string, blockDeep: boolean) {
    const updated = await updateTask(taskId, { blockDeep })
    const idx = childrenTasks.value.findIndex((t) => t.id === taskId)
    if (idx >= 0) {
      childrenTasks.value[idx] = { ...childrenTasks.value[idx], blockDeep }
    }
    if (selectedTaskId.value === taskId && selectedTask.value) {
      selectedTask.value = { ...selectedTask.value, blockDeep }
    }
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    return updated
  }

  // ===== 批量选中管理 =====

  function toggleSelectMode() {
    selectionMode.value = !selectionMode.value
    if (!selectionMode.value) {
      selectedTaskIds.value.clear()
      selectedTaskIds.value = new Set()
    }
  }

  function isTaskSelected(id: string): boolean {
    return selectedTaskIds.value.has(id)
  }

  function toggleTaskSelection(id: string) {
    const newSet = new Set(selectedTaskIds.value)
    if (newSet.has(id)) {
      newSet.delete(id)
    } else {
      newSet.add(id)
    }
    selectedTaskIds.value = newSet
  }

  /** 全选当前过滤后可见的所有任务（含子任务） */
  function selectAll() {
    const newSet = new Set<string>()
    const collect = (taskList: Task[]) => {
      for (const t of taskList) {
        newSet.add(t.id)
        if (t.children?.length) collect(t.children)
      }
    }
    collect(filteredTasks.value)
    selectedTaskIds.value = newSet
  }

  function deselectAll() {
    selectedTaskIds.value = new Set()
  }

  function clearSelection() {
    selectedTaskIds.value = new Set()
  }

  // ===== 批量操作 =====

  async function batchSetPriority(priority: string) {
    const ids = Array.from(selectedTaskIds.value)
    if (ids.length === 0) return
    await batchUpdatePriority(ids, priority)
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    clearSelection()
  }

  async function batchChangeStatus(status: string) {
    const ids = Array.from(selectedTaskIds.value)
    if (ids.length === 0) return
    await batchUpdateStatus(ids, status)
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    // 推送通知
    const notificationStore = useNotificationStore()
    const statusLabel: Record<string, string> = {
      pending: '待处理',
      in_progress: '进行中',
      completed: '已完成',
      cancelled: '已取消'
    }
    notificationStore.addNotification({
      type: status === 'completed' ? 'success' : status === 'cancelled' ? 'warning' : 'info',
      title: '批量变更任务状态',
      message: `已将 ${ids.length} 个任务标记为「${statusLabel[status] || status}」`,
      source: 'task'
    })
    clearSelection()
  }

  async function batchRemove() {
    const ids = Array.from(selectedTaskIds.value)
    if (ids.length === 0) return
    await batchDeleteTasks(ids, true)
    // 如果选中的任务中有当前选中的任务，清除选中
    if (selectedTaskId.value && ids.includes(selectedTaskId.value)) {
      selectedTaskId.value = null
      selectedTask.value = null
      childrenTasks.value = []
    }
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    clearSelection()
    // 添加批量删除通知
    const notificationStore = useNotificationStore()
    notificationStore.addNotification({
      type: 'warning',
      title: '批量删除任务',
      message: `已删除 ${ids.length} 个任务`,
      source: 'task'
    })
  }

  async function batchSetTags(tags: string[], mode: 'add' | 'remove' | 'replace') {
    const ids = Array.from(selectedTaskIds.value)
    if (ids.length === 0) return
    await batchUpdateTags(ids, tags, mode)
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    clearSelection()
  }

  async function batchMove(parentId: string | null) {
    const ids = Array.from(selectedTaskIds.value)
    if (ids.length === 0) return
    await batchMoveTasks(ids, parentId)
    await loadTasks()
    window.api?.notifyTasksChanged?.()
    clearSelection()
  }

  // ===== 拖拽排序 =====

  /** 收集所有任务的扁平映射（id -> task），用于查找 */
  function buildTaskMap(): Map<string, Task> {
    const map = new Map<string, Task>()
    const collect = (taskList: Task[]) => {
      for (const t of taskList) {
        map.set(t.id, t)
        if (t.children?.length) collect(t.children)
      }
    }
    collect(tasks.value)
    return map
  }

  /** 检查 targetId 是否是 ancestorId 的后代（环检测） */
  function isDescendant(ancestorId: string, targetId: string): boolean {
    const map = buildTaskMap()
    const ancestor = map.get(ancestorId)
    if (!ancestor || !ancestor.children) return false
    const check = (taskList: Task[]): boolean => {
      for (const t of taskList) {
        if (t.id === targetId) return true
        if (t.children?.length && check(t.children)) return true
      }
      return false
    }
    return check(ancestor.children)
  }

  /**
   * 处理拖拽放置
   * @param draggedId 被拖拽的任务ID
   * @param targetId 目标任务ID
   * @param position 放置位置：before（前方同级）/ after（后方同级）/ inside（作为子任务）
   */
  async function handleTaskDrop(
    draggedId: string,
    targetId: string,
    position: 'before' | 'after' | 'inside'
  ) {
    if (draggedId === targetId) return

    const map = buildTaskMap()
    const draggedTask = map.get(draggedId)
    const targetTask = map.get(targetId)
    if (!draggedTask || !targetTask) return

    // 环检测：禁止将父任务拖拽到自己的子任务下
    if (position === 'inside' && isDescendant(draggedId, targetId)) {
      return
    }
    // 同样禁止拖到后代的 before/after（会形成环）
    if ((position === 'before' || position === 'after') && isDescendant(draggedId, targetId)) {
      return
    }

    if (position === 'inside') {
      // 移动为子任务
      await updateTask(draggedId, { parentId: targetId })
    } else {
      // 同级排序
      const parentId = targetTask.parentId
      if (parentId) {
        // 有父任务：更新父任务的 executionOrder
        const parent = map.get(parentId)
        if (parent) {
          const siblings = getOrderedChildren(parent)
          // 从列表中移除被拖拽的任务
          const filtered = siblings.filter((t) => t.id !== draggedId)
          const targetIdx = filtered.findIndex((t) => t.id === targetId)
          if (targetIdx < 0) return
          const insertIdx = position === 'before' ? targetIdx : targetIdx + 1
          filtered.splice(insertIdx, 0, draggedTask)
          const newOrder = filtered.map((t) => t.id)
          await updateTask(parentId, { executionOrder: JSON.stringify(newOrder) })
        }
      } else {
        // 根级任务：更新 order 字段
        const newOrder = position === 'before' ? targetTask.order - 1 : targetTask.order + 1
        await updateTask(draggedId, { order: newOrder })
      }
    }

    await loadTasks()
    window.api?.notifyTasksChanged?.()
  }

  return {
    tasks,
    selectedTaskId,
    selectedTask,
    childrenTasks,
    expandedIds,
    loading,
    detailLoading,
    searchQuery,
    filterStatus,
    filterPriority,
    isSelected,
    otherTasks,
    filteredTasks,
    hasActiveFilter,
    hideCompleted,
    toggleHideCompleted,
    getChildrenSortedByStatus,
    filterVisibleTasks,
    getSortedVisibleChildren,
    // 批量操作状态
    selectionMode,
    selectedTaskIds,
    selectedCount,
    hasSelection,
    // 拖拽状态
    draggedTaskId,
    loadTasks,
    refreshCurrentTask,
    selectTask,
    expandToTask,
    addTask,
    saveTask,
    removeTask,
    changeStatus,
    resetTask,
    toggleExpand,
    loadChildrenTasks,
    getOrderedChildren,
    saveExecutionOrder,
    toggleBlockDeep,
    // 批量选中管理
    toggleSelectMode,
    isTaskSelected,
    toggleTaskSelection,
    selectAll,
    deselectAll,
    clearSelection,
    // 批量操作
    batchSetPriority,
    batchChangeStatus,
    batchRemove,
    batchSetTags,
    batchMove,
    // 拖拽排序
    isDescendant,
    handleTaskDrop,
    requestedTab
  }
})
