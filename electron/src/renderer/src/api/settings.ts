import { request } from './task'

/**
 * 通知设置（与后端 NotificationSettings 接口保持一致）
 */
export interface NotificationSettings {
  /** 创建任务消息通知开关 */
  taskCreate: boolean
  /** 修改任务消息通知开关 */
  taskUpdate: boolean
  /** 验证任务消息通知开关 */
  taskVerify: boolean
  /** 系统通知开关 */
  system: boolean
  /** 静默时段开关（关闭时禁止设置静默时间） */
  silentEnabled: boolean
  /** 静默时段开始（HH:MM） */
  silentStart: string
  /** 静默时段结束（HH:MM） */
  silentEnd: string
}

/**
 * 获取通知设置
 */
export async function fetchNotificationSettings(): Promise<NotificationSettings> {
  return request<NotificationSettings>('/settings/notifications')
}

/**
 * 更新通知设置（增量合并）
 */
export async function updateNotificationSettings(
  settings: Partial<NotificationSettings>
): Promise<NotificationSettings> {
  return request<NotificationSettings>('/settings/notifications', {
    method: 'PUT',
    body: JSON.stringify(settings)
  })
}
