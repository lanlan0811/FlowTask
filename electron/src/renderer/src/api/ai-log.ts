import { request } from './task'

export interface AIOperationLog {
  id: string
  operationType: string
  targetType: string
  targetId: string
  beforeData: string | null
  afterData: string | null
  description: string | null
  timestamp: string
  snapshotId: string | null
  isRollback: boolean
}

export interface AILogListResponse {
  data: AIOperationLog[]
  total: number
}

export async function fetchAILogs(limit = 50, offset = 0): Promise<AILogListResponse> {
  return request<AILogListResponse>(`/ai-logs?limit=${limit}&offset=${offset}`)
}

export async function fetchAILog(id: string): Promise<AIOperationLog> {
  return request<AIOperationLog>(`/ai-logs/${id}`)
}

export async function rollbackAILog(id: string): Promise<AIOperationLog> {
  return request<AIOperationLog>(`/ai-logs/${id}/rollback`, {
    method: 'POST'
  })
}

export async function undoAILog(id: string): Promise<AIOperationLog> {
  return request<AIOperationLog>(`/ai-logs/${id}/undo`, {
    method: 'POST'
  })
}

export async function createAILog(params: {
  operationType: string
  targetType: string
  targetId: string
  beforeData?: string | null
  afterData?: string | null
  description?: string | null
}): Promise<AIOperationLog> {
  return request<AIOperationLog>('/ai-logs', {
    method: 'POST',
    body: JSON.stringify(params)
  })
}

export async function clearAILogs(): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/ai-logs', {
    method: 'DELETE'
  })
}
