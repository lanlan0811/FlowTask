import { afterEach, describe, expect, it } from 'vitest'
import { TaskSnapshotsPayloadSchema, type DomainEvent } from '@flowtask/contracts'
import { createTestCore, errorCode, mcp, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('任务执行进度', () => {
  it('只能为进行中任务上报进度，并写入审计与领域事件', () => {
    const { core } = setup()
    const events: DomainEvent[] = []
    core.onDomainEvent((event) => events.push(event))
    const task = core.tasks.create({ title: '进度任务' }, ui())

    expect(
      errorCode(() => core.tasks.reportProgress({ taskId: task.id, percent: 10, note: '开始' }, mcp()))
    ).toBe('STATE_CONFLICT')

    core.tasks.update({ taskId: task.id, status: 'in_progress' }, ui())
    events.length = 0
    const updated = core.tasks.reportProgress(
      { taskId: task.id, percent: 35, note: '  已完成数据模型  ' },
      mcp()
    )
    expect(updated).toMatchObject({
      status: 'in_progress',
      progressPercent: 35,
      progressNote: '已完成数据模型'
    })
    expect(updated.progressUpdatedAt).toBeTruthy()
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tasks.changed',
        action: 'task.progress',
        entityId: task.id,
        source: 'mcp'
      })
    )

    const detail = core.tasks.detail(task.id)
    expect(detail.task.progressPercent).toBe(35)
    expect(detail.auditLogs.some((log) => log.action === 'task.progress')).toBe(true)
    expect(core.tasks.tree()[0]).toMatchObject({ progressPercent: 35, progressNote: '已完成数据模型' })
    expect(core.tasks.list().items[0]).toMatchObject({ progressPercent: 35 })
  })

  it('拒绝非法进度与已结束任务，且不产生部分写入', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '校验任务' }, ui())
    core.tasks.update({ taskId: task.id, status: 'in_progress' }, ui())
    for (const percent of [-1, 100, 1.5]) {
      expect(
        errorCode(() =>
          core.tasks.reportProgress({ taskId: task.id, percent, note: '非法进度' }, mcp())
        )
      ).toBe('VALIDATION_FAILED')
    }
    expect(
      errorCode(() =>
        core.tasks.reportProgress({ taskId: task.id, percent: 20, note: '   ' }, mcp())
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        core.tasks.reportProgress(
          { taskId: task.id, percent: 20, note: 'x'.repeat(501) },
          mcp()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(core.tasks.detail(task.id).task.progressPercent).toBeNull()

    core.tasks.update({ taskId: task.id, status: 'completed' }, ui())
    expect(
      errorCode(() =>
        core.tasks.reportProgress({ taskId: task.id, percent: 50, note: '已完成后补报' }, mcp())
      )
    ).toBe('STATE_CONFLICT')
    expect(core.tasks.detail(task.id).task.progressPercent).toBe(100)

    const cancelled = core.tasks.create({ title: '已取消任务' }, ui())
    core.tasks.update({ taskId: cancelled.id, status: 'in_progress' }, ui())
    core.tasks.update({ taskId: cancelled.id, status: 'cancelled' }, ui())
    expect(
      errorCode(() =>
        core.tasks.reportProgress({ taskId: cancelled.id, percent: 20, note: '已取消后补报' }, mcp())
      )
    ).toBe('STATE_CONFLICT')
    expect(core.tasks.detail(cancelled.id).task.progressPercent).toBeNull()
  })

  it('完成时自动置 100，重开与验收重开时清空进度', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '直接完成' }, ui())
    core.tasks.update({ taskId: task.id, status: 'in_progress' }, ui())
    core.tasks.reportProgress({ taskId: task.id, percent: 40, note: '实现完成' }, mcp())
    const completed = core.tasks.update({ taskId: task.id, status: 'completed' }, ui())
    expect(completed).toMatchObject({ progressPercent: 100, progressNote: '实现完成' })
    expect(completed.progressUpdatedAt).toBeTruthy()
    const reopened = core.tasks.update({ taskId: task.id, status: 'pending' }, ui())
    expect(reopened).toMatchObject({
      progressPercent: null,
      progressNote: null,
      progressUpdatedAt: null
    })

    const accepted = core.tasks.create(
      { title: '验收任务', acceptanceCriteria: [{ content: '标准 A' }] },
      ui()
    )
    core.tasks.update({ taskId: accepted.id, status: 'in_progress' }, ui())
    core.tasks.reportProgress({ taskId: accepted.id, percent: 30, note: '开始实现' }, mcp())
    let detail = core.tasks.detail(accepted.id)
    const passed = core.acceptance.submit(
      {
        taskId: accepted.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: detail.criteria[0]!.id, result: 'passed' }]
      },
      ui()
    )
    expect(passed.task).toMatchObject({ status: 'completed', progressPercent: 100 })
    expect(passed.task.progressNote).toBe('开始实现')

    core.acceptance.updateCriterion(
      { taskId: accepted.id, criterionId: detail.criteria[0]!.id, content: '标准 B' },
      ui()
    )
    detail = core.tasks.detail(accepted.id)
    expect(detail.task).toMatchObject({
      status: 'in_progress',
      progressPercent: null,
      progressNote: null,
      progressUpdatedAt: null
    })

    core.tasks.reportProgress({ taskId: accepted.id, percent: 60, note: '准备复验' }, mcp())
    core.acceptance.submit(
      {
        taskId: accepted.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: detail.criteria[0]!.id, result: 'passed' }]
      },
      ui()
    )
    const failed = core.acceptance.submit(
      {
        taskId: accepted.id,
        passed: false,
        mode: 'ai_self',
        notes: '复验失败',
        criteriaResults: [{ criterionId: detail.criteria[0]!.id, result: 'rejected' }]
      },
      ui()
    )
    expect(failed.task).toMatchObject({
      status: 'in_progress',
      progressPercent: null,
      progressNote: null,
      progressUpdatedAt: null
    })
  })

  it('进度更新可回滚，旧审计快照缺少进度字段仍可预览和回滚', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '回滚进度' }, ui())
    core.tasks.update({ taskId: task.id, status: 'in_progress' }, ui())
    core.tasks.reportProgress({ taskId: task.id, percent: 20, note: '第一步' }, mcp())
    core.tasks.reportProgress({ taskId: task.id, percent: 60, note: '第二步' }, mcp())
    const progressLog = core.logs.audit({ action: 'task.progress', limit: 1 }).items[0]!
    const preview = core.logs.previewRollback(progressLog.id)
    expect(preview.canRollback).toBe(true)
    expect(preview.changes.join('')).toContain('执行进度')
    core.logs.rollback(progressLog.id, ui())
    expect(core.tasks.detail(task.id).task).toMatchObject({
      progressPercent: 20,
      progressNote: '第一步'
    })

    const legacyTask = core.tasks.create({ title: '旧快照任务' }, ui())
    const createLog = core.logs
      .audit({ action: 'task.create', limit: 20 })
      .items.find((log) => JSON.stringify(log.after).includes('旧快照任务'))!
    const legacyPayload = structuredClone(createLog.after) as {
      version: number
      tasks: Array<{ task: Record<string, unknown> }>
    }
    for (const snapshot of legacyPayload.tasks) {
      delete snapshot.task.progressPercent
      delete snapshot.task.progressNote
      delete snapshot.task.progressUpdatedAt
    }
    const parsed = TaskSnapshotsPayloadSchema.parse(legacyPayload)
    expect(parsed.tasks[0]!.task).toMatchObject({
      progressPercent: null,
      progressNote: null,
      progressUpdatedAt: null
    })
    core.sqlite
      .prepare('UPDATE audit_logs SET after = ? WHERE id = ?')
      .run(JSON.stringify(legacyPayload), createLog.id)
    expect(core.logs.previewRollback(createLog.id).canRollback).toBe(true)
    core.logs.rollback(createLog.id, ui())
    expect(errorCode(() => core.tasks.detail(legacyTask.id))).toBe('NOT_FOUND')
  })
})
