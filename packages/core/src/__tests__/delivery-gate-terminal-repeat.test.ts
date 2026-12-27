import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore } from '..'
import {
  makeTempDir,
  waitFor
} from './delivery-gate-helpers'
import { createTestCore, ui } from './helpers'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function addEvidence(core: ReturnType<typeof createTestCore>['core'], taskId: string, title: string): void {
  core.evidence.add(
    {
      taskId,
      kind: 'note',
      title,
      content: '交付通过后新增的普通证据，不应触发新一轮交付验证'
    },
    ui()
  )
}

describe('交付门禁终态不因后续事件自动重开', () => {
  it('通过后修改工作区并发生任务事件，只使旧通过失效，不自动创建下一轮', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-terminal-pass-', { 'src/main.txt': 'v1\n' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const root = core.tasks.create(
      { title: '门禁通过后稳定性复现', acceptanceCriteria: [{ content: '完成真实交付' }] },
      ui()
    )
    const criterionId = core.tasks.detail(root.id).criteria[0]!.id
    core.evidence.add(
      { taskId: root.id, criterionId, kind: 'note', title: '完成证据', content: '可复核证据' },
      ui()
    )
    core.acceptance.submit(
      {
        taskId: root.id,
        passed: true,
        mode: 'ai_self',
        notes: '任务工作完成',
        criteriaResults: [{ criterionId, result: 'passed', evidence: '验收事实' }]
      },
      ui()
    )
    // 只要求可自动判定的核心检查，让改前版本稳定走到真实 passed，再验证终态。
    core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'evidence_coverage'],
        optionalChecks: [],
        workspaceRoot: ws.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    const passed = await waitFor(
      () => core.deliveryGate.getOverview(root.id).currentRun,
      (run) => run?.status === 'passed',
      10_000
    )
    expect(core.deliveryGate.getOverview(root.id).completionAllowed).toBe(true)
    const runCountAfterPass = core.deliveryGate.listRuns({ rootTaskId: root.id }).items.length

    fs.writeFileSync(path.join(ws.path, 'src', 'main.txt'), 'v2\n', 'utf8')
    addEvidence(core, root.id, '通过后新增备注')
    await new Promise((resolve) => setTimeout(resolve, 250))

    const overview = core.deliveryGate.getOverview(root.id)
    expect(overview.completionAllowed).toBe(false)
    expect(overview.currentRun?.id).toBe(passed!.id)
    expect(overview.currentRun?.status).toBe('stale')
    expect(core.deliveryGate.listRuns({ rootTaskId: root.id }).items).toHaveLength(runCountAfterPass)
  })

  it('手动取消后在文件变化与事件到来时保持取消终态，不自动创建下一轮', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-terminal-cancel-', { 'src/main.txt': 'v1\n' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const root = core.tasks.create(
      { title: '门禁取消后稳定性复现', acceptanceCriteria: [{ content: '完成真实交付' }] },
      ui()
    )
    const criterionId = core.tasks.detail(root.id).criteria[0]!.id
    core.evidence.add(
      { taskId: root.id, criterionId, kind: 'note', title: '完成证据', content: '可复核证据' },
      ui()
    )
    core.acceptance.submit(
      {
        taskId: root.id,
        passed: true,
        mode: 'ai_self',
        notes: '任务工作完成',
        criteriaResults: [{ criterionId, result: 'passed', evidence: '验收事实' }]
      },
      ui()
    )
    core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'custom',
        enforced: true,
        requiredChecks: [
          'task_tree',
          'acceptance_coverage',
          'issue_closure',
          'evidence_coverage',
          'code_review'
        ],
        optionalChecks: [],
        workspaceRoot: ws.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    const validating = await waitFor(
      () => core.deliveryGate.getOverview(root.id).currentRun,
      (run) => run?.status === 'validating',
      10_000
    )
    const before = core.deliveryGate.listRuns({ rootTaskId: root.id }).items.length
    const cancelled = core.deliveryGate.cancelValidation(validating!.id, ui())
    expect(cancelled.status).toBe('blocked')
    // 即使迟到的评估被触发，也不能把用户取消的 blocked 重新改成通过。
    expect(core.deliveryGate.evaluateRun(validating!.id, ui())).toBeNull()

    fs.writeFileSync(path.join(ws.path, 'src', 'main.txt'), 'v2\n', 'utf8')
    addEvidence(core, root.id, '取消后新增备注')
    await new Promise((resolve) => setTimeout(resolve, 250))

    const overview = core.deliveryGate.getOverview(root.id)
    expect(overview.currentRun?.id).toBe(validating!.id)
    expect(overview.currentRun?.status).toBe('blocked')
    expect(overview.currentRun?.checks.some((check) => check.status === 'blocked' && check.summary?.includes('取消'))).toBe(true)
    expect(core.deliveryGate.listRuns({ rootTaskId: root.id }).items).toHaveLength(before)
  })

  it('工作真正退出完成态并重新完成后，新完成周期只自动开启一次验证', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-new-cycle-', { 'src/main.txt': 'v1\n' })
    cleanups.push(ws.cleanup)
    const core = test.core
    const root = core.tasks.create(
      { title: '门禁新完成周期', acceptanceCriteria: [{ content: '完成真实交付' }] },
      ui()
    )
    const criterionId = core.tasks.detail(root.id).criteria[0]!.id
    core.evidence.add(
      { taskId: root.id, criterionId, kind: 'note', title: '完成证据', content: '可复核证据' },
      ui()
    )
    core.acceptance.submit(
      {
        taskId: root.id,
        passed: true,
        mode: 'ai_self',
        notes: '任务工作完成',
        criteriaResults: [{ criterionId, result: 'passed', evidence: '验收事实' }]
      },
      ui()
    )
    core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'evidence_coverage'],
        optionalChecks: [],
        workspaceRoot: ws.path,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    const first = await waitFor(
      () => core.deliveryGate.getOverview(root.id).currentRun,
      (run) => run?.status === 'passed',
      10_000
    )

    // 仅退出完成态本身不产生新验证；再次完成才形成新周期并自动运行一次。
    core.tasks.update({ taskId: root.id, status: 'pending' }, ui())
    expect(core.deliveryGate.getOverview(root.id).readiness.ready).toBe(false)
    expect(core.deliveryGate.listRuns({ rootTaskId: root.id }).items[0]?.id).toBe(first!.id)
    core.tasks.update({ taskId: root.id, status: 'completed' }, ui())
    const second = await waitFor(
      () => core.deliveryGate.getOverview(root.id).currentRun,
      (run) => run?.id !== first!.id && run?.status === 'passed',
      10_000
    )
    expect(second!.attempt).toBe(first!.attempt + 1)
    expect(core.deliveryGate.getOverview(root.id).revalidationRequired).toBe(false)
  })

  it('终态锁跨重启保留，重启协调不补开验证，桌面仍可主动重验', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-gate-lock-restart-'))
    const ws = makeTempDir('flowtask-gate-lock-restart-ws-', { 'src/main.txt': 'v1\n' })
    cleanups.push(ws.cleanup)
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }))
    let core = createCore({ dataDir: dir })
    let rootId: string
    let runId: string
    try {
      const root = core.tasks.create(
        { title: '重启锁复现', acceptanceCriteria: [{ content: '完成真实交付' }] },
        ui()
      )
      rootId = root.id
      const criterionId = core.tasks.detail(root.id).criteria[0]!.id
      core.evidence.add(
        { taskId: root.id, criterionId, kind: 'note', title: '完成证据', content: '可复核证据' },
        ui()
      )
      core.acceptance.submit(
        {
          taskId: root.id,
          passed: true,
          mode: 'ai_self',
          notes: '任务工作完成',
          criteriaResults: [{ criterionId, result: 'passed', evidence: '验收事实' }]
        },
        ui()
      )
      core.deliveryGate.savePolicy(
        {
          rootTaskId: root.id,
          profile: 'custom',
          enforced: true,
          requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'evidence_coverage'],
          optionalChecks: [],
          workspaceRoot: ws.path,
          snapshotIncludePaths: [],
          snapshotExcludePaths: [],
          commands: []
        },
        ui()
      )
      const passed = await waitFor(
        () => core.deliveryGate.getOverview(root.id).currentRun,
        (run) => run?.status === 'passed',
        10_000
      )
      runId = passed!.id
      fs.writeFileSync(path.join(ws.path, 'src', 'main.txt'), 'v2\n', 'utf8')
      core.deliveryGate.syncForRoot(root.id)
      expect(core.deliveryGate.getOverview(root.id).currentRun?.status).toBe('stale')
      const countBeforeRestart = core.deliveryGate.listRuns({ rootTaskId: root.id }).items.length
      core.close()

      core = createCore({ dataDir: dir })
      await new Promise((resolve) => setTimeout(resolve, 250))
      const reopened = core.deliveryGate.getOverview(rootId)
      expect(reopened.currentRun?.id).toBe(runId)
      expect(reopened.currentRun?.status).toBe('stale')
      expect(reopened.completionAllowed).toBe(false)
      expect(reopened.revalidationRequired).toBe(true)
      expect(core.deliveryGate.listRuns({ rootTaskId: rootId }).items).toHaveLength(countBeforeRestart)

      const retried = core.deliveryGate.retryRun(runId, ui())
      expect(retried.id).not.toBe(runId)
      expect(retried.status).toBe('requested')
    } finally {
      core.close()
    }
  })
})
