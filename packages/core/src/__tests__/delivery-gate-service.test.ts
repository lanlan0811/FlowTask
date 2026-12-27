import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DELIVERY_BASE_CHECKS,
  type DeliveryGateRunDetail,
  type SubmitDeliveryReviewInput
} from '@flowtask/contracts'
import {
  bugfixReport,
  createReadyRoot,
  currentRun,
  findNodeExecutable,
  makeTempDir,
  reviewReport,
  saveBasePolicy,
  waitFor
} from './delivery-gate-helpers'
import { createTestCore, errorCode, mcp, rest, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

interface BaseFlow {
  test: TestCore
  workspaceRoot: string
  rootId: string
  run: DeliveryGateRunDetail
}

function setupBaseFlow(files: Record<string, string> = { 'src/a.txt': 'v1' }): BaseFlow {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  const workspace = makeTempDir('flowtask-gate-service-', files)
  cleanups.push(workspace.cleanup)
  const { rootId } = createReadyRoot(test.core)
  saveBasePolicy(test.core, rootId, workspace.path)
  return { test, workspaceRoot: workspace.path, rootId, run: currentRun(test.core, rootId) }
}

function reviewInput(
  flow: BaseFlow,
  idempotencyKey: string,
  overrides: Partial<SubmitDeliveryReviewInput> = {}
): SubmitDeliveryReviewInput {
  return {
    runId: flow.run.id,
    snapshotHash: flow.run.snapshotHash,
    summary: '外部 AI 交付审查',
    review: reviewReport(),
    relatedTaskIds: [flow.rootId],
    filePaths: ['src/a.txt'],
    idempotencyKey,
    ...overrides
  }
}

async function startFlow(flow: BaseFlow): Promise<DeliveryGateRunDetail> {
  return await flow.test.core.deliveryGate.startValidation(flow.run.id, mcp())
}

describe('交付门禁服务、幂等、失效与修复闭环', () => {
  it('验证从 requested 开始，AI 报告必须完整；只有 evaluator 产生 PASS 且重复提交幂等', async () => {
    const flow = setupBaseFlow()
    const core = flow.test.core
    expect(flow.run.status).toBe('requested')
    expect(core.deliveryGate.getOverview(flow.rootId).completionAllowed).toBe(false)

    await startFlow(flow)
    expect(core.deliveryGate.getRunDetail(flow.run.id).status).toBe('validating')
    // 重复 start 不产生新运行且不报错。
    await core.deliveryGate.startValidation(flow.run.id, mcp())
    // 默认自动策略先产生了一次未绑定工作区的阻断 attempt；配置用户策略后
    // 自动生成当前 attempt。重复 start 不能再增加运行。
    expect(core.deliveryGate.listRuns({ rootTaskId: flow.rootId }).items).toHaveLength(2)

    // 确定性/core 检查不允许外部 AI 自报证据。
    expect(
      errorCode(() =>
        core.deliveryGate.submitCheckResult(
          {
            runId: flow.run.id,
            snapshotHash: flow.run.snapshotHash,
            checkKey: 'task_tree',
            reportedStatus: 'passed',
            evidenceType: 'ai_review',
            summary: '自报',
            report: reviewReport(),
            relatedTaskIds: [],
            filePaths: [],
            idempotencyKey: 'forged-0001'
          },
          mcp()
        )
      )
    ).toBe('DELIVERY_GATE_FORBIDDEN')

    const firstInput = reviewInput(flow, 'review-0001')
    const passed = core.deliveryGate.submitReview(firstInput, mcp())
    expect(passed.status).toBe('passed')
    expect(passed.outcome).toBe('passed')
    expect(passed.checks.every((check) => check.status === 'passed')).toBe(true)
    expect(passed.evidence.filter((item) => item.evidenceType === 'ai_review')).toHaveLength(2)
    expect(passed.evidence.every((item) => item.contentHash.length === 64)).toBe(true)
    expect(core.deliveryGate.getOverview(flow.rootId).completionAllowed).toBe(true)
    const evidenceCount = passed.evidence.length

    // 幂等重试即使运行已 PASS 也应返回原结果，不重复写证据。
    const replay = core.deliveryGate.submitReview(firstInput, mcp())
    expect(replay.status).toBe('passed')
    expect(replay.evidence).toHaveLength(evidenceCount)
    expect(
      errorCode(() =>
        core.deliveryGate.submitReview(
          { ...firstInput, review: reviewReport({ summary: '同 key 不同内容' }) },
          mcp()
        )
      )
    ).toBe('DELIVERY_GATE_IDEMPOTENCY_CONFLICT')

    const request = core.deliveryGate.getRequest({ runId: flow.run.id })
    expect(request?.requiredChecks.map((item) => item.checkKey)).toContain('code_review')
    expect(request?.instructions.join('\n')).toContain('只有明确 PASSED')
  })

  it('PASS 后代码快照变化使旧 PASS 与证据失效但不自动重开，桌面重新验证才创建新 attempt', async () => {
    const flow = setupBaseFlow()
    const core = flow.test.core
    await startFlow(flow)
    const passed = core.deliveryGate.submitReview(reviewInput(flow, 'review-0002'), mcp())
    expect(passed.status).toBe('passed')
    const oldEvidenceIds = passed.evidence.map((item) => item.id)

    fs.writeFileSync(path.join(flow.workspaceRoot, 'src/a.txt'), 'changed after pass', 'utf8')
    const synced = core.deliveryGate.syncForRoot(flow.rootId)
    expect(synced?.id).toBe(flow.run.id)
    expect(synced?.status).toBe('stale')

    const old = core.deliveryGate.getRunDetail(flow.run.id)
    expect(old.status).toBe('stale')
    expect(old.outcome).toBe('passed')
    expect(old.invalidationReason).toBe('snapshot_changed')
    expect(old.evidence.every((item) => item.valid === false)).toBe(true)
    expect(old.evidence.map((item) => item.id)).toEqual(oldEvidenceIds)
    const afterInvalidation = core.deliveryGate.getOverview(flow.rootId)
    expect(afterInvalidation.completionAllowed).toBe(false)
    expect(afterInvalidation.revalidationRequired).toBe(true)
    expect(afterInvalidation.autoRevalidationSuppressedReason).toBe('passed')
    expect(afterInvalidation.currentRun?.attempt).toBe(flow.run.attempt)
    expect(afterInvalidation.currentRun?.status).toBe('stale')
    expect(afterInvalidation.snapshotMatches).toBe(false)

    // 旧 run 的迟到报告不能写入，也不能借事件自动创建新 attempt。
    expect(
      errorCode(() =>
        core.deliveryGate.submitReview(reviewInput(flow, 'late-report-001'), mcp())
      )
    ).toBe('DELIVERY_GATE_STALE')
    expect(core.deliveryGate.listRuns({ rootTaskId: flow.rootId }).items).toHaveLength(flow.run.attempt)

    // 只有桌面显式重验才开启一个完整的新 attempt。
    const retried = core.deliveryGate.retryRun(flow.run.id, ui())
    expect(retried.attempt).toBe(flow.run.attempt + 1)
    expect(retried.status).toBe('requested')
    const retriedOverview = core.deliveryGate.getOverview(flow.rootId)
    expect(retriedOverview.snapshotMatches).toBe(true)
    expect(retriedOverview.autoRevalidationSuppressedReason).toBeNull()
  })

  it('验证过程中快照变化：报告不能通过，运行自动失效并由新快照重新请求', async () => {
    const flow = setupBaseFlow()
    const core = flow.test.core
    await startFlow(flow)
    fs.writeFileSync(path.join(flow.workspaceRoot, 'src/a.txt'), 'mutated during validation', 'utf8')
    const returned = core.deliveryGate.submitReview(reviewInput(flow, 'race-review-001'), mcp())
    expect(returned.status).toBe('stale')
    expect(returned.outcome).toBeNull()
    expect(returned.evidence.every((item) => item.valid === false)).toBe(true)
    const current = core.deliveryGate.getOverview(flow.rootId).currentRun!
    expect(current.attempt).toBe(3)
    expect(current.status).toBe('requested')
    expect(current.snapshotHash).not.toBe(flow.run.snapshotHash)
  })

  it('失败进入 repair_required：关联原任务问题，不重置任务树；修复后新 attempt 可重新验证通过', async () => {
    const flow = setupBaseFlow()
    const core = flow.test.core
    await startFlow(flow)
    const failedReview = reviewReport({
      conclusion: 'fail',
      findings: [
        {
          title: '功能遗漏',
          severity: 'blocker',
          location: 'src/a.txt:1',
          rationale: '核心行为未完成',
          suggestedFix: '补齐行为并增加回归测试'
        }
      ]
    })
    const failed = core.deliveryGate.submitReview(
      reviewInput(flow, 'fail-review-001', { review: failedReview }),
      mcp()
    )
    expect(failed.status).toBe('repair_required')
    expect(failed.outcome).toBe('failed')
    expect(failed.repairs).toHaveLength(2)
    for (const repair of failed.repairs) {
      expect(repair.targetTaskId).toBe(flow.rootId)
      expect(repair.wasTaskCreated).toBe(false)
      expect(repair.filePaths).toEqual(['src/a.txt'])
      expect(repair.issueId).toBeTruthy()
    }
    const repair = failed.repairs[0]!
    expect(core.tasks.detail(flow.rootId).task.status).toBe('completed')
    expect(core.tasks.detail(flow.rootId).issues.some((issue) => issue.id === repair.issueId && issue.status === 'open')).toBe(true)
    expect(core.deliveryGate.getOverview(flow.rootId).readiness.ready).toBe(false)

    // 重复协调/恢复不得重复生成修复项。
    core.deliveryGate.recover()
    expect(core.deliveryGate.getRunDetail(flow.run.id).repairs).toHaveLength(2)
    expect(
      core.sqlite.prepare('SELECT COUNT(*) AS count FROM tasks WHERE parent_id = ?').get(flow.rootId)
    ).toEqual({ count: 0 })

    for (const item of failed.repairs) {
      core.issues.verify(
        { issueId: item.issueId!, passed: true, mode: 'ai_self', notes: '已修复并复验', results: [] },
        mcp()
      )
    }
    const next = core.deliveryGate.getOverview(flow.rootId).currentRun!
    expect(next.attempt).toBe(3)
    expect(next.status).toBe('requested')
    expect(next.snapshotHash).not.toBe(flow.run.snapshotHash)

    await core.deliveryGate.startValidation(next.id, mcp())
    const secondFlow: BaseFlow = { ...flow, run: next }
    const passed = core.deliveryGate.submitReview(reviewInput(secondFlow, 'pass-review-002'), mcp())
    expect(passed.status).toBe('passed')
    const history = core.deliveryGate.listRuns({ rootTaskId: flow.rootId }).items
    expect(history.map((item) => item.attempt)).toEqual([3, 2, 1])
    expect(history[1]?.outcome).toBe('failed')
  })

  it('失败项无法关联现有任务时创建 pending 修复任务，并以 repair_required 进入闭环', async () => {
    const flow = setupBaseFlow()
    const core = flow.test.core
    await startFlow(flow)
    const failed = core.deliveryGate.submitReview(
      reviewInput(flow, 'fail-unlinked-001', {
        relatedTaskIds: [],
        review: reviewReport({
          conclusion: 'fail',
          findings: [
            { title: '构建失败', severity: 'blocker', location: 'src/a.txt', rationale: '构建错误', suggestedFix: '修复构建' }
          ]
        })
      }),
      mcp()
    )
    expect(failed.status).toBe('repair_required')
    const repair = failed.repairs[0]!
    expect(repair.wasTaskCreated).toBe(true)
    const repairTask = core.tasks.detail(repair.targetTaskId!)
    expect(repairTask.task.parentId).toBe(flow.rootId)
    expect(repairTask.task.status).toBe('pending')
    expect(repairTask.task.tags).toContain('delivery-gate-repair')
    expect(core.deliveryGate.getOverview(flow.rootId).readiness.ready).toBe(false)
  })

  it('人工审核只能由 UI 提交，待审时 blocked，批准后才 PASS；AI/MCP 不能代审', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-manual-', { 'a.txt': 'manual' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'manual_review'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    expect(test.core.deliveryGate.getRunDetail(run.id).status).toBe('blocked')
    expect(test.core.deliveryGate.getRunDetail(run.id).checks.find((check) => check.checkKey === 'manual_review')?.status).toBe('blocked')

    const manualInput = {
      runId: run.id,
      snapshotHash: run.snapshotHash,
      decision: 'approved' as const,
      note: '用户已核对交付结果'
    }
    expect(errorCode(() => test.core.deliveryGate.submitManualReview(manualInput, mcp()))).toBe(
      'DELIVERY_GATE_FORBIDDEN'
    )
    expect(test.core.deliveryGate.getRunDetail(run.id).status).toBe('blocked')

    const approved = test.core.deliveryGate.submitManualReview(manualInput, ui('reviewer'))
    expect(approved.status).toBe('passed')
    expect(approved.checks.find((check) => check.checkKey === 'manual_review')?.status).toBe('passed')
    const manualEvidence = approved.evidence.find((item) => item.evidenceType === 'manual')!
    expect(manualEvidence.source).toBe('ui')
    expect(manualEvidence.createdBy).toBe('reviewer')
  })

  it('真实 DeliveryRunner 执行通过才 PASS，真实非零退出码导致 repair_required 且不提前通过', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-runner-service-', { 'run.txt': 'runner' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    const node = findNodeExecutable()
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'unit_test'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'unit_test',
            executable: node,
            args: ['-e', "console.log('gate-runner-output'); process.exit(0)"],
            cwd: '.',
            timeoutMs: 5000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    const completed = await waitFor(
      () => test.core.deliveryGate.getRunDetail(run.id),
      (value) => value.status === 'passed',
      15000
    )
    expect(completed.checks.find((check) => check.checkKey === 'unit_test')?.exitCode).toBe(0)
    expect(completed.executions).toHaveLength(1)
    expect(completed.executions[0]?.status).toBe('exited')
    expect(completed.executions[0]?.exitCode).toBe(0)
    const log = test.core.deliveryGate.getExecutionLog(completed.executions[0]!.id)
    expect(log.stdout).toContain('gate-runner-output')
    expect(test.core.deliveryGate.getOverview(rootId).completionAllowed).toBe(true)
  })

  it('Runner 真实非零退出码记录为 failed 并进入 repair_required，不能提前通过', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-runner-fail-', { 'run.txt': 'runner-fail' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    const node = findNodeExecutable()
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'unit_test'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'unit_test',
            executable: node,
            args: ['-e', "process.stderr.write('real-runner-failure'); process.exit(4)"],
            cwd: '.',
            timeoutMs: 5000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    const failed = await waitFor(
      () => test.core.deliveryGate.getRunDetail(run.id),
      (value) => value.status === 'repair_required',
      15000
    )
    expect(failed.outcome).toBe('failed')
    expect(failed.checks.find((check) => check.checkKey === 'unit_test')?.status).toBe('failed')
    expect(failed.checks.find((check) => check.checkKey === 'unit_test')?.exitCode).toBe(4)
    expect(failed.executions[0]?.exitCode).toBe(4)
    expect(failed.repairs.length).toBeGreaterThan(0)
    expect(test.core.deliveryGate.getOverview(rootId).completionAllowed).toBe(false)
  })

  it('Runner 执行期间修改工作区后，即使退出码为 0 也不能 PASS，旧 run 失效并请求新 attempt', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-runner-race-', { 'run.txt': 'before' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    const node = findNodeExecutable()
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'unit_test'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'unit_test',
            executable: node,
            args: ["-e", "require('fs').writeFileSync('run.txt','changed-during-run'); console.log('done')"],
            cwd: '.',
            timeoutMs: 5000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    const stale = await waitFor(
      () => test.core.deliveryGate.getRunDetail(run.id),
      (value) => value.status === 'stale',
      15000
    )
    expect(stale.outcome).toBeNull()
    expect(stale.evidence.every((item) => item.valid === false)).toBe(true)
    const current = test.core.deliveryGate.getOverview(rootId).currentRun!
    expect(current.attempt).toBe(3)
    // 新 attempt 会被系统自动开始，不再停在 requested 等人工点击。
    expect(['requested', 'validating']).toContain(current.status)
    expect(current.snapshotHash).not.toBe(run.snapshotHash)
    if (current.status === 'requested' || current.status === 'validating') {
      test.core.deliveryGate.cancelValidation(current.id, mcp())
      await waitFor(
        () => test.core.deliveryGate.getRunDetail(current.id),
        (value) => value.executions.every((execution) => execution.status !== 'running'),
        10_000
      )
    }
  })

  it('bugfix profile：真实回归命令通过且结构化修复报告完整后才 PASS，限制说明不可伪造', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-bugfix-', { 'bug.txt': 'fix' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    const node = findNodeExecutable()
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'bugfix',
        enforced: true,
        requiredChecks: [...DELIVERY_BASE_CHECKS, 'regression_test'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'regression_test',
            executable: node,
            args: ['-e', 'process.exit(0)'],
            cwd: '.',
            timeoutMs: 5000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    await waitFor(
      () => test.core.deliveryGate.getRunDetail(run.id),
      (value) => value.executions.length === 1 && value.executions[0]?.status === 'exited',
      15000
    )
    const beforeReport = test.core.deliveryGate.getRunDetail(run.id)
    expect(beforeReport.status).toBe('validating')
    expect(beforeReport.checks.find((check) => check.checkKey === 'regression_test')?.status).toBe('pending')
    test.core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: reviewReport(),
        relatedTaskIds: [rootId],
        filePaths: ['bug.txt'],
        idempotencyKey: 'bugfix-review-001'
      },
      mcp()
    )
    const report = bugfixReport({
      preFixEvidence: {
        available: false,
        reason: '修复前 RED 日志未保留',
        alternativeVerification: '修复后回归命令与关联验收通过'
      }
    })
    const passed = test.core.deliveryGate.submitCheckResult(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        checkKey: 'regression_test',
        reportedStatus: 'passed',
        evidenceType: 'regression',
        summary: '修复后回归验证通过',
        report,
        relatedTaskIds: [rootId],
        filePaths: ['bug.txt'],
        idempotencyKey: 'bugfix-regression-001'
      },
      mcp()
    )
    expect(passed.status).toBe('passed')
    expect(passed.checks.find((check) => check.checkKey === 'regression_test')?.status).toBe('passed')
    expect(passed.evidence.filter((item) => item.evidenceType === 'regression')).toHaveLength(1)
    expect(passed.evidence.filter((item) => item.evidenceType === 'deterministic')).toHaveLength(1)
  })

  it('来源无关触发：MCP/REST 写任务与验收，即使不经 MCP 自动会话路径也会生成 requested 门禁', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-sources-', { 'a.txt': 'source' })
    cleanups.push(workspace.cleanup)
    const root = test.core.tasks.create(
      { title: '来源无关触发根', acceptanceCriteria: [{ content: '完成' }] },
      ui()
    )
    const criterion = test.core.tasks.detail(root.id).criteria[0]!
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
    test.core.evidence.add(
      { taskId: root.id, criterionId: criterion.id, kind: 'note', title: '证据', content: 'rest 写入' },
      rest()
    )
    test.core.acceptance.submit(
      {
        taskId: root.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: criterion.id, result: 'passed', evidence: '通过' }]
      },
      mcp()
    )
    const overview = test.core.deliveryGate.getOverview(root.id)
    expect(overview.currentRun?.status).toBe('requested')
    expect(overview.currentRun?.attempt).toBe(1)
  })

  it('运行中 execution 在恢复时标记 interrupted/blocked，绝不成为 PASS；重试生成新 attempt', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-recovery-', { 'a.txt': 'recover' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    const node = findNodeExecutable()
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'unit_test'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'unit_test',
            executable: node,
            args: ['-e', 'setTimeout(() => {}, 60000)'],
            cwd: '.',
            timeoutMs: 70000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    const running = test.core.deliveryGate.getRunDetail(run.id)
    expect(running.status).toBe('validating')
    expect(running.executions[0]?.status).toBe('running')

    test.core.deliveryGate.recover()
    const recovered = test.core.deliveryGate.getRunDetail(run.id)
    expect(recovered.status).toBe('blocked')
    expect(recovered.outcome).toBe('blocked')
    expect(recovered.checks.find((check) => check.checkKey === 'unit_test')?.status).toBe('blocked')
    expect(recovered.checks.find((check) => check.checkKey === 'unit_test')?.details?.code).toBe('runner_interrupted')
    expect(recovered.executions[0]?.status).toBe('interrupted')
    expect(test.core.deliveryGate.getOverview(rootId).completionAllowed).toBe(false)
    await waitFor(
      () => test.core.deliveryGate.getRunDetail(run.id),
      (value) => value.executions[0]?.status === 'interrupted',
      5000
    )

    const retried = test.core.deliveryGate.retryRun(run.id, ui())
    expect(retried.attempt).toBe(3)
    expect(retried.status).toBe('requested')
    expect(test.core.deliveryGate.getRunDetail(run.id).status).toBe('stale')
    expect(
      test.core.sqlite
        .prepare("SELECT COUNT(*) AS count FROM delivery_gate_runner_executions WHERE run_id = ? AND status = 'interrupted'")
        .get(run.id)
    ).toEqual({ count: 1 })
  })

  it('取消验证把在跑状态置 blocked 并保留执行记录；不把取消当作通过', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-cancel-', { 'a.txt': 'cancel' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    const node = findNodeExecutable()
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'unit_test'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'unit_test',
            executable: node,
            args: ['-e', 'setTimeout(() => {}, 60000)'],
            cwd: '.',
            timeoutMs: 70000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    const cancelled = test.core.deliveryGate.cancelValidation(run.id, mcp())
    expect(cancelled.status).toBe('blocked')
    expect(cancelled.outcome).toBe('blocked')
    expect(test.core.deliveryGate.getOverview(rootId).completionAllowed).toBe(false)
    await waitFor(
      () => test.core.deliveryGate.getRunDetail(run.id),
      (value) => value.executions[0]?.status === 'cancelled',
      5000
    )
  })

  it('策略版本变化使旧 PASS/证据失效并产生新 attempt；恢复自动默认仅 UI 且仍强制并保留历史', async () => {
    const flow = setupBaseFlow()
    const core = flow.test.core
    await startFlow(flow)
    const passed = core.deliveryGate.submitReview(reviewInput(flow, 'policy-change-review-001'), mcp())
    expect(passed.status).toBe('passed')
    expect(core.deliveryGate.getOverview(flow.rootId).completionAllowed).toBe(true)
    const oldEvidenceIds = passed.evidence.map((item) => item.id)

    const changed = saveBasePolicy(core, flow.rootId, flow.workspaceRoot)
    expect(changed.version).toBe(3)
    const synced = core.deliveryGate.syncForRoot(flow.rootId)
    expect(synced?.attempt).toBe(3)
    expect(synced?.status).toBe('requested')
    const old = core.deliveryGate.getRunDetail(flow.run.id)
    expect(old.status).toBe('stale')
    expect(old.invalidationReason).toBe('policy_changed')
    expect(old.evidence.every((item) => item.valid === false)).toBe(true)
    expect(old.evidence.map((item) => item.id)).toEqual(oldEvidenceIds)
    expect(core.deliveryGate.getOverview(flow.rootId).completionAllowed).toBe(false)

    expect(errorCode(() => core.deliveryGate.removePolicy(flow.rootId, mcp()))).toBe(
      'DELIVERY_GATE_FORBIDDEN'
    )
    const removed = core.deliveryGate.removePolicy(flow.rootId, ui())
    expect(removed.policy).not.toBeNull()
    expect(removed.policyOrigin).toBe('automatic')
    expect(removed.enforced).toBe(true)
    expect(removed.completionAllowed).toBe(false)
    expect(removed.currentRun?.status).toBe('blocked')
    expect(removed.blockingCodes).toContain('workspace_unbound')
    expect(core.deliveryGate.listRuns({ rootTaskId: flow.rootId }).items).toHaveLength(4)
  })

  it('根任务删除使旧 PASS 失效且历史 run 仍可读取，不重建任务', async () => {
    const flow = setupBaseFlow()
    const core = flow.test.core
    await startFlow(flow)
    expect(core.deliveryGate.submitReview(reviewInput(flow, 'deleted-root-review-001'), mcp()).status).toBe(
      'passed'
    )
    core.tasks.deleteTask({ taskId: flow.rootId }, ui())
    expect(core.deliveryGate.syncForRoot(flow.rootId)).toBeNull()
    const old = core.deliveryGate.getRunDetail(flow.run.id)
    expect(old.status).toBe('stale')
    expect(old.outcome).toBe('passed')
    expect(old.invalidationReason).toBe('root_task_missing')
    expect(old.evidence.every((item) => item.valid === false)).toBe(true)
    expect(core.deliveryGate.listRuns({ rootTaskId: flow.rootId }).items).toHaveLength(2)
    expect(() => core.tasks.detail(flow.rootId)).toThrow()
  })

  it('人工审核拒绝进入修复闭环；重复 start 不重复执行同一条真实命令', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspace = makeTempDir('flowtask-gate-manual-reject-', { 'a.txt': 'manual-reject' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(test.core)
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'manual_review'],
        optionalChecks: [],
        workspaceRoot: workspace.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    const run = currentRun(test.core, rootId)
    await test.core.deliveryGate.startValidation(run.id, mcp())
    const rejected = test.core.deliveryGate.submitManualReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        decision: 'rejected',
        note: '人工核对发现交付遗漏'
      },
      ui('reviewer')
    )
    expect(rejected.status).toBe('repair_required')
    expect(rejected.outcome).toBe('failed')
    expect(rejected.checks.find((check) => check.checkKey === 'manual_review')?.status).toBe('failed')
    expect(rejected.repairs).toHaveLength(1)
    const repair = rejected.repairs[0]!
    expect(repair.wasTaskCreated).toBe(true)
    const repairTask = test.core.tasks.detail(repair.targetTaskId!)
    expect(repairTask.task.parentId).toBe(rootId)
    expect(repairTask.task.status).toBe('pending')
    expect(test.core.deliveryGate.getOverview(rootId).completionAllowed).toBe(false)
    expect(test.core.issues.list({ taskId: repair.targetTaskId!, status: 'open' }).items.length).toBeGreaterThan(0)

    const test2 = createTestCore()
    cleanups.push(test2.cleanup)
    const workspace2 = makeTempDir('flowtask-gate-double-start-', { 'a.txt': 'double-start' })
    cleanups.push(workspace2.cleanup)
    const root2 = createReadyRoot(test2.core)
    test2.core.deliveryGate.savePolicy(
      {
        rootTaskId: root2.rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'unit_test'],
        optionalChecks: [],
        workspaceRoot: workspace2.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'unit_test',
            executable: findNodeExecutable(),
            args: ['-e', 'setTimeout(() => {}, 120)'],
            cwd: '.',
            timeoutMs: 30000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run2 = currentRun(test2.core, root2.rootId)
    await Promise.all([
      test2.core.deliveryGate.startValidation(run2.id, mcp()),
      test2.core.deliveryGate.startValidation(run2.id, mcp())
    ])
    const detail2 = test2.core.deliveryGate.getRunDetail(run2.id)
    expect(detail2.executions).toHaveLength(1)
    const completed = await waitFor(
      () => test2.core.deliveryGate.getRunDetail(run2.id),
      (value) => value.status === 'passed' || value.status === 'blocked' || value.status === 'failed',
      10000
    )
    expect(completed.status).toBe('passed')
    expect(completed.executions).toHaveLength(1)
  })
})
