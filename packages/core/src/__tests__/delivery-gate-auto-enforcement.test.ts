import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { DELIVERY_BASE_CHECKS } from '@flowtask/contracts'
import {
  currentRun,
  findNodeExecutable,
  makeTempDir,
  reviewReport,
  waitFor
} from './delivery-gate-helpers'
import {
  createTestCore,
  fcvm,
  mcp,
  ui,
  useNonEnforcedGateForTest
} from './helpers'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function runGit(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')} 失败`)
  return result.stdout
}

function initGitRepo(dir: string): void {
  runGit(dir, ['init'])
  runGit(dir, ['config', 'user.email', 'gate-auto-test@example.test'])
  runGit(dir, ['config', 'user.name', 'Gate Auto Test'])
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src', 'main.txt'), 'initial\n', 'utf8')
  runGit(dir, ['add', '.'])
  runGit(dir, ['commit', '-m', 'initial'])
}

function readyRoot(core: ReturnType<typeof createTestCore>['core']) {
  const root = core.tasks.create(
    { title: '自动强制事故复现根', acceptanceCriteria: [{ content: '验收标准可核验' }] },
    ui()
  )
  const criterionId = core.tasks.detail(root.id).criteria[0]!.id
  core.evidence.add(
    {
      taskId: root.id,
      criterionId,
      kind: 'note',
      title: '实际验证证据',
      content: '记录真实通过结果，等待交付门禁复核'
    },
    ui()
  )
  core.acceptance.submit(
    {
      taskId: root.id,
      passed: true,
      mode: 'ai_self',
      notes: '任务级工作完成',
      criteriaResults: [{ criterionId, result: 'passed', evidence: '任务验收事实' }]
    },
    ui()
  )
  return root
}

describe('交付门禁无需手动启用的自动强制', () => {
  it('创建根任务即安装默认强制策略；无工作区阻断，唯一仓库自动绑定并自动开始，证据齐全后允许 FCVM 完成', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-auto-', { 'src/main.txt': 'initial\n' })
    cleanups.push(ws.cleanup)
    initGitRepo(ws.path)
    const core = test.core
    const root = readyRoot(core)

    const initial = core.deliveryGate.getOverview(root.id)
    expect(initial.policyOrigin).toBe('automatic')
    expect(initial.policy?.version).toBe(1)
    expect(initial.enforced).toBe(true)
    expect(initial.policy?.requiredChecks).toEqual([...DELIVERY_BASE_CHECKS])
    expect(initial.policy?.commands).toEqual([])
    expect(initial.policy?.workspaceRoot).toBeNull()
    expect(initial.legacyUngated).toBe(false)
    expect(initial.completionAllowed).toBe(false)
    expect(initial.currentRun?.status).toBe('blocked')
    expect(initial.currentRun?.snapshot.workspaceAvailable).toBe(false)
    expect(initial.blockingCodes).toEqual(expect.arrayContaining(['workspace_unbound', 'delivery_gate_blocked']))

    const session = core.cognitive.createSession({ rootTaskId: root.id }, fcvm())
    const waiting = core.cognitive.start(session.session.id, undefined, fcvm())
    expect(waiting.session.status).toBe('waiting')
    expect(waiting.state?.state.control.waitReason).toBe('delivery_gate_blocked')

    // 只绑定真实 Git 仓库，不点击启用策略或开始验证；系统应自动升级工作区并开始新 attempt。
    await core.git.bindRepo({ taskId: root.id, path: ws.path }, ui())
    const startedRun = await waitFor(
      () => core.deliveryGate.getOverview(root.id).currentRun,
      (run) => run?.attempt === 2 && run.status === 'validating',
      10_000
    )
    expect(startedRun).toBeTruthy()
    const bound = core.deliveryGate.getOverview(root.id)
    expect(bound.policy?.workspaceRoot).toBeTruthy()
    expect(bound.policyOrigin).toBe('automatic')
    expect(bound.policy?.version).toBe(2)
    expect(bound.currentRun?.status).toBe('validating')
    expect(core.deliveryGate.getRunDetail(initial.currentRun!.id).status).toBe('stale')
    expect(core.deliveryGate.getRunDetail(initial.currentRun!.id).invalidationReason).toBe('policy_changed')

    const passed = core.deliveryGate.submitReview(
      {
        runId: startedRun!.id,
        snapshotHash: startedRun!.snapshotHash,
        review: reviewReport(),
        relatedTaskIds: [root.id],
        filePaths: ['src/main.txt'],
        idempotencyKey: 'auto-enforcement-pass-001'
      },
      mcp()
    )
    expect(passed.status).toBe('passed')
    expect(core.deliveryGate.getOverview(root.id).completionAllowed).toBe(true)

    const completed = core.cognitive.step(session.session.id, 'after-auto-gate-pass', fcvm())
    expect(completed.session.status).toBe('completed')
    expect(completed.state?.state.control.lastDecision).toBe('complete')
  })

  it('自动开始执行用户明确配置的命令且只执行一次，无需人工 start_validation 或 AI 审查即可完成纯 Runner 策略', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-auto-runner-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const root = readyRoot(core)
    core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'unit_test'],
        optionalChecks: [],
        workspaceRoot: ws.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: [
          {
            checkKey: 'unit_test',
            executable: findNodeExecutable(),
            args: ['-e', 'process.exit(0)'],
            cwd: '.',
            timeoutMs: 10_000,
            maxOutputBytes: 65536
          }
        ]
      },
      ui()
    )
    const run = currentRun(core, root.id)
    expect(run.attempt).toBe(2)

    const passed = await waitFor(
      () => core.deliveryGate.getOverview(root.id).currentRun,
      (value) => value?.status === 'passed',
      10_000
    )
    expect(passed?.executions).toHaveLength(1)
    expect(passed?.executions[0]?.status).toBe('exited')
    expect(core.deliveryGate.getOverview(root.id).completionAllowed).toBe(true)
    expect(
      core.sqlite
        .prepare('SELECT COUNT(*) AS count FROM delivery_gate_runner_executions WHERE run_id = ?')
        .get(run.id)
    ).toEqual({ count: 1 })
  })

  it('子树内唯一 Git 仓库可自动绑定；出现多个不同仓库时不猜测并阻断', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const first = makeTempDir('flowtask-gate-auto-multi-a-', { 'a.txt': 'a' })
    const second = makeTempDir('flowtask-gate-auto-multi-b-', { 'b.txt': 'b' })
    cleanups.push(first.cleanup, second.cleanup)
    initGitRepo(first.path)
    initGitRepo(second.path)
    const core = test.core
    const root = core.tasks.create({ title: '多仓库自动解析根任务' }, ui())
    const childA = core.tasks.create({ title: '仓库 A 任务', parentId: root.id }, ui())
    const childB = core.tasks.create({ title: '仓库 B 任务', parentId: root.id }, ui())

    await core.git.bindRepo({ taskId: childA.id, path: first.path }, ui())
    const unique = core.deliveryGate.getOverview(root.id)
    expect(unique.policyOrigin).toBe('automatic')
    expect(unique.policy?.version).toBe(2)
    expect(unique.policy?.workspaceRoot).toBeTruthy()
    expect(unique.policy?.workspaceRoot?.toLowerCase()).toBe(
      fs.realpathSync.native(first.path).toLowerCase()
    )

    await core.git.bindRepo({ taskId: childB.id, path: second.path }, ui())
    const ambiguous = core.deliveryGate.getOverview(root.id)
    expect(ambiguous.policy?.version).toBe(3)
    expect(ambiguous.policy?.workspaceRoot).toBeNull()
    expect(ambiguous.blockingCodes).toContain('workspace_unbound')
    expect(ambiguous.completionAllowed).toBe(false)
  })

  it('缺配置直接写 completed 被 DB 触发器拒绝；用户明确保存的非强制策略才允许直写', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const core = test.core
    const root = core.tasks.create({ title: '无配置触发器根任务' }, ui())
    const session = core.cognitive.createSession({ rootTaskId: root.id }, fcvm())
    core.cognitive.start(session.session.id, undefined, fcvm())

    core.sqlite.prepare('DELETE FROM delivery_gate_configs WHERE root_task_id = ?').run(root.id)
    expect(() =>
      core.sqlite
        .prepare("UPDATE cognitive_sessions SET status = 'completed' WHERE id = ?")
        .run(session.session.id)
    ).toThrow(/DELIVERY_GATE_REQUIRED/)
    expect(core.cognitive.getSession(session.session.id).session.status).not.toBe('completed')

    const hintedRoot = core.tasks.create({ title: '用户明确仅提示根任务' }, ui())
    const hintedSession = core.cognitive.createSession({ rootTaskId: hintedRoot.id }, fcvm())
    core.cognitive.start(hintedSession.session.id, undefined, fcvm())
    useNonEnforcedGateForTest(core, hintedRoot.id)
    expect(() =>
      core.sqlite
        .prepare("UPDATE cognitive_sessions SET status = 'completed' WHERE id = ?")
        .run(hintedSession.session.id)
    ).not.toThrow()
  })

  it('历史已完成且从未门禁的根任务标记为 legacy_ungated，不补造 PASS；重新打开后自动安装强制策略', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const core = test.core
    const root = readyRoot(core)
    core.sqlite.prepare('DELETE FROM delivery_gate_runs WHERE root_task_id = ?').run(root.id)
    core.sqlite.prepare('DELETE FROM delivery_gate_configs WHERE root_task_id = ?').run(root.id)

    const legacy = core.deliveryGate.getOverview(root.id)
    expect(legacy.legacyUngated).toBe(true)
    expect(legacy.policy).toBeNull()
    expect(legacy.currentRun).toBeNull()
    expect(legacy.completionAllowed).toBe(false)
    expect(legacy.blockingCodes).toContain('legacy_ungated')
    expect(core.deliveryGate.getCognitiveSummary(root.id).completionAllowed).toBe(false)

    core.tasks.update({ taskId: root.id, status: 'pending' }, ui())
    const reopened = core.deliveryGate.getOverview(root.id)
    expect(reopened.legacyUngated).toBe(false)
    expect(reopened.policyOrigin).toBe('automatic')
    expect(reopened.enforced).toBe(true)
  })
})
