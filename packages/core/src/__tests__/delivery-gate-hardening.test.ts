import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import {
  addProofAndAccept,
  createReadyRoot,
  currentRun,
  findNodeExecutable,
  makeTempDir,
  reviewReport,
  saveBasePolicy,
  waitFor
} from './delivery-gate-helpers'
import { createTestCore, errorCode, fcvm, mcp, ui } from './helpers'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function saveManualPolicy(
  core: ReturnType<typeof createTestCore>['core'],
  rootTaskId: string,
  workspaceRoot: string,
  requiredChecks: Array<'manual_review' | 'unit_test'>,
  command?: { executable: string; args: string[] }
): void {
  core.deliveryGate.savePolicy(
    {
      rootTaskId,
      profile: 'custom',
      enforced: true,
      requiredChecks,
      optionalChecks: [],
      workspaceRoot,
      snapshotIncludePaths: [],
      snapshotExcludePaths: [],
      commands: command
        ? [
            {
              checkKey: 'unit_test',
              executable: command.executable,
              args: command.args,
              cwd: '.',
              timeoutMs: 30_000,
              maxOutputBytes: 4096
            }
          ]
        : []
    },
    ui()
  )
}

describe('交付门禁加固回归', () => {
  it('子树外依赖重开会让旧 PASS 失效并让 FCVM 保持等待', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-hardening-ext-dep-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const { rootId } = createReadyRoot(core)
    const external = createReadyRoot(core)
    core.tasks.setDependencies({ taskId: rootId, dependsOnTaskIds: [external.rootId] }, ui())
    saveBasePolicy(core, rootId, ws.path)

    const run = currentRun(core, rootId)
    await core.deliveryGate.startValidation(run.id, mcp())
    const passed = core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: reviewReport(),
        relatedTaskIds: [rootId],
        filePaths: ['src/a.txt'],
        idempotencyKey: 'hardening-external-dependency-pass'
      },
      mcp()
    )
    expect(passed.status).toBe('passed')

    core.tasks.update({ taskId: external.rootId, status: 'pending' }, ui())
    const overview = core.deliveryGate.getOverview(rootId)
    expect(overview.readiness.ready).toBe(false)
    expect(overview.currentRun?.id).toBe(run.id)
    expect(overview.currentRun?.status).toBe('stale')
    expect(overview.currentRun?.evidence.every((item) => !item.valid)).toBe(true)
    expect(overview.completionAllowed).toBe(false)
    expect(core.deliveryGate.listRuns({ rootTaskId: rootId }).items).toHaveLength(3)

    const session = core.cognitive.createSession({ rootTaskId: rootId }, fcvm())
    const started = core.cognitive.start(session.session.id, undefined, fcvm())
    expect(started.session.status).toBe('waiting')
    expect(started.state?.state.control.waitReason).toBe('delivery_gate_stale')
    expect(core.cognitive.getSession(session.session.id).session.status).not.toBe('completed')
  })

  it('完成 guard 在事务内拒绝时，回滚补偿持久化 stale 与终态锁，桌面重验才开新 attempt', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-hardening-rollback-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const { rootId } = createReadyRoot(core)
    saveBasePolicy(core, rootId, ws.path)
    const run = currentRun(core, rootId)
    await core.deliveryGate.startValidation(run.id, mcp())
    const passed = core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: reviewReport(),
        relatedTaskIds: [rootId],
        filePaths: ['src/a.txt'],
        idempotencyKey: 'hardening-guard-rollback-pass'
      },
      mcp()
    )
    expect(passed.status).toBe('passed')

    fs.writeFileSync(path.join(ws.path, 'src/a.txt'), 'changed after pass', 'utf8')
    let code: string | null = null
    try {
      core.context.runWrite(() => core.deliveryGate.assertCompletionAllowed(rootId))
    } catch (error) {
      code = (error as { code?: string }).code ?? 'UNKNOWN'
    }
    expect(code).toBe('DELIVERY_GATE_REQUIRED')
    const old = core.deliveryGate.getRunDetail(run.id)
    expect(old.status).toBe('stale')
    expect(old.invalidatedAt).not.toBeNull()
    expect(old.evidence.every((item) => !item.valid)).toBe(true)
    const held = core.deliveryGate.getOverview(rootId)
    expect(held.currentRun?.attempt).toBe(run.attempt)
    expect(held.currentRun?.status).toBe('stale')
    expect(held.completionAllowed).toBe(false)
    expect(held.revalidationRequired).toBe(true)
    expect(held.autoRevalidationSuppressedReason).toBe('passed')
    const next = core.deliveryGate.retryRun(run.id, ui())
    expect(next.attempt).toBe(3)
    expect(next.status).toBe('requested')
  })

  it('用户策略绑定不能被 move 绕过；恢复自动强制策略后可正常调整层级', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-hardening-move-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const parent = core.tasks.create({ title: '无策略父根' }, ui())
    const gated = createReadyRoot(core)
    saveManualPolicy(core, gated.rootId, ws.path, ['manual_review'])
    expect(currentRun(core, gated.rootId).status).toBe('requested')

    expect(errorCode(() => core.tasks.move({ taskId: gated.rootId, parentId: parent.id }, mcp()))).toBe(
      'DELIVERY_GATE_FORBIDDEN'
    )
    expect(core.tasks.detail(gated.rootId).task.parentId).toBeNull()
    expect(core.deliveryGate.getOverview(gated.rootId).completionAllowed).toBe(false)

    expect(errorCode(() => core.deliveryGate.removePolicy(gated.rootId, mcp()))).toBe(
      'DELIVERY_GATE_FORBIDDEN'
    )
    core.deliveryGate.removePolicy(gated.rootId, ui())
    expect(errorCode(() => core.tasks.move({ taskId: gated.rootId, parentId: parent.id }, ui()))).toBeNull()
    expect(core.tasks.detail(gated.rootId).task.parentId).toBe(parent.id)
  })

  it('顶层根会话受对应根任务的强制门禁约束；门禁通过前不 COMPLETE', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-hardening-child-session-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const { rootId } = createReadyRoot(core)
    const child = core.tasks.create(
      { title: '受同一根策略约束的子任务', parentId: rootId, acceptanceCriteria: [{ content: '子任务交付' }] },
      ui()
    )
    const childCriterion = core.tasks.detail(child.id).criteria[0]!.id
    addProofAndAccept(core, child.id, childCriterion)
    saveManualPolicy(core, rootId, ws.path, ['manual_review'])
    const gateRun = currentRun(core, rootId)

    const childSession = core.cognitive.createSession({ rootTaskId: rootId }, fcvm())
    const waiting = core.cognitive.start(childSession.session.id, undefined, fcvm())
    expect(waiting.session.status).toBe('waiting')
    expect(waiting.state?.state.control.waitReason).toBe('delivery_gate_requested')

    const blocked = await core.deliveryGate.startValidation(gateRun.id, mcp())
    expect(blocked.status).toBe('blocked')
    const passed = core.deliveryGate.submitManualReview(
      {
        runId: gateRun.id,
        snapshotHash: gateRun.snapshotHash,
        decision: 'approved',
        note: '根任务人工审核通过',
        idempotencyKey: 'hardening-child-root-approve'
      },
      ui('reviewer')
    )
    expect(passed.status).toBe('passed')
    const completed = core.cognitive.step(childSession.session.id, 'after-root-gate-pass', fcvm())
    expect(completed.session.status).toBe('completed')
    expect(completed.state?.state.control.lastDecision).toBe('complete')
  })

  it('取消终结后迟到的人工批准被拒绝，桌面重验才创建新 attempt', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-hardening-cancel-manual-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const { rootId } = createReadyRoot(core)
    saveManualPolicy(core, rootId, ws.path, ['manual_review', 'unit_test'], {
      executable: findNodeExecutable(),
      args: ['-e', 'setTimeout(() => {}, 30000)']
    })
    const run = currentRun(core, rootId)
    await core.deliveryGate.startValidation(run.id, mcp())
    const cancelled = core.deliveryGate.cancelValidation(run.id, mcp())
    expect(cancelled.status).toBe('blocked')
    const cancelledOverview = core.deliveryGate.getOverview(rootId)
    expect(cancelledOverview.revalidationRequired).toBe(true)
    expect(cancelledOverview.autoRevalidationSuppressedReason).toBe('cancelled')
    expect(cancelledOverview.currentRun?.status).toBe('blocked')
    expect(
      cancelledOverview.currentRun?.checks.find((check) => check.checkKey === 'manual_review')
    ).toMatchObject({ status: 'blocked', details: { code: 'cancelled' } })
    await waitFor(
      () => core.deliveryGate.getRunDetail(run.id),
      (detail) => detail.executions.every((execution) => execution.status !== 'running'),
      10_000
    )

    expect(
      errorCode(() =>
        core.deliveryGate.submitManualReview(
          {
            runId: run.id,
            snapshotHash: run.snapshotHash,
            decision: 'approved',
            note: '取消后迟到的人工审核',
            idempotencyKey: 'hardening-cancel-then-approve'
          },
          ui('reviewer')
        )
      )
    ).toBe('STATE_CONFLICT')
    const cancelDetail = core.deliveryGate.getRunDetail(run.id)
    expect(cancelDetail.status).toBe('blocked')
    expect(cancelDetail.checks.find((check) => check.checkKey === 'unit_test')?.status).toBe('blocked')

    const retried = core.deliveryGate.retryRun(run.id, ui())
    expect(retried.attempt).toBe(3)
    expect(retried.status).toBe('requested')
    expect(core.deliveryGate.getRunDetail(run.id).status).toBe('stale')
    expect(core.deliveryGate.getOverview(rootId).autoRevalidationSuppressedReason).toBeNull()
    // 新 attempt 会被自动启动，测试结束前取消它，避免运行中的子进程占住临时工作区。
    core.deliveryGate.cancelValidation(retried.id, mcp())
    await waitFor(
      () => core.deliveryGate.getRunDetail(retried.id),
      (detail) => detail.executions.every((execution) => execution.status !== 'running'),
      10_000
    )
  })

  it('恢复会阻断 validating 但无 running execution 的未启动验证，并允许重试成功', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-hardening-recover-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const { rootId } = createReadyRoot(core)
    saveManualPolicy(core, rootId, ws.path, ['unit_test'], {
      executable: findNodeExecutable(),
      args: ['-e', 'process.exit(0)']
    })
    const run = currentRun(core, rootId)
    // 模拟 startValidation 提交 validating 后、advanceValidation 建 execution 前崩溃。
    core.sqlite
      .prepare("UPDATE delivery_gate_runs SET status = 'validating', revision = revision + 1 WHERE id = ?")
      .run(run.id)

    const events: DomainEvent[] = []
    const off = core.onDomainEvent((event) => events.push(event))
    core.deliveryGate.recover()
    const recovered = core.deliveryGate.getRunDetail(run.id)
    expect(recovered.status).toBe('blocked')
    expect(recovered.checks.find((check) => check.checkKey === 'unit_test')?.status).toBe('blocked')
    expect(recovered.checks.find((check) => check.checkKey === 'unit_test')?.details?.code).toBe(
      'runner_interrupted'
    )
    expect(
      events.some(
        (event) =>
          event.type === 'delivery_gate.changed' &&
          event.action === 'delivery_gate.interrupted' &&
          event.scopeTaskIds?.includes(rootId)
      )
    ).toBe(true)

    const retried = core.deliveryGate.retryRun(run.id, ui())
    expect(retried.status).toBe('requested')
    events.length = 0
    await core.deliveryGate.startValidation(retried.id, mcp())
    const passed = await waitFor(
      () => core.deliveryGate.getRunDetail(retried.id),
      (detail) => detail.status === 'passed',
      10_000
    )
    expect(passed.status).toBe('passed')
    const checkEvents = events.filter(
      (event) => event.type === 'delivery_gate.changed' && event.action === 'delivery_gate.check_changed'
    )
    expect(checkEvents.length).toBeGreaterThan(0)
    expect(checkEvents.every((event) => event.scopeTaskIds?.includes(rootId))).toBe(true)
    off()
  })

  it('requirement_coverage 与真实验收要求绑定，无关 not_applicable 报告失败', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-hardening-requirement-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const { rootId } = createReadyRoot(core)
    saveBasePolicy(core, rootId, ws.path)
    const run = currentRun(core, rootId)
    const request = core.deliveryGate.getRequest({ runId: run.id })
    expect(request?.requirementChecklist).toContain('验收标准可核验')

    await core.deliveryGate.startValidation(run.id, mcp())
    const failed = core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: reviewReport({
          requirements: [{ requirement: '无关项', status: 'not_applicable' }]
        }),
        relatedTaskIds: [rootId],
        filePaths: ['src/a.txt'],
        idempotencyKey: 'hardening-unrelated-requirement-report'
      },
      mcp()
    )
    expect(failed.status).toBe('repair_required')
    expect(failed.checks.find((check) => check.checkKey === 'code_review')?.status).toBe('passed')
    const coverage = failed.checks.find((check) => check.checkKey === 'requirement_coverage')
    expect(coverage?.status).toBe('failed')
    expect(coverage?.summary).toContain('验收标准可核验')
    expect(failed.repairs.some((repair) => repair.checkId === coverage?.id)).toBe(true)
  })
})
