import { request } from './task'
import {
  dbCreateBrainstorm,
  dbFetchBrainstorm,
  dbFetchBrainstorms,
  dbUpdateBrainstorm,
  dbDeleteBrainstorm,
  dbForkBrainstorm,
  dbUpdateNodeTree,
  dbAppendAIHistory,
  dbSaveFinalScheme,
  dbUpdateMappedTasks,
  dbUpdateViewport,
  dbGetAllTags,
  dbSyncFromRemote,
  dbSyncBatchFromRemote
} from '@/utils/brainstormDb'

// ===== Types =====

export type BrainstormMode = 'expand_refine' | 'multi_compare' | 'risk_complete'
export type BrainstormSource = 'project' | 'task' | 'conversation' | 'navigation'
export type BrainstormNodeStatus = 'candidate' | 'active' | 'discarded' | 'manual'

export interface BrainstormNode {
  id: string
  parentId: string | null
  content: string
  status: BrainstormNodeStatus
  tag?: string
  color?: string
  batchId?: string
  position?: { x: number; y: number } | null
  childrenIds?: string[]
  createdAt: number
  isRoot?: boolean
  /** 节点是否折叠（隐藏所有后代）。默认 false（展开）。仅控制 UI 显示，不参与持久化语义 */
  collapsed?: boolean
}

export interface BrainstormAIHistory {
  id: string
  action: 'generate_candidates' | 'refine_scheme' | 'compare_schemes' | 'risk_complete'
  parentNodeId: string
  generatedNodeIds: string[]
  prompt: string
  mode: BrainstormMode
  timestamp: number
}

export interface BrainstormFinalScheme {
  coreGoal: string
  modules: Array<{ name: string; description: string; nodeIds: string[] }>
  steps: Array<{ name: string; description: string; nodeIds: string[] }>
  acceptanceCriteria: string[]
  risks: Array<{ name: string; level: 'high' | 'medium' | 'low'; mitigation: string }>
  dependencies: string[]
  comparison?: Array<{
    scheme: string
    cost: string
    speed: string
    risk: string
    benefit: string
    recommended: boolean
  }>
  generatedAt: number
}

export interface Brainstorm {
  id: string
  taskId: string | null
  title: string
  description: string | null
  mode: BrainstormMode
  content: string
  nodeTree: string | null
  aiHistory: string | null
  finalScheme: string | null
  mappedTaskIds: string | null
  source: BrainstormSource | null
  tags: string | null
  version: number
  parentBrainstormId: string | null
  conversationId: string | null
  // 视口状态（zoom + 平移位置），JSON: { zoom, x, y }
  viewport: string | null
  createdAt: string
  updatedAt: string
}

/** 头脑风暴视口状态 */
export interface BrainstormViewport {
  zoom: number
  x: number
  y: number
}

// ===== API（IndexedDB 本地持久化，主存储） =====

export async function createBrainstorm(data: {
  title: string
  description?: string
  taskId?: string | null
  mode?: BrainstormMode
  content?: string
  source?: BrainstormSource
  conversationId?: string | null
  tags?: string[]
  nodeTree?: BrainstormNode[]
  parentBrainstormId?: string | null
}): Promise<Brainstorm> {
  return dbCreateBrainstorm(data)
}

export async function fetchBrainstorm(id: string): Promise<Brainstorm> {
  const result = await dbFetchBrainstorm(id)
  if (!result) throw new Error(`风暴 ${id} 不存在`)
  return result
}

export async function fetchBrainstorms(query?: {
  taskId?: string
  conversationId?: string
  source?: BrainstormSource
  tag?: string
  projectId?: string
  archivedOnly?: boolean
  keyword?: string
}): Promise<Brainstorm[]> {
  return dbFetchBrainstorms(query)
}

export async function updateBrainstorm(
  id: string,
  data: {
    title?: string
    description?: string
    mode?: BrainstormMode
    content?: string
    nodeTree?: BrainstormNode[]
    aiHistory?: BrainstormAIHistory[]
    finalScheme?: BrainstormFinalScheme
    mappedTaskIds?: string[]
    tags?: string[]
    version?: number
    viewport?: BrainstormViewport | null
  }
): Promise<Brainstorm> {
  return dbUpdateBrainstorm(id, data)
}

export async function deleteBrainstorm(id: string): Promise<{ success: boolean }> {
  return dbDeleteBrainstorm(id)
}

export async function forkBrainstorm(
  id: string,
  data: { title?: string; inheritNodeTree?: boolean }
): Promise<Brainstorm> {
  return dbForkBrainstorm(id, data)
}

export async function updateBrainstormNodeTree(
  id: string,
  nodeTree: BrainstormNode[]
): Promise<Brainstorm> {
  return dbUpdateNodeTree(id, nodeTree)
}

export async function appendBrainstormAIHistory(
  id: string,
  history: BrainstormAIHistory
): Promise<Brainstorm> {
  return dbAppendAIHistory(id, history)
}

export async function saveBrainstormFinalScheme(
  id: string,
  scheme: BrainstormFinalScheme
): Promise<Brainstorm> {
  return dbSaveFinalScheme(id, scheme)
}

export async function updateBrainstormMappedTasks(
  id: string,
  taskIds: string[]
): Promise<Brainstorm> {
  return dbUpdateMappedTasks(id, taskIds)
}

/** 仅更新视口状态（高频操作，避免全量更新） */
export async function updateBrainstormViewport(
  id: string,
  viewport: BrainstormViewport
): Promise<Brainstorm> {
  return dbUpdateViewport(id, viewport)
}

export async function fetchBrainstormsByTask(taskId: string): Promise<Brainstorm[]> {
  return dbFetchBrainstorms({ taskId })
}

/** 获取所有标签（用于标签筛选下拉） */
export async function fetchAllBrainstormTags(): Promise<string[]> {
  return dbGetAllTags()
}

// ===== 预留的后端同步接口（RESTful API，支持后续对接后端） =====
// 以下函数封装对后端 RESTful API 的调用，当前未启用，后续对接后端时使用

/** 从后端同步单个风暴到本地 IndexedDB */
export async function syncBrainstormFromRemote(id: string): Promise<void> {
  const remote = await request<Brainstorm>(`/brainstorms/${id}`)
  await dbSyncFromRemote(remote)
}

/** 从后端批量同步风暴到本地 IndexedDB */
export async function syncBrainstormsBatchFromRemote(query?: {
  taskId?: string
  source?: BrainstormSource
}): Promise<void> {
  const params = new URLSearchParams()
  if (query?.taskId) params.set('taskId', query.taskId)
  if (query?.source) params.set('source', query.source)
  const qs = params.toString()
  const remoteList = await request<Brainstorm[]>(`/brainstorms${qs ? '?' + qs : ''}`)
  await dbSyncBatchFromRemote(remoteList)
}

/** 推送本地风暴到后端（预留） */
export async function pushBrainstormToRemote(id: string): Promise<void> {
  const local = await dbFetchBrainstorm(id)
  if (!local) return
  await request<Brainstorm>('/brainstorms', {
    method: 'POST',
    body: JSON.stringify(local)
  })
}

// ===== 工具函数 =====

/** 生成唯一 ID */
export function generateBrainstormId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8)
}

/** 创建根节点 */
export function createRootNode(content: string): BrainstormNode {
  return {
    id: generateBrainstormId(),
    parentId: null,
    content,
    status: 'active',
    isRoot: true,
    childrenIds: [],
    createdAt: Date.now(),
    position: null
  }
}

/** 创建候选节点 */
export function createCandidateNode(
  content: string,
  parentId: string,
  batchId: string
): BrainstormNode {
  return {
    id: generateBrainstormId(),
    parentId,
    content,
    status: 'candidate',
    batchId,
    childrenIds: [],
    createdAt: Date.now(),
    position: null
  }
}

/** 创建手动节点 */
export function createManualNode(content: string, parentId: string): BrainstormNode {
  return {
    id: generateBrainstormId(),
    parentId,
    content,
    status: 'manual',
    childrenIds: [],
    createdAt: Date.now(),
    position: null
  }
}

/** 解析节点树 JSON */
export function parseNodeTree(nodeTree: string | null): BrainstormNode[] {
  if (!nodeTree) return []
  try {
    return JSON.parse(nodeTree)
  } catch {
    return []
  }
}

/** 解析 AI 历史 JSON */
export function parseAIHistory(aiHistory: string | null): BrainstormAIHistory[] {
  if (!aiHistory) return []
  try {
    return JSON.parse(aiHistory)
  } catch {
    return []
  }
}

/** 解析最终方案 JSON */
export function parseFinalScheme(finalScheme: string | null): BrainstormFinalScheme | null {
  if (!finalScheme) return null
  try {
    return JSON.parse(finalScheme)
  } catch {
    return null
  }
}

/** 解析标签 JSON */
export function parseTags(tags: string | null): string[] {
  if (!tags) return []
  try {
    return JSON.parse(tags)
  } catch {
    return []
  }
}

/** 解析映射任务 ID JSON */
export function parseMappedTaskIds(mappedTaskIds: string | null): string[] {
  if (!mappedTaskIds) return []
  try {
    return JSON.parse(mappedTaskIds)
  } catch {
    return []
  }
}

/** 解析视口状态 JSON */
export function parseViewport(viewport: string | null): BrainstormViewport | null {
  if (!viewport) return null
  try {
    const parsed = JSON.parse(viewport)
    if (
      parsed &&
      typeof parsed.zoom === 'number' &&
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number'
    ) {
      return parsed as BrainstormViewport
    }
    return null
  } catch {
    return null
  }
}

export const brainstormApi = {
  create: createBrainstorm,
  fetch: fetchBrainstorm,
  fetchList: fetchBrainstorms,
  update: updateBrainstorm,
  delete: deleteBrainstorm,
  fork: forkBrainstorm,
  updateNodeTree: updateBrainstormNodeTree,
  appendAIHistory: appendBrainstormAIHistory,
  saveFinalScheme: saveBrainstormFinalScheme,
  updateMappedTasks: updateBrainstormMappedTasks,
  updateViewport: updateBrainstormViewport,
  fetchByTask: fetchBrainstormsByTask,
  fetchAllTags: fetchAllBrainstormTags,
  // 预留的后端同步接口
  syncFromRemote: syncBrainstormFromRemote,
  syncBatchFromRemote: syncBrainstormsBatchFromRemote,
  pushToRemote: pushBrainstormToRemote
}
