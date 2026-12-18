/**
 * 调度纯函数：position 是唯一的兄弟顺序来源，依赖只决定“能否执行”。
 *
 * 关于已完成节点：已完成的任务自身永远不会被再次返回，但它下面尚未完成的
 * 子任务仍然需要被调度（尤其是 blockDeep 任务先完成自身、再深入子任务的场景）。
 * 已取消节点及其子树整体跳过，符合“取消视为阻塞”。
 */
export interface SchedulerTask {
  id: string
  title: string
  parentId: string | null
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
  position: number
  blockDeep: boolean
}

export interface SchedulerDependency {
  taskId: string
  dependsOnTaskId: string
}

export interface SchedulerInput {
  tasks: SchedulerTask[]
  dependencies: SchedulerDependency[]
  rootTaskId?: string
  maxDepth?: number
}

export interface SchedulerCandidate {
  taskId: string
  path: string[]
}

const EXECUTABLE = new Set(['pending', 'in_progress'])

export function findNextTask(input: SchedulerInput): SchedulerCandidate | null {
  const tasksById = new Map(input.tasks.map((task) => [task.id, task]))
  const childrenByParent = new Map<string | null, SchedulerTask[]>()
  for (const task of input.tasks) {
    const list = childrenByParent.get(task.parentId) ?? []
    list.push(task)
    childrenByParent.set(task.parentId, list)
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  }
  const dependenciesByTask = new Map<string, string[]>()
  for (const dependency of input.dependencies) {
    const list = dependenciesByTask.get(dependency.taskId) ?? []
    list.push(dependency.dependsOnTaskId)
    dependenciesByTask.set(dependency.taskId, list)
  }
  const maxDepth = input.maxDepth ?? 200

  const dependenciesMet = (taskId: string): boolean => {
    const dependencies = dependenciesByTask.get(taskId) ?? []
    return dependencies.every((dependencyId) => tasksById.get(dependencyId)?.status === 'completed')
  }

  const visit = (task: SchedulerTask, path: string[], depth: number): SchedulerCandidate | null => {
    if (depth > maxDepth) return null
    if (task.status === 'cancelled') return null
    if (!dependenciesMet(task.id)) return null

    const children = childrenByParent.get(task.id) ?? []
    if (children.length === 0) {
      return EXECUTABLE.has(task.status) ? { taskId: task.id, path } : null
    }
    if (task.blockDeep && EXECUTABLE.has(task.status)) {
      return { taskId: task.id, path }
    }

    for (const child of children) {
      const result = visit(child, [...path, child.id], depth + 1)
      if (result) return result
    }
    return EXECUTABLE.has(task.status) ? { taskId: task.id, path } : null
  }

  if (input.rootTaskId) {
    const root = tasksById.get(input.rootTaskId)
    if (!root) return null
    return visit(root, [root.id], 0)
  }

  const roots = childrenByParent.get(null) ?? []
  for (const root of roots) {
    const result = visit(root, [root.id], 0)
    if (result) return result
  }
  return null
}
