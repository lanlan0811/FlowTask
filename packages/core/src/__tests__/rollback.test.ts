import { afterEach, describe, expect, it } from 'vitest'
import type { TaskSnapshotsPayload } from '@flowtask/contracts'
import { createTestCore, errorCode, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function payloadTitles(payload: unknown): string[] {
  const parsed = payload as TaskSnapshotsPayload | null
  return parsed?.tasks.map((snapshot) => snapshot.task.title) ?? []
}

describe('审计与回滚', () => {
  it('回滚任务更新会恢复操作前字段，并提示覆盖后续修改', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: 'A' }, ui())
    core.tasks.update({ taskId: task.id, title: 'B' }, ui())
    core.tasks.update({ taskId: task.id, title: 'C' }, ui())
    const logs = core.logs.audit({ action: 'task.update', limit: 10 }).items
    const firstUpdate = logs.find((log) => payloadTitles(log.after).includes('B'))
    expect(firstUpdate).toBeTruthy()
    const preview = core.logs.previewRollback(firstUpdate!.id)
    expect(preview.canRollback).toBe(true)
    expect(preview.changes.join('')).toContain('恢复任务')
    expect(preview.warnings.join('')).toContain('覆盖此后修改')

    core.logs.rollback(firstUpdate!.id, ui())
    expect(core.tasks.detail(task.id).task.title).toBe('A')
  })

  it('回滚验收失败会恢复任务状态、验收标准与问题', () => {
    const { core } = setup()
    const task = core.tasks.create(
      { title: '验收任务', acceptanceCriteria: [{ content: '标准' }] },
      ui()
    )
    const criterion = core.tasks.detail(task.id).criteria[0]!
    core.acceptance.submit(
      {
        taskId: task.id,
        passed: false,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: criterion.id, result: 'rejected' }]
      },
      ui()
    )
    expect(core.tasks.detail(task.id).issues).toHaveLength(1)
    const log = core.logs.audit({ action: 'task.acceptance.submit', limit: 1 }).items[0]!
    const preview = core.logs.previewRollback(log.id)
    expect(preview.canRollback).toBe(true)
    core.logs.rollback(log.id, ui())
    const detail = core.tasks.detail(task.id)
    expect(detail.task.status).toBe('pending')
    expect(detail.criteria[0]!.status).toBe('pending')
    expect(detail.issues).toHaveLength(0)
  })

  it('回滚级联删除会恢复任务子树、验收标准与依赖', () => {
    const { core } = setup()
    const root = core.tasks.create(
      { title: '根任务', acceptanceCriteria: [{ content: '根标准' }] },
      ui()
    )
    const child = core.tasks.create(
      {
        title: '子任务',
        parentId: root.id,
        acceptanceCriteria: [{ content: '子标准', requireManualReview: true }]
      },
      ui()
    )
    const other = core.tasks.create({ title: '其他根' }, ui())
    core.tasks.setDependencies({ taskId: root.id, dependsOnTaskIds: [other.id] }, ui())
    const deleteLog = core.tasks.deleteTask({ taskId: root.id, cascade: true }, ui())
    expect(deleteLog.deletedTaskIds).toHaveLength(2)
    expect(errorCode(() => core.tasks.detail(root.id))).toBe('NOT_FOUND')
    const log = core.logs.audit({ action: 'task.delete_cascade', limit: 1 }).items[0]!
    const preview = core.logs.previewRollback(log.id)
    expect(preview.conflicts).toHaveLength(0)
    const result = core.logs.rollback(log.id, ui())
    expect(result.restoredTaskIds.sort()).toEqual([root.id, child.id, other.id].sort())
    const restoredRoot = core.tasks.detail(root.id)
    expect(restoredRoot.task.title).toBe('根任务')
    expect(restoredRoot.criteria[0]!.content).toBe('根标准')
    expect(restoredRoot.dependsOn.map((task) => task.id)).toEqual([other.id])
    expect(core.tasks.detail(child.id).criteria[0]!.requireManualReview).toBe(true)
    expect(core.tasks.detail(child.id).task.parentId).toBe(root.id)
  })

  it('新建任务后出现子任务或新依赖时拒绝回滚删除', () => {
    const { core } = setup()
    const a = core.tasks.create({ title: 'A' }, ui())
    core.tasks.create({ title: 'A 的子任务', parentId: a.id }, ui())
    const createLog = core.logs
      .audit({ action: 'task.create', limit: 20 })
      .items.find((log) => payloadTitles(log.after).includes('A'))!
    expect(errorCode(() => core.logs.rollback(createLog.id, ui()))).toBe('ROLLBACK_CONFLICT')
    expect(core.tasks.detail(a.id).task.title).toBe('A')

    const b = core.tasks.create({ title: 'B' }, ui())
    const independent = core.tasks.create({ title: 'C' }, ui())
    core.tasks.setDependencies({ taskId: independent.id, dependsOnTaskIds: [b.id] }, ui())
    const bLog = core.logs
      .audit({ action: 'task.create', limit: 20 })
      .items.find((log) => payloadTitles(log.after).includes('B'))!
    const preview = core.logs.previewRollback(bLog.id)
    expect(preview.canRollback).toBe(false)
    expect(preview.conflicts.join('')).toContain('依赖')
  })

  it('新建任务已有证据时拒绝回滚删除', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '带证据任务' }, ui())
    core.evidence.add({ taskId: task.id, kind: 'note', title: '证据', content: '内容' }, ui())
    const log = core.logs
      .audit({ action: 'task.create', limit: 10 })
      .items.find((item) => payloadTitles(item.after).includes('带证据任务'))!
    expect(core.logs.previewRollback(log.id).canRollback).toBe(false)
    expect(errorCode(() => core.logs.rollback(log.id, ui()))).toBe('ROLLBACK_CONFLICT')
    expect(core.tasks.detail(task.id)).toBeTruthy()
  })

  it('没有新依从关系的新建任务可以被回滚删除，并写入回滚审计', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '临时任务' }, ui())
    const log = core.logs
      .audit({ action: 'task.create', limit: 5 })
      .items.find((item) => payloadTitles(item.after).includes('临时任务'))!
    const result = core.logs.rollback(log.id, ui())
    expect(result.deletedTaskIds).toEqual([task.id])
    expect(errorCode(() => core.tasks.detail(task.id))).toBe('NOT_FOUND')
    const rollbackLog = core.logs.audit({ action: 'task.rollback', limit: 1 }).items[0]!
    expect(rollbackLog.summary).toContain('回滚操作')
  })

  it('依赖变更与移动均可回滚', () => {
    const { core } = setup()
    const a = core.tasks.create({ title: 'A' }, ui())
    const b = core.tasks.create({ title: 'B' }, ui())
    const c = core.tasks.create({ title: 'C' }, ui())
    core.tasks.setDependencies({ taskId: a.id, dependsOnTaskIds: [b.id] }, ui())
    const depLog = core.logs.audit({ action: 'task.dependencies', limit: 1 }).items[0]!
    core.logs.rollback(depLog.id, ui())
    expect(core.tasks.detail(a.id).dependsOn).toHaveLength(0)

    core.tasks.move({ taskId: c.id, parentId: a.id, position: 0 }, ui())
    const moveLog = core.logs.audit({ action: 'task.move', limit: 1 }).items[0]!
    core.logs.rollback(moveLog.id, ui())
    expect(core.tasks.detail(c.id).task.parentId).toBeNull()
  })

  it('不包含任务快照的日志不能被回滚', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '任务' }, ui())
    core.evidence.add({ taskId: task.id, kind: 'note', title: '证据', content: '内容' }, ui())
    const evidenceLog = core.logs.audit({ action: 'evidence.create', limit: 1 }).items[0]!
    expect(evidenceLog.rollbackable).toBe(false)
    expect(errorCode(() => core.logs.previewRollback(evidenceLog.id))).toBe('VALIDATION_FAILED')
    expect(errorCode(() => core.logs.rollback(evidenceLog.id, ui()))).toBe('VALIDATION_FAILED')
  })
})
