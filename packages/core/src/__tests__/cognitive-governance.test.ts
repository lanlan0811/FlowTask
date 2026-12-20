import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { COGNITIVE_INNER_STATES, CognitiveInnerStateSchema } from '@flowtask/contracts'
import { MAX_RETAINED_CYCLES_PER_SESSION } from '..'
import {
  cognitiveCheckpoints,
  cognitiveCycles,
  cognitiveDecisions,
  cognitiveSignals
} from '../db/schema'
import { createTestCore, errorCode, fcvm, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('FCVM 内环契约收敛', () => {
  it('内环状态只剩实际可产出的 7 个，死状态被契约拒绝', () => {
    expect(COGNITIVE_INNER_STATES).toEqual([
      'idle',
      'ready',
      'executing',
      'completed',
      'feedback',
      'blocked',
      'failed'
    ])
    for (const dead of ['loading', 'submitting', 'accepting']) {
      expect(CognitiveInnerStateSchema.safeParse(dead).success).toBe(false)
    }
  })
})

describe('FCVM 认知周期保留治理', () => {
  it('超过 500 周期时按 seq 裁剪旧周期并级联清理 decisions/signals/checkpoints，审计与状态保留', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '保留治理' }, ui())
    const session = core.cognitive.createSession({ rootTaskId: root.id }, fcvm()).session
    core.cognitive.start(session.id, 'start', fcvm())
    const seeded = core.cognitive.getSession(session.id)
    const initialCycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    const sampleDecision = core.cognitive.listDecisions({ sessionId: session.id }).items[0]!
    const nowIso = new Date().toISOString()
    const rows: Array<typeof cognitiveCycles.$inferInsert> = []
    for (let index = 0; index < 505; index += 1) {
      const seq = index + 2
      rows.push({
        id: randomUUID(),
        sessionId: session.id,
        seq,
        triggerKind: 'manual',
        triggerKey: `synthetic:${seq}`,
        triggerDetail: null,
        attempt: 1,
        perception: initialCycle.perception,
        evaluation: initialCycle.evaluation,
        innerLoop: initialCycle.innerLoop,
        decision: 'continue',
        decisionId: null,
        action: null,
        verify: initialCycle.verify,
        status: 'completed',
        startedAt: nowIso,
        finishedAt: nowIso,
        createdAt: nowIso
      })
    }
    core.context.db.insert(cognitiveCycles).values(rows).run()
    const doomedCycleId = rows[0]!.id
    core.context.db
      .insert(cognitiveDecisions)
      .values({
        id: randomUUID(),
        sessionId: session.id,
        cycleId: doomedCycleId,
        decision: 'continue',
        reasonCode: 'synthetic',
        reason: '待级联删除的决策',
        taskId: null,
        action: sampleDecision.action,
        idempotencyKey: `synthetic-decision:${session.id}`,
        createdAt: nowIso
      })
      .run()
    core.context.db
      .insert(cognitiveSignals)
      .values({
        id: randomUUID(),
        sessionId: session.id,
        cycleId: doomedCycleId,
        kind: 'progress',
        value: { schemaVersion: 1 },
        createdAt: nowIso
      })
      .run()
    core.context.db
      .insert(cognitiveCheckpoints)
      .values({
        id: randomUUID(),
        sessionId: session.id,
        cycleId: doomedCycleId,
        revision: 999,
        reason: 'synthetic',
        state: seeded.state!.state,
        createdAt: nowIso
      })
      .run()
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(506)
    expect(MAX_RETAINED_CYCLES_PER_SESSION).toBe(500)

    core.cognitive.step(session.id, 'step-prune', fcvm())
    const counts = core.sqlite
      .prepare(
        'SELECT count(*) AS count, min(seq) AS minSeq, max(seq) AS maxSeq FROM cognitive_cycles WHERE session_id = ?'
      )
      .get(session.id) as { count: number; minSeq: number; maxSeq: number }
    expect(counts).toEqual({ count: 500, minSeq: 8, maxSeq: 507 })
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(500)
    const countBy = (table: string): number =>
      (
        core.sqlite
          .prepare(`SELECT count(*) AS count FROM ${table} WHERE cycle_id = ?`)
          .get(doomedCycleId) as { count: number }
      ).count
    expect(countBy('cognitive_decisions')).toBe(0)
    expect(countBy('cognitive_signals')).toBe(0)
    expect(countBy('cognitive_checkpoints')).toBe(0)
    // seq1（start）与 seq2..7 均被修剪；只剩触发裁剪的 seq507 的决策。
    expect(
      (
        core.sqlite
          .prepare('SELECT count(*) AS count FROM cognitive_decisions WHERE session_id = ?')
          .get(session.id) as { count: number }
      ).count
    ).toBe(1)
    expect(
      core.logs.audit({ action: 'cognitive.session.start', limit: 5 }).items.length
    ).toBeGreaterThan(0)
    expect(core.cognitive.getSession(session.id).state).not.toBeNull()
    expect(core.tasks.detail(root.id).task.title).toBe('保留治理')

    // seq 不回退：下一轮取当前最大 seq + 1，修剪后仍连续保留窗口。
    core.cognitive.step(session.id, 'step-after-prune', fcvm())
    expect(core.cognitive.listCycles({ sessionId: session.id, limit: 1 }).items[0]!.seq).toBe(508)
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(500)
  })

  it('未超过 500 周期时不删除任何周期', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '未超限' }, ui())
    const session = core.cognitive.createSession({ rootTaskId: root.id }, fcvm()).session
    core.cognitive.start(session.id, 'start', fcvm())
    core.cognitive.step(session.id, 'step-2', fcvm())
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(2)
    expect(
      (
        core.sqlite
          .prepare('SELECT count(*) AS count FROM cognitive_cycles WHERE session_id = ?')
          .get(session.id) as { count: number }
      ).count
    ).toBe(2)
  })
})

describe('FCVM 未结束会话单主规则', () => {
  it('同根、祖先、后代重叠被拒；兄弟子树允许；终止后可新建', () => {
    const test = setup()
    const core = test.core
    const parent = core.tasks.create({ title: '父任务' }, ui())
    const a = core.tasks.create({ title: 'A 子树', parentId: parent.id }, ui())
    const aChild = core.tasks.create({ title: 'A 子任务', parentId: a.id }, ui())
    const b = core.tasks.create({ title: 'B 子树', parentId: parent.id }, ui())
    const first = core.cognitive.createSession({ rootTaskId: a.id }, fcvm())
    expect(errorCode(() => core.cognitive.createSession({ rootTaskId: a.id }, fcvm()))).toBe(
      'STATE_CONFLICT'
    )
    expect(errorCode(() => core.cognitive.createSession({ rootTaskId: aChild.id }, fcvm()))).toBe(
      'STATE_CONFLICT'
    )
    expect(errorCode(() => core.cognitive.createSession({ rootTaskId: parent.id }, fcvm()))).toBe(
      'STATE_CONFLICT'
    )
    // 兄弟子树没有祖先/后代重叠，允许
    const sibling = core.cognitive.createSession({ rootTaskId: b.id }, fcvm())
    expect(sibling.session.status).toBe('created')
    expect(first.session.status).toBe('created')
    expect(core.cognitive.listSessions().items).toHaveLength(2)

    core.cognitive.halt(first.session.id, 'halt-first', fcvm())
    const afterHalt = core.cognitive.createSession({ rootTaskId: a.id }, fcvm())
    expect(afterHalt.session.status).toBe('created')
  })

  it('自动触发在没有更近会话但存在重叠未结束会话时跳过并写审计，不新建不启动', () => {
    const test = setup()
    const core = test.core
    const parent = core.tasks.create({ title: '重叠父根' }, ui())
    const child = core.tasks.create({ title: '手动会话子树', parentId: parent.id }, ui())
    const manual = core.cognitive.createSession({ rootTaskId: child.id }, fcvm())
    const result = core.cognitive.autoTriggerFromMcpWrite({
      taskId: parent.id,
      tool: 'manage_tasks',
      client: 'agent-x'
    })
    expect(result).toMatchObject({
      action: 'skipped',
      reason: 'overlapping_session',
      sessionId: manual.session.id,
      rootTaskId: parent.id
    })
    expect(core.cognitive.listSessions().items).toHaveLength(1)
    expect(core.cognitive.getSession(manual.session.id).session.status).toBe('created')
    const audit = core.logs
      .audit({ action: 'cognitive.auto_trigger.skipped', limit: 5 })
      .items.find((item) => item.entityId === manual.session.id)
    expect(audit).toBeTruthy()
    expect(audit?.after).toMatchObject({
      action: 'skipped',
      reason: 'overlapping_session',
      rootTaskId: parent.id,
      sessionId: manual.session.id
    })
  })

  it('历史因任务移动产生的重叠会话仍可 list/get；不再允许新建重叠会话', () => {
    const test = setup()
    const core = test.core
    const parent = core.tasks.create({ title: '移动父' }, ui())
    const a = core.tasks.create({ title: 'A', parentId: parent.id }, ui())
    const b = core.tasks.create({ title: 'B', parentId: parent.id }, ui())
    const sessionA = core.cognitive.createSession({ rootTaskId: a.id }, fcvm()).session
    const sessionB = core.cognitive.createSession({ rootTaskId: b.id }, fcvm()).session
    core.tasks.move({ taskId: a.id, parentId: b.id, position: 0 }, ui())
    // 两个既有会话现在子树重叠，但历史数据仍可读取。
    expect(core.cognitive.getSession(sessionA.id).session.id).toBe(sessionA.id)
    expect(core.cognitive.getSession(sessionB.id).session.id).toBe(sessionB.id)
    expect(core.cognitive.listSessions().items).toHaveLength(2)
    expect(
      errorCode(() => core.cognitive.createSession({ rootTaskId: b.id }, fcvm()))
    ).toBe('STATE_CONFLICT')
    expect(core.cognitive.findOverlappingUnfinishedSession(a.id)?.id).toBeTruthy()
  })
})
