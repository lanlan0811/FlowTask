import { request } from './task'

// ===== Types =====

/** 操作来源 */
export type OperationLogSource = 'mcp' | 'user' | 'ai'

/** 操作日志实体 */
export interface OperationLog {
  id: string
  taskId: string
  operationType: string
  operator: string | null
  source: OperationLogSource
  beforeSnapshot: string | null
  afterSnapshot: string | null
  description: string | null
  createdAt: string
  updatedAt: string
}

/** 分页查询结果 */
export interface PaginatedOperationLogs {
  items: OperationLog[]
  total: number
  page: number
  pageSize: number
}

/** 查询参数 */
export interface QueryOperationLogParams {
  taskId?: string
  source?: string
  operationType?: string
  startTime?: string
  endTime?: string
  page?: number
  pageSize?: number
}

/** 回滚请求参数 */
export interface RollbackParams {
  requireConfirm?: boolean
  operator?: string | null
}

/** 回滚需二次确认的错误响应（后端抛出 BadRequestException 时返回） */
export interface RollbackRequireConfirmError {
  message: string
  changedCoreFields: string[]
  requireConfirm: true
}

/** 健康检查结果 */
export interface OperationLogHealth {
  healthy: boolean
  tableExists: boolean
  totalLogs: number
  lastWriteOk: boolean
  lastError: string | null
  checkedAt: string
}

/** SSE 推送的日志写入失败事件 */
export interface OperationLogErrorEvent {
  message: string
  stack?: string
  taskId?: string
  operationType?: string
  timestamp: string
}

// ===== API 函数 =====

/**
 * 分页查询操作日志
 */
export async function fetchOperationLogs(
  params: QueryOperationLogParams = {}
): Promise<PaginatedOperationLogs> {
  const query = new URLSearchParams()
  if (params.taskId) query.set('taskId', params.taskId)
  if (params.source) query.set('source', params.source)
  if (params.operationType) query.set('operationType', params.operationType)
  if (params.startTime) query.set('startTime', params.startTime)
  if (params.endTime) query.set('endTime', params.endTime)
  if (params.page !== undefined) query.set('page', String(params.page))
  if (params.pageSize !== undefined) query.set('pageSize', String(params.pageSize))
  const qs = query.toString()
  return request<PaginatedOperationLogs>(qs ? `/operation-logs?${qs}` : '/operation-logs')
}

/**
 * 获取单条操作日志详情
 */
export async function fetchOperationLog(id: string): Promise<OperationLog> {
  return request<OperationLog>(`/operation-logs/${id}`)
}

/**
 * 获取任务变更历史列表
 */
export async function fetchTaskHistory(taskId: string): Promise<OperationLog[]> {
  return request<OperationLog[]>(`/tasks/${taskId}/history`)
}

/**
 * 回滚任务至指定历史版本
 * 核心字段变更需传 requireConfirm=true 二次确认
 */
export async function rollbackOperationLog(
  logId: string,
  params: RollbackParams = {}
): Promise<unknown> {
  return request(`/operation-logs/${logId}/rollback`, {
    method: 'POST',
    body: JSON.stringify(params)
  })
}

/**
 * 健康检查：验证 operation_logs 表存在性 + 最近写入能力
 * 前端可定时探测此端点，写入异常时展示告警
 */
export async function checkOperationLogHealth(): Promise<OperationLogHealth> {
  return request<OperationLogHealth>('/operation-logs/health')
}
