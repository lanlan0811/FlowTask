import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 操作日志请求上下文数据
 * - source: 操作来源（mcp/user/ai）
 * - operator: 操作人标识（可选，从 x-operator header 提取）
 */
export interface OperationLogContextData {
  source: 'mcp' | 'user' | 'ai'
  operator: string | null
}

/**
 * 操作日志请求上下文存储
 *
 * 基于 Node AsyncLocalStorage 实现，在全局中间件中设置，
 * service 层通过 getCurrentOperationLogContext() 获取，无需在方法签名中传递 source/operator。
 *
 * 非 HTTP 请求上下文（如内部调用、启动时迁移）调用时返回默认值 { source: 'user', operator: null }。
 */
export const operationLogStorage = new AsyncLocalStorage<OperationLogContextData>()

/**
 * 获取当前请求的操作日志上下文
 * 若不在请求上下文中（如内部调用），返回默认值 { source: 'user', operator: null }
 */
export function getCurrentOperationLogContext(): OperationLogContextData {
  return operationLogStorage.getStore() ?? { source: 'user', operator: null }
}
