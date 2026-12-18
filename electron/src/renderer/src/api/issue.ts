import { request } from './task'

// ===== Types =====

export type IssueSeverity = 'fatal' | 'serious' | 'normal' | 'suggestion'
export type IssueStatus = 'pending' | 'fixing' | 'verified' | 'completed'
export type IssueAcceptanceMode = 'ai_self' | 'user_spot' | 'user_manual'

export interface IssueContextEntry {
  timestamp: string
  source: string
  content: string
}

export interface Issue {
  id: string
  taskId: string
  title: string
  description: string
  severity: IssueSeverity
  status: IssueStatus
  acceptanceCriteria: string
  acceptanceMode: IssueAcceptanceMode
  accepted: boolean
  contextHistory: string | null
  order: number
  createdAt: string
  updatedAt: string
  fixedAt: string | null
}

export interface IssueListResponse {
  items: Issue[]
  total: number
  page: number
  pageSize: number
}

export interface IssueStats {
  total: number
  pending: number
  fixing: number
  verified: number
  completed: number
  accepted: number
  fatalCount: number
  seriousCount: number
}

export interface CreateIssuePayload {
  taskId: string
  title: string
  description: string
  severity: IssueSeverity
  acceptanceCriteria: string
  acceptanceMode?: IssueAcceptanceMode
  order?: number
}

export interface UpdateIssuePayload {
  title?: string
  description?: string
  severity?: IssueSeverity
  acceptanceCriteria?: string
  order?: number
}

export interface VerifyIssuePayload {
  passed: boolean
  notes?: string
  mode?: IssueAcceptanceMode
  contextAppend?: string
}

export interface QueryIssueParams {
  taskId?: string
  mainTaskId?: string
  status?: IssueStatus
  severity?: IssueSeverity
  sortBy?: 'severity' | 'status' | 'createdAt'
  order?: 'ASC' | 'DESC'
  page?: number
  pageSize?: number
}

// ===== Issue API =====

export async function fetchIssues(params: QueryIssueParams = {}): Promise<IssueListResponse> {
  const query = new URLSearchParams()
  if (params.taskId) query.set('taskId', params.taskId)
  if (params.mainTaskId) query.set('mainTaskId', params.mainTaskId)
  if (params.status) query.set('status', params.status)
  if (params.severity) query.set('severity', params.severity)
  if (params.sortBy) query.set('sortBy', params.sortBy)
  if (params.order) query.set('order', params.order)
  if (params.page) query.set('page', String(params.page))
  if (params.pageSize) query.set('pageSize', String(params.pageSize))
  const qs = query.toString()
  return request<IssueListResponse>(`/issues${qs ? `?${qs}` : ''}`)
}

export async function fetchIssue(id: string): Promise<Issue> {
  return request<Issue>(`/issues/${id}`)
}

export async function createIssue(payload: CreateIssuePayload): Promise<Issue> {
  return request<Issue>('/issues', {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export async function updateIssue(id: string, payload: UpdateIssuePayload): Promise<Issue> {
  return request<Issue>(`/issues/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload)
  })
}

export async function deleteIssue(id: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/issues/${id}`, { method: 'DELETE' })
}

export async function updateIssueStatus(
  id: string,
  status: IssueStatus,
  notes?: string
): Promise<Issue> {
  return request<Issue>(`/issues/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, notes })
  })
}

export async function verifyIssue(id: string, payload: VerifyIssuePayload): Promise<Issue> {
  return request<Issue>(`/issues/${id}/verify`, {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export async function fetchTaskIssues(taskId: string): Promise<Issue[]> {
  return request<Issue[]>(`/tasks/${taskId}/issues`)
}

export async function fetchTaskIssueStats(taskId: string): Promise<IssueStats> {
  return request<IssueStats>(`/tasks/${taskId}/issue-stats`)
}

export async function checkTaskReacceptance(
  taskId: string
): Promise<{ triggered: boolean; message: string }> {
  return request<{ triggered: boolean; message: string }>(
    `/tasks/${taskId}/check-reacceptance`,
    { method: 'POST' }
  )
}

export async function generateTaskIssues(
  taskId: string,
  rejectionNotes: string,
  aiApiKey?: string,
  aiBaseUrl?: string
): Promise<{ issues: Issue[]; count: number }> {
  return request<{ issues: Issue[]; count: number }>(
    `/tasks/${taskId}/generate-issues`,
    {
      method: 'POST',
      body: JSON.stringify({ rejectionNotes, aiApiKey, aiBaseUrl })
    }
  )
}

export async function appendIssueContext(
  issueId: string,
  content: string,
  source?: string
): Promise<Issue> {
  return request<Issue>(`/issues/${issueId}/append-context`, {
    method: 'POST',
    body: JSON.stringify({ content, source: source || 'unknown' })
  })
}

// ===== 混合验收模式 API =====

export interface IssueVerifyLog {
  id: string
  issueId: string
  taskId: string
  method: 'ai_self' | 'user_spot' | 'user_manual'
  passed: boolean
  notes: string | null
  verifier: string
  createdAt: string
}

export interface AISelfCheckResult {
  issue: Issue
  log: IssueVerifyLog
  needsManualVerify: boolean
  message: string
}

export interface VerifyLogQueryParams {
  taskId?: string
  issueId?: string
  method?: 'ai_self' | 'user_spot' | 'user_manual'
  passed?: boolean
  startTime?: string
  endTime?: string
  limit?: number
  offset?: number
}

/** AI 自验（高效模式） */
export async function aiSelfCheck(
  issueId: string,
  passed: boolean,
  notes?: string,
  contextAppend?: string
): Promise<AISelfCheckResult> {
  return request<AISelfCheckResult>(`/issues/${issueId}/self-check`, {
    method: 'POST',
    body: JSON.stringify({ passed, notes, contextAppend })
  })
}

/** 用户抽查 */
export async function userSpotCheck(
  issueId: string,
  passed: boolean,
  verifier: string,
  notes?: string
): Promise<{ issue: Issue; log: IssueVerifyLog; message: string }> {
  return request(`/issues/${issueId}/spot-check`, {
    method: 'POST',
    body: JSON.stringify({ passed, verifier, notes })
  })
}

/** 核心问题人工验收（可信模式） */
export async function manualVerify(
  issueId: string,
  passed: boolean,
  verifier: string,
  notes?: string
): Promise<{ issue: Issue; log: IssueVerifyLog; message: string }> {
  return request(`/issues/${issueId}/manual-verify`, {
    method: 'POST',
    body: JSON.stringify({ passed, verifier, notes })
  })
}

/** 查询验收记录列表（供用户抽查） */
export async function fetchVerifyLogs(
  params: VerifyLogQueryParams = {}
): Promise<{ items: IssueVerifyLog[]; total: number }> {
  const query = new URLSearchParams()
  if (params.taskId) query.set('taskId', params.taskId)
  if (params.issueId) query.set('issueId', params.issueId)
  if (params.method) query.set('method', params.method)
  if (params.passed !== undefined) query.set('passed', String(params.passed))
  if (params.startTime) query.set('startTime', params.startTime)
  if (params.endTime) query.set('endTime', params.endTime)
  if (params.limit) query.set('limit', String(params.limit))
  if (params.offset) query.set('offset', String(params.offset))
  const qs = query.toString()
  return request(`/issue-verify-logs${qs ? `?${qs}` : ''}`)
}

/** 获取混合验收配置 */
export async function fetchVerifyConfig(): Promise<{
  manualVerifySeverities: IssueSeverity[]
  description: string
}> {
  return request('/issue-verify-config')
}

// ===== 辅助函数 =====

/** 解析 contextHistory 字段为结构化数组 */
export function parseContextHistory(history: string | null): IssueContextEntry[] {
  if (!history) return []
  try {
    const parsed = JSON.parse(history)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** 严重级别显示文本 */
export const SEVERITY_LABEL: Record<IssueSeverity, string> = {
  fatal: '致命',
  serious: '严重',
  normal: '一般',
  suggestion: '建议'
}

/** 严重级别颜色（Element Plus tag type） */
export const SEVERITY_TAG_TYPE: Record<IssueSeverity, string> = {
  fatal: 'danger',
  serious: 'warning',
  normal: 'info',
  suggestion: 'success'
}

/** 状态显示文本 */
export const STATUS_LABEL: Record<IssueStatus, string> = {
  pending: '待修复',
  fixing: '修复中',
  verified: '已验证',
  completed: '完成'
}

/** 状态颜色（Element Plus tag type） */
export const STATUS_TAG_TYPE: Record<IssueStatus, string> = {
  pending: 'info',
  fixing: 'warning',
  verified: 'success',
  completed: 'success'
}

/** 验收模式显示文本 */
export const ACCEPTANCE_MODE_LABEL: Record<IssueAcceptanceMode, string> = {
  ai_self: 'AI 自验',
  user_spot: '用户抽查',
  user_manual: '人工验收'
}

export const issueApi = {
  fetchIssues,
  fetchIssue,
  createIssue,
  updateIssue,
  deleteIssue,
  updateIssueStatus,
  verifyIssue,
  fetchTaskIssues,
  fetchTaskIssueStats,
  checkTaskReacceptance,
  generateTaskIssues,
  appendIssueContext,
  aiSelfCheck,
  userSpotCheck,
  manualVerify,
  fetchVerifyLogs,
  fetchVerifyConfig
}
