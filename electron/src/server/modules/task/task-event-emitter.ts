import { EventEmitter } from 'events'

export interface TaskEvent {
  taskId: string
  action: 'created' | 'updated'
}

/**
 * MCP 工具调用通知事件
 * 当 MCP 客户端调用变更类工具（create_task/update_task/submit_acceptance）后触发
 * 用于通知前端显示消息通知
 */
export interface McpNotificationEvent {
  /** 工具名称（如 create_task） */
  toolName: string
  /** 调用是否成功 */
  success: boolean
  /** 通知消息内容 */
  message: string
  /** 关联的任务 ID（可选） */
  taskId?: string
}

/**
 * 操作日志写入失败事件
 * 当 OperationLogService.logOperation 写入失败时触发，由 EventsService 广播 SSE 通知前端
 */
export interface OperationLogErrorEvent {
  /** 错误信息 */
  message: string
  /** 错误堆栈（可选） */
  stack?: string
  /** 关联任务 ID（可选） */
  taskId?: string
  /** 操作类型（可选） */
  operationType?: string
  /** 发生时间（ISO 字符串） */
  timestamp: string
}

const taskEventEmitter = new EventEmitter()

export const TASK_EVENTS = {
  TASK_CREATED: 'task-created',
  TASK_UPDATED: 'task-updated',
  MCP_NOTIFICATION: 'mcp-notification',
  OPERATION_LOG_ERROR: 'operation-log-error'
} as const

export { taskEventEmitter }
