import { afterEach, describe, expect, it } from 'vitest'
import { CognitiveGuidanceSchema } from '@flowtask/contracts'
import { createTestCore, fcvm, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function startTreeSession(core: TestCore['core'], rootTaskId: string, policy?: Parameters<TestCore['core']['cognitive']['createSession']>[0]['policy']) {
  const session = core.cognitive.createSession({ rootTaskId, ...(policy ? { policy } : {}) }, fcvm()).session
  core.cognitive.start(session.id, 'start', fcvm())
  return session
}

describe('FCVM 只读 cognitiveGuidance', () => {
  it('返回祖先根活跃会话的最后决策/理由/等待原因，且不写库不推进周期', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '指导根' }, ui())
    const child = core.tasks.create({ title: '指导子任务', parentId: root.id }, ui())
    expect(core.cognitive.guidanceForTask(child.id)).toBeNull()
    const session = startTreeSession(core, root.id)
    const before = core.cognitive.getSession(session.id)

    const guidance = core.cognitive.guidanceForTask(child.id)
    expect(guidance).not.toBeNull()
    expect(CognitiveGuidanceSchema.safeParse(guidance).success).toBe(true)
    expect(guidance).toMatchObject({
      sessionId: session.id,
      sessionStatus: 'running',
      decision: 'continue',
      reasonCode: 'task_ready',
      taskId: child.id,
      requiresHuman: false,
      controller: 'user',
      automationMode: 'auto',
      goalEpoch: 1
    })
    expect(guidance?.reason).toContain('等待外部执行者领取')
    const after = core.cognitive.getSession(session.id)
    expect(after.cycleCount).toBe(before.cycleCount)
    expect(after.session.revision).toBe(before.session.revision)
    expect(after.state?.revision).toBe(before.state?.revision)
  })

  it('等待人工复核返回 waitReason/requiresHuman；escalated 仍可见；halt 后不再给出建议', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create(
      {
        title: '等待人工根',
        acceptanceCriteria: [{ content: '人工确认', requireManualReview: true }]
      },
      ui()
    )
    const session = startTreeSession(core, root.id)
    core.tasks.update({ taskId: root.id, status: 'in_progress' }, ui())
    core.cognitive.runCycle(
      session.id,
      { kind: 'event', key: 'event:manual-wait', eventType: 'tasks.changed' },
      new Date()
    )
    let guidance = core.cognitive.guidanceForTask(root.id)
    expect(guidance).toMatchObject({
      sessionStatus: 'waiting',
      decision: 'wait',
      waitReason: 'manual_review_pending',
      requiresHuman: true
    })

    const budgetRoot = core.tasks.create({ title: '预算耗尽指导' }, ui())
    const budgetSession = startTreeSession(core, budgetRoot.id, { maxCyclesPerSession: 1 })
    core.cognitive.step(budgetSession.id, 'step-budget', fcvm())
    guidance = core.cognitive.guidanceForTask(budgetRoot.id)
    expect(guidance).toMatchObject({
      sessionId: budgetSession.id,
      sessionStatus: 'escalated',
      decision: 'escalate',
      reasonCode: 'cycle_budget_exhausted',
      requiresHuman: true
    })

    core.cognitive.halt(session.id, 'halt-manual', fcvm())
    expect(core.cognitive.guidanceForTask(root.id)).toBeNull()
  })

  it('只返回作用域祖先匹配的活跃会话：其他顶层根不向本树推荐', () => {
    const test = setup()
    const core = test.core
    const parent = core.tasks.create({ title: '父' }, ui())
    const other = core.tasks.create({ title: '另一棵树' }, ui())
    const session = startTreeSession(core, other.id)
    expect(core.cognitive.guidanceForTask(parent.id)).toBeNull()
    expect(core.cognitive.guidanceForTask(other.id)?.sessionId).toBe(session.id)
  })
})
