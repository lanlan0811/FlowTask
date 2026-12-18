import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import {
  fetchRequestLogs,
  createRequestLog,
  updateRequestLog,
  clearRequestLogs
} from '@/api/request-log'

export interface RequestLogEntry {
  id: string
  timestamp: number
  url: string
  method: string
  category?: string
  requestBody: unknown
  status: 'pending' | 'success' | 'error' | 'timeout'
  statusCode?: number
  response?: unknown
  duration?: number
  toolCalls?: string[]
  error?: string
}

const MAX_LOGS = 200

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export const useRequestLogStore = defineStore('requestLog', () => {
  const logs = ref<RequestLogEntry[]>([])
  /** 本地 id 到数据库 id 的映射 */
  const dbIdMap = ref<Map<string, string>>(new Map())
  /** 是否已从数据库加载过历史记录 */
  const loaded = ref(false)

  const total = computed(() => logs.value.length)

  /** 从数据库加载历史请求日志 */
  async function loadLogs(): Promise<void> {
    if (loaded.value) return
    try {
      const result = await fetchRequestLogs(200, 0)
      for (const item of result.data) {
        const log: RequestLogEntry = {
          id: item.id,
          timestamp: item.timestamp,
          url: item.url,
          method: item.method,
          category: item.category ?? undefined,
          requestBody: item.requestBody ? tryParseJson(item.requestBody) : undefined,
          status: item.status as RequestLogEntry['status'],
          statusCode: item.statusCode ?? undefined,
          response: item.response ? tryParseJson(item.response) : undefined,
          duration: item.duration ?? undefined,
          toolCalls: item.toolCalls ? tryParseJson(item.toolCalls) as string[] | undefined : undefined,
          error: item.error ?? undefined
        }
        logs.value.push(log)
      }
      loaded.value = true
    } catch {
      // 加载失败静默处理
    }
  }

  function tryParseJson<T = unknown>(str: string): T | string {
    try {
      return JSON.parse(str) as T
    } catch {
      return str
    }
  }

  /** 创建一条请求日志，返回 id 供后续更新 */
  function createLog(entry: Omit<RequestLogEntry, 'id' | 'timestamp' | 'status'>): string {
    const id = generateId()
    const log: RequestLogEntry = {
      ...entry,
      id,
      timestamp: Date.now(),
      status: 'pending'
    }

    logs.value.unshift(log)
    // 限制最大数量
    if (logs.value.length > MAX_LOGS) {
      logs.value = logs.value.slice(0, MAX_LOGS)
    }

    // 异步保存到数据库
    saveLogToDb(id, entry)

    return id
  }

  /** 异步保存日志到数据库 */
  async function saveLogToDb(
    localId: string,
    entry: Omit<RequestLogEntry, 'id' | 'timestamp' | 'status'>
  ): Promise<void> {
    try {
      const dbLog = await createRequestLog({
        url: entry.url,
        method: entry.method,
        category: entry.category ?? null,
        requestBody: entry.requestBody !== undefined ? JSON.stringify(entry.requestBody) : null,
        status: 'pending',
        timestamp: Date.now()
      })
      dbIdMap.value.set(localId, dbLog.id)
      // 更新本地日志的 id 为数据库 id
      const localLog = logs.value.find(l => l.id === localId)
      if (localLog) {
        localLog.id = dbLog.id
      }
    } catch {
      // 数据库保存失败，仅保留本地记录
    }
  }

  /** 获取数据库 id */
  function getDbId(localId: string): string | undefined {
    return dbIdMap.value.get(localId)
  }

  /** 更新日志状态 */
  function updateLog(id: string, patch: Partial<RequestLogEntry>): void {
    const log = logs.value.find(l => l.id === id)
    if (log) {
      Object.assign(log, patch)
      // 异步更新数据库
      const dbId = getDbId(id)
      if (dbId) {
        updateRequestLog(dbId, {
          status: patch.status,
          statusCode: patch.statusCode ?? null,
          response: patch.response !== undefined ? JSON.stringify(patch.response) : undefined,
          duration: patch.duration ?? null,
          toolCalls: patch.toolCalls !== undefined ? JSON.stringify(patch.toolCalls) : undefined,
          error: patch.error
        }).catch(() => {})
      }
    }
  }

  /** 标记成功 */
  function markSuccess(id: string, statusCode: number, response: unknown, duration: number, toolCalls?: string[]): void {
    updateLog(id, { status: 'success', statusCode, response, duration, toolCalls })
  }

  /** 标记错误 */
  function markError(id: string, error: string, duration: number): void {
    updateLog(id, { status: 'error', error, duration })
  }

  /** 标记超时 */
  function markTimeout(id: string, duration: number): void {
    updateLog(id, { status: 'timeout', error: '请求超时', duration })
  }

  /** 清空所有日志 */
  function clearAll(): void {
    logs.value = []
    dbIdMap.value.clear()
    loaded.value = false
    // 异步清空数据库
    clearRequestLogs().catch(() => {})
  }

  return {
    logs,
    total,
    loaded,
    loadLogs,
    createLog,
    updateLog,
    markSuccess,
    markError,
    markTimeout,
    clearAll
  }
})
