import { request } from './task'

export interface NotificationLogEntry {
  id: string
  type: string
  title: string
  message: string
  source: string
  timestamp: number
  read: boolean
  taskId: string | null
}

export async function fetchNotificationLogs(limit = 200, offset = 0): Promise<{ data: NotificationLogEntry[]; total: number }> {
  return request<{ data: NotificationLogEntry[]; total: number }>(`/notification-logs?limit=${limit}&offset=${offset}`)
}

export async function createNotificationLog(params: {
  type: string
  title: string
  message: string
  source: string
  timestamp?: number
  taskId?: string | null
}): Promise<NotificationLogEntry> {
  return request<NotificationLogEntry>('/notification-logs', {
    method: 'POST',
    body: JSON.stringify(params)
  })
}

export async function markNotificationRead(id: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/notification-logs/${id}/read`, {
    method: 'POST'
  })
}

export async function markAllNotificationsRead(): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/notification-logs/read-all', {
    method: 'POST'
  })
}

export async function removeNotificationLog(id: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/notification-logs/${id}`, {
    method: 'DELETE'
  })
}

export async function clearNotificationLogs(): Promise<{ success: boolean }> {
  return request<{ success: boolean }>('/notification-logs', {
    method: 'DELETE'
  })
}
