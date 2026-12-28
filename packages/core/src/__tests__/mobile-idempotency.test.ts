import { afterEach, describe, expect, it } from 'vitest'
import { createCore } from '..'
import { createTestCore, errorCode, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
const ACTOR = {
  deviceId: '90000000-0000-4000-8000-000000000701',
  deviceName: 'Vivo Y37'
}
const OTHER_ACTOR = {
  deviceId: '90000000-0000-4000-8000-000000000702',
  deviceName: 'Pixel Test'
}

function setup(now?: () => Date): TestCore {
  const test = createTestCore(now ? { now } : {})
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function idempotencyRowCount(core: TestCore['core'], key: string): number {
  return (
    core.sqlite
      .prepare('SELECT COUNT(*) AS count FROM mobile_idempotency WHERE idempotency_key = ?')
      .get(key) as { count: number }
  ).count
}

describe('M2-03 移动写操作幂等', () => {
  it('任务创建相同键同内容重放原结果且不重复写入；不同内容冲突；设备隔离', () => {
    const { core } = setup()
    const events: unknown[] = []
    core.onDomainEvent((event) => events.push(event))
    const key = 'idem-task-create-0001'
    const first = core.mobile.createTask(
      ACTOR,
      { title: '幂等任务', parentId: null, tags: ['mobile'] },
      key
    )
    expect(first).toMatchObject({ replayed: false, statusCode: 201 })
    expect(first.result).toMatchObject({ title: '幂等任务', revision: 1 })
    const auditsBefore = core.logs.audit({ limit: 50 }).items.length
    events.length = 0

    // parentId: null 与省略等价：应命中同一个幂等结果，且不产生审计/事件/第二次写入。
    const replay = core.mobile.createTask(ACTOR, { title: '幂等任务', tags: ['mobile'] }, key)
    expect(replay).toMatchObject({ replayed: true, statusCode: 201 })
    expect(replay.result).toEqual(first.result)
    expect(core.tasks.list().items).toHaveLength(1)
    expect(core.logs.audit({ limit: 50 }).items.length).toBe(auditsBefore)
    expect(events).toHaveLength(0)

    expect(
      errorCode(() => core.mobile.createTask(ACTOR, { title: '不同内容' }, key))
    ).toBe('IDEMPOTENCY_CONFLICT')
    expect(core.tasks.list().items).toHaveLength(1)
    expect(core.logs.audit({ limit: 50 }).items.length).toBe(auditsBefore)

    // 原结果持久化后，即使任务已被后续修改，重放仍返回第一次成功结果。
    core.tasks.update({ taskId: first.result.id, title: '后续修改' }, ui())
    const replayAfterUpdate = core.mobile.createTask(
      ACTOR,
      { title: '幂等任务', parentId: null, tags: ['mobile'] },
      key
    )
    expect(replayAfterUpdate.replayed).toBe(true)
    expect(replayAfterUpdate.result).toMatchObject({ title: '幂等任务', revision: 1 })

    const otherDevice = core.mobile.createTask(OTHER_ACTOR, { title: '幂等任务' }, key)
    expect(otherDevice.replayed).toBe(false)
    expect(otherDevice.result.id).not.toBe(first.result.id)
    expect(core.tasks.list().items).toHaveLength(2)
    expect(idempotencyRowCount(core, key)).toBe(2)
  })

  it('进度、问题、证据幂等重放；失败写入不缓存，重试可恢复；路径/请求内容隔离', () => {
    const { core } = setup()
    const rootKey = 'idem-task-root-00001'
    const task = core.mobile.createTask(ACTOR, { title: '幂等写测试' }, rootKey).result

    const progressKey = 'idem-progress-00001'
    const progressInput = { expectedRevision: 1, percent: 10, note: '待开始' }
    expect(
      errorCode(() => core.mobile.reportTaskProgress(ACTOR, task.id, progressInput, progressKey))
    ).toBe('STATE_CONFLICT')
    expect(idempotencyRowCount(core, progressKey)).toBe(0)

    core.mobile.updateTask(ACTOR, task.id, { expectedRevision: 1, status: 'in_progress' })
    const progressAfterStart = { ...progressInput, expectedRevision: 2 }
    const auditsBeforeProgress = core.logs.audit({ limit: 100 }).items.length
    const progress = core.mobile.reportTaskProgress(
      ACTOR,
      task.id,
      progressAfterStart,
      progressKey
    )
    expect(progress).toMatchObject({ replayed: false, statusCode: 200 })
    expect(progress.result).toMatchObject({ revision: 3, progressPercent: 10, progressNote: '待开始' })
    const auditsAfterProgress = core.logs.audit({ limit: 100 }).items.length
    expect(auditsAfterProgress).toBeGreaterThan(auditsBeforeProgress)

    const progressReplay = core.mobile.reportTaskProgress(
      ACTOR,
      task.id,
      progressAfterStart,
      progressKey
    )
    expect(progressReplay).toMatchObject({ replayed: true, statusCode: 200 })
    expect(progressReplay.result).toEqual(progress.result)
    expect(core.tasks.detail(task.id).task).toMatchObject({ revision: 3, progressPercent: 10 })
    expect(core.logs.audit({ limit: 100 }).items.length).toBe(auditsAfterProgress)
    expect(
      errorCode(() =>
        core.mobile.reportTaskProgress(
          ACTOR,
          task.id,
          { ...progressAfterStart, percent: 11 },
          progressKey
        )
      )
    ).toBe('IDEMPOTENCY_CONFLICT')

    const issueKey = 'idem-issue-create-00001'
    const issueInput = { taskId: task.id, expectedTaskRevision: 3, title: '幂等问题', severity: 'normal' as const }
    const issue = core.mobile.createIssue(ACTOR, issueInput, issueKey)
    expect(issue).toMatchObject({ replayed: false, statusCode: 201 })
    expect(issue.result).toMatchObject({ title: '幂等问题', revision: 1 })
    const issueReplay = core.mobile.createIssue(ACTOR, issueInput, issueKey)
    expect(issueReplay).toMatchObject({ replayed: true, statusCode: 201 })
    expect(issueReplay.result).toEqual(issue.result)
    expect(core.issues.list({ taskId: task.id }).items).toHaveLength(1)
    expect(
      errorCode(() => core.mobile.createIssue(ACTOR, { ...issueInput, title: '另一个问题' }, issueKey))
    ).toBe('IDEMPOTENCY_CONFLICT')

    const evidenceKey = 'idem-evidence-0001'
    const evidenceInput = {
      expectedTaskRevision: 3,
      kind: 'note' as const,
      title: '幂等证据',
      content: '只写入一次'
    }
    const evidence = core.mobile.createEvidence(ACTOR, task.id, evidenceInput, evidenceKey)
    expect(evidence).toMatchObject({ replayed: false, statusCode: 201 })
    expect(evidence.result).toMatchObject({ title: '幂等证据', content: '只写入一次' })
    const evidenceReplay = core.mobile.createEvidence(ACTOR, task.id, evidenceInput, evidenceKey)
    expect(evidenceReplay).toMatchObject({ replayed: true, statusCode: 201 })
    expect(evidenceReplay.result).toEqual(evidence.result)
    expect(core.evidence.list({ taskId: task.id })).toHaveLength(1)
    expect(
      errorCode(() =>
        core.mobile.createEvidence(ACTOR, task.id, { ...evidenceInput, content: '不同内容' }, evidenceKey)
      )
    ).toBe('IDEMPOTENCY_CONFLICT')

    // 后续成功版本推进后，旧键+旧内容仍返回当时成功结果，而不是触发修订冲突。
    const secondProgress = core.mobile.reportTaskProgress(
      ACTOR,
      task.id,
      { expectedRevision: 3, percent: 20, note: '第二次' },
      'idem-progress-00002'
    )
    expect(secondProgress).toMatchObject({ replayed: false, statusCode: 200 })
    expect(secondProgress.result.revision).toBe(4)
    const oldReplay = core.mobile.reportTaskProgress(
      ACTOR,
      task.id,
      progressAfterStart,
      progressKey
    )
    expect(oldReplay.replayed).toBe(true)
    expect(oldReplay.result).toMatchObject({ revision: 3, progressPercent: 10 })
    expect(core.tasks.detail(task.id).task).toMatchObject({ revision: 4, progressPercent: 20 })
  })

  it('TTL 24 小时后可重新执行、同键跨路径隔离、跨重启重放且不重复写入', () => {
    let nowMs = Date.parse('2026-12-28T10:00:00.000Z')
    const test = setup(() => new Date(nowMs))
    const key = 'idem-expiry-000001'
    const first = test.core.mobile.createTask(ACTOR, { title: '过期前任务' }, key)
    expect(first.replayed).toBe(false)
    const rows = test.core.sqlite
      .prepare(
        'SELECT status_code, request_hash, response_json, created_at, expires_at FROM mobile_idempotency WHERE idempotency_key = ?'
      )
      .all(key) as Array<{
      status_code: number
      request_hash: string
      response_json: string
      created_at: string
      expires_at: string
    }>
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status_code).toBe(201)
    expect(rows[0]!.request_hash).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.parse(rows[0]!.response_json)).toMatchObject({ id: first.result.id, title: '过期前任务' })
    expect(Date.parse(rows[0]!.expires_at) - Date.parse(rows[0]!.created_at)).toBe(86_400_000)

    expect(errorCode(() => test.core.mobile.createTask(ACTOR, { title: '坏键' }, 'short'))).toBe(
      'VALIDATION_FAILED'
    )
    expect(test.core.tasks.list().items).toHaveLength(1)

    nowMs += 86_400_001
    const afterExpiry = test.core.mobile.createTask(ACTOR, { title: '过期后任务' }, key)
    expect(afterExpiry.replayed).toBe(false)
    expect(afterExpiry.result.id).not.toBe(first.result.id)
    expect(test.core.tasks.list().items).toHaveLength(2)
    expect(idempotencyRowCount(test.core, key)).toBe(1)

    // 相同设备/相同键但不同 HTTP 路径互不冲突，不能借用其它接口的成功结果。
    const issue = test.core.mobile.createIssue(
      ACTOR,
      { taskId: afterExpiry.result.id, expectedTaskRevision: 1, title: '不同路径问题' },
      key
    )
    expect(issue).toMatchObject({ replayed: false, statusCode: 201 })
    expect(idempotencyRowCount(test.core, key)).toBe(2)

    test.core.close()
    const reopened = createCore({ dataDir: test.dir, now: () => new Date(nowMs) })
    try {
      const replay = reopened.mobile.createTask(ACTOR, { title: '过期后任务' }, key)
      expect(replay).toMatchObject({ replayed: true, statusCode: 201 })
      expect(replay.result).toEqual(afterExpiry.result)
      expect(reopened.tasks.list().items).toHaveLength(2)
    } finally {
      reopened.close()
    }
  })
})
