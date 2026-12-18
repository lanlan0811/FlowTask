import { afterEach, describe, expect, it } from 'vitest'
import type { AcceptanceCriterion, AcceptanceMode } from '@flowtask/contracts'
import { createTestCore, errorCode, mcp, rest, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function createTaskWithCriterion(test: TestCore, manual = false) {
  const task = test.core.tasks.create(
    {
      title: '任务',
      acceptanceCriteria: [{ content: '验收标准 A', requireManualReview: manual }]
    },
    ui()
  )
  const detail = test.core.tasks.detail(task.id)
  return { task, criteria: detail.criteria }
}

function passInput(
  taskId: string,
  criteria: AcceptanceCriterion[],
  mode: AcceptanceMode = 'user_manual'
) {
  return {
    taskId,
    passed: true,
    mode,
    criteriaResults: criteria.map((criterion) => ({
      criterionId: criterion.id,
      result: 'passed' as const
    }))
  }
}

describe('任务状态机', () => {
  it('强制状态迁移与无标准任务直接完成', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '无标准任务' }, ui())

    expect(errorCode(() => core.tasks.update({ taskId: task.id, status: 'completed' }, ui()))).toBeNull()
    expect(errorCode(() => core.tasks.update({ taskId: task.id, status: 'cancelled' }, ui()))).toBe('STATE_CONFLICT')
    expect(core.tasks.update({ taskId: task.id, status: 'pending' }, ui()).status).toBe('pending')
    expect(errorCode(() => core.tasks.update({ taskId: task.id, status: 'in_progress' }, ui()))).toBeNull()
    expect(errorCode(() => core.tasks.update({ taskId: task.id, status: 'pending' }, ui()))).toBe('STATE_CONFLICT')
  })

  it('存在未通过验收标准时禁止直接完成', () => {
    const { core } = setup()
    const { task } = createTaskWithCriterion(testOf(core))
    expect(errorCode(() => core.tasks.update({ taskId: task.id, status: 'completed' }, ui()))).toBe('STATE_CONFLICT')
  })

  it('修改已通过标准内容或人工标记时重置为 pending 并重开任务', () => {
    const { core } = setup()
    const { task, criteria } = createTaskWithCriterion(testOf(core))
    core.acceptance.submit(passInput(task.id, criteria), ui())
    expect(core.tasks.detail(task.id).task.status).toBe('completed')

    const updated = core.acceptance.updateCriterion(
      { taskId: task.id, criterionId: criteria[0]!.id, content: '验收标准 B' },
      ui()
    )
    expect(updated[0]!.status).toBe('pending')
    expect(core.tasks.detail(task.id).task.status).toBe('in_progress')

    // 再次通过后修改人工标记
    core.acceptance.submit(passInput(task.id, core.tasks.detail(task.id).criteria), ui())
    expect(core.tasks.detail(task.id).task.status).toBe('completed')
    const changed = core.acceptance.updateCriterion(
      {
        taskId: task.id,
        criterionId: criteria[0]!.id,
        requireManualReview: true
      },
      ui()
    )
    expect(changed[0]!.status).toBe('pending')
    expect(changed[0]!.requireManualReview).toBe(true)
    expect(core.tasks.detail(task.id).task.status).toBe('in_progress')
  })

  it('给已完成任务新增验收标准会重开任务', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '任务' }, ui())
    core.tasks.update({ taskId: task.id, status: 'completed' }, ui())
    core.acceptance.addCriterion({ taskId: task.id, content: '新增标准' }, ui())
    expect(core.tasks.detail(task.id).task.status).toBe('in_progress')
  })
})

describe('任务级验收', () => {
  it('要求覆盖每条验收标准并拒绝未知/重复标准', () => {
    const { core } = setup()
    const { task, criteria } = createTaskWithCriterion(testOf(core))
    expect(
      errorCode(() =>
        core.acceptance.submit(
          { taskId: task.id, passed: true, mode: 'ai_self', criteriaResults: [] },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        core.acceptance.submit(
          {
            taskId: task.id,
            passed: true,
            mode: 'ai_self',
            criteriaResults: [
              { criterionId: criteria[0]!.id, result: 'passed' },
              { criterionId: criteria[0]!.id, result: 'passed' }
            ]
          },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
  })

  it('外部来源与 AI 自验不能把需要人工复核的标准标记为通过', () => {
    const { core } = setup()
    const { task, criteria } = createTaskWithCriterion(testOf(core), true)
    const base = passInput(task.id, criteria)

    expect(errorCode(() => core.acceptance.submit(base, mcp()))).toBe('MANUAL_REVIEW_FORBIDDEN')
    expect(errorCode(() => core.acceptance.submit({ ...base, mode: 'user_manual' }, mcp()))).toBe(
      'MANUAL_REVIEW_FORBIDDEN'
    )
    expect(errorCode(() => core.acceptance.submit({ ...base, mode: 'ai_self' }, ui()))).toBe(
      'MANUAL_REVIEW_FORBIDDEN'
    )
    expect(errorCode(() => core.acceptance.submit({ ...base, mode: 'user_spot' }, rest()))).toBe(
      'MANUAL_REVIEW_FORBIDDEN'
    )
    const submitted = core.acceptance.submit(base, ui())
    expect(submitted.task.status).toBe('completed')
    expect(submitted.submission.passed).toBe(true)
  })

  it('未解决问题会阻止任务通过验收，解决后仍需重新提交任务级验收', () => {
    const { core } = setup()
    const { task, criteria } = createTaskWithCriterion(testOf(core))
    const issue = core.issues.create(
      { taskId: task.id, title: '手动发现的问题', severity: 'normal', acceptanceMode: 'ai_self' },
      ui()
    )
    expect(errorCode(() => core.acceptance.submit(passInput(task.id, criteria), ui()))).toBe(
      'STATE_CONFLICT'
    )
    core.issues.verify(
      { issueId: issue.id, passed: true, mode: 'ai_self', results: [] },
      ui()
    )
    const result = core.acceptance.submit(passInput(task.id, criteria), ui())
    expect(result.task.status).toBe('completed')
  })

  it('验收失败为未覆盖的失败标准自动创建问题，并在同一事务中返回', () => {
    const { core } = setup()
    const { task, criteria } = createTaskWithCriterion(testOf(core))
    const submission = core.acceptance.submit(
      {
        taskId: task.id,
        passed: false,
        mode: 'ai_self',
        notes: '复现失败',
        criteriaResults: [
          { criterionId: criteria[0]!.id, result: 'rejected', evidence: '截图见 artifacts' }
        ]
      },
      mcp()
    )
    expect(submission.task.status).toBe('in_progress')
    expect(submission.issues).toHaveLength(1)
    const issue = submission.issues[0]!
    expect(issue.title).toBe('验收标准 A')
    expect(issue.severity).toBe('normal')
    expect(issue.acceptanceMode).toBe('ai_self')
    expect(issue.description).toContain('复现失败')
    expect(issue.description).toContain('截图见 artifacts')
    expect(issue.criteria).toHaveLength(1)
    expect(issue.criteria[0]!.content).toBe('原验收标准已满足：验收标准 A')
    expect(core.tasks.detail(task.id).criteria[0]!.status).toBe('rejected')
    expect(core.tasks.detail(task.id).acceptanceSubmissions).toHaveLength(1)
  })

  it('问题草稿覆盖失败标准时不再自动建重复问题', () => {
    const { core } = setup()
    const task = core.tasks.create(
      {
        title: '任务',
        acceptanceCriteria: [{ content: '标准一' }, { content: '标准二' }]
      },
      ui()
    )
    const criteria = core.tasks.detail(task.id).criteria
    const result = core.acceptance.submit(
      {
        taskId: task.id,
        passed: false,
        mode: 'ai_self',
        criteriaResults: [
          { criterionId: criteria[0]!.id, result: 'rejected' },
          { criterionId: criteria[1]!.id, result: 'rejected' }
        ],
        issues: [
          {
            title: '自定义问题',
            severity: 'serious',
            criterionId: criteria[0]!.id,
            criteria: ['修复后回归']
          }
        ]
      },
      mcp()
    )
    expect(result.issues).toHaveLength(2)
    expect(result.issues[0]!.title).toBe('自定义问题')
    expect(result.issues[0]!.acceptanceMode).toBe('user_manual')
    expect(result.issues[0]!.criteria[0]!.content).toBe('修复后回归')
    expect(result.issues[1]!.title).toBe('标准二')
    expect(result.issues[1]!.criteria).toHaveLength(1)
  })

  it('失败验收既无失败标准也无草稿时按备注创建一个问题', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '任务' }, ui())
    const result = core.acceptance.submit(
      {
        taskId: task.id,
        passed: false,
        mode: 'ai_self',
        notes: '人工检查未通过',
        criteriaResults: []
      },
      mcp()
    )
    expect(result.issues).toHaveLength(1)
    expect(result.issues[0]!.title).toBe('人工检查未通过')
  })

  it('已取消任务不能提交验收；已完成任务失败验收会重开', () => {
    const { core } = setup()
    const { task, criteria } = createTaskWithCriterion(testOf(core))
    core.acceptance.submit(passInput(task.id, criteria), ui())
    const reopened = core.acceptance.submit(
      {
        taskId: task.id,
        passed: false,
        mode: 'user_manual',
        criteriaResults: [{ criterionId: criteria[0]!.id, result: 'rejected' }]
      },
      ui()
    )
    expect(reopened.task.status).toBe('in_progress')
    expect(reopened.issues).toHaveLength(1)

    const cancelled = core.tasks.create({ title: '取消' }, ui())
    core.tasks.update({ taskId: cancelled.id, status: 'cancelled' }, ui())
    expect(
      errorCode(() =>
        core.acceptance.submit(
          { taskId: cancelled.id, passed: true, mode: 'ai_self', criteriaResults: [] },
          ui()
        )
      )
    ).toBe('STATE_CONFLICT')
  })
})

describe('问题级验收', () => {
  it('user_manual / user_spot 强制人工确认，fatal/serious 禁止 AI 自验', () => {
    const { core } = setup()
    const { task, criteria } = createTaskWithCriterion(testOf(core))
    const failed = core.acceptance.submit(
      {
        taskId: task.id,
        passed: false,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: criteria[0]!.id, result: 'rejected' }]
      },
      mcp()
    )
    const issue = failed.issues[0]!
    const criterionId = issue.criteria[0]!.id

    expect(
      errorCode(() =>
        core.issues.verify(
          {
            issueId: issue.id,
            passed: false,
            mode: 'user_manual',
            results: [{ criterionId, result: 'pending' }]
          },
          ui()
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')
    expect(
      errorCode(() =>
        core.issues.verify(
          {
            issueId: issue.id,
            passed: false,
            mode: 'user_spot',
            results: [{ criterionId, result: 'pending' }]
          },
          ui()
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')
    expect(
      errorCode(() =>
        core.issues.verify(
          {
            issueId: issue.id,
            passed: true,
            mode: 'user_manual',
            results: [{ criterionId, result: 'passed' }]
          },
          mcp()
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')

    const failedVerify = core.issues.verify(
      {
        issueId: issue.id,
        passed: false,
        mode: 'user_manual',
        results: [{ criterionId, result: 'failed' }]
      },
      ui()
    )
    expect(failedVerify.status).toBe('in_progress')
    const passVerify = core.issues.verify(
      {
        issueId: issue.id,
        passed: true,
        mode: 'user_spot',
        results: [{ criterionId, result: 'passed' }]
      },
      ui()
    )
    expect(passVerify.status).toBe('resolved')
    expect(passVerify.resolvedAt).not.toBeNull()

    const fatal = core.issues.create(
      { taskId: task.id, title: '致命问题', severity: 'fatal' },
      ui()
    )
    expect(fatal.acceptanceMode).toBe('user_manual')
    expect(
      errorCode(() =>
        core.issues.verify(
          { issueId: fatal.id, passed: true, mode: 'ai_self', results: [] },
          ui()
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')
    expect(
      errorCode(() =>
        core.issues.create(
          { taskId: task.id, title: '配置错误', severity: 'serious', acceptanceMode: 'ai_self' },
          ui()
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')
  })

  it('问题验收失败后追加验证记录，解决后不能重复验收', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '任务' }, ui())
    const issue = core.issues.create(
      { taskId: task.id, title: '问题', criteria: ['条件一', '条件二'] },
      ui()
    )
    const results = issue.criteria.map((criterion) => ({
      criterionId: criterion.id,
      result: 'failed' as const
    }))
    const verified = core.issues.verify(
      { issueId: issue.id, passed: false, mode: 'ai_self', results },
      mcp()
    )
    expect(verified.status).toBe('in_progress')
    expect(verified.verifications).toHaveLength(1)
    expect(verified.verifications[0]!.source).toBe('mcp')
    expect(verified.criteria.every((criterion) => criterion.status === 'failed')).toBe(true)

    const resolved = core.issues.verify(
      {
        issueId: issue.id,
        passed: true,
        mode: 'ai_self',
        results: issue.criteria.map((criterion) => ({
          criterionId: criterion.id,
          result: 'passed' as const
        }))
      },
      mcp()
    )
    expect(resolved.status).toBe('resolved')
    expect(
      errorCode(() =>
        core.issues.verify(
          {
            issueId: issue.id,
            passed: true,
            mode: 'ai_self',
            results: issue.criteria.map((criterion) => ({
              criterionId: criterion.id,
              result: 'passed' as const
            }))
          },
          mcp()
        )
      )
    ).toBe('STATE_CONFLICT')
  })
})

function testOf(core: TestCore['core']): TestCore {
  // 仅用于复用 createTaskWithCriterion 的参数形态，避免测试里重复传递整组对象
  return { core, dir: '', cleanup: () => undefined }
}
