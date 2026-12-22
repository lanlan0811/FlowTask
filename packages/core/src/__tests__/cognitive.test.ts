import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COGNITIVE_SCHEMA_VERSION,
  CognitiveInnerLoopSchema,
  CognitivePolicyInputSchema,
  CognitiveSessionSchema,
  type DomainEvent
} from '@flowtask/contracts'
import { createCore, resolveCognitivePolicy } from '..'
import { retryDelayMs } from '../services/cognitive/policy'
import {
  createTestCore,
  errorCode,
  fcvm,
  mcp,
  ui,
  useNonEnforcedGateForTest,
  type TestCore
} from './helpers'

interface TestClock {
  now: () => Date
  advance: (ms: number) => void
}

interface CognitiveTest extends TestCore {
  clock: TestClock
}

const cleanups: Array<() => void> = []

function setup(start = '2026-01-01T00:00:00.000Z'): CognitiveTest {
  let current = Date.parse(start)
  const test = createTestCore({ now: () => new Date(current) })
  cleanups.push(test.cleanup)
  return {
    ...test,
    clock: {
      now: () => new Date(current),
      advance: (ms: number) => {
        current += ms
      }
    }
  }
}

const POLICY = {
  maxRetriesPerTask: 2,
  retryBaseDelayMs: 1000,
  stallThresholdMs: 60_000,
  maxCyclesPerSession: 100
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function createTree(test: TestCore) {
  const root = test.core.tasks.create(
    { title: '根目标', description: '根目标说明' },
    ui()
  )
  const child = test.core.tasks.create(
    {
      title: '子任务',
      parentId: root.id,
      acceptanceCriteria: [{ content: '功能可用' }]
    },
    ui()
  )
  const detail = test.core.tasks.detail(child.id)
  return { root, child, criterion: detail.criteria[0]! }
}

function createSession(test: TestCore, rootTaskId: string, policy = POLICY) {
  return test.core.cognitive.createSession({ rootTaskId, policy }, fcvm())
}

function captureEvents(core: TestCore['core']) {
  const events: DomainEvent[] = []
  core.onDomainEvent((event) => events.push(event))
  return {
    takeRelevant: (): DomainEvent[] => {
      const relevant = events.filter((event) =>
        ['tasks.changed', 'issues.changed', 'evidence.changed', 'git.changed'].includes(event.type)
      )
      events.length = 0
      return relevant
    }
  }
}

describe('FCVM 认知状态基础', () => {
  it('迁移创建认知/自动编排表，删除根后会话归档为 superseded 且历史可读', () => {
    const test = setup()
    const tables = test.core.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'cognitive_%' ORDER BY name")
      .all() as Array<{ name: string }>
    expect(tables.map((row) => row.name)).toEqual([
      'cognitive_automation_jobs',
      'cognitive_checkpoints',
      'cognitive_cycles',
      'cognitive_decisions',
      'cognitive_root_controls',
      'cognitive_sessions',
      'cognitive_signals',
      'cognitive_states',
      'cognitive_trigger_outbox'
    ])

    const { root } = createTree(test)
    expect(errorCode(() => test.core.cognitive.createSession({ rootTaskId: root.id }, ui()))).toBe(
      'FORBIDDEN'
    )
    const detail = createSession(test, root.id)
    expect(detail.session.status).toBe('created')
    expect(detail.state).toBeNull()
    expect(detail.session.objective.title).toBe('根目标')
    expect(detail.session.policy.schemaVersion).toBe(1)

    test.core.cognitive.start(detail.session.id, 'start-1', fcvm())
    test.core.tasks.deleteTask({ taskId: root.id, cascade: true }, ui())

    const afterDelete = test.core.cognitive.getSession(detail.session.id)
    expect(afterDelete.session.id).toBe(detail.session.id)
    expect(afterDelete.session.status).toBe('superseded')
    expect(afterDelete.cycleCount).toBe(1)
    expect(afterDelete.state).not.toBeNull()
    expect(test.core.cognitive.listCycles({ sessionId: detail.session.id }).items).toHaveLength(1)

    expect(errorCode(() => test.core.cognitive.step(detail.session.id, 'after-delete', fcvm()))).toBe(
      'STATE_CONFLICT'
    )
    expect(
      test.core.logs
        .audit({ action: 'cognitive.session.superseded', limit: 10 })
        .items.some((item) => item.entityId === detail.session.id)
    ).toBe(true)
  })

  it('任务回滚不会删除认知会话与状态', () => {
    const test = setup()
    const root = test.core.tasks.create({ title: '根' }, ui())
    const session = createSession(test, root.id)
    test.core.cognitive.start(session.session.id, 'start-1', fcvm())
    const child = test.core.tasks.create({ title: '后续创建', parentId: root.id }, ui())
    const log = test.core.logs
      .audit({ limit: 100 })
      .items.find((item) => item.action === 'task.create' && item.entityId === child.id)
    expect(log).toBeTruthy()
    test.core.logs.rollback(log!.id, ui())
    expect(test.core.tasks.detail(root.id).children).toHaveLength(0)
    const detail = test.core.cognitive.getSession(session.session.id)
    expect(detail.session.id).toBe(session.session.id)
    expect(detail.state).not.toBeNull()
  })

  it('认知会话默认来源 manual，来源元数据随 DTO 返回并可按来源筛选', () => {
    const test = setup()
    const { root } = createTree(test)
    const detail = createSession(test, root.id)
    expect(detail.session).toMatchObject({
      origin: 'manual',
      triggerTool: null,
      triggerClient: null,
      triggeredAt: null
    })
    expect(CognitiveSessionSchema.parse(detail.session)).toEqual(detail.session)
    expect(
      test.core.cognitive.listSessions({ origin: 'manual' }).items.map((item) => item.id)
    ).toContain(detail.session.id)
    expect(test.core.cognitive.listSessions({ origin: 'mcp-auto' }).items).toHaveLength(0)
  })
})

describe('FCVM 外环周期与内环状态', () => {
  it('完成 就绪→执行→验收失败重试→预算耗尽升级→人工恢复 的闭环', () => {
    const test = setup()
    const { root, child, criterion } = createTree(test)
    const { session } = createSession(test, root.id)
    const core = test.core

    core.cognitive.start(session.id, 'start-1', fcvm())
    let detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('running')
    expect(detail.cycleCount).toBe(1)
    expect(detail.state?.state.execution.innerLoop.state).toBe('ready')
    expect(detail.state?.state.execution.currentTaskId).toBe(child.id)
    expect(detail.state?.state.progress).toMatchObject({ total: 2, pending: 2, completed: 0 })
    const firstCycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(firstCycle.decision).toBe('continue')
    expect(firstCycle.action?.reasonCode).toBe('task_ready')
    expect(firstCycle.verify.ok).toBe(true)
    expect(firstCycle.perception.schemaVersion).toBe(1)
    expect(firstCycle.evaluation.schemaVersion).toBe(1)

    core.tasks.update({ taskId: child.id, status: 'in_progress' }, mcp())
    core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:in-progress', eventType: 'tasks.changed' },
      test.clock.now()
    )
    detail = core.cognitive.getSession(session.id)
    expect(detail.cycleCount).toBe(2)
    expect(detail.state?.state.execution.innerLoop.state).toBe('executing')
    expect(core.cognitive.listCycles({ sessionId: session.id }).items[0]!.decision).toBe('continue')

    core.acceptance.submit(
      {
        taskId: child.id,
        passed: false,
        mode: 'ai_self',
        notes: '未通过',
        criteriaResults: [{ criterionId: criterion.id, result: 'rejected', evidence: '失败证据' }]
      },
      mcp()
    )
    const failedAt = test.clock.now()
    core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:acceptance-failed', eventType: 'tasks.changed' },
      failedAt
    )
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('waiting')
    expect(detail.state?.state.control.lastDecision).toBe('retry')
    expect(detail.state?.state.control.waitReason).toBe('retry_backoff')
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.nextRetryAt).toBe(
      new Date(failedAt.getTime() + POLICY.retryBaseDelayMs).toISOString()
    )
    expect(detail.state?.state.execution.innerLoop.state).toBe('feedback')
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(2)
    const retryCycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(retryCycle.decision).toBe('retry')
    expect(retryCycle.action?.reasonCode).toBe('acceptance_failed')

    const cycleCount = detail.cycleCount
    const sessionRevision = detail.session.revision
    const duplicate = core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:acceptance-failed', eventType: 'tasks.changed' },
      failedAt
    )
    expect(duplicate?.cycle.id).toBe(retryCycle.id)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(cycleCount)
    expect(core.cognitive.getSession(session.id).session.revision).toBe(sessionRevision)

    test.clock.advance(POLICY.retryBaseDelayMs - 1)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(0)
    test.clock.advance(1)
    const afterBackoff = test.clock.now()
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    // 退避到期但没有任何新事实：不再消耗第二次预算，而是等待外部活动。
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(2)
    expect(detail.state?.state.execution.nextRetryAt).toBeNull()
    expect(detail.state?.state.control.lastDecision).toBe('wait')
    expect(detail.state?.state.control.waitReason).toBe('retry_awaiting_activity')
    expect(detail.state?.state.control.wakeKind).toBe('event')
    expect(detail.state?.state.control.wakeEvents).toContain('tasks.changed')
    expect(detail.state?.state.control.wakeAt).toBe(
      new Date(afterBackoff.getTime() + POLICY.stallThresholdMs).toISOString()
    )
    expect(detail.state?.state.control.stallResetAt).toBe(afterBackoff.toISOString())

    // 新的失败事实到来，才允许消耗第二次重试预算。
    core.acceptance.submit(
      {
        taskId: child.id,
        passed: false,
        mode: 'ai_self',
        notes: '再次未通过',
        criteriaResults: [{ criterionId: criterion.id, result: 'rejected', evidence: '失败证据2' }]
      },
      mcp()
    )
    const retriedAgain = core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:acceptance-failed-2', eventType: 'tasks.changed' },
      test.clock.now()
    )
    expect(retriedAgain?.decision.decision).toBe('retry')
    detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.execution.retriesUsed).toBe(2)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(3)
    expect(detail.state?.state.execution.nextRetryAt).toBe(
      new Date(test.clock.now().getTime() + POLICY.retryBaseDelayMs * 2).toISOString()
    )

    test.clock.advance(POLICY.retryBaseDelayMs * 2)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('escalated')
    expect(detail.state?.state.control.lastDecision).toBe('escalate')
    expect(detail.state?.state.control.requiresHuman).toBe(true)
    const escalateCycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(escalateCycle.action?.reasonCode).toBe('retry_budget_exhausted')
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(0)

    const resumed = core.cognitive.resume(session.id, 'resume-1', fcvm())
    expect(resumed.session.status).toBe('waiting')
    expect(resumed.state?.state.execution.retriesUsed).toBe(1)
    expect(resumed.state?.state.control.lastDecision).toBe('retry')

    const beforeHalt = resumed.cycleCount
    const halted = core.cognitive.halt(session.id, 'halt-1', fcvm())
    expect(halted.session.status).toBe('halted')
    expect(halted.cycleCount).toBe(beforeHalt)
    expect(core.tasks.detail(child.id).task.status).toBe('in_progress')
    expect(halted.session.objective.title).toBe('根目标')
    expect(errorCode(() => core.cognitive.step(session.id, 'step-halted', fcvm()))).toBe(
      'STATE_CONFLICT'
    )
  })

  it('暂停后不响应事件，恢复后继续；等待事件不会忙轮询', () => {
    const test = setup()
    const { root } = createTree(test)
    const { session } = createSession(test, root.id)
    const core = test.core
    core.cognitive.start(session.id, 'start-1', fcvm())
    const beforePause = core.cognitive.getSession(session.id).cycleCount
    const paused = core.cognitive.pause(session.id, 'pause-1', fcvm())
    expect(paused.session.status).toBe('paused')
    expect(paused.state?.state.control.wakeAt).toBeNull()
    expect(paused.state?.state.control.wakeKind).toBe('manual')

    const events = captureEvents(core)
    core.tasks.update({ taskId: root.id, status: 'in_progress' }, mcp())
    const relevant = events.takeRelevant()
    for (const event of relevant) core.cognitive.handleDomainEvent(event, test.clock.now())
    expect(core.cognitive.handleDueTimers(new Date(test.clock.now().getTime() + 10_000_000))).toHaveLength(0)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(beforePause)
    expect(errorCode(() => core.cognitive.step(session.id, 'paused-step', fcvm()))).toBe(
      'STATE_CONFLICT'
    )

    const resumed = core.cognitive.resume(session.id, 'resume-paused', fcvm())
    expect(resumed.session.status).toBe('running')
    expect(resumed.cycleCount).toBe(beforePause + 1)
    expect(resumed.state?.state.control.lastDecision).toBe('continue')
  })
})

describe('FCVM 人工边界与完成门禁', () => {
  it('复用现有验收通道：人工复核只能由界面通过，事件唤醒后完成会话', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create(
      {
        title: '人工复核目标',
        acceptanceCriteria: [{ content: '人工检查通过', requireManualReview: true }]
      },
      ui()
    )
    const criterion = core.tasks.detail(root.id).criteria[0]!
    useNonEnforcedGateForTest(core, root.id)
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    expect(core.cognitive.getSession(session.id).state?.state.control.lastDecision).toBe('continue')

    core.tasks.update({ taskId: root.id, status: 'in_progress' }, mcp())
    core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:in-progress', eventType: 'tasks.changed' },
      test.clock.now()
    )
    let detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('waiting')
    expect(detail.state?.state.control.lastDecision).toBe('wait')
    expect(detail.state?.state.control.waitReason).toBe('manual_review_pending')
    expect(detail.state?.state.control.requiresHuman).toBe(true)
    expect(detail.state?.state.control.wakeKind).toBe('event')
    expect(detail.state?.state.control.wakeEvents).toContain('tasks.changed')
    expect(detail.state?.state.control.wakeEvents).toContain('git.changed')

    expect(
      errorCode(() =>
        core.acceptance.submit(
          {
            taskId: root.id,
            passed: true,
            mode: 'user_manual',
            criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
          },
          fcvm()
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')
    expect(
      errorCode(() =>
        core.acceptance.submit(
          {
            taskId: root.id,
            passed: true,
            mode: 'ai_self',
            criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
          },
          ui()
        )
      )
    ).toBe('MANUAL_REVIEW_FORBIDDEN')

    core.acceptance.submit(
      {
        taskId: root.id,
        passed: true,
        mode: 'user_manual',
        criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
      },
      ui()
    )
    expect(core.tasks.detail(root.id).task.status).toBe('completed')

    const event: DomainEvent = {
      id: 'test-event-manual-review-done',
      type: 'tasks.changed',
      action: 'task.acceptance.submit',
      entityId: root.id,
      source: 'ui',
      createdAt: test.clock.now().toISOString()
    }
    const outcomes = core.cognitive.handleDomainEvent(event, test.clock.now())
    expect(outcomes.length).toBe(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('completed')
    expect(detail.session.endedAt).not.toBeNull()
    const finalCycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(finalCycle.decision).toBe('complete')
    expect(finalCycle.verify.ok).toBe(true)
    expect(finalCycle.verify.checks.find((check) => check.name === 'success_condition')?.ok).toBe(
      true
    )
    expect(errorCode(() => core.cognitive.step(session.id, 'step-completed', fcvm()))).toBe(
      'STATE_CONFLICT'
    )
  })

  it('根任务未全部完成或存在未解决问题时不会宣布完成', () => {
    const test = setup()
    const core = test.core
    const { root, child } = createTree(test)
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    core.acceptance.submit(
      {
        taskId: child.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [
          {
            criterionId: core.tasks.detail(child.id).criteria[0]!.id,
            result: 'passed'
          }
        ]
      },
      mcp()
    )
    core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:child-done', eventType: 'tasks.changed' },
      test.clock.now()
    )
    const detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).not.toBe('completed')
    expect(detail.state?.state.control.lastDecision).toBe('continue')
    expect(detail.state?.state.execution.currentTaskId).toBe(root.id)
  })
})

describe('FCVM 风险、重新评估与恢复', () => {
  it('停滞触发有限重试并在预算耗尽后升级', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '停滞目标' }, ui())
    const { session } = createSession(test, root.id, {
      ...POLICY,
      maxRetriesPerTask: 1,
      retryBaseDelayMs: 500
    })
    core.cognitive.start(session.id, 'start-1', fcvm())
    const initial = core.cognitive.getSession(session.id)
    const wakeAt = initial.state?.state.control.wakeAt
    expect(wakeAt).toBe(new Date(test.clock.now().getTime() + POLICY.stallThresholdMs).toISOString())

    test.clock.advance(POLICY.stallThresholdMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    let detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.control.lastDecision).toBe('retry')
    expect(detail.state?.state.control.waitReason).toBe('retry_backoff')
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(
      core.cognitive.listCycles({ sessionId: session.id }).items[0]!.action?.reasonCode
    ).toBe('task_stalled')

    test.clock.advance(500)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('escalated')
    expect(
      core.cognitive.listCycles({ sessionId: session.id }).items[0]!.action?.reasonCode
    ).toBe('stalled_retry_budget_exhausted')
  })

  it('周期预算耗尽时升级，不取消任务', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '预算目标' }, ui())
    const { session } = createSession(test, root.id, { ...POLICY, maxCyclesPerSession: 1 })
    core.cognitive.start(session.id, 'start-1', fcvm())
    expect(core.cognitive.getSession(session.id).state?.state.control.cyclesRun).toBe(1)
    const stepped = core.cognitive.step(session.id, 'step-1', fcvm())
    expect(stepped.session.status).toBe('escalated')
    expect(core.tasks.detail(root.id).task.status).toBe('pending')
    expect(
      core.cognitive.listCycles({ sessionId: session.id }).items[0]!.action?.reasonCode
    ).toBe('cycle_budget_exhausted')
  })

  it('依赖阻塞时等待领域事件，并保留停滞定时复核', () => {
    const test = setup()
    const core = test.core
    const blocker = core.tasks.create({ title: '前置任务' }, ui())
    core.tasks.update({ taskId: blocker.id, status: 'cancelled' }, ui())
    const root = core.tasks.create({ title: '阻塞根任务' }, ui())
    const child = core.tasks.create({ title: '依赖子任务', parentId: root.id }, ui())
    core.tasks.setDependencies({ taskId: child.id, dependsOnTaskIds: [blocker.id] }, ui())
    core.tasks.update({ taskId: root.id, status: 'completed' }, ui())

    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-blocked', fcvm())
    let detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('waiting')
    const control = detail.state?.state.control
    expect(control?.wakeKind).toBe('event')
    expect(control?.waitReason).toBe('blocked_by_dependencies')
    expect(control?.wakeEvents).toContain('tasks.changed')
    expect(control?.wakeAt).toBe(
      new Date(test.clock.now().getTime() + POLICY.stallThresholdMs).toISOString()
    )
    expect(detail.state?.state.perception.dependencyHealth.hasBlockedTasks).toBe(true)

    test.clock.advance(POLICY.stallThresholdMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('escalated')
    expect(
      core.cognitive.listCycles({ sessionId: session.id }).items[0]!.action?.reasonCode
    ).toBe('stalled_without_executable_task')
  })

  it('任务结构变化触发 REASSESS 并自动跟进下一次评估', () => {
    const test = setup()
    const core = test.core
    const { root } = createTree(test)
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(1)

    core.tasks.create({ title: '新增任务', parentId: root.id }, ui())
    core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:tree-changed', eventType: 'tasks.changed' },
      test.clock.now()
    )
    let detail = core.cognitive.getSession(session.id)
    expect(detail.cycleCount).toBe(3)
    const cycles = core.cognitive.listCycles({ sessionId: session.id }).items
    expect(cycles[0]!.triggerKind).toBe('reassess')
    expect(cycles[0]!.decision).not.toBe('reassess')
    expect(cycles[1]!.decision).toBe('reassess')
    expect(cycles[1]!.action?.reasonCode).toBe('task_structure_changed')

    core.cognitive.reassess(session.id, 'reassess-1', fcvm())
    detail = core.cognitive.getSession(session.id)
    expect(detail.cycleCount).toBe(5)
    const decisions = core.cognitive.listDecisions({ sessionId: session.id }).items
    expect(decisions.some((decision) => decision.reasonCode === 'manual_reassess_requested')).toBe(
      true
    )
    expect(decisions.every((decision) => decision.action.idempotencyKey.length > 0)).toBe(true)
    expect(core.cognitive.listSignals({ sessionId: session.id }).items.length).toBeGreaterThanOrEqual(45)
    expect(core.cognitive.listCheckpoints({ sessionId: session.id }).items.length).toBe(5)
    const state = core.cognitive.getSession(session.id).state!
    expect(state.state.schemaVersion).toBe(1)
    expect(state.state.perception.structureHash.length).toBeGreaterThan(0)
    expect(state.state.control.reassessRequested).toBe(false)
  })

  it('领域事件幂等、分页游标与重启恢复', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '恢复目标' }, ui())
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())

    const events = captureEvents(core)
    core.tasks.update({ taskId: root.id, status: 'in_progress' }, mcp())
    const relevant = events.takeRelevant()
    const taskEvent = relevant.find((event) => event.type === 'tasks.changed')!
    const before = core.cognitive.getSession(session.id)
    const first = core.cognitive.handleDomainEvent(taskEvent, test.clock.now())
    expect(first).toHaveLength(1)
    const afterFirst = core.cognitive.getSession(session.id)
    expect(afterFirst.cycleCount).toBe(before.cycleCount + 1)
    const second = core.cognitive.handleDomainEvent(taskEvent, test.clock.now())
    expect(second[0]?.cycle.id).toBe(first[0]?.cycle.id)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(afterFirst.cycleCount)
    expect(core.cognitive.getSession(session.id).session.revision).toBe(
      afterFirst.session.revision
    )

    const page1 = core.cognitive.listCycles({ sessionId: session.id, limit: 1 })
    expect(page1.items).toHaveLength(1)
    expect(page1.nextCursor).not.toBeNull()
    const page2 = core.cognitive.listCycles({
      sessionId: session.id,
      limit: 1,
      cursor: page1.nextCursor!
    })
    expect(page2.items).toHaveLength(1)
    expect(page2.items[0]!.seq).toBe(page1.items[0]!.seq - 1)

    const dir = test.dir
    test.core.close()
    const reopened = createCore({ dataDir: dir, now: test.clock.now })
    try {
      // 事实没有变化：启动恢复只重新感知，不写空转周期。
      expect(reopened.cognitive.recover(test.clock.now())).toHaveLength(0)
      expect(reopened.cognitive.getSession(session.id).cycleCount).toBe(afterFirst.cycleCount)
      // 模拟进程退出前丢了领域事件：重启后应通过重新感知发现事实变化。
      reopened.evidence.add(
        { taskId: root.id, kind: 'note', title: '重启后的新证据', content: '证据内容' },
        mcp()
      )
      const outcomes = reopened.cognitive.recover(test.clock.now())
      expect(outcomes).toHaveLength(1)
      const recovered = reopened.cognitive.getSession(session.id)
      expect(recovered.cycleCount).toBeGreaterThan(afterFirst.cycleCount)
      expect(recovered.session.status).toBe('running')
      expect(recovered.state).not.toBeNull()
      const latest = reopened.cognitive.listCycles({ sessionId: session.id }).items[0]!
      expect(latest.triggerKind).toBe('recovery')
      expect(latest.verify.ok).toBe(true)
    } finally {
      reopened.close()
    }
  })
})

describe('FCVM 严格验收补充', () => {
  it('状态缺失时从最新检查点恢复并重新感知事实', () => {
    const test = setup()
    const core = test.core
    const { root, child } = createTree(test)
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    core.cognitive.step(session.id, 'step-before-corruption', fcvm())
    const restoredFrom = core.cognitive.getSession(session.id).state!
    expect(restoredFrom.revision).toBe(2)

    core.sqlite.prepare('DELETE FROM cognitive_states WHERE session_id = ?').run(session.id)
    expect(core.cognitive.getSession(session.id).state).toBeNull()

    core.tasks.update({ taskId: child.id, status: 'in_progress' }, ui())
    const outcomes = core.cognitive.recover(test.clock.now())
    expect(outcomes.length).toBeGreaterThanOrEqual(1)
    const after = core.cognitive.getSession(session.id)
    expect(after.state).not.toBeNull()
    expect(after.state!.revision).toBeGreaterThan(restoredFrom.revision)
    const latestCycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(latestCycle.triggerKind).toBe('recovery')
    expect(latestCycle.verify.ok).toBe(true)
    expect(latestCycle.decision).toBe('continue')
    const restoreLog = core.logs
      .audit({ limit: 50 })
      .items.find((item) => item.action === 'cognitive.checkpoint.restore')
    expect(restoreLog).toBeTruthy()
  })

  it('放置较久的任务首次启动会话不应直接判定停滞或消耗重试预算', () => {
    const test = setup()
    const core = test.core
    const { root, child } = createTree(test)
    test.clock.advance(6 * 60_000)
    const startedAt = test.clock.now()
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-stale', fcvm())

    const detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('running')
    expect(detail.state?.state.control.lastDecision).toBe('continue')
    expect(detail.state?.state.execution.retriesUsed).toBe(0)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(1)
    expect(detail.state?.state.control.wakeAt).toBe(
      new Date(startedAt.getTime() + POLICY.stallThresholdMs).toISOString()
    )
    const firstCycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(firstCycle.decision).toBe('continue')
    expect(firstCycle.action?.reasonCode).toBe('task_ready')
    expect(firstCycle.evaluation.stagnation.stalled).toBe(false)
    expect(firstCycle.perception.tasks.map((task) => task.id)).toContain(child.id)
  })

  it('过期 revision 写入被乐观锁拒绝', () => {
    const test = setup()
    const core = test.core
    const { root } = createTree(test)
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    const current = core.cognitive.getSession(session.id)
    expect(current.state?.revision).toBe(1)
    const internal = core.cognitive as unknown as {
      persistState: (
        sessionId: string,
        previousRevision: number | null,
        state: unknown,
        nowIso: string
      ) => number
    }
    const code = errorCode(() =>
      core.context.runWrite(() =>
        internal.persistState(session.id, 0, current.state!.state, test.clock.now().toISOString())
      )
    )
    expect(code).toBe('STATE_CONFLICT')
    expect(core.cognitive.getSession(session.id).state?.revision).toBe(1)
  })

  it('周期预算耗尽后恢复被拒绝，不产生新周期也不改变任务状态', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '预算恢复目标' }, ui())
    const { session } = createSession(test, root.id, { ...POLICY, maxCyclesPerSession: 1 })
    core.cognitive.start(session.id, 'start-1', fcvm())
    core.cognitive.step(session.id, 'step-1', fcvm())
    const before = core.cognitive.getSession(session.id)
    expect(before.session.status).toBe('escalated')
    expect(before.state?.state.control.waitReason).toBe('cycle_budget_exhausted')
    const cyclesBefore = before.cycleCount

    expect(errorCode(() => core.cognitive.resume(session.id, 'resume-budget', fcvm()))).toBe(
      'STATE_CONFLICT'
    )
    const after = core.cognitive.getSession(session.id)
    expect(after.session.status).toBe('escalated')
    expect(after.cycleCount).toBe(cyclesBefore)
    expect(after.state?.state.control.cyclesRun).toBe(before.state?.state.control.cyclesRun)
    expect(core.tasks.detail(root.id).task.status).toBe('pending')
  })

  it('从停滞升级恢复后以恢复时刻为新停滞基准，不立即再次升级', () => {
    const test = setup()
    const core = test.core
    const blocker = core.tasks.create({ title: '前置任务' }, ui())
    core.tasks.update({ taskId: blocker.id, status: 'cancelled' }, ui())
    const root = core.tasks.create({ title: '阻塞根任务' }, ui())
    const child = core.tasks.create({ title: '依赖子任务', parentId: root.id }, ui())
    core.tasks.setDependencies({ taskId: child.id, dependsOnTaskIds: [blocker.id] }, ui())
    core.tasks.update({ taskId: root.id, status: 'completed' }, ui())

    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-blocked', fcvm())
    test.clock.advance(POLICY.stallThresholdMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    let detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('escalated')

    const resumedAt = test.clock.now()
    detail = core.cognitive.resume(session.id, 'resume-stalled', fcvm())
    expect(detail.session.status).toBe('waiting')
    expect(detail.state?.state.control.lastDecision).toBe('wait')
    expect(detail.state?.state.control.waitReason).toBe('blocked_by_dependencies')
    expect(detail.state?.state.control.stallResetAt).toBe(resumedAt.toISOString())
    expect(detail.state?.state.control.wakeAt).toBe(
      new Date(resumedAt.getTime() + POLICY.stallThresholdMs).toISOString()
    )
    const latest = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(latest.evaluation.stagnation.stalled).toBe(false)
  })

  it('retryBaseDelayMs 不允许为 0：契约拒绝、运行时钳制为最小 1ms 退避', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '退避目标' }, ui())
    expect(CognitivePolicyInputSchema.safeParse({ retryBaseDelayMs: 0 }).success).toBe(false)
    expect(CognitivePolicyInputSchema.safeParse({ retryBaseDelayMs: 1 }).success).toBe(true)
    expect(resolveCognitivePolicy({ retryBaseDelayMs: 0 }).retryBaseDelayMs).toBe(1)
    expect(retryDelayMs({ ...resolveCognitivePolicy(), retryBaseDelayMs: 0 }, 0)).toBe(1)
    const detail = core.cognitive.createSession(
      { rootTaskId: root.id, policy: { ...POLICY, retryBaseDelayMs: 0 } },
      fcvm()
    )
    expect(detail.session.policy.retryBaseDelayMs).toBe(1)
  })

  it('到期定时唤醒执行失败时推进过期 wakeAt，避免 0ms 重入', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '定时失败目标' }, ui())
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    test.clock.advance(POLICY.stallThresholdMs)
    const dueAt = test.clock.now()
    const internal = core.cognitive as unknown as {
      executeCycle: (sessionId: string, trigger: unknown, now: Date) => unknown
    }
    const original = internal.executeCycle
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    internal.executeCycle = () => {
      throw new Error('模拟周期执行失败')
    }
    try {
      expect(core.cognitive.handleDueTimers(dueAt)).toHaveLength(0)
    } finally {
      internal.executeCycle = original
      errorSpy.mockRestore()
    }
    const afterFailure = core.cognitive.getSession(session.id)
    expect(afterFailure.state?.state.control.wakeAt).toBe(
      new Date(dueAt.getTime() + 1).toISOString()
    )
    expect(core.cognitive.handleDueTimers(dueAt)).toHaveLength(0)

    test.clock.advance(1)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
  })

  it('重复的过期定时触发键只推进唤醒指针，不重复生成周期', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '重复定时目标' }, ui())
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    test.clock.advance(POLICY.stallThresholdMs)
    const dueAt = test.clock.now()
    expect(core.cognitive.handleDueTimers(dueAt)).toHaveLength(1)
    const afterFirst = core.cognitive.getSession(session.id)
    const cyclesBefore = afterFirst.cycleCount
    const staleState = afterFirst.state!.state
    staleState.control.wakeAt = dueAt.toISOString()
    core.sqlite
      .prepare('UPDATE cognitive_states SET state = ? WHERE session_id = ?')
      .run(JSON.stringify(staleState), session.id)

    expect(core.cognitive.handleDueTimers(dueAt)).toHaveLength(0)
    const afterRepeat = core.cognitive.getSession(session.id)
    expect(afterRepeat.cycleCount).toBe(cyclesBefore)
    expect(afterRepeat.state?.state.control.wakeAt).toBe(
      new Date(dueAt.getTime() + 1).toISOString()
    )
    expect(core.cognitive.handleDueTimers(dueAt)).toHaveLength(0)
    test.clock.advance(1)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
  })

  it('内环 JSON 与持久化状态携带 schemaVersion，契约校验通过', () => {
    const test = setup()
    const core = test.core
    const { root } = createTree(test)
    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-1', fcvm())
    const detail = core.cognitive.getSession(session.id)
    const cycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(detail.state?.state.execution.innerLoop.schemaVersion).toBe(COGNITIVE_SCHEMA_VERSION)
    expect(cycle.innerLoop.schemaVersion).toBe(COGNITIVE_SCHEMA_VERSION)
    expect(CognitiveInnerLoopSchema.safeParse(cycle.innerLoop).success).toBe(true)
    const withoutVersion: Record<string, unknown> = { ...cycle.innerLoop }
    delete withoutVersion.schemaVersion
    expect(CognitiveInnerLoopSchema.safeParse(withoutVersion).success).toBe(false)
  })

  it('等待态监听 git.changed，并可被 Git 活动事件唤醒重新评估', () => {
    const test = setup()
    const core = test.core
    const blocker = core.tasks.create({ title: '前置任务' }, ui())
    core.tasks.update({ taskId: blocker.id, status: 'cancelled' }, ui())
    const root = core.tasks.create({ title: '阻塞根任务' }, ui())
    const child = core.tasks.create({ title: '依赖子任务', parentId: root.id }, ui())
    core.tasks.setDependencies({ taskId: child.id, dependsOnTaskIds: [blocker.id] }, ui())
    core.tasks.update({ taskId: root.id, status: 'completed' }, ui())

    const { session } = createSession(test, root.id)
    core.cognitive.start(session.id, 'start-git-wait', fcvm())
    let detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('waiting')
    expect(detail.state?.state.control.wakeKind).toBe('event')
    expect(detail.state?.state.control.wakeEvents).toContain('git.changed')
    const cyclesBefore = detail.cycleCount
    // 事件本身必须对应新事实：先让任务进入执行态，再由 git.changed 事件唤醒。
    core.tasks.update({ taskId: child.id, status: 'in_progress' }, ui())
    const event: DomainEvent = {
      id: 'test-event-git-commit',
      type: 'git.changed',
      action: 'git.commit.record',
      entityId: child.id,
      source: 'ui',
      createdAt: test.clock.now().toISOString()
    }
    const outcomes = core.cognitive.handleDomainEvent(event, test.clock.now())
    expect(outcomes).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.cycleCount).toBe(cyclesBefore + 1)
    expect(detail.session.status).toBe('waiting')
    expect(detail.state?.state.control.wakeEvents).toContain('git.changed')
  })
})
