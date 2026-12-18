import { request } from './task'

export interface RequestLogEntry {
  id: string
  timestamp: number
  url: string
  method: string
  category: string | null
  requestBody: string | null
  status: string
  statusCode: number | null
  response: string | null
  duration: number | null
  toolCalls: string | null
  error: string | null
}

export async function fetchRequestLogs(limit = 200, offset = 0): Promise<{ data: RequestLogEntry[]; total: number }> {
  return request<{ data: RequestLogEntry[]; total: number }>(`/request-logs?limit=${limit}&offset=${offset}`)
}

export async function createRequestLog(params: {
  url: string
  method: string
  category?: string | null
  requestBody?: string | null
  status: string
  statusCode?: number | null
  response?: string | null
  duration?: number | null
  toolCalls?: string | null
  error?: string | null
  timestamp: number
}): Promise<RequestLogEntry> {
  return request<RequestLogEntry>('/request-logs', {
    method: 'POST',
    body: JSON.stringify(params)
  })
}

export async function updateRequestLog(id: string, params: Partial<{
  status: string
  statusCode: number | null
  response: string | null
  duration: number | null
  toolCalls: string | null
  error: string | null
  category: string | null
}>): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/request-logs/${id}`, {
    method: 'POST',
    body: JSON.stringify(params)
  })
}

export async function clearRequestLogs(): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/request-logs', {
    method: 'DELETE'
  })
}
