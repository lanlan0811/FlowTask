import { afterEach, describe, expect, it } from 'vitest'
import { createCore } from '..'
import { createTestCore, errorCode, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
const ACTOR = {
  deviceId: '90000000-0000-4000-8000-000000000601',
  deviceName: 'Vivo Y37'
}

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function currentRevisionError(fn: () => unknown): { code?: string; details?: unknown } | null {
  try {
    fn()
    return null
  } catch (error) {
    return error as { code?: string; details?: unknown }
  }
}

describe('M2-02 任务与问题真实修订号', () => {
  it('任务与问题修订号真实持久化，并随桌面/各来源字段写入递增', () => {
    const { core } = setup()

    const task = core.tasks.create({ title: '修订基线' }, ui())
    expect(task.revision).toBe(1)
    expect(core.tasks.detail(task.id).task.revision).toBe(1)

    const updated = core.tasks.update({ taskId: task.id, title: '修订任务', status: 'in_progress' }, ui())
    expect(updated.revision).toBe(2)
    const progressed = core.tasks.reportProgress({ taskId: task.id, percent: 25, note: '进度写入' }, ui())
    expect(progressed.revision).toBe(3)

    const dependency = core.tasks.create({ title: '依赖任务' }, ui())
    const withDependency = core.tasks.setDependencies(
      { taskId: task.id, dependsOnTaskIds: [dependency.id] },
      ui()
    )
    expect(withDependency.task.revision).toBe(4)

    const sibling = core.tasks.create({ title: '同级任务' }, ui())
    const siblingBefore = core.tasks.detail(sibling.id).task.revision
    const moved = core.tasks.move({ taskId: sibling.id, parentId: null, position: 0 }, ui())
    expect(moved.revision).toBe(siblingBefore + 1)
    expect(core.tasks.detail(dependency.id).task.revision).toBeGreaterThan(1)

    const shiftedBefore = core.tasks.detail(sibling.id).task.revision
    const inserted = core.tasks.create({ title: '插队任务', position: 0 }, ui())
    expect(inserted.revision).toBe(1)
    expect(core.tasks.detail(sibling.id).task.revision).toBe(shiftedBefore + 1)

    const reviewTask = core.tasks.create(
      { title: '验收任务', acceptanceCriteria: [{ content: '标准通过' }] },
      ui()
    )
    const criterion = core.tasks.detail(reviewTask.id).criteria[0]!
    const accepted = core.acceptance.submit(
      {
        taskId: reviewTask.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
      },
      ui()
    )
    expect(accepted.task.revision).toBe(2)

    const failedTask = core.tasks.create(
      { title: '失败验收任务', acceptanceCriteria: [{ content: '失败标准' }] },
      ui()
    )
    const failedCriterion = core.tasks.detail(failedTask.id).criteria[0]!
    const failed = core.acceptance.submit(
      {
        taskId: failedTask.id,
        passed: false,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: failedCriterion.id, result: 'rejected' }]
      },
      ui()
    )
    expect(core.tasks.detail(failedTask.id).task.revision).toBe(2)
    expect(failed.issues[0]?.revision).toBe(1)

    const issue = core.issues.create({ taskId: task.id, title: '问题基线' }, ui())
    expect(issue.revision).toBe(1)
    const issueUpdated = core.issues.update({ issueId: issue.id, title: '问题已更新' }, ui())
    expect(issueUpdated.revision).toBe(2)
    const issueVerified = core.issues.verify(
      { issueId: issue.id, passed: true, mode: 'ai_self', results: [] },
      ui()
    )
    expect(issueVerified.revision).toBe(3)
    expect(issueVerified.status).toBe('resolved')
  })

  it('任务创建子任务、移动等批量写入不会遗漏同级任务修订号', () => {
    const { core } = setup()
    const first = core.tasks.create({ title: '任务一' }, ui())
    const second = core.tasks.create({ title: '任务二' }, ui())
    const parent = core.tasks.create({ title: '父任务' }, ui())

    const beforeSecond = core.tasks.detail(second.id).task.revision
    const child = core.tasks.create({ title: '末尾子任务', parentId: parent.id }, ui())
    expect(child.revision).toBe(1)
    expect(core.tasks.detail(parent.id).task.revision).toBe(1)
    expect(core.tasks.detail(second.id).task.revision).toBe(beforeSecond)

    const beforeFirst = core.tasks.detail(first.id).task.revision
    const beforeSecondAgain = core.tasks.detail(second.id).task.revision
    const middle = core.tasks.create({ title: '中间子任务', parentId: parent.id, position: 0 }, ui())
    expect(middle.position).toBe(0)
    expect(core.tasks.detail(child.id).task.revision).toBe(2)
    expect(core.tasks.detail(first.id).task.revision).toBe(beforeFirst)
    expect(core.tasks.detail(second.id).task.revision).toBe(beforeSecondAgain)
  })

  it('移动写入使用受保护来源/设备上下文，事务内 CAS 冲突零写入且保留当前修订号', () => {
    const { core } = setup()
    const events: unknown[] = []
    core.onDomainEvent((event) => events.push(event))

    const root = core.mobile.createTask(ACTOR, { title: '移动任务' }, 'rev-task-root-0001').result
    expect(root).toMatchObject({ title: '移动任务', revision: 1, status: 'pending' })
    const createAudit = core.logs
      .audit({ source: 'mobile', action: 'task.create', limit: 20 })
      .items.find((item) => item.entityId === root.id)
    expect(createAudit).toMatchObject({
      source: 'mobile',
      actor: ACTOR.deviceName,
      deviceId: ACTOR.deviceId
    })

    const conflict = currentRevisionError(() =>
      core.mobile.createTask(ACTOR, {
        title: '不应创建的子任务',
        parentId: root.id,
        expectedParentRevision: 99
      }, 'rev-task-child-conflict-1')
    )
    expect(conflict).toMatchObject({ code: 'REVISION_CONFLICT', details: { currentRevision: 1 } })
    expect(core.tasks.detail(root.id).children).toHaveLength(0)

    const child = core.mobile.createTask(ACTOR, {
      title: '移动子任务',
      parentId: root.id,
      expectedParentRevision: 1
    }, 'rev-task-child-0001').result
    expect(child).toMatchObject({ parentId: root.id, revision: 1 })

    const updated = core.mobile.updateTask(ACTOR, root.id, {
      expectedRevision: 1,
      title: '移动任务已更新',
      status: 'in_progress'
    })
    expect(updated.revision).toBe(2)

    const auditsBefore = core.logs.audit().items.length
    events.length = 0
    const updateConflict = currentRevisionError(() =>
      core.mobile.updateTask(ACTOR, root.id, { expectedRevision: 1, title: '不应覆盖' })
    )
    expect(updateConflict).toMatchObject({ code: 'REVISION_CONFLICT', details: { currentRevision: 2 } })
    expect(core.tasks.detail(root.id).task).toMatchObject({
      title: '移动任务已更新',
      status: 'in_progress',
      revision: 2
    })
    expect(core.logs.audit().items.length).toBe(auditsBefore)
    expect(events.some((event) => (event as { entityId?: string }).entityId === root.id)).toBe(false)

    const progressed = core.mobile.reportTaskProgress(ACTOR, root.id, {
      expectedRevision: 2,
      percent: 30,
      note: '移动端进度'
    }, 'rev-progress-0001').result
    expect(progressed).toMatchObject({ revision: 3, progressPercent: 30, progressNote: '移动端进度' })
    const progressConflict = currentRevisionError(() =>
      core.mobile.reportTaskProgress(ACTOR, root.id, {
        expectedRevision: 2,
        percent: 60,
        note: '过期进度'
      }, 'rev-progress-conflict-1')
    )
    expect(progressConflict).toMatchObject({ code: 'REVISION_CONFLICT', details: { currentRevision: 3 } })
    expect(core.tasks.detail(root.id).task).toMatchObject({ progressPercent: 30, revision: 3 })

    const issueConflict = currentRevisionError(() =>
      core.mobile.createIssue(ACTOR, {
        taskId: root.id,
        expectedTaskRevision: 2,
        title: '过期问题'
      }, 'rev-issue-conflict-1')
    )
    expect(issueConflict).toMatchObject({ code: 'REVISION_CONFLICT', details: { currentRevision: 3 } })
    expect(core.issues.list({ taskId: root.id }).items).toHaveLength(0)
    const issue = core.mobile.createIssue(ACTOR, {
      taskId: root.id,
      expectedTaskRevision: 3,
      title: '移动问题',
      severity: 'serious'
    }, 'rev-issue-create-0001').result
    expect(issue).toMatchObject({
      title: '移动问题',
      revision: 1,
      acceptanceMode: 'user_manual'
    })
    expect(core.tasks.detail(root.id).task.revision).toBe(3)

    const evidenceConflict = currentRevisionError(() =>
      core.mobile.createEvidence(ACTOR, root.id, {
        expectedTaskRevision: 2,
        kind: 'note',
        title: '过期证据',
        content: '不应写入'
      }, 'rev-evidence-conflict-1')
    )
    expect(evidenceConflict).toMatchObject({ code: 'REVISION_CONFLICT', details: { currentRevision: 3 } })
    expect(core.evidence.list({ taskId: root.id })).toHaveLength(0)
    const evidence = core.mobile.createEvidence(ACTOR, root.id, {
      expectedTaskRevision: 3,
      kind: 'note',
      title: '移动证据',
      content: '只通过 Core 服务写入'
    }, 'rev-evidence-0001').result
    expect(evidence).toMatchObject({
      title: '移动证据',
      content: '只通过 Core 服务写入',
      source: 'mobile'
    })
    expect(core.tasks.detail(root.id).task.revision).toBe(3)

    // 最新修订号的非法状态迁移仍是 STATE_CONFLICT；过期修订号则优先返回 REVISION_CONFLICT。
    expect(
      errorCode(() =>
        core.mobile.updateTask(ACTOR, root.id, { expectedRevision: 3, status: 'completed' })
      )
    ).toBe('STATE_CONFLICT')
    expect(
      errorCode(() =>
        core.mobile.updateTask(ACTOR, root.id, { expectedRevision: 2, status: 'completed' })
      )
    ).toBe('REVISION_CONFLICT')

    // 客户端不能通过请求体或 actor 伪造来源/操作者/设备上下文。
    expect(
      errorCode(() =>
        core.mobile.createTask(ACTOR, { title: '伪造来源', source: 'ui' } as never, 'rev-task-forge-0001')
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        core.mobile.updateTask(
          { ...ACTOR, source: 'ui' } as never,
          root.id,
          { expectedRevision: 3, title: '伪造 actor' }
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        core.mobile.createEvidence(ACTOR, root.id, {
          expectedTaskRevision: 3,
          kind: 'note',
          title: '伪造字段',
          content: 'x',
          deviceId: ACTOR.deviceId
        } as never, 'rev-evidence-forge-0001')
      )
    ).toBe('VALIDATION_FAILED')

    const mobileAudits = core.logs.audit({ source: 'mobile', limit: 50 }).items
    expect(
      mobileAudits.filter((item) => item.entityId === root.id || item.entityId === child.id).length
    ).toBeGreaterThanOrEqual(4)
    expect(mobileAudits.every((item) => item.deviceId === ACTOR.deviceId)).toBe(true)
  })

  it('回滚递增修订号而不是恢复旧值，旧快照缺少 revision 仍可预览与回滚', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: 'A' }, ui())
    core.tasks.update({ taskId: task.id, title: 'B' }, ui())
    const log = core.logs
      .audit({ action: 'task.update', limit: 20 })
      .items.find((item) => item.entityId === task.id)!
    expect(core.logs.previewRollback(log.id).canRollback).toBe(true)
    const result = core.logs.rollback(log.id, ui())
    expect(result.restoredTaskIds).toContain(task.id)
    expect(core.tasks.detail(task.id).task).toMatchObject({ title: 'A', revision: 3 })
    const previewAgain = core.logs.previewRollback(log.id)
    expect(previewAgain.warnings.some((warning) => warning.includes('覆盖当前修改'))).toBe(false)

    const legacyTask = core.tasks.create({ title: '旧标题' }, ui())
    core.tasks.update({ taskId: legacyTask.id, title: '新标题' }, ui())
    const legacyLog = core.logs
      .audit({ action: 'task.update', limit: 20 })
      .items.find((item) => item.entityId === legacyTask.id)!
    const raw = core.sqlite
      .prepare('SELECT before, after FROM audit_logs WHERE id = ?')
      .get(legacyLog.id) as { before: string; after: string }
    for (const column of ['before', 'after'] as const) {
      const payload = JSON.parse(raw[column]) as {
        version: number
        tasks: Array<{ task: Record<string, unknown>; issues: Array<Record<string, unknown>> }>
      }
      for (const snapshot of payload.tasks) {
        delete snapshot.task.revision
        for (const issue of snapshot.issues) delete issue.revision
      }
      raw[column] = JSON.stringify(payload)
    }
    core.sqlite
      .prepare('UPDATE audit_logs SET before = ?, after = ? WHERE id = ?')
      .run(raw.before, raw.after, legacyLog.id)
    expect(core.logs.previewRollback(legacyLog.id).canRollback).toBe(true)
    core.logs.rollback(legacyLog.id, ui())
    expect(core.tasks.detail(legacyTask.id).task).toMatchObject({ title: '旧标题', revision: 3 })
  })

  it('修订号跨重启持久化，重复打开不重复执行迁移或创建备份', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const task = test.core.tasks.create({ title: '持久化任务' }, ui())
    test.core.tasks.update({ taskId: task.id, title: '持久化任务二' }, ui())
    const issue = test.core.issues.create({ taskId: task.id, title: '持久化问题' }, ui())
    test.core.issues.update({ issueId: issue.id, title: '持久化问题二' }, ui())
    expect(test.core.tasks.detail(task.id).task.revision).toBe(2)
    expect(test.core.issues.get(issue.id).revision).toBe(2)
    test.core.close()

    const reopened = createCore({ dataDir: test.dir })
    try {
      expect(reopened.migrationBackupPath).toBeNull()
      expect(reopened.tasks.detail(task.id).task.revision).toBe(2)
      expect(reopened.issues.get(issue.id).revision).toBe(2)
      const migrations = reopened.sqlite
        .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
        .all() as Array<{ id: string }>
      expect(migrations.at(-1)?.id).toBe('0016_mobile_idempotency')
      const constraints = reopened.sqlite
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name IN ('tasks', 'issues') ORDER BY name")
        .all() as Array<{ sql: string }>
      expect(constraints.every((row) => row.sql.includes('`revision` integer DEFAULT 1 NOT NULL'))).toBe(true)
    } finally {
      reopened.close()
    }
  })
})
