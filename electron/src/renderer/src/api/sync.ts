import { request } from './task'

// ===== 数据差异检测与合并（PostgreSQL 数据库策略） =====

/** 差异项（仅在一边存在） */
export interface SyncDiffItem {
  id: string
  title: string
  status: string
  progress: number
  updatedAt: string
  source: 'local' | 'remote'
}

/** 冲突项（两边存在但有字段差异） */
export interface SyncConflictItem {
  id: string
  title: string
  localUpdatedAt: string
  remoteUpdatedAt: string
  fields: { field: string; localValue: unknown; remoteValue: unknown }[]
}

/** 差异检测结果 */
export interface DataDiffResult {
  success: boolean
  localOnly: SyncDiffItem[]
  remoteOnly: SyncDiffItem[]
  conflicts: SyncConflictItem[]
  summary?: {
    localOnlyCount: number
    remoteOnlyCount: number
    conflictCount: number
  }
  error?: string
}

/** 合并方案（单条） */
export interface MergeResolution {
  id: string
  action: 'local' | 'remote' | 'ignore'
}

/** 合并结果 */
export interface MergeResult {
  success: boolean
  merged: number
  ignored: number
  failed: number
  errors: string[]
}

/**
 * 检测 SQLite 与 PostgreSQL 的数据差异
 * 仅在本地模式 + PostgreSQL 策略（online-pg）+ pgConfig 已配置时可用
 */
export async function detectDataDiff(): Promise<DataDiffResult> {
  return request<DataDiffResult>('/sync/detect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  })
}

/**
 * 根据用户选择的合并方案执行数据合并
 * @param resolutions 合并方案列表
 *   - action='local'：保留本地（SQLite → PostgreSQL）
 *   - action='remote'：保留远程（PostgreSQL → SQLite）
 *   - action='ignore'：忽略
 */
export async function mergeData(resolutions: MergeResolution[]): Promise<MergeResult> {
  return request<MergeResult>('/sync/merge-data', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resolutions })
  })
}
