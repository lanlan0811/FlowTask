import { afterEach, describe, expect, it } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import { createTestCore, fcvm, mcp, ui, type TestCore } from './helpers'
import { DEFAULT_COGNITIVE_POLICY } from '../services/cognitive/policy'

const cleanups: Array<() => void> = []

interface ClockedTest extends TestCore {
  clock: { now: () => Date; advance: (ms: number) => void }
}

function setup(start = '2026-01-01T00:00:00.000Z'): ClockedTest {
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
  maxRetriesPerTask: 3,
  retryBaseDelayMs: 1000,
  stallThresholdMs: 60_000,
  maxCyclesPerSession: 100
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function captureRelevant(core: TestCore['core']) {
  let events: DomainEvent[] = []
  core.onDomainEvent((event) => {
    if (['tasks.changed', 'issues.changed', 'evidence.changed', 'git.changed'].includes(event.type)) {
      events.push(event)
    }
  })
  return {
    take: () => {
      const taken = events
      events = []
      return taken
    }
  }
}

function createSession(core: TestCore['core'], rootTaskId: string, policy = POLICY) {
  return core.cognitive.createSession({ rootTaskId, policy }, fcvm()).session
}

function latestCycle(core: TestCore['core'], sessionId: string) {
  return core.cognitive.listCycles({ sessionId, limit: 1 }).items[0]!
}

describe('FCVM 活动门控重试', () => {
  it('退避到期无新事实不重复消耗预算；完整观察窗后升级 retry_not_attempted', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '门控目标' }, ui())
    const session = createSession(core, root.id)
    core.cognitive.start(session.id, 'start', fcvm())

    test.clock.advance(POLICY.stallThresholdMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    let detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.control.lastDecision).toBe('retry')
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(2)
    const firstRetryAt = test.clock.now()
    expect(detail.state?.state.execution.nextRetryAt).toBe(
      new Date(firstRetryAt.getTime() + POLICY.retryBaseDelayMs).toISOString()
    )

    test.clock.advance(POLICY.retryBaseDelayMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    const afterBackoff = test.clock.now()
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('waiting')
    expect(detail.state?.state.control.lastDecision).toBe('wait')
    expect(detail.state?.state.control.waitReason).toBe('retry_awaiting_activity')
    expect(detail.state?.state.control.wakeKind).toBe('event')
    expect(detail.state?.state.control.wakeEvents).toEqual(
      expect.arrayContaining(['tasks.changed', 'issues.changed', 'evidence.changed', 'git.changed'])
    )
    expect(detail.state?.state.control.wakeAt).toBe(
      new Date(afterBackoff.getTime() + POLICY.stallThresholdMs).toISOString()
    )
    expect(detail.state?.state.control.stallResetAt).toBe(afterBackoff.toISOString())
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(2)
    expect(detail.state?.state.execution.nextRetryAt).toBeNull()
    expect(latestCycle(core, session.id).decision).toBe('wait')

    test.clock.advance(POLICY.stallThresholdMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('escalated')
    expect(detail.state?.state.control.lastDecision).toBe('escalate')
    expect(detail.state?.state.control.requiresHuman).toBe(true)
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(latestCycle(core, session.id).action?.reasonCode).toBe('retry_not_attempted')
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(0)
  })

  it('退避期间新活动使退避到期恢复继续，再次停滞才消耗下一预算', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '活动目标' }, ui())
    const child = core.tasks.create({ title: '执行子任务', parentId: root.id }, ui())
    const session = createSession(core, root.id)
    core.tasks.update({ taskId: child.id, status: 'in_progress' }, ui())
    core.cognitive.start(session.id, 'start', fcvm())
    expect(core.cognitive.getSession(session.id).state?.state.execution.currentTaskId).toBe(child.id)

    test.clock.advance(POLICY.stallThresholdMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    expect(core.cognitive.getSession(session.id).state?.state.execution.retriesUsed).toBe(1)

    test.clock.advance(POLICY.retryBaseDelayMs / 2)
    const capture = captureRelevant(core)
    core.tasks.reportProgress({ taskId: child.id, percent: 30, note: '修复进行中' }, ui())
    // 退避中处于 timer 等待态：事件不会立即推进周期，待退避到期时用新事实重新评估。
    expect(core.cognitive.handleDomainEvents(capture.take(), test.clock.now())).toHaveLength(0)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(2)

    test.clock.advance(POLICY.retryBaseDelayMs / 2)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    let detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.control.lastDecision).toBe('continue')
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(2)
    expect(detail.session.status).toBe('running')

    test.clock.advance(POLICY.stallThresholdMs - POLICY.retryBaseDelayMs / 2)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.control.lastDecision).toBe('retry')
    expect(detail.state?.state.execution.retriesUsed).toBe(2)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(3)
    expect(latestCycle(core, session.id).action?.reasonCode).toBe('task_stalled')
    expect(detail.state?.state.execution.nextRetryAt).toBe(
      new Date(test.clock.now().getTime() + POLICY.retryBaseDelayMs * 2).toISOString()
    )
  })

  it('任务 A→B→A 切换后每任务重试预算/attempt 连续且互不影响', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '预算根' }, ui())
    const a = core.tasks.create(
      { title: '任务 A', parentId: root.id, acceptanceCriteria: [{ content: 'A 标准' }] },
      ui()
    )
    const b = core.tasks.create(
      { title: '任务 B', parentId: root.id, acceptanceCriteria: [{ content: 'B 标准' }] },
      ui()
    )
    const aCriterion = core.tasks.detail(a.id).criteria[0]!
    const bCriterion = core.tasks.detail(b.id).criteria[0]!
    const policy = { ...POLICY, maxRetriesPerTask: 2 }
    const session = createSession(core, root.id, policy)
    core.cognitive.start(session.id, 'start', fcvm())
    let detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.execution.currentTaskId).toBe(a.id)

    const capture = captureRelevant(core)
    core.tasks.update({ taskId: a.id, status: 'in_progress' }, ui())
    core.cognitive.handleDomainEvents(capture.take(), test.clock.now())
    core.acceptance.submit(
      {
        taskId: a.id,
        passed: false,
        mode: 'ai_self',
        notes: 'A 失败',
        criteriaResults: [{ criterionId: aCriterion.id, result: 'rejected' }]
      },
      mcp()
    )
    core.cognitive.handleDomainEvents(capture.take(), test.clock.now())
    detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.retryByTask?.[a.id]?.retriesUsed).toBe(1)

    // 直接调整兄弟顺序模拟“另一个任务成为 activeTask”，随后用手动推进重新感知（不产生人工事实）。
    core.sqlite.prepare('UPDATE tasks SET position = 1 WHERE id = ?').run(a.id)
    core.sqlite.prepare('UPDATE tasks SET position = 0 WHERE id = ?').run(b.id)
    core.cognitive.runCycle(session.id, { kind: 'manual', key: 'switch-to-b' }, test.clock.now())
    detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.execution.currentTaskId).toBe(b.id)
    expect(detail.state?.state.execution.retryByTask?.[a.id]?.retriesUsed).toBe(1)

    core.tasks.update({ taskId: b.id, status: 'in_progress' }, ui())
    core.cognitive.handleDomainEvents(capture.take(), test.clock.now())
    core.acceptance.submit(
      {
        taskId: b.id,
        passed: false,
        mode: 'ai_self',
        notes: 'B 失败',
        criteriaResults: [{ criterionId: bCriterion.id, result: 'rejected' }]
      },
      mcp()
    )
    core.cognitive.handleDomainEvents(capture.take(), test.clock.now())
    detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.execution.retryByTask?.[a.id]?.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.retryByTask?.[b.id]?.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.currentTaskId).toBe(b.id)

    core.sqlite.prepare('UPDATE tasks SET position = 0 WHERE id = ?').run(a.id)
    core.sqlite.prepare('UPDATE tasks SET position = 1 WHERE id = ?').run(b.id)
    core.cognitive.runCycle(session.id, { kind: 'manual', key: 'switch-back-a' }, test.clock.now())
    detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.execution.currentTaskId).toBe(a.id)
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(2)
    expect(detail.state?.state.execution.retryByTask?.[a.id]?.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.retryByTask?.[b.id]?.retriesUsed).toBe(1)
    expect(detail.state?.state.control.waitReason).toBe('retry_backoff')

    // 退避到期时 B 的新失败事实使 A 的事实指纹发生变化，因此允许再消耗 A 的第二次预算。
    test.clock.advance(POLICY.retryBaseDelayMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.execution.retriesUsed).toBe(2)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(3)
    expect(detail.state?.state.control.lastDecision).toBe('retry')

    test.clock.advance(POLICY.retryBaseDelayMs * 2)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('escalated')
    expect(latestCycle(core, session.id).action?.reasonCode).toBe('retry_budget_exhausted')
  })

  it('旧状态缺 retryByTask 时按 execution 旧字段初始化并在下一轮写回账本', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '旧状态账本' }, ui())
    const session = createSession(core, root.id)
    core.cognitive.start(session.id, 'start', fcvm())
    test.clock.advance(POLICY.stallThresholdMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    expect(core.cognitive.getSession(session.id).state?.state.execution.retryByTask).toBeTruthy()

    const row = core.sqlite
      .prepare('SELECT state FROM cognitive_states WHERE session_id = ?')
      .get(session.id) as { state: string }
    const legacy = JSON.parse(row.state) as { execution: { retryByTask?: unknown } }
    delete legacy.execution.retryByTask
    core.sqlite
      .prepare('UPDATE cognitive_states SET state = ? WHERE session_id = ?')
      .run(JSON.stringify(legacy), session.id)
    expect(core.cognitive.getSession(session.id).state?.state.execution.retryByTask).toBeUndefined()

    test.clock.advance(POLICY.retryBaseDelayMs)
    expect(core.cognitive.handleDueTimers(test.clock.now())).toHaveLength(1)
    const detail = core.cognitive.getSession(session.id)
    expect(detail.state?.state.control.waitReason).toBe('retry_awaiting_activity')
    expect(detail.state?.state.execution.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.innerLoop.attempt).toBe(2)
    expect(detail.state?.state.execution.retryByTask?.[root.id]?.retriesUsed).toBe(1)
    expect(detail.state?.state.execution.retryByTask?.[root.id]?.basisFingerprint).toBeTruthy()
  })

  it('新会话默认策略为 3 次 / 60s 退避 / 15min 停滞 / 1000 周期', () => {
    expect(DEFAULT_COGNITIVE_POLICY).toMatchObject({
      maxRetriesPerTask: 3,
      retryBaseDelayMs: 60_000,
      stallThresholdMs: 900_000,
      maxCyclesPerSession: 1000
    })
    const test = setup()
    const root = test.core.tasks.create({ title: '默认策略' }, ui())
    const detail = test.core.cognitive.createSession({ rootTaskId: root.id }, fcvm())
    expect(detail.session.policy).toMatchObject({
      maxRetriesPerTask: 3,
      retryBaseDelayMs: 60_000,
      stallThresholdMs: 900_000,
      maxCyclesPerSession: 1000
    })
  })
})
