import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import { createTestCore, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
const hasGit = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0

function setup(now?: () => Date): TestCore {
  const test = createTestCore(now ? { now } : {})
  cleanups.push(test.cleanup)
  return test
}

function capture(core: TestCore['core']): DomainEvent[] {
  const events: DomainEvent[] = []
  core.onDomainEvent((event) => events.push(event))
  return events
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('DomainEvent 稳定 id 与作用域元数据', () => {
  it('emitEvent 为每次事件生成唯一 id，并为任务写操作附带 scopeTaskIds', () => {
    const fixed = new Date('2026-01-01T00:00:00.000Z')
    const test = setup(() => new Date(fixed))
    const { core } = test
    const events = capture(core)

    const root = core.tasks.create({ title: '根' }, ui())
    const child = core.tasks.create({ title: '子任务', parentId: root.id }, ui())
    events.length = 0
    core.tasks.update({ taskId: child.id, title: '子任务一' }, ui())
    core.tasks.update({ taskId: child.id, title: '子任务二' }, ui())
    const issue = core.issues.create({ taskId: child.id, title: '问题' }, ui())
    const evidence = core.evidence.add(
      { taskId: child.id, kind: 'note', title: '证据', content: '内容' },
      ui()
    )
    core.evidence.delete({ evidenceId: evidence.id }, ui())
    core.issues.update({ issueId: issue.id, title: '问题二' }, ui())

    const relevant = events.filter((event) =>
      ['tasks.changed', 'issues.changed', 'evidence.changed', 'git.changed'].includes(event.type)
    )
    expect(relevant.length).toBeGreaterThan(0)
    expect(new Set(relevant.map((event) => event.id)).size).toBe(relevant.length)
    for (const event of relevant) {
      expect(event.id).toBeTruthy()
      expect(event.scopeTaskIds?.length).toBeGreaterThan(0)
      expect(event.scopeTaskIds).toContain(child.id)
    }

    const updates = relevant.filter(
      (event) => event.type === 'tasks.changed' && event.action === 'task.update'
    )
    expect(updates).toHaveLength(2)
    expect(updates[0]!.createdAt).toBe(updates[1]!.createdAt)
    expect(updates[0]!.id).not.toBe(updates[1]!.id)
  })

  it('move 作用域覆盖旧父/新父，delete 覆盖旧祖先与外部依赖者，rollback 显式全局', () => {
    const test = setup()
    const { core } = test
    const events = capture(core)
    const oldRoot = core.tasks.create({ title: '旧根' }, ui())
    const newRoot = core.tasks.create({ title: '新根' }, ui())
    const moved = core.tasks.create({ title: '移动任务', parentId: oldRoot.id }, ui())
    const dependent = core.tasks.create({ title: '外部依赖者' }, ui())
    core.tasks.setDependencies({ taskId: dependent.id, dependsOnTaskIds: [moved.id] }, ui())
    events.length = 0

    core.tasks.move({ taskId: moved.id, parentId: newRoot.id, position: 0 }, ui())
    const moveEvent = events.find(
      (event) => event.type === 'tasks.changed' && event.action === 'task.move'
    )!
    expect(moveEvent.scopeTaskIds).toEqual(
      expect.arrayContaining([moved.id, oldRoot.id, newRoot.id])
    )

    events.length = 0
    core.tasks.deleteTask({ taskId: moved.id }, ui())
    const deleteEvent = events.find(
      (event) => event.type === 'tasks.changed' && event.action === 'task.delete'
    )!
    expect(deleteEvent.scopeTaskIds).toEqual(
      expect.arrayContaining([moved.id, newRoot.id, dependent.id])
    )

    const rollbackTarget = core.tasks.create({ title: '待回滚' }, ui())
    const log = core.logs
      .audit({ limit: 100 })
      .items.find((item) => item.action === 'task.create' && item.entityId === rollbackTarget.id)!
    events.length = 0
    core.logs.rollback(log.id, ui())
    const rollbackEvent = events.find(
      (event) => event.type === 'tasks.changed' && event.action === 'task.rollback'
    )!
    expect(rollbackEvent.scopeTaskIds).toEqual([])
  })

  it('大纲批量新建事件带完整新建任务作用域', () => {
    const test = setup()
    const { core } = test
    const events = capture(core)
    const result = core.tasks.outlineApply({ text: '- 一\n  - 二\n- 三' }, ui())
    const outlineEvent = events.find(
      (event) => event.type === 'tasks.changed' && event.action === 'task.outline_apply'
    )!
    expect(outlineEvent.scopeTaskIds).toEqual(expect.arrayContaining(result.createdTaskIds))
    expect(outlineEvent.scopeTaskIds).toHaveLength(result.createdTaskIds.length)
  })

  it('验收自动生成的问题逐个发出携带自身 issueId 的 issues.changed，供移动 WSS 准确失效', () => {
    const test = setup()
    const { core } = test
    const events = capture(core)
    const task = core.tasks.create(
      {
        title: '验收问题事件',
        acceptanceCriteria: [{ content: '标准一' }, { content: '标准二' }]
      },
      ui()
    )
    const criteria = core.tasks.detail(task.id).criteria
    events.length = 0
    const result = core.acceptance.submit(
      {
        taskId: task.id,
        passed: false,
        mode: 'ai_self',
        criteriaResults: criteria.map((criterion) => ({
          criterionId: criterion.id,
          result: 'rejected' as const
        }))
      },
      ui()
    )
    const issueEvents = events.filter(
      (event) =>
        event.type === 'issues.changed' && event.action === 'task.acceptance.issues_created'
    )
    expect(result.issues).toHaveLength(2)
    expect(issueEvents.map((event) => event.entityId).sort()).toEqual(
      result.issues.map((issue) => issue.id).sort()
    )
    for (const event of issueEvents) {
      expect(event.scopeTaskIds).toEqual([task.id])
      expect(event.source).toBe('ui')
    }
    expect(new Set(issueEvents.map((event) => event.id)).size).toBe(2)
  })
})

describe.skipIf(!hasGit)('git.changed 作用域', () => {
  it('Git 绑定事件携带 taskId 作用域', async () => {
    const test = setup()
    const { core } = test
    const events = capture(core)
    const task = core.tasks.create({ title: 'Git 任务' }, ui())
    const repo = path.join(test.dir, 'repo')
    fs.mkdirSync(repo, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    await core.git.bindRepo({ taskId: task.id, path: repo }, ui())
    const gitEvent = events.find((event) => event.type === 'git.changed')!
    expect(gitEvent.id).toBeTruthy()
    expect(gitEvent.scopeTaskIds).toEqual([task.id])
  })
})
