import { describe, expect, it } from 'vitest'
import { findNextTask, type SchedulerTask } from './scheduler'

function task(
  id: string,
  overrides: Partial<SchedulerTask> = {}
): SchedulerTask {
  return {
    id,
    title: id,
    parentId: null,
    status: 'pending',
    position: 0,
    blockDeep: false,
    ...overrides
  }
}

function deps(...pairs: Array<[string, string]>) {
  return pairs.map(([taskId, dependsOnTaskId]) => ({ taskId, dependsOnTaskId }))
}

describe('findNextTask', () => {
  it('按 position 进行深度优先：叶子优先，子任务完成后回溯父任务', () => {
    const root = task('root')
    const a = task('a', { parentId: 'root', position: 0 })
    const b = task('b', { parentId: 'root', position: 1 })
    const a1 = task('a1', { parentId: 'a', position: 0 })
    const a2 = task('a2', { parentId: 'a', position: 1 })
    const input = { tasks: [root, a, b, a1, a2], dependencies: [] }

    // 深度优先进入 a → a1
    expect(findNextTask(input)?.taskId).toBe('a1')
    // a1 完成后，a 还有 a2 未完成，继续按子任务顺序
    a1.status = 'completed'
    expect(findNextTask(input)?.taskId).toBe('a2')
    // a 的所有子任务完成后，a 自身仍待办，回溯到 a（先于 b）
    a2.status = 'completed'
    expect(findNextTask(input)?.taskId).toBe('a')
    // a 完成后进入 b
    a.status = 'completed'
    expect(findNextTask(input)?.taskId).toBe('b')
    // 所有子任务完成后回溯 root
    b.status = 'completed'
    expect(findNextTask(input)?.taskId).toBe('root')
    expect(findNextTask(input)?.path).toEqual(['root'])
  })

  it('blockDeep：任务未完成时先返回自身，完成后继续调度子任务', () => {
    const root = task('root')
    const blocker = task('blocker', { parentId: 'root', blockDeep: true })
    const child = task('child', { parentId: 'blocker' })
    const input = { tasks: [root, blocker, child], dependencies: [] }
    expect(findNextTask(input)?.taskId).toBe('blocker')

    blocker.status = 'completed'
    expect(findNextTask(input)?.taskId).toBe('child')
  })

  it('依赖未满足时跳过该任务及其子树；cancelled 依赖永远不满足', () => {
    const root = task('root')
    const blocker = task('blocker', { parentId: 'root', position: 0 })
    const blocked = task('blocked', { parentId: 'root', position: 1 })
    const blockedChild = task('blocked-child', { parentId: 'blocked', position: 0 })
    const free = task('free', { parentId: 'root', position: 2 })
    const input = {
      tasks: [root, blocker, blocked, blockedChild, free],
      dependencies: deps(['blocked', 'blocker'])
    }
    // blocker 本身可执行，先执行 blocker
    expect(findNextTask(input)?.taskId).toBe('blocker')
    blocker.status = 'completed'
    // blocked 仍依赖 blocker 未完成？这里 blocker 已完成，应可执行；改为验证 cancelled
    blocker.status = 'cancelled'
    expect(findNextTask(input)?.taskId).toBe('free')
    // free 完成后只剩被阻塞的 blocked 子树；父任务 root 仍待办，回溯返回 root
    free.status = 'completed'
    expect(findNextTask(input)?.taskId).toBe('root')
    root.status = 'completed'
    expect(findNextTask(input)).toBeNull()
  })

  it('依赖不满足的根任务被跳过，但其他根任务仍按 position 返回', () => {
    const first = task('first', { position: 0 })
    const second = task('second', { position: 1 })
    const third = task('third', { position: 2 })
    const input = {
      tasks: [first, second, third],
      dependencies: deps(['first', 'third'])
    }
    expect(findNextTask(input)?.taskId).toBe('second')
    second.status = 'completed'
    third.status = 'completed'
    expect(findNextTask(input)?.taskId).toBe('first')
  })

  it('cancelled 任务及其子树整体跳过', () => {
    const root = task('root', { status: 'cancelled' })
    const child = task('child', { parentId: 'root' })
    expect(findNextTask({ tasks: [root, child], dependencies: [] })).toBeNull()
  })

  it('多根按 position 顺序；rootTaskId 限定子树并返回路径', () => {
    const r1 = task('r1', { position: 0 })
    const r2 = task('r2', { position: 1 })
    const c = task('c', { parentId: 'r2', position: 0 })
    const input = { tasks: [r1, r2, c], dependencies: [] }
    expect(findNextTask(input)?.taskId).toBe('r1')
    expect(findNextTask({ ...input, rootTaskId: 'r2' })?.taskId).toBe('c')
    expect(findNextTask({ ...input, rootTaskId: 'r2' })?.path).toEqual(['r2', 'c'])
    expect(findNextTask({ ...input, rootTaskId: 'missing' })).toBeNull()
  })
})
