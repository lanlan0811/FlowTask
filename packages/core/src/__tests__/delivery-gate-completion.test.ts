import { afterEach, describe, expect, it } from 'vitest'
import {
  DELIVERY_BASE_CHECKS,
  DELIVERY_GATE_STATUSES,
  type CognitiveDeliveryGateSummary,
  type CognitiveEvaluation,
  type CognitivePerception,
  type DeliveryGateStatus
} from '@flowtask/contracts'
import { decideCognitive } from '../services/cognitive/decide'
import { DEFAULT_COGNITIVE_POLICY } from '../services/cognitive/policy'
import {
  addProofAndAccept,
  currentRun,
  makeTempDir,
  reviewReport
} from './delivery-gate-helpers'
import { createTestCore, errorCode, fcvm, mcp, ui } from './helpers'

const cleanups: Array<() => void> = []
const ROOT = '22222222-2222-4222-8222-222222222222'

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function gateSummary(status: DeliveryGateStatus | null, overrides: Partial<CognitiveDeliveryGateSummary> = {}): CognitiveDeliveryGateSummary {
  return {
    required: true,
    enforced: true,
    profile: 'development',
    status,
    runId: status ? '33333333-3333-4333-8333-333333333333' : null,
    snapshotHash: status ? 'a'.repeat(64) : null,
    matchesCurrentSnapshot: status === 'passed',
    completionAllowed: status === 'passed',
    pendingManualReview: false,
    blockingCodes: [],
    ...overrides
  }
}

function decisionFor(summary: CognitiveDeliveryGateSummary | undefined) {
  return decideCognitive({
    evaluation: { success: true } as unknown as CognitiveEvaluation,
    perception: {
      schemaVersion: 1,
      observedAt: '2026-01-01T00:00:00.000Z',
      rootTaskId: ROOT,
      rootExists: true,
      rootStatus: 'completed',
      structureHash: 'x',
      tasks: [],
      dependencies: [],
      nextTask: null,
      lastActivityAt: null,
      ...(summary ? { deliveryGate: summary } : {})
    } as unknown as CognitivePerception,
    previousState: null,
    policy: DEFAULT_COGNITIVE_POLICY,
    now: new Date('2026-01-01T00:00:00.000Z'),
    triggerKind: 'manual',
    factsFingerprint: 'x'
  })
}

describe('FCVM 交付门禁决策与 COMPLETE 硬保护', () => {
  it('DECIDE 只读摘要：所有非有效 PASS 状态返回 wait 并监听门禁事件，有效 PASS/无强制才允许 complete', () => {
    for (const status of [...DELIVERY_GATE_STATUSES, null]) {
      if (status === 'passed') continue
      const outcome = decisionFor(gateSummary(status, { completionAllowed: false, matchesCurrentSnapshot: false }))
      expect(outcome.decision).toBe('wait')
      expect(outcome.reasonCode.startsWith('delivery_gate_')).toBe(true)
      expect(outcome.wakeEvents).toContain('delivery_gate.changed')
    }
    const passedButStale = decisionFor(
      gateSummary('passed', { matchesCurrentSnapshot: false, completionAllowed: false })
    )
    expect(passedButStale.decision).toBe('wait')
    expect(passedButStale.reasonCode).toBe('delivery_gate_stale')

    const blockedManual = decisionFor(
      gateSummary('blocked', {
        completionAllowed: false,
        matchesCurrentSnapshot: false,
        pendingManualReview: true
      })
    )
    expect(blockedManual.decision).toBe('wait')
    expect(blockedManual.reasonCode).toBe('delivery_gate_blocked')
    expect(blockedManual.requiresHuman).toBe(true)

    const allowed = decisionFor(gateSummary('passed'))
    expect(allowed.decision).toBe('complete')
    expect(allowed.reasonCode).toBe('goal_completed_with_delivery_gate')

    const notRequired = decisionFor(gateSummary(null, { required: false, enforced: false, completionAllowed: false }))
    expect(notRequired.decision).toBe('complete')
    expect(notRequired.reasonCode).toBe('goal_completed')
    expect(decisionFor(undefined).decision).toBe('complete')
  })

  it('即使 DECIDE 被伪造为 complete，唯一 completeSession 入口的实时门禁 guard 也会拒绝并回滚', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-complete-', { 'src/a.txt': 'v1' })
    cleanups.push(workspace.cleanup)
    const root = test.core.tasks.create(
      { title: '完成保护根任务', acceptanceCriteria: [{ content: '交付完整' }] },
      ui()
    )
    const criterionId = test.core.tasks.detail(root.id).criteria[0]!.id
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'development',
        enforced: true,
        requiredChecks: [...DELIVERY_BASE_CHECKS],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    const session = test.core.cognitive.createSession({ rootTaskId: root.id }, fcvm())
    test.core.cognitive.start(session.session.id, undefined, fcvm())
    addProofAndAccept(test.core, root.id, criterionId)
    const run = currentRun(test.core, root.id)
    expect(run.status).toBe('requested')

    const waiting = test.core.cognitive.step(session.session.id, 'step-waiting-gate', fcvm())
    expect(waiting.session.status).toBe('waiting')
    expect(waiting.state?.state.control.lastDecision).toBe('wait')
    expect(waiting.state?.state.control.waitReason).toBe('delivery_gate_requested')

    const originalSummary = test.core.deliveryGate.getCognitiveSummary
    test.core.deliveryGate.getCognitiveSummary = () =>
      gateSummary('passed', {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        pendingManualReview: false,
        completionAllowed: true,
        matchesCurrentSnapshot: true
      })
    let bypassCode: string | null
    try {
      bypassCode = errorCode(() =>
        test.core.cognitive.step(session.session.id, 'step-bypass-decide', fcvm())
      )
    } finally {
      test.core.deliveryGate.getCognitiveSummary = originalSummary
    }
    expect(bypassCode).toBe('DELIVERY_GATE_REQUIRED')
    expect(test.core.cognitive.getSession(session.session.id).session.status).toBe('waiting')

    // 直接 SQL 试图把会话状态改成 completed 也会被迁移内置的第二道防御触发器阻断。
    expect(() =>
      test.core.sqlite
        .prepare("UPDATE cognitive_sessions SET status = 'completed' WHERE id = ?")
        .run(session.session.id)
    ).toThrow(/DELIVERY_GATE_REQUIRED/)
    expect(test.core.cognitive.getSession(session.session.id).session.status).toBe('waiting')

    // 正常路径：真实走完待验证态 → 通过 gate → 才允许 COMPLETE。
    await test.core.deliveryGate.startValidation(run.id, mcp())
    const passed = test.core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: reviewReport(),
        relatedTaskIds: [root.id],
        filePaths: ['src/a.txt'],
        idempotencyKey: 'completion-pass-001'
      },
      mcp()
    )
    expect(passed.status).toBe('passed')
    const completed = test.core.cognitive.step(session.session.id, 'step-complete', fcvm())
    expect(completed.session.status).toBe('completed')
    expect(completed.state?.state.control.lastDecision).toBe('complete')
    const latestCycle = test.core.cognitive.listCycles({ sessionId: session.session.id }).items[0]
    expect(
      latestCycle?.verify.checks.some(
        (check) => check.name === 'delivery_gate_passed' && check.ok
      )
    ).toBe(true)
  })
})
