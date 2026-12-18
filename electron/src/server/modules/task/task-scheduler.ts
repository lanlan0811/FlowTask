/**
 * 任务调度纯函数（不依赖 NestJS / TypeORM，便于单测）
 *
 * 数据结构约定：
 * - tasksById: 任务快照（id/title/status/order/createdAt/executionOrder/blockDeep/parentId）
 * - childrenByParent: 父任务 ID（根任务用 ROOT_KEY）→ 直接子任务 ID 列表（未排序，由本模块排序）
 * - dependenciesByTask: 任务 ID → 其直接前置任务 ID 列表（taskId dependsOn dependsOnTaskId）
 */

export const ROOT_KEY = '__root__'

export interface SchedulerTask {
  id: string
  title: string
  status: string
  parentId: string | null
  order: number
  createdAt: number
  executionOrder: string | null
  blockDeep: boolean
}

export interface SchedulerPathNode {
  id: string
  title: string
  status: string
}

export interface SchedulerResult {
  task: SchedulerTask | null
  path: SchedulerPathNode[]
}

interface SearchResult extends SchedulerResult {
  aborted: boolean
}

export interface SchedulerInput {
  tasksById: Map<string, SchedulerTask>
  childrenByParent: Map<string, string[]>
  dependenciesByTask: Map<string, string[]>
  /** 指定入口根任务；省略时在所有根任务中按顺序查找 */
  rootTaskId?: string | null
  /** 是否返回路径 */
  includePath?: boolean
  /** 递归深度上限（默认 20） */
  maxDepth?: number
}

const EXECUTABLE_STATUSES = new Set(['pending', 'in_progress'])
const SKIPPED_STATUSES = new Set(['completed', 'cancelled'])

function sortByOrderAndCreatedAt(a: SchedulerTask, b: SchedulerTask): number {
  return a.order - b.order || a.createdAt - b.createdAt
}

/**
 * 解析父任务的 executionOrder，返回有序子任务列表
 * - 空 / '[]' / 解析失败：回退 order ASC, createdAt ASC
 * - 数组顺序优先，遗漏的子任务按 order 追加末尾，无效 ID 忽略
 */
export function resolveOrderedChildren(
  parentTask: Pick<SchedulerTask, 'executionOrder'>,
  children: SchedulerTask[]
): SchedulerTask[] {
  const fallbackSorted = (): SchedulerTask[] => [...children].sort(sortByOrderAndCreatedAt)

  if (!parentTask.executionOrder || parentTask.executionOrder === '[]') {
    return fallbackSorted()
  }

  let orderedIds: string[]
  try {
    const parsed = JSON.parse(parentTask.executionOrder) as unknown
    if (!Array.isArray(parsed)) return fallbackSorted()
    orderedIds = parsed.filter((id): id is string => typeof id === 'string')
  } catch {
    return fallbackSorted()
  }

  const result: SchedulerTask[] = []
  const remaining = [...children]

  for (const id of orderedIds) {
    const idx = remaining.findIndex((c) => c.id === id)
    if (idx >= 0) {
      result.push(remaining[idx])
      remaining.splice(idx, 1)
    }
  }

  if (remaining.length > 0) {
    remaining.sort(sortByOrderAndCreatedAt)
    result.push(...remaining)
  }

  return result
}

/**
 * 依赖是否满足：任务的所有直接前置任务必须已完成
 * 无依赖视为满足；前置任务不存在视为未满足（fail-closed）
 */
export function areDependenciesMet(
  taskId: string,
  tasksById: Map<string, SchedulerTask>,
  dependenciesByTask: Map<string, string[]>
): boolean {
  const deps = dependenciesByTask.get(taskId)
  if (!deps || deps.length === 0) return true
  for (const depId of deps) {
    const dep = tasksById.get(depId)
    if (!dep || dep.status !== 'completed') return false
  }
  return true
}

/**
 * 从指定当前任务向下深度优先查找待执行任务
 *
 * 规则：
 * - 深度超过 maxDepth 返回 null（fail-closed）
 * - 节点依赖未满足：跳过该节点及其子树
 * - 叶子节点：pending/in_progress 返回自身，其他返回 null
 * - blockDeep=true：仅当 pending/in_progress 时返回自身；已完成/取消则继续向下查找
 * - 遍历子任务：跳过 completed/cancelled；子任务递归无结果时，若子任务自身 pending/in_progress 且依赖满足则返回子任务（回溯）
 * - 全部子任务处理完返回 null（由上层回溯）
 */
function findInTask(
  current: SchedulerTask,
  path: SchedulerPathNode[],
  depth: number,
  tasksById: Map<string, SchedulerTask>,
  childrenByParent: Map<string, string[]>,
  dependenciesByTask: Map<string, string[]>,
  maxDepth: number
): SearchResult {
  if (depth > maxDepth) {
    return { task: null, path: [], aborted: true }
  }

  // 依赖未满足：当前节点及其子树都不可执行
  if (!areDependenciesMet(current.id, tasksById, dependenciesByTask)) {
    return { task: null, path: [], aborted: false }
  }

  const childIds = childrenByParent.get(current.id) ?? []
  const children = childIds
    .map((id) => tasksById.get(id))
    .filter((t): t is SchedulerTask => Boolean(t))

  // 分支1：叶子节点判定
  if (children.length === 0) {
    if (EXECUTABLE_STATUSES.has(current.status)) {
      return { task: current, path, aborted: false }
    }
    return { task: null, path: [], aborted: false }
  }

  // 分支2：阻塞返回（仅未完成时阻塞；已完成/取消继续向下查找，避免漏取子任务）
  if (current.blockDeep && EXECUTABLE_STATUSES.has(current.status)) {
    return { task: current, path, aborted: false }
  }

  // 分支3：按 executionOrder 顺序遍历子任务
  const orderedChildren = resolveOrderedChildren(current, children)
  for (const child of orderedChildren) {
    if (SKIPPED_STATUSES.has(child.status)) continue
    if (!areDependenciesMet(child.id, tasksById, dependenciesByTask)) continue

    const childPath = [
      ...path,
      { id: child.id, title: child.title, status: child.status }
    ]

    // 分支4：递归向下
    const result = findInTask(
      child,
      childPath,
      depth + 1,
      tasksById,
      childrenByParent,
      dependenciesByTask,
      maxDepth
    )
    if (result.task) {
      return result
    }
    if (result.aborted) {
      return { task: null, path: [], aborted: true }
    }

    // 子任务的所有下级都已完成/不可执行，但子任务自身仍待执行 → 返回子任务（回溯）
    if (EXECUTABLE_STATUSES.has(child.status)) {
      return { task: child, path: childPath, aborted: false }
    }
  }

  // 分支5：全部子任务已完成/跳过，回溯上一层
  return { task: null, path: [], aborted: false }
}

/**
 * 调度入口：返回下一个待执行任务及可选路径
 */
export function findNextCandidate(input: SchedulerInput): SchedulerResult {
  const {
    tasksById,
    childrenByParent,
    dependenciesByTask,
    includePath = false,
    maxDepth = 20
  } = input
  const pathResult = (task: SchedulerTask, path: SchedulerPathNode[]): SchedulerResult => ({
    task,
    path: includePath ? path : []
  })

  const rootTaskId = input.rootTaskId?.trim()

  if (rootTaskId) {
    const rootTask = tasksById.get(rootTaskId)
    if (!rootTask) {
      return { task: null, path: [] }
    }
    // 显式指定入口任务时不因根任务自身已完成/取消而直接放弃，
    // 允许继续向下查找未完成的子任务（尤其 blockDeep 已完成的场景），避免永久漏取
    const result = findInTask(
      rootTask,
      [{ id: rootTask.id, title: rootTask.title, status: rootTask.status }],
      0,
      tasksById,
      childrenByParent,
      dependenciesByTask,
      maxDepth
    )
    if (result.aborted) {
      return { task: null, path: [] }
    }
    return result.task ? pathResult(result.task, result.path) : { task: null, path: [] }
  }

  // 未指定根任务：在所有根任务中按顺序找第一个可执行根
  const rootIds = childrenByParent.get(ROOT_KEY) ?? []
  const roots = rootIds
    .map((id) => tasksById.get(id))
    .filter((t): t is SchedulerTask => Boolean(t))
    .sort(sortByOrderAndCreatedAt)

  for (const root of roots) {
    if (!EXECUTABLE_STATUSES.has(root.status)) continue
    if (!areDependenciesMet(root.id, tasksById, dependenciesByTask)) continue

    const result = findInTask(
      root,
      [{ id: root.id, title: root.title, status: root.status }],
      0,
      tasksById,
      childrenByParent,
      dependenciesByTask,
      maxDepth
    )
    if (result.aborted) {
      return { task: null, path: [] }
    }
    if (result.task) {
      return pathResult(result.task, result.path)
    }
  }

  return { task: null, path: [] }
}

/**
 * 依赖校验纯函数：返回错误信息，合法返回 null
 * @param taskId 依赖方
 * @param dependsOnTaskId 被依赖方
 * @param existingDependencies 现有依赖边（taskId -> dependsOnTaskId）
 * @param existingTaskIds 用于存在性校验的任务 ID 集合；传 null 跳过存在性检查
 */
export function validateNewDependency(
  taskId: string,
  dependsOnTaskId: string,
  existingDependencies: Array<{ taskId: string; dependsOnTaskId: string }>,
  existingTaskIds?: Set<string> | null
): string | null {
  if (!taskId || !dependsOnTaskId) {
    return 'taskId 与 dependsOnTaskId 均不能为空'
  }
  if (taskId === dependsOnTaskId) {
    return '任务不能依赖自身'
  }
  if (existingTaskIds) {
    if (!existingTaskIds.has(taskId)) {
      return `任务 "${taskId}" 不存在`
    }
    if (!existingTaskIds.has(dependsOnTaskId)) {
      return `被依赖任务 "${dependsOnTaskId}" 不存在`
    }
  }

  const duplicate = existingDependencies.some(
    (d) => d.taskId === taskId && d.dependsOnTaskId === dependsOnTaskId
  )
  if (duplicate) {
    return '该依赖关系已存在'
  }

  // 环路检测：新增 taskId -> dependsOnTaskId 后，若从 dependsOnTaskId 出发能到达 taskId 则成环
  const adjacency = new Map<string, string[]>()
  for (const dep of existingDependencies) {
    const list = adjacency.get(dep.taskId) ?? []
    list.push(dep.dependsOnTaskId)
    adjacency.set(dep.taskId, list)
  }
  const stack = [dependsOnTaskId]
  const visited = new Set<string>()
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current === taskId) {
      return '新增依赖会导致循环依赖'
    }
    if (visited.has(current)) continue
    visited.add(current)
    for (const next of adjacency.get(current) ?? []) {
      stack.push(next)
    }
  }

  return null
}
