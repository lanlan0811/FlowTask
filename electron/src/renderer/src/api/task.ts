import { useAppStore } from '@/stores/app'
import { getApiBaseUrl } from './base'

async function getBaseURL(): Promise<string> {
  const appStore = useAppStore()

  // online 模式使用公网服务地址
  if (appStore.mode === 'online') {
    return `${appStore.serviceUrl}/api`
  }

  // local 模式通过 getApiBaseUrl 获取
  // demo 模式下返回相对路径 /api，Electron 模式下返回 http://localhost:{port}/api
  return getApiBaseUrl()
}

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const baseURL = await getBaseURL()
  const appStore = useAppStore()
  // 注入 x-operator 头，用于操作日志记录操作人
  // 本地模式默认 'local-user'，在线模式默认 'online-user'
  const operator = appStore.mode === 'online' ? 'online-user' : 'local-user'
  const headers = {
    'Content-Type': 'application/json',
    'x-operator': operator,
    ...(options?.headers || {})
  }
  try {
    const response = await fetch(`${baseURL}${url}`, {
      ...options,
      headers
    })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(`API Error ${response.status}: ${text}`)
    }
    return response.json()
  } catch (error) {
    // 在线模式请求失败时，回退到本地服务处理当前请求
    // 但不自动切换模式，避免覆盖用户的手动选择
    if (appStore.mode === 'online') {
      const fallbackURL = `${await getApiBaseUrl()}${url}`
      try {
        const response = await fetch(fallbackURL, {
          ...options,
          headers
        })
        if (!response.ok) {
          const text = await response.text()
          throw new Error(`API Error ${response.status}: ${text}`)
        }
        // 回退成功，仅处理当前请求，不改变模式
        return response.json()
      } catch {
        // 回退也失败，抛出原始错误
        throw error
      }
    }
    throw error
  }
}

// ===== Types =====

/** 任务列表分页响应格式 */
export interface TaskListResponse {
  items: Task[]
  total: number
  page: number
  pageSize: number
}

/** 验收标准状态 */
export type AcceptanceCriterionStatus = 'pending' | 'passed' | 'rejected'

/** 验收标准 */
export interface AcceptanceCriterion {
  id: string
  taskId: string
  content: string
  status: AcceptanceCriterionStatus
  order: number
  notes: string | null
  // 是否强制人工验收：true 表示 AI 不可代验，必须用户人工验收
  requireManualReview: boolean
  createdAt: string
  updatedAt: string
}

/** 验收标准输入项（创建/更新任务时一并传入） */
export interface AcceptanceCriterionInput {
  content: string
  status?: AcceptanceCriterionStatus
  order?: number
  notes?: string | null
  requireManualReview?: boolean
}

export interface Task {
  id: string
  parentId?: string
  title: string
  description?: string
  priority: string
  status: string
  startTime?: string
  endTime?: string
  actualStartTime?: string
  actualEndTime?: string
  duration?: number
  order: number
  // 执行流程规划：父任务对直接下级任务执行顺序的显式声明（JSON 序列化的 UUID 数组）
  executionOrder?: string | null
  // 阻塞深入标记：true 时查找算法不深入该任务的子任务，直接返回该任务本身
  blockDeep?: boolean
  progress: number
  children?: Task[]
  // 验收标准列表（findOne 时附带）
  acceptanceCriteriaList?: AcceptanceCriterion[]
  createdAt: string
  updatedAt: string
}

// ===== Task API =====

export async function fetchTasks(parentId?: string): Promise<Task[]> {
  const query = parentId !== undefined ? `?parentId=${parentId}` : ''
  // 后端返回格式已从 Task[] 改为 { items, total, page, pageSize }，这里取 .items
  const res = await request<TaskListResponse | Task[]>(`/tasks${query}`)
  if (Array.isArray(res)) {
    // 兼容旧格式
    return res
  }
  return res.items
}

export async function fetchTask(id: string): Promise<Task> {
  return request<Task>(`/tasks/${id}`)
}

export async function fetchTaskTree(id: string): Promise<Task> {
  return request<Task>(`/tasks/${id}/tree`)
}

export async function createTask(data: Partial<Task>): Promise<Task> {
  return request<Task>('/tasks', {
    method: 'POST',
    body: JSON.stringify(data)
  })
}

export async function updateTask(id: string, data: Partial<Task>): Promise<Task> {
  return request<Task>(`/tasks/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data)
  })
}

export async function deleteTask(id: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/tasks/${id}`, {
    method: 'DELETE'
  })
}

export async function fetchTaskProgress(id: string): Promise<{
  id: string
  progress: number
  weightedProgress: number
  children: unknown[]
}> {
  return request(`/tasks/${id}/progress`)
}

// ===== Batch Operations API =====

/** 批量修改优先级 */
export async function batchUpdatePriority(taskIds: string[], priority: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/tasks/batch/priority', {
    method: 'POST',
    body: JSON.stringify({ taskIds, priority })
  })
}

/** 批量修改任务状态 */
export async function batchUpdateStatus(taskIds: string[], status: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/tasks/batch/status', {
    method: 'POST',
    body: JSON.stringify({ taskIds, status })
  })
}

/** 批量删除任务（需二次确认） */
export async function batchDeleteTasks(taskIds: string[], confirm: boolean): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/tasks/batch/delete', {
    method: 'POST',
    body: JSON.stringify({ taskIds, confirm })
  })
}

/** 批量调整标签（mode: add/remove/replace） */
export async function batchUpdateTags(
  taskIds: string[],
  tags: string[],
  mode: 'add' | 'remove' | 'replace'
): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/tasks/batch/tags', {
    method: 'POST',
    body: JSON.stringify({ taskIds, tags, mode })
  })
}

/** 批量移动任务（设置新的父任务） */
export async function batchMoveTasks(taskIds: string[], parentId: string | null): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/tasks/batch/move', {
    method: 'POST',
    body: JSON.stringify({ taskIds, parentId })
  })
}

// ===== Acceptance Criteria API =====

/** 列出某任务的全部验收标准 */
export async function fetchAcceptanceCriteria(taskId: string): Promise<AcceptanceCriterion[]> {
  return request<AcceptanceCriterion[]>(`/tasks/${taskId}/acceptance-criteria`)
}

/** 新增单条验收标准 */
export async function createAcceptanceCriterion(
  taskId: string,
  data: { content: string; status?: AcceptanceCriterionStatus; notes?: string | null; requireManualReview?: boolean }
): Promise<AcceptanceCriterion> {
  return request<AcceptanceCriterion>(`/tasks/${taskId}/acceptance-criteria`, {
    method: 'POST',
    body: JSON.stringify(data)
  })
}

/** 批量保存验收标准（全量替换） */
export async function batchSaveAcceptanceCriteria(
  taskId: string,
  items: AcceptanceCriterionInput[]
): Promise<AcceptanceCriterion[]> {
  return request<AcceptanceCriterion[]>(`/tasks/${taskId}/acceptance-criteria`, {
    method: 'PUT',
    body: JSON.stringify({ items })
  })
}

/** 更新单条验收标准 */
export async function updateAcceptanceCriterion(
  id: string,
  data: { content?: string; status?: AcceptanceCriterionStatus; order?: number; notes?: string | null; requireManualReview?: boolean }
): Promise<AcceptanceCriterion> {
  return request<AcceptanceCriterion>(`/acceptance-criteria/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data)
  })
}

/** 删除单条验收标准 */
export async function deleteAcceptanceCriterion(id: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/acceptance-criteria/${id}`, {
    method: 'DELETE'
  })
}

/** 获取验收标准统计 */
export async function fetchAcceptanceCriteriaStats(taskId: string): Promise<{
  total: number
  pending: number
  passed: number
  rejected: number
}> {
  return request(`/tasks/${taskId}/acceptance-criteria/stats`)
}

// ===== Type alias for backward compatibility =====

/** @deprecated Use Task instead */
export type TaskItem = Task

// ===== 项目导入导出 API =====

/** 导出数据结构中的验收标准节点 */
export interface ExportedAcceptanceCriterion {
  content: string
  status: AcceptanceCriterionStatus
  order: number
  notes: string | null
  requireManualReview: boolean
}

/** 导出数据结构中的问题验收标准节点 */
export interface ExportedIssueAcceptanceCriterion {
  content: string
  status: 'pending' | 'passed' | 'failed'
  order: number
  notes: string | null
}

/** 导出数据结构中的问题节点 */
export interface ExportedIssue {
  id: string
  title: string
  description: string
  severity: string
  status: string
  acceptanceCriteria: string
  acceptanceCriteriaList: ExportedIssueAcceptanceCriterion[]
  acceptanceMode: string
  accepted: boolean
  contextHistory: string | null
  order: number
}

/** 导出数据结构中的任务节点 */
export interface ExportedTaskNode {
  id: string
  parentId: string | null
  title: string
  description: string | null
  priority: string
  status: string
  startTime: string | null
  endTime: string | null
  actualStartTime: string | null
  actualEndTime: string | null
  duration: number | null
  order: number
  executionOrder: string | null
  blockDeep: boolean
  progress: number
  tags: string | null
  acceptanceCriteriaList: ExportedAcceptanceCriterion[]
  issues: ExportedIssue[]
  children: ExportedTaskNode[]
}

/** 导出文件顶层结构 */
export interface ExportedProjectData {
  version: string
  exportedAt: string
  project: ExportedTaskNode
}

/** 导入结果 */
export interface ImportResult {
  success: boolean
  projectId: string
  taskCount: number
}

/** 导出项目（根任务及其所有子任务、验收标准）为 JSON 格式 */
export async function exportProject(taskId: string): Promise<ExportedProjectData> {
  return request<ExportedProjectData>(`/tasks/${taskId}/export`)
}

/** 导入项目（追加导入，生成新项目） */
export async function importProject(data: ExportedProjectData): Promise<ImportResult> {
  return request<ImportResult>('/tasks/import', {
    method: 'POST',
    body: JSON.stringify(data)
  })
}

// ===== Aggregated API object for convenience =====

export const taskApi = {
  fetchTasks,
  fetchTask,
  fetchTaskTree,
  createTask,
  updateTask,
  deleteTask,
  fetchTaskProgress,
  batchUpdatePriority,
  batchDeleteTasks,
  batchUpdateTags,
  batchMoveTasks,
  fetchAcceptanceCriteria,
  createAcceptanceCriterion,
  batchSaveAcceptanceCriteria,
  updateAcceptanceCriterion,
  deleteAcceptanceCriterion,
  fetchAcceptanceCriteriaStats,
  exportProject,
  importProject
}
