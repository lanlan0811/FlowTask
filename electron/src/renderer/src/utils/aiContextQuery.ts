/**
 * AI 上下文查询接口封装（A2.1）
 *
 * 封装任务详情、节点树查询两个底层接口，统一数据输出格式。
 * 复用现有 brainstormApi / task API，不污染当前画布状态（直接调用 API 层）。
 *
 * 性能目标：单接口响应时间 < 1s
 */

import { brainstormApi, type Brainstorm } from '@/api/brainstorm'
import { fetchTask, fetchTaskTree, type Task } from '@/api/task'

/** 查询结果统一格式 */
export interface AIQueryResult<T = unknown> {
  success: boolean
  data?: T
  error?: string
  /** 查询耗时（毫秒） */
  durationMs: number
}

/**
 * 查询任务详情（不含子树）
 *
 * @param taskId 任务 ID
 * @returns 任务实体（含验收标准）
 */
export async function queryTaskDetail(taskId: string): Promise<AIQueryResult<Task>> {
  const start = Date.now()
  if (!taskId) {
    return { success: false, error: '任务 ID 不能为空', durationMs: 0 }
  }
  try {
    const task = await fetchTask(taskId)
    return {
      success: true,
      data: task,
      durationMs: Date.now() - start
    }
  } catch (e: unknown) {
    return {
      success: false,
      error: e instanceof Error ? e.message : '查询任务详情失败',
      durationMs: Date.now() - start
    }
  }
}

/**
 * 查询任务树（含完整子树结构）
 *
 * @param taskId 任务 ID
 * @returns 任务实体（含 children 树结构与验收标准）
 */
export async function queryTaskTreeForAI(taskId: string): Promise<AIQueryResult<Task>> {
  const start = Date.now()
  if (!taskId) {
    return { success: false, error: '任务 ID 不能为空', durationMs: 0 }
  }
  try {
    const task = await fetchTaskTree(taskId)
    return {
      success: true,
      data: task,
      durationMs: Date.now() - start
    }
  } catch (e: unknown) {
    return {
      success: false,
      error: e instanceof Error ? e.message : '查询任务树失败',
      durationMs: Date.now() - start
    }
  }
}

/**
 * 查询单个头脑风暴详情（含完整节点树）
 *
 * @param brainstormId 头脑风暴 ID
 * @returns 头脑风暴实体（含 nodeTree / finalScheme / aiHistory）
 */
export async function queryBrainstormDetail(
  brainstormId: string
): Promise<AIQueryResult<Brainstorm>> {
  const start = Date.now()
  if (!brainstormId) {
    return { success: false, error: '头脑风暴 ID 不能为空', durationMs: 0 }
  }
  try {
    const brainstorm = await brainstormApi.fetch(brainstormId)
    return {
      success: true,
      data: brainstorm,
      durationMs: Date.now() - start
    }
  } catch (e: unknown) {
    return {
      success: false,
      error: e instanceof Error ? e.message : '查询头脑风暴详情失败',
      durationMs: Date.now() - start
    }
  }
}

/**
 * 按任务查询关联的头脑风暴列表
 *
 * @param taskId 任务 ID
 * @returns 头脑风暴列表（按 updatedAt 降序）
 */
export async function queryBrainstormsByTask(
  taskId: string
): Promise<AIQueryResult<Brainstorm[]>> {
  const start = Date.now()
  if (!taskId) {
    return { success: false, error: '任务 ID 不能为空', durationMs: 0 }
  }
  try {
    const list = await brainstormApi.fetchList({ taskId })
    // 按 updatedAt 降序（最新在前）
    list.sort((a, b) => {
      const ta = new Date(a.updatedAt || a.createdAt).getTime()
      const tb = new Date(b.updatedAt || b.createdAt).getTime()
      return tb - ta
    })
    return {
      success: true,
      data: list,
      durationMs: Date.now() - start
    }
  } catch (e: unknown) {
    return {
      success: false,
      error: e instanceof Error ? e.message : '查询任务关联头脑风暴失败',
      durationMs: Date.now() - start
    }
  }
}

/**
 * 查询全部头脑风暴列表（支持关键词过滤）
 *
 * @param keyword 关键词（匹配标题/描述）
 * @param limit 返回数量上限，默认 20
 */
export async function queryAllBrainstorms(
  keyword?: string,
  limit = 20
): Promise<AIQueryResult<Brainstorm[]>> {
  const start = Date.now()
  try {
    const list = await brainstormApi.fetchList(keyword ? { keyword } : undefined)
    // 按 updatedAt 降序
    list.sort((a, b) => {
      const ta = new Date(a.updatedAt || a.createdAt).getTime()
      const tb = new Date(b.updatedAt || b.createdAt).getTime()
      return tb - ta
    })
    const trimmed = list.slice(0, limit)
    return {
      success: true,
      data: trimmed,
      durationMs: Date.now() - start
    }
  } catch (e: unknown) {
    return {
      success: false,
      error: e instanceof Error ? e.message : '查询头脑风暴列表失败',
      durationMs: Date.now() - start
    }
  }
}