import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import { COGNITIVE_AUTOMATION_LIMITS, decideAutoRegistration } from '..'
import {
  createTestCore,
  errorCode,
  fcvm,
  mcp,
  rest,
  ui,
  useNonEnforcedGateForTest,
  type TestCore
} from './helpers'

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

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function tree(core: FlowTaskCoreLike, title = 'V2 根目标') {
  const root = core.tasks.create({ title }, ui())
  const child = core.tasks.create({ title: `${title}子任务`, parentId: root.id }, ui())
  return { root, child }
}

type FlowTaskCoreLike = ClockedTest['core']

function jobs(core: FlowTaskCoreLike) {
  return core.sqlite.prepare('SELECT * FROM cognitive_automation_jobs ORDER BY rowid').all() as Array<Record<string, unknown>>
}

function outbox(core: FlowTaskCoreLike) {
  return core.sqlite.prepare('SELECT * FROM cognitive_trigger_outbox ORDER BY rowid').all() as Array<Record<string, unknown>>
}

function startNewAuto(test: ClockedTest, rootTaskId: string) {
  const core = test.core
  core.tasks.update({ taskId: rootTaskId, status: 'in_progress' }, mcp('agent-v2'))
  const job = jobs(core).at(-1)
  expect(job).toMatchObject({ status: 'start_pending', outcome: 'created' })
  const session = core.cognitive.getSession(String(job!.session_id)).session
  core.cognitive.processAutomationJobs(test.clock.now())
  return core.cognitive.getSession(session.id)
}

describe('FCVM 自动触发 V2：显式控制与事务 outbox', () => {
  it('纯决策矩阵覆盖授权、运行状态、控制权、目标周期与预算', () => {
    const base = {
      globalEnabled: true,
      rootMode: 'auto' as const,
      rootMissing: false,
      goalPhase: 'active' as const,
      goalEpoch: 1,
      autoAttempts: 0,
      backoffUntil: null,
      rearmedAt: null,
      nowMs: 10_000,
      activeSession: null,
      latestSession: null
    }
    const fact = (patch: Record<string, unknown> = {}) => ({
      id: 'session-1',
      rootTaskId: 'root-1',
      status: 'running' as const,
      origin: 'mcp-auto' as const,
      controller: 'auto' as const,
      goalEpoch: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      ...patch
    })
    expect(decideAutoRegistration({ ...base, globalEnabled: false })).toEqual({
      kind: 'skip',
      reason: 'switch_disabled',
      sessionId: null
    })
    expect(decideAutoRegistration({ ...base, rootMode: 'manual' })).toMatchObject({
      kind: 'skip',
      reason: 'tree_manual'
    })
    expect(decideAutoRegistration({ ...base, rootMissing: true })).toMatchObject({
      kind: 'skip',
      reason: 'task_missing'
    })
    expect(decideAutoRegistration({ ...base, goalPhase: 'achieved' })).toMatchObject({
      kind: 'skip',
      reason: 'root_goal_completed'
    })
    expect(decideAutoRegistration({ ...base, goalPhase: 'inactive' })).toMatchObject({
      kind: 'skip',
      reason: 'goal_inactive'
    })
    const created = fact({ status: 'created' })
    expect(decideAutoRegistration({ ...base, activeSession: created })).toEqual({
      kind: 'reuse',
      sessionId: created.id,
      start: true
    })
    const waiting = fact({ status: 'waiting' })
    expect(decideAutoRegistration({ ...base, activeSession: waiting })).toEqual({
      kind: 'reuse',
      sessionId: waiting.id,
      start: false
    })
    // 已有活跃会话时，即使本次事实刚好达成目标也先复用让会话自己观察。
    expect(
      decideAutoRegistration({ ...base, goalPhase: 'achieved', activeSession: waiting })
    ).toEqual({ kind: 'reuse', sessionId: waiting.id, start: false })
    for (const [status, reason] of [
      ['paused', 'user_paused'],
      ['escalated', 'awaiting_human']
    ] as const) {
      expect(
        decideAutoRegistration({ ...base, activeSession: fact({ status }) })
      ).toMatchObject({ kind: 'skip', reason, sessionId: 'session-1' })
    }
    expect(
      decideAutoRegistration({
        ...base,
        activeSession: fact({ status: 'created', controller: 'user' })
      })
    ).toMatchObject({ kind: 'skip', reason: 'user_controlled' })
    expect(
      decideAutoRegistration({
        ...base,
        activeSession: fact({ status: 'created', origin: 'manual', controller: 'user' })
      })
    ).toMatchObject({ kind: 'skip', reason: 'manual_session' })
    expect(
      decideAutoRegistration({
        ...base,
        activeSession: fact({ status: 'created', goalEpoch: 0 })
      })
    ).toMatchObject({ kind: 'skip', reason: 'scope_occupied' })

    const failed = fact({ status: 'failed' })
    expect(
      decideAutoRegistration({ ...base, latestSession: failed, autoAttempts: 1, backoffUntil: '2030-01-01T00:00:00.000Z' })
    ).toMatchObject({ kind: 'skip', reason: 'retry_backoff' })
    expect(
      decideAutoRegistration({ ...base, latestSession: failed, autoAttempts: 1 })
    ).toEqual({ kind: 'create', replaceSessionId: failed.id })
    expect(
      decideAutoRegistration({
        ...base,
        latestSession: failed,
        autoAttempts: COGNITIVE_AUTOMATION_LIMITS.maxAutoAttemptsPerEpoch
      })
    ).toMatchObject({ kind: 'skip', reason: 'retry_budget_exhausted' })
    expect(
      decideAutoRegistration({ ...base, latestSession: fact({ status: 'halted' }) })
    ).toMatchObject({ kind: 'skip', reason: 'user_halted_rearm_required' })
    expect(
      decideAutoRegistration({
        ...base,
        latestSession: fact({ status: 'halted' }),
        rearmedAt: '2026-01-01T00:00:01.000Z'
      })
    ).toMatchObject({ kind: 'create' })
    expect(
      decideAutoRegistration({ ...base, latestSession: fact({ status: 'completed' }) })
    ).toMatchObject({ kind: 'skip', reason: 'session_completed_epoch' })
    expect(
      decideAutoRegistration({
        ...base,
        latestSession: fact({ status: 'running', goalEpoch: 0 })
      })
    ).toMatchObject({ kind: 'create' })
  })

  it('MCP 提交只同步注册 created 会话；工作器异步启动且一次写入不被重复执行', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)

    core.tasks.update({ taskId: child.id, status: 'in_progress' }, mcp('agent-alpha'))
    const session = core.cognitive.listSessions({ rootTaskId: root.id }).items[0]!
    expect(session).toMatchObject({
      status: 'created',
      origin: 'mcp-auto',
      controller: 'auto',
      goalEpoch: 1,
      triggerTool: 'task_updated',
      triggerClient: 'agent-alpha'
    })
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(0)
    expect(outbox(core)).toHaveLength(1)
    expect(outbox(core)[0]).toMatchObject({
      status: 'consumed',
      cause: 'task_updated',
      actor: 'agent-alpha'
    })
    expect(jobs(core)).toHaveLength(1)
    expect(jobs(core)[0]).toMatchObject({
      status: 'start_pending',
      outcome: 'created',
      root_task_id: root.id,
      session_id: session.id,
      goal_epoch: 1,
      attempts: 0
    })

    const processed = core.cognitive.processAutomationJobs(test.clock.now())
    expect(processed).toBe(1)
    const after = core.cognitive.getSession(session.id)
    expect(after.session.status).not.toBe('created')
    expect(after.cycleCount).toBeGreaterThanOrEqual(1)
    expect(jobs(core)[0]).toMatchObject({
      status: 'succeeded',
      outcome: 'started',
      attempts: 1
    })
    const cyclesAfter = after.cycleCount
    expect(core.cognitive.processAutomationJobs(test.clock.now())).toBe(0)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(cyclesAfter)
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
    expect(core.logs.audit({ action: 'cognitive.auto_trigger.created', limit: 10 }).items[0]?.source).toBe('fcvm')
    expect(core.logs.audit({ action: 'cognitive.auto_trigger.started', limit: 10 }).items).toHaveLength(1)
  })

  it('运行会话被复用不额外插入周期；只读/UI/REST/失败调用不产生 outbox', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    const session = startNewAuto(test, child.id).session
    const cycles = core.cognitive.getSession(session.id).cycleCount
    const outboxBefore = outbox(core).length

    core.tasks.update({ taskId: child.id, title: '新的 MCP 标题' }, mcp('agent-beta'))
    expect(outbox(core)).toHaveLength(outboxBefore + 1)
    const reused = jobs(core).at(-1)!
    expect(reused).toMatchObject({ status: 'succeeded', outcome: 'reused', session_id: session.id })
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(cycles)

    const afterMcp = outbox(core).length
    core.tasks.update({ taskId: child.id, title: 'UI 标题' }, ui())
    core.tasks.update({ taskId: child.id, title: 'REST 标题' }, rest())
    expect(errorCode(() => core.tasks.update({ taskId: '00000000-0000-4000-8000-000000000099', title: 'x' }, mcp('agent-beta')))).toBeTruthy()
    core.cognitive.listSessions({ rootTaskId: root.id })
    expect(outbox(core)).toHaveLength(afterMcp)
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
  })

  it('全局开关关闭与根人工模式跳过；恢复自动、接管与交还自动改变控制者', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    core.settings.updatePreferences({ fcvmAutoTriggerOnMcp: false }, ui())
    core.tasks.update({ taskId: child.id, title: '开关关闭时写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'switch_disabled' })
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(0)
    core.settings.updatePreferences({ fcvmAutoTriggerOnMcp: true }, ui())
    expect(core.configStore.get().preferences.fcvmAutoTriggerOnMcp).toBe(true)

    core.cognitive.setRootMode({ rootTaskId: root.id, mode: 'manual' }, fcvm('user'))
    core.tasks.update({ taskId: child.id, title: '人工模式下写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'tree_manual' })
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(0)

    core.cognitive.setRootMode({ rootTaskId: root.id, mode: 'auto' }, fcvm('user'))
    const session = startNewAuto(test, child.id).session
    const cycles = core.cognitive.getSession(session.id).cycleCount
    const taken = core.cognitive.takeOver(session.id, 'take-1', fcvm('user'))
    expect(taken.session.controller).toBe('user')
    core.tasks.update({ taskId: child.id, title: '接管后再写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'user_controlled' })
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(cycles)

    core.cognitive.setRootMode({ rootTaskId: root.id, mode: 'manual' }, fcvm('user'))
    expect(errorCode(() => core.cognitive.handBack(session.id, 'hand-1', fcvm('user')))).toBe('STATE_CONFLICT')
    core.cognitive.setRootMode({ rootTaskId: root.id, mode: 'auto' }, fcvm('user'))
    const handed = core.cognitive.handBack(session.id, 'hand-2', fcvm('user'))
    expect(handed.session.controller).toBe('auto')
    expect(handed.session.status).toBe('running')
  })

  it('根 manual 会暂停自动事件推进；恢复 auto 后同一自动会话继续接收事件', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    const session = startNewAuto(test, root.id).session
    const events: DomainEvent[] = []
    core.onDomainEvent((event) => {
      if (event.type === 'tasks.changed') events.push(event)
    })
    core.cognitive.setRootMode({ rootTaskId: root.id, mode: 'manual' }, fcvm('user'))
    const before = core.cognitive.getSession(session.id).cycleCount
    core.tasks.update({ taskId: child.id, title: '人工模式事件' }, ui())
    const batch = events.splice(0)
    expect(core.cognitive.handleDomainEvents(batch, test.clock.now())).toHaveLength(0)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(before)

    core.cognitive.setRootMode({ rootTaskId: root.id, mode: 'auto' }, fcvm('user'))
    core.tasks.update({ taskId: child.id, status: 'completed' }, ui())
    const resumedEvents = events.splice(0)
    expect(core.cognitive.handleDomainEvents(resumedEvents, test.clock.now()).length).toBeGreaterThan(0)
  })

  it('paused/escalated 只是等待而非永久关闭；用户恢复后下一次 MCP 写复用同一会话', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    const session = startNewAuto(test, child.id).session
    core.cognitive.pause(session.id, 'pause-1', fcvm('user'))
    core.tasks.update({ taskId: child.id, title: '暂停后再写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'user_paused' })
    core.cognitive.resume(session.id, 'resume-1', fcvm('user'))
    core.tasks.update({ taskId: child.id, title: '恢复后再写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({
      status: 'succeeded',
      outcome: 'reused',
      session_id: session.id
    })
    core.cognitive.pause(session.id, 'pause-2', fcvm('user'))
    core.sqlite.prepare("UPDATE cognitive_sessions SET status = 'escalated' WHERE id = ?").run(session.id)
    core.tasks.update({ taskId: child.id, title: '升级后再写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'awaiting_human' })
    core.cognitive.resume(session.id, 'resume-escalated', fcvm('user'))
    core.tasks.update({ taskId: child.id, title: '恢复升级后再写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'succeeded', outcome: 'reused', session_id: session.id })
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
  })

  it('halt 后需显式 rearm；目标重新打开推进 goalEpoch 并允许新周期；failed 在退避和预算内替代', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core, 'rearm 根')
    const first = startNewAuto(test, child.id).session
    core.cognitive.halt(first.id, 'halt-1', fcvm('user'))
    core.tasks.update({ taskId: child.id, title: '终止后再写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'user_halted_rearm_required' })
    core.cognitive.rearmAutomation({ rootTaskId: root.id }, fcvm('user'))
    const second = startNewAuto(test, child.id).session
    expect(second.id).not.toBe(first.id)
    core.cognitive.halt(second.id, 'halt-2', fcvm('user'))

    const reopenRoot = core.tasks.create({ title: '重新打开的根目标' }, ui())
    useNonEnforcedGateForTest(core, reopenRoot.id)
    core.tasks.update({ taskId: reopenRoot.id, status: 'completed' }, ui())
    core.cognitive.rootControl(reopenRoot.id)
    core.tasks.update({ taskId: reopenRoot.id, title: '完成后 MCP 写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'root_goal_completed' })
    core.tasks.update({ taskId: reopenRoot.id, status: 'pending' }, ui())
    core.tasks.update({ taskId: reopenRoot.id, title: '重开后的 MCP 写' }, mcp('agent-x'))
    const control = core.cognitive.rootControl(reopenRoot.id)
    expect(control.goalEpoch).toBe(2)
    expect(control.goalPhase).toBe('active')
    const epoch2 = core.cognitive.listSessions({ rootTaskId: reopenRoot.id }).items[0]!
    expect(epoch2).toMatchObject({ goalEpoch: 2, controller: 'auto', status: 'created' })

    const failedRoot = core.tasks.create({ title: '失败替代根' }, ui())
    const failedChild = core.tasks.create({ title: '失败替代子', parentId: failedRoot.id }, ui())
    const f1 = startNewAuto(test, failedChild.id).session
    core.sqlite.prepare("UPDATE cognitive_sessions SET status = 'failed', ended_at = ? WHERE id = ?").run(test.clock.now().toISOString(), f1.id)
    core.tasks.update({ taskId: failedChild.id, title: '失败后第一次写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'retry_backoff' })
    test.clock.advance(2500)
    core.tasks.update({ taskId: failedChild.id, title: '退避后写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'start_pending', outcome: 'created' })
    expect(core.cognitive.listSessions({ rootTaskId: failedRoot.id }).items).toHaveLength(2)
  })

  it('start 失败保留 created 并按退避重试，成功只启动一次；恢复为缺失作业的会话补启动', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    core.tasks.update({ taskId: child.id, title: '将启动' }, mcp('agent-x'))
    const session = core.cognitive.listSessions({ rootTaskId: root.id }).items[0]!
    const spy = vi.spyOn(core.cognitive, 'start').mockImplementation(() => {
      throw new Error('start boom')
    })
    expect(core.cognitive.processAutomationJobs(test.clock.now())).toBe(1)
    expect(core.cognitive.getSession(session.id).session.status).toBe('created')
    const failedJob = jobs(core)[0]!
    expect(failedJob).toMatchObject({ status: 'retrying', reason_code: 'start_failed', attempts: 1 })
    expect(core.cognitive.processAutomationJobs(test.clock.now())).toBe(0)
    spy.mockRestore()
    test.clock.advance(2500)
    expect(core.cognitive.processAutomationJobs(test.clock.now())).toBe(1)
    const done = core.cognitive.getSession(session.id)
    expect(done.session.status).not.toBe('created')
    expect(done.cycleCount).toBe(1)
    expect(jobs(core)[0]).toMatchObject({ status: 'succeeded', outcome: 'started', attempts: 2 })
    expect(core.cognitive.processAutomationJobs(test.clock.now())).toBe(0)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(1)

    const secondRoot = core.tasks.create({ title: '恢复自动 created 根' }, ui())
    core.tasks.update({ taskId: secondRoot.id, title: '建会话' }, mcp('agent-x'))
    const second = core.cognitive.listSessions({ rootTaskId: secondRoot.id }).items[0]!
    core.sqlite.prepare('DELETE FROM cognitive_automation_jobs WHERE session_id = ?').run(second.id)
    expect(core.cognitive.processAutomationJobs(test.clock.now())).toBe(1)
    expect(core.cognitive.getSession(second.id).cycleCount).toBe(1)
    expect(jobs(core).some((job) => job.session_id === second.id && job.status === 'succeeded')).toBe(true)
  })

  it('手动会话不抢占；手动会话结束后自动模式可重新发起；历史手动不再是永久退出', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core, '手动后自动')
    const manual = core.cognitive.createSession({ rootTaskId: root.id }, fcvm('user')).session
    expect(manual.controller).toBe('user')
    core.cognitive.start(manual.id, 'manual-start', fcvm('user'))
    core.tasks.update({ taskId: child.id, title: '手动会话活跃时写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'skipped', reason_code: 'manual_session' })
    expect(core.cognitive.getSession(manual.id).session.status).not.toBe('created')
    core.cognitive.halt(manual.id, 'manual-halt', fcvm('user'))
    core.tasks.update({ taskId: child.id, title: '手动会话结束后写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'start_pending', outcome: 'created' })
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(2)
  })

  it('跨树 move 将旧锚点未结束会话 superseded；新根会话保留；同根重排不受影响；新会话仅限顶层根', () => {
    const test = setup()
    const core = test.core
    const a = core.tasks.create({ title: 'A 树' }, ui())
    const aChild = core.tasks.create({ title: 'A 子任务', parentId: a.id }, ui())
    const b = core.tasks.create({ title: 'B 树' }, ui())
    const sA = startNewAuto(test, aChild.id).session
    const sB = startNewAuto(test, b.id).session
    expect(sA.rootTaskId).toBe(a.id)
    expect(sB.rootTaskId).toBe(b.id)
    expect(errorCode(() => core.cognitive.createSession({ rootTaskId: aChild.id }, fcvm('user')))).toBe(
      'VALIDATION_FAILED'
    )

    const other = core.tasks.create({ title: '同根新位置' }, ui())
    expect(
      errorCode(() => core.tasks.move({ taskId: aChild.id, parentId: aChild.id, position: 0 }, ui()))
    ).toBeTruthy()
    // 上面是非法环，必须回滚且不影响会话
    expect(core.cognitive.getSession(sA.id).session.status).not.toBe('superseded')

    core.tasks.move({ taskId: other.id, parentId: a.id, position: 0 }, ui())
    expect(core.cognitive.getSession(sA.id).session.status).not.toBe('superseded')

    core.tasks.move({ taskId: a.id, parentId: b.id, position: 0 }, ui())
    expect(core.cognitive.getSession(sA.id).session.status).toBe('superseded')
    expect(core.cognitive.getSession(sB.id).session.status).not.toBe('superseded')
    const superseded = core.logs
      .audit({ action: 'cognitive.session.superseded', limit: 20 })
      .items.find((item) => item.entityId === sA.id)
    expect(superseded?.after).toMatchObject({ reason: 'goal_scope_changed' })

    const beforeReuse = core.cognitive.getSession(sB.id).cycleCount
    core.tasks.update({ taskId: aChild.id, title: '移动后 MCP 写' }, mcp('agent-x'))
    expect(jobs(core).at(-1)).toMatchObject({ status: 'succeeded', outcome: 'reused', session_id: sB.id })
    expect(core.cognitive.getSession(sB.id).cycleCount).toBe(beforeReuse)

    core.tasks.deleteTask({ taskId: b.id, cascade: true }, ui())
    expect(core.cognitive.getSession(sB.id).session.status).toBe('superseded')
    const removed = core.logs
      .audit({ action: 'cognitive.session.superseded', limit: 30 })
      .items.find((item) => item.entityId === sB.id)
    expect(removed?.after).toMatchObject({ reason: 'goal_removed' })
  })

  it('事务回滚不产生 outbox；提交后的多个事件同批只注册一次', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '多事件根' }, ui())
    const child = core.tasks.create({ title: '子任务', parentId: root.id }, ui())
    expect(errorCode(() => core.tasks.create({ title: '坏父', parentId: '00000000-0000-4000-8000-000000000099' }, mcp('agent-x')))).toBeTruthy()
    expect(outbox(core)).toHaveLength(0)
    core.acceptance.addCriterion({ taskId: child.id, content: '完成标准' }, ui())
    const criterionId = core.tasks.detail(child.id).criteria[0]!.id
    core.cognitive.listSessions()
    expect(outbox(core)).toHaveLength(0)
    core.acceptance.submit(
      {
        taskId: child.id,
        passed: false,
        mode: 'ai_self',
        criteriaResults: [{ criterionId, result: 'rejected', evidence: '未通过' }]
      },
      mcp('agent-batch')
    )
    // submit 在一次事务内发 tasks.changed（以及可能的 issues.changed），只注册一个 job。
    expect(outbox(core).length).toBeGreaterThanOrEqual(1)
    expect(jobs(core)).toHaveLength(1)
    const outboxRows = outbox(core)
    expect(new Set(outboxRows.map((row) => row.batch_id)).size).toBe(1)
  })
})
