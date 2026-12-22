import { afterEach, describe, expect, it } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import { createCore } from '..'
import { createTestCore, fcvm, mcp, ui, type TestCore } from './helpers'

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

function captureRelevant(core: TestCore['core']): {
  take: () => DomainEvent[]
} {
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

function tree(core: TestCore['core'], title = '根目标') {
  const root = core.tasks.create({ title }, ui())
  const child = core.tasks.create({ title: `${title}子任务`, parentId: root.id }, ui())
  return { root, child }
}

function startSession(core: TestCore['core'], rootTaskId: string) {
  const { session } = core.cognitive.createSession({ rootTaskId }, fcvm())
  core.cognitive.start(session.id, 'start', fcvm())
  return session
}

describe('FCVM 事件作用域与批处理', () => {
  it('跨树事件只推进相关会话，不推进无关会话', () => {
    const test = setup()
    const core = test.core
    const a = tree(core, 'A 树')
    const b = tree(core, 'B 树')
    const sessionA = startSession(core, a.root.id)
    const sessionB = startSession(core, b.root.id)
    const capture = captureRelevant(core)
    const beforeA = core.cognitive.getSession(sessionA.id).cycleCount
    const beforeB = core.cognitive.getSession(sessionB.id).cycleCount

    core.tasks.update({ taskId: a.child.id, status: 'in_progress' }, ui())
    const events = capture.take()
    expect(events.length).toBeGreaterThan(0)
    const outcomes = core.cognitive.handleDomainEvents(events, test.clock.now())

    expect(outcomes).toHaveLength(1)
    expect(core.cognitive.getSession(sessionA.id).cycleCount).toBe(beforeA + 1)
    expect(core.cognitive.getSession(sessionB.id).cycleCount).toBe(beforeB)
    expect(core.cognitive.getSession(sessionB.id).state?.state.execution.currentTaskId).toBe(b.child.id)
  })

  it('同一批事件对一个会话只推进一轮，重复提交同一批返回既有周期', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    const session = startSession(core, root.id)
    const capture = captureRelevant(core)
    const before = core.cognitive.getSession(session.id).cycleCount

    core.tasks.update({ taskId: child.id, status: 'in_progress' }, ui())
    const first = capture.take()
    core.evidence.add({ taskId: child.id, kind: 'note', title: '新证据', content: '内容' }, ui())
    const second = capture.take()
    expect(first.length).toBeGreaterThan(0)
    expect(second.length).toBeGreaterThan(0)

    const outcomes = core.cognitive.handleDomainEvents([...first, ...second], test.clock.now())
    expect(outcomes).toHaveLength(1)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(before + 1)
    const cycleId = outcomes[0]!.cycle.id

    const replay = core.cognitive.handleDomainEvents([...first, ...second], test.clock.now())
    expect(replay).toHaveLength(1)
    expect(replay[0]!.cycle.id).toBe(cycleId)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(before + 1)
  })

  it('等待态按批次 eventTypes 与 wakeEvents 的交集唤醒：evidence 不唤醒人工复核等待', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create(
      {
        title: '人工复核等待',
        acceptanceCriteria: [{ content: '人工检查', requireManualReview: true }]
      },
      ui()
    )
    const session = startSession(core, root.id)
    const capture = captureRelevant(core)

    core.tasks.update({ taskId: root.id, status: 'in_progress' }, ui())
    core.cognitive.handleDomainEvents(capture.take(), test.clock.now())
    let detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('waiting')
    expect(detail.state?.state.control.waitReason).toBe('manual_review_pending')
    const waitingCount = detail.cycleCount

    core.evidence.add({ taskId: root.id, kind: 'note', title: '新证据', content: '内容' }, ui())
    const evidenceEvents = capture.take()
    expect(evidenceEvents.every((event) => event.type === 'evidence.changed')).toBe(true)
    expect(core.cognitive.handleDomainEvents(evidenceEvents, test.clock.now())).toHaveLength(0)
    detail = core.cognitive.getSession(session.id)
    expect(detail.cycleCount).toBe(waitingCount)
    expect(detail.state?.state.control.waitReason).toBe('manual_review_pending')

    const matching: DomainEvent = {
      id: 'manual-review-tasks-event',
      type: 'tasks.changed',
      action: 'task.update',
      entityId: root.id,
      source: 'ui',
      createdAt: test.clock.now().toISOString(),
      scopeTaskIds: [root.id]
    }
    expect(core.cognitive.handleDomainEvents([matching], test.clock.now())).toHaveLength(1)
    detail = core.cognitive.getSession(session.id)
    expect(detail.cycleCount).toBe(waitingCount + 1)
  })

  it('外部 blocker 完成/删除会反向唤醒依赖它的其他树会话', () => {
    const first = setup()
    const core = first.core
    const blocker = core.tasks.create({ title: '外部前置' }, ui())
    const root = core.tasks.create({ title: '依赖根' }, ui())
    const child = core.tasks.create({ title: '依赖子任务', parentId: root.id }, ui())
    core.tasks.setDependencies({ taskId: child.id, dependsOnTaskIds: [blocker.id] }, ui())
    core.tasks.update({ taskId: root.id, status: 'completed' }, ui())
    const session = startSession(core, root.id)
    expect(core.cognitive.getSession(session.id).session.status).toBe('waiting')
    const capture = captureRelevant(core)

    core.tasks.update({ taskId: blocker.id, status: 'completed' }, ui())
    const outcomes = core.cognitive.handleDomainEvents(capture.take(), first.clock.now())
    expect(outcomes).toHaveLength(1)
    let detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('running')
    expect(detail.state?.state.control.lastDecision).toBe('continue')
    expect(detail.state?.state.execution.currentTaskId).toBe(child.id)

    // 第二种情形：外部 blocker 被删除，依赖行级联消失；删除事件必须携带 dependentIds。
    const test = setup()
    const core2 = test.core
    const blocker2 = core2.tasks.create({ title: '将被删除的前置' }, ui())
    const root2 = core2.tasks.create({ title: '依赖根2' }, ui())
    const child2 = core2.tasks.create({ title: '依赖子任务2', parentId: root2.id }, ui())
    core2.tasks.setDependencies({ taskId: child2.id, dependsOnTaskIds: [blocker2.id] }, ui())
    core2.tasks.update({ taskId: root2.id, status: 'completed' }, ui())
    const session2 = startSession(core2, root2.id)
    expect(core2.cognitive.getSession(session2.id).session.status).toBe('waiting')
    const capture2 = captureRelevant(core2)
    core2.tasks.deleteTask({ taskId: blocker2.id }, ui())
    const outcomes2 = core2.cognitive.handleDomainEvents(capture2.take(), test.clock.now())
    expect(outcomes2).toHaveLength(1)
    detail = core2.cognitive.getSession(session2.id)
    expect(detail.session.status).toBe('running')
    expect(detail.state?.state.execution.currentTaskId).toBe(child2.id)
  })

  it('任务移出子树会唤醒旧树会话；删除会话根会把会话归档为 superseded', () => {
    const test = setup()
    const core = test.core
    const rootA = core.tasks.create({ title: 'A 根' }, ui())
    const child = core.tasks.create({ title: 'A 子任务', parentId: rootA.id }, ui())
    const rootB = core.tasks.create({ title: 'B 根' }, ui())
    const session = startSession(core, rootA.id)
    const capture = captureRelevant(core)
    const beforeMove = core.cognitive.getSession(session.id).cycleCount

    core.tasks.move({ taskId: child.id, parentId: rootB.id, position: 0 }, ui())
    const moveOutcomes = core.cognitive.handleDomainEvents(capture.take(), test.clock.now())
    expect(moveOutcomes).toHaveLength(1)
    const afterMove = core.cognitive.getSession(session.id).cycleCount
    expect(afterMove).toBeGreaterThan(beforeMove)
    expect(core.cognitive.getSession(session.id).session.status).toBe('running')

    core.tasks.deleteTask({ taskId: rootA.id, cascade: true }, ui())
    expect(core.cognitive.handleDomainEvents(capture.take(), test.clock.now())).toHaveLength(0)
    const detail = core.cognitive.getSession(session.id)
    expect(detail.session.status).toBe('superseded')
    const supersededAudit = core.logs
      .audit({ action: 'cognitive.session.superseded', limit: 10 })
      .items.find((item) => item.entityId === session.id)
    expect(supersededAudit?.after).toMatchObject({ reason: 'goal_removed' })
  })

  it('同事实事件不产生周期；自动触发 start 后的领域事件不再重复一轮', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    core.tasks.update({ taskId: child.id, status: 'in_progress' }, mcp('agent-x'))
    const created = core.cognitive.listSessions({ rootTaskId: root.id }).items
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ status: 'created', controller: 'auto', origin: 'mcp-auto' })
    const sessionId = created[0]!.id
    expect(core.cognitive.processAutomationJobs(test.clock.now())).toBeGreaterThan(0)
    const before = core.cognitive.getSession(sessionId)
    expect(before.cycleCount).toBeGreaterThanOrEqual(1)
    const noop: DomainEvent = {
      id: 'noop-after-start',
      type: 'tasks.changed',
      action: 'task.update',
      entityId: child.id,
      source: 'mcp',
      createdAt: test.clock.now().toISOString(),
      scopeTaskIds: [child.id]
    }
    expect(core.cognitive.handleDomainEvents([noop], test.clock.now())).toHaveLength(0)
    const after = core.cognitive.getSession(sessionId)
    expect(after.cycleCount).toBe(before.cycleCount)
    expect(after.session.revision).toBe(before.session.revision)
    expect(after.state?.revision).toBe(before.state?.revision)
    expect(after.state?.state.control.cyclesRun).toBe(before.state?.state.control.cyclesRun)
    expect(root.id).toBeTruthy()
  })

  it('同一毫秒内同实体同 action 的两次事实更新各自成周期（事件 id 防误合并）', () => {
    const test = setup()
    const core = test.core
    const { root, child } = tree(core)
    const session = startSession(core, root.id)
    const capture = captureRelevant(core)
    const initial = core.cognitive.getSession(session.id).cycleCount

    core.tasks.update({ taskId: child.id, title: '标题一' }, ui())
    const first = capture.take().filter((event) => event.action === 'task.update')
    expect(first).toHaveLength(1)
    const out1 = core.cognitive.handleDomainEvents(first, test.clock.now())
    expect(out1).toHaveLength(1)
    const afterFirst = core.cognitive.getSession(session.id).cycleCount
    expect(afterFirst).toBeGreaterThan(initial)

    core.tasks.update({ taskId: child.id, title: '标题二' }, ui())
    const second = capture.take().filter((event) => event.action === 'task.update')
    expect(second).toHaveLength(1)
    expect(second[0]!.createdAt).toBe(first[0]!.createdAt)
    expect(second[0]!.id).not.toBe(first[0]!.id)
    const out2 = core.cognitive.handleDomainEvents(second, test.clock.now())
    expect(out2).toHaveLength(1)
    expect(out2[0]!.cycle.id).not.toBe(out1[0]!.cycle.id)
    expect(core.cognitive.getSession(session.id).cycleCount).toBeGreaterThan(afterFirst)
  })
})

describe('丢失事件后的启动自愈', () => {
  it('等待事件态在 wakeAt 未到期时关闭重开，可发现丢失的事实变化并继续', () => {
    const test = setup()
    const core = test.core
    const blocker = core.tasks.create({ title: '外部前置' }, ui())
    const root = core.tasks.create({ title: '等待根' }, ui())
    const child = core.tasks.create({ title: '等待子任务', parentId: root.id }, ui())
    core.tasks.setDependencies({ taskId: child.id, dependsOnTaskIds: [blocker.id] }, ui())
    core.tasks.update({ taskId: root.id, status: 'completed' }, ui())
    const session = startSession(core, root.id)
    const waiting = core.cognitive.getSession(session.id)
    expect(waiting.session.status).toBe('waiting')
    expect(waiting.state?.state.control.wakeAt).not.toBeNull()
    // 事实发生变化，但模拟事件在进程退出前丢失（不调用 handleDomainEvents）。
    core.tasks.update({ taskId: blocker.id, status: 'completed' }, ui())
    const beforeRecover = core.cognitive.getSession(session.id).cycleCount
    test.core.close()

    const reopened = createCore({ dataDir: test.dir, now: test.clock.now })
    try {
      const outcomes = reopened.cognitive.recover(test.clock.now())
      expect(outcomes).toHaveLength(1)
      const recovered = reopened.cognitive.getSession(session.id)
      expect(recovered.cycleCount).toBe(beforeRecover + 1)
      expect(recovered.session.status).toBe('running')
      expect(recovered.state?.state.control.lastDecision).toBe('continue')
      expect(recovered.state?.state.execution.currentTaskId).toBe(child.id)
    } finally {
      reopened.close()
    }
  })

  it('旧状态缺少 factsHash 时首次 recover/event 照常跑一轮并补齐指纹', () => {
    const test = setup()
    const core = test.core
    const { root } = tree(core)
    const session = startSession(core, root.id)
    const row = core.sqlite
      .prepare('SELECT state FROM cognitive_states WHERE session_id = ?')
      .get(session.id) as { state: string }
    const legacy = JSON.parse(row.state) as {
      perception: { factsHash?: string }
    }
    delete legacy.perception.factsHash
    core.sqlite
      .prepare('UPDATE cognitive_states SET state = ? WHERE session_id = ?')
      .run(JSON.stringify(legacy), session.id)
    const before = core.cognitive.getSession(session.id).cycleCount

    // 语义未变：旧状态缺指纹时不走“同事实抑制”，重新观察一轮并写入指纹。
    const outcomes = core.cognitive.recover(test.clock.now())
    expect(outcomes).toHaveLength(1)
    const after = core.cognitive.getSession(session.id)
    expect(after.cycleCount).toBe(before + 1)
    expect(after.state?.state.perception.factsHash).toBeTruthy()

    // 指纹补齐后，第二次无变化 recover 不再写周期。
    expect(core.cognitive.recover(test.clock.now())).toHaveLength(0)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(before + 1)
  })
})
