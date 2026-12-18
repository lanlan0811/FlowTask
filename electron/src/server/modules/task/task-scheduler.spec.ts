import {
  findNextCandidate,
  resolveOrderedChildren,
  validateNewDependency,
  ROOT_KEY,
  SchedulerTask
} from './task-scheduler'

function task(partial: Partial<SchedulerTask> & { id: string }): SchedulerTask {
  return {
    id: partial.id,
    title: partial.id,
    status: partial.status ?? 'pending',
    parentId: partial.parentId ?? null,
    order: partial.order ?? 0,
    createdAt: partial.createdAt ?? 0,
    executionOrder: partial.executionOrder ?? null,
    blockDeep: partial.blockDeep ?? false
  }
}

function build(tasks: SchedulerTask[], deps: Array<[string, string]> = []) {
  const tasksById = new Map<string, SchedulerTask>()
  const childrenByParent = new Map<string, string[]>()
  for (const t of tasks) {
    tasksById.set(t.id, t)
    const parentKey = t.parentId ?? ROOT_KEY
    const list = childrenByParent.get(parentKey) ?? []
    list.push(t.id)
    childrenByParent.set(parentKey, list)
  }
  const dependenciesByTask = new Map<string, string[]>()
  for (const [id, dep] of deps) {
    const list = dependenciesByTask.get(id) ?? []
    list.push(dep)
    dependenciesByTask.set(id, list)
  }
  return { tasksById, childrenByParent, dependenciesByTask }
}

describe('resolveOrderedChildren', () => {
  const children = [
    task({ id: 'A', order: 1, createdAt: 10 }),
    task({ id: 'B', order: 2, createdAt: 20 }),
    task({ id: 'C', order: 3, createdAt: 30 })
  ]

  test('executionOrder 优先，缺失的按 order/createdAt 追加，无效 ID 忽略', () => {
    const parent = task({ id: 'R', executionOrder: JSON.stringify(['C', 'missing', 'A']) })
    expect(resolveOrderedChildren(parent, children).map((c) => c.id)).toEqual(['C', 'A', 'B'])
  })

  test('executionOrder 为空/解析失败时回退 order, createdAt', () => {
    expect(resolveOrderedChildren(task({ id: 'R' }), [...children].reverse()).map((c) => c.id)).toEqual([
      'A',
      'B',
      'C'
    ])
    expect(
      resolveOrderedChildren(task({ id: 'R', executionOrder: '{bad' }), [...children].reverse()).map(
        (c) => c.id
      )
    ).toEqual(['A', 'B', 'C'])
  })
})

describe('findNextCandidate 调度规则', () => {
  test('深度优先 + executionOrder 顺序，B 分支在 A 完成后才会访问', () => {
    const tasks = [
      task({ id: 'R', parentId: null, order: 1, executionOrder: JSON.stringify(['A', 'B']) }),
      task({ id: 'A', parentId: 'R', order: 1 }),
      task({ id: 'A1', parentId: 'A', order: 1 }),
      task({ id: 'B', parentId: 'R', order: 2 }),
      task({ id: 'B1', parentId: 'B', order: 1 })
    ]
    const result = findNextCandidate({ ...build(tasks), rootTaskId: 'R', includePath: true })
    expect(result.task?.id).toBe('A1')
    expect(result.path.map((p) => p.id)).toEqual(['R', 'A', 'A1'])
  })

  test('blockDeep 未完成返回自身；已完成时继续深入子任务（不吞掉子任务）', () => {
    const pendingTasks = [
      task({ id: 'R', parentId: null }),
      task({ id: 'A', parentId: 'R', blockDeep: true }),
      task({ id: 'A1', parentId: 'A' })
    ]
    // A 未完成且 blockDeep=true：不深入 A1，直接返回 A 本身
    expect(
      findNextCandidate({ ...build(pendingTasks), rootTaskId: 'R' }).task?.id
    ).toBe('A')

    const completedBlockTasks = [
      task({ id: 'R', parentId: null }),
      task({ id: 'A', parentId: 'R', status: 'completed', blockDeep: true }),
      task({ id: 'A1', parentId: 'A', status: 'pending' })
    ]
    // A 已完成会被父循环跳过；但直接以 A 为入口时，blockDeep 已完成必须继续深入 A1
    expect(
      findNextCandidate({ ...build(completedBlockTasks), rootTaskId: 'A' }).task?.id
    ).toBe('A1')
    // 以 R 为入口时 A completed 被跳过，A1 不可达（保持既有 completed 跳过语义）
    expect(findNextCandidate({ ...build(completedBlockTasks), rootTaskId: 'R' }).task).toBeNull()
  })

  test('依赖未满足时跳过该任务及其子树，依赖满足后可选', () => {
    const tasks = [
      task({ id: 'R', parentId: null }),
      task({ id: 'A', parentId: 'R', order: 1 }),
      task({ id: 'A1', parentId: 'A' }),
      task({ id: 'B', parentId: 'R', order: 2 })
    ]
    const blocked = build(tasks, [['A', 'PRE']])
    // PRE 不存在 → 视为未满足
    expect(findNextCandidate({ ...blocked, rootTaskId: 'R' }).task?.id).toBe('B')

    const satisfied = build([...tasks, task({ id: 'PRE', status: 'completed' })], [['A', 'PRE']])
    expect(findNextCandidate({ ...satisfied, rootTaskId: 'R' }).task?.id).toBe('A1')

    const cancelledPre = build(
      [...tasks, task({ id: 'PRE', status: 'cancelled' })],
      [['A', 'PRE']]
    )
    expect(findNextCandidate({ ...cancelledPre, rootTaskId: 'R' }).task?.id).toBe('B')
  })

  test('根任务依赖未满足时跳过，无 rootTaskId 会尝试下一个根', () => {
    const tasks = [
      task({ id: 'R1', order: 1 }),
      task({ id: 'R1a', parentId: 'R1' }),
      task({ id: 'R2', order: 2 })
    ]
    const maps = build(tasks, [['R1', 'R2']])
    expect(findNextCandidate({ ...maps }).task?.id).toBe('R2')
    expect(findNextCandidate({ ...maps, rootTaskId: 'R1' }).task).toBeNull()

    const depsSatisfied = build(
      [task({ id: 'R1', order: 1 }), task({ id: 'R1a', parentId: 'R1' }), task({ id: 'R2', order: 2, status: 'completed' })],
      [['R1', 'R2']]
    )
    expect(findNextCandidate({ ...depsSatisfied }).task?.id).toBe('R1a')
  })

  test('子任务全部完成后回溯返回待执行父任务', () => {
    const tasks = [
      task({ id: 'R' }),
      task({ id: 'A', parentId: 'R', executionOrder: JSON.stringify(['A1']) }),
      task({ id: 'A1', parentId: 'A', status: 'completed' }),
      task({ id: 'B', parentId: 'R' }),
      task({ id: 'B1', parentId: 'B' })
    ]
    expect(findNextCandidate({ ...build(tasks), rootTaskId: 'R' }).task?.id).toBe('A')
  })

  test('超过深度上限 fail-closed 返回 null', () => {
    const tasks: SchedulerTask[] = [task({ id: 'N0' })]
    for (let i = 1; i <= 25; i++) {
      tasks.push(task({ id: `N${i}`, parentId: `N${i - 1}` }))
    }
    expect(findNextCandidate({ ...build(tasks), rootTaskId: 'N0' }).task).toBeNull()
  })

  test('构造环不会死循环（visited 深度上限保护）', () => {
    const tasks = [
      task({ id: 'A', parentId: 'B' }),
      task({ id: 'B', parentId: 'A' }),
      task({ id: 'C', status: 'pending' })
    ]
    // 指定入口 A，环路仅会出现深度递增而非死循环，最终返回 null（fail-closed）
    expect(findNextCandidate({ ...build(tasks), rootTaskId: 'A' }).task).toBeNull()
  })
})

describe('validateNewDependency 依赖校验', () => {
  const existing = [
    { taskId: 'A', dependsOnTaskId: 'B' },
    { taskId: 'B', dependsOnTaskId: 'C' }
  ]

  test('自依赖、重复、成环均拒绝', () => {
    expect(validateNewDependency('A', 'A', [])).toContain('自身')
    expect(validateNewDependency('A', 'B', existing)).toContain('已存在')
    // C dependsOn A 会形成 A→B→C→A
    expect(validateNewDependency('C', 'A', existing)).toContain('循环依赖')
  })

  test('合法依赖通过，存在性校验生效', () => {
    expect(validateNewDependency('D', 'A', existing)).toBeNull()
    expect(
      validateNewDependency('A', 'X', existing, new Set(['A', 'B', 'C']))
    ).toContain('不存在')
  })
})
