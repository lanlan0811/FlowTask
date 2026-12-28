import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  validateMobileActivityPage,
  validateMobileAttentionPage,
  validateMobileAuditItem,
  validateMobileAuditPage,
  validateMobileCognitiveCyclePage,
  validateMobileCognitiveSessionDetail,
  validateMobileCognitiveSessionPage,
  validateMobileDashboardResponse,
  validateMobileDeliveryGateOverview,
  validateMobileDeliveryGateRunDetail,
  validateMobileDeliveryGateRunsResponse,
  validateMobileEvidencePage,
  validateMobileGitCommitListResponse,
  validateMobileIssueDetail,
  validateMobileIssuePage,
  validateMobileTaskDetail,
  validateMobileTaskPage,
  validateMobileTaskTreeResponse,
  type MobileValidationResult
} from '@flowtask/mobile-contracts'
import { createTestCore, errorCode, fcvm, mcp, ui, type TestCore } from './helpers'
import {
  createReadyRoot,
  currentRun,
  makeTempDir,
  reviewReport,
  saveBasePolicy
} from './delivery-gate-helpers'
import { taskGitCommits } from '../db/schema'
import { insertTaskNode } from '../services/task-creation'

const cleanups: Array<() => void> = []
const ACTOR = {
  deviceId: '90000000-0000-4000-8000-000000000801',
  deviceName: 'Vivo Y37'
}

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function expectValid<T>(validator: (value: unknown) => MobileValidationResult<T>, value: unknown): T {
  const result = validator(value)
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.value
}

describe('M2-03 Core 移动受限查询服务', () => {
  it('Dashboard/关注项/动态/审计口径真实，按白名单过滤且不虚构项目或 Agent 状态', () => {
    const { core } = setup()
    const root = core.tasks.create({ title: '根任务' }, ui())
    core.tasks.update({ taskId: root.id, status: 'in_progress' }, ui())
    const blockedChild = core.tasks.create({ title: '被依赖阻塞的子任务', parentId: root.id }, ui())
    const dependency = core.tasks.create({ title: '未完成依赖' }, ui())
    core.tasks.setDependencies({ taskId: blockedChild.id, dependsOnTaskIds: [dependency.id] }, ui())
    const reviewTask = core.tasks.create(
      { title: '人工复核待办', acceptanceCriteria: [{ content: '必须人工确认', requireManualReview: true }] },
      ui()
    )
    const openIssue = core.issues.create({ taskId: root.id, title: '开放严重问题', severity: 'serious' }, ui())
    const inProgressIssue = core.issues.create({ taskId: root.id, title: '处理中问题' }, ui())
    core.issues.verify({ issueId: inProgressIssue.id, passed: false, mode: 'ai_self', results: [] }, ui())
    const resolvedIssue = core.issues.create({ taskId: root.id, title: '已解决问题' }, ui())
    core.issues.verify({ issueId: resolvedIssue.id, passed: true, mode: 'ai_self', results: [] }, ui())

    core.mobile.recordAudit({
      actor: ACTOR,
      action: 'device.revoke',
      entityType: 'device',
      entityId: ACTOR.deviceId,
      summary: '设备撤销审计'
    })
    core.mobile.recordAudit({
      actor: ACTOR,
      action: 'brainstorm.custom',
      entityType: 'brainstorm',
      entityId: 'brainstorm-1',
      summary: '不应进入移动审计/动态'
    })

    const dashboard = expectValid(
      validateMobileDashboardResponse,
      core.mobile.getDashboard(['dashboard:read'])
    )
    expect(dashboard.taskCounts).toEqual({
      total: 4,
      pending: 3,
      inProgress: 1,
      completed: 0,
      cancelled: 0,
      blockedByDependencies: 1
    })
    expect(dashboard.issueCounts).toEqual({ open: 1, inProgress: 1, severeOpen: 1 })
    expect(dashboard.attentionCount).toBe(4)
    expect(dashboard.recentActivity.length).toBeLessThanOrEqual(5)
    expect(dashboard).not.toHaveProperty('projectCount')
    expect(dashboard).not.toHaveProperty('agentOnline')

    const firstAttention = expectValid(
      validateMobileAttentionPage,
      core.mobile.getAttention(['dashboard:read'], { limit: 2 })
    )
    expect(firstAttention.items).toHaveLength(2)
    expect(firstAttention.nextCursor).not.toBeNull()
    const secondAttention = expectValid(
      validateMobileAttentionPage,
      core.mobile.getAttention(['dashboard:read'], { limit: 10, cursor: firstAttention.nextCursor! })
    )
    const allAttention = [...firstAttention.items, ...secondAttention.items]
    expect(allAttention).toHaveLength(4)
    expect(new Set(allAttention.map((item) => `${item.kind}:${item.id}:${item.reason}`)).size).toBe(4)
    expect(allAttention).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'issue', id: openIssue.id, reason: 'issue_open' }),
        expect.objectContaining({ kind: 'issue', id: inProgressIssue.id, reason: 'issue_in_progress' }),
        expect.objectContaining({
          kind: 'task',
          id: blockedChild.id,
          reason: 'unmet_dependency'
        }),
        expect.objectContaining({
          kind: 'task',
          id: reviewTask.id,
          reason: 'manual_review_pending'
        })
      ])
    )

    const activity = expectValid(
      validateMobileActivityPage,
      core.mobile.getActivities(['activity:read'], { limit: 50 })
    )
    expect(activity.items.length).toBeGreaterThan(0)
    expect(
      activity.items.every((item) =>
        ['task', 'issue', 'evidence', 'cognitive_session', 'delivery_gate'].includes(item.category)
      )
    ).toBe(true)
    expect(activity.items.some((item) => item.action === 'device.revoke')).toBe(false)
    expect(activity.items.some((item) => item.action === 'brainstorm.custom')).toBe(false)
    const activityJson = JSON.stringify(activity)
    expect(activityJson).not.toContain('before')
    expect(activityJson).not.toContain('deviceId')
    expect(activityJson).not.toContain('requireManualReview')
    const taskActivity = activity.items.find((item) => item.entityId === root.id)
    expect(taskActivity).toMatchObject({ category: 'task', taskId: root.id, entityId: root.id })

    const auditPage = expectValid(
      validateMobileAuditPage,
      core.mobile.listAudit(['audit:read'], { limit: 50 })
    )
    expect(auditPage.items.length).toBeGreaterThan(0)
    expect(auditPage.items.some((item) => item.entityType === 'device')).toBe(true)
    expect(auditPage.items.every((item) => (item.entityType as string) !== 'brainstorm')).toBe(true)
    const auditJson = JSON.stringify(auditPage)
    expect(auditJson).not.toContain('before')
    expect(auditJson).not.toContain('after')
    expect(auditJson).not.toContain('deviceId')
    expect(auditJson).not.toContain('requireManualReview')

    const deviceAudit = auditPage.items.find((item) => item.entityType === 'device')!
    const auditDetail = expectValid(
      validateMobileAuditItem,
      core.mobile.getAuditDetail(['audit:read'], deviceAudit.id)
    )
    expect(auditDetail).toEqual(deviceAudit)
    expect(Object.keys(auditDetail).sort()).toEqual([
      'action',
      'actor',
      'createdAt',
      'entityId',
      'entityType',
      'id',
      'source',
      'summary'
    ])
    const disallowed = core.logs.audit({ action: 'brainstorm.custom', limit: 1 }).items[0]!
    expect(errorCode(() => core.mobile.getAuditDetail(['audit:read'], disallowed.id))).toBe('NOT_FOUND')

    // 分页与权限边界。
    const auditSecond = expectValid(
      validateMobileAuditPage,
      core.mobile.listAudit(['audit:read'], { limit: 2 })
    )
    expect(auditSecond.nextCursor).not.toBeNull()
    expect(errorCode(() => core.mobile.getDashboard([]))).toBe('FORBIDDEN')
    expect(errorCode(() => core.mobile.getAttention(['activity:read'], { limit: 20 }))).toBe('FORBIDDEN')
    expect(errorCode(() => core.mobile.getActivities(['dashboard:read'], { limit: 20 }))).toBe('FORBIDDEN')
    expect(errorCode(() => core.mobile.listAudit(['tasks:read'], { limit: 20 }))).toBe('FORBIDDEN')
    expect(errorCode(() => core.mobile.getAttention(['dashboard:read'], { limit: 51 }))).toBe(
      'VALIDATION_FAILED'
    )
    expect(errorCode(() => core.mobile.getActivities(['activity:read'], { limit: 20, cursor: 'bad cursor' }))).toBe(
      'VALIDATION_FAILED'
    )
  })

  it('任务分页/树/详情、问题、证据与 Git 只读投影带上限和白名单字段', () => {
    const { core } = setup()
    const root = core.tasks.create(
      {
        title: '详情任务',
        description: '用于移动查询投影',
        priority: 'high',
        tags: ['mobile'],
        acceptanceCriteria: [
          { content: '标准一' },
          { content: '人工标准', requireManualReview: true }
        ]
      },
      ui()
    )
    for (let index = 0; index < 51; index += 1) {
      insertTaskNode(core.context, root.id, { title: `子任务 ${index + 1}` })
    }
    const issue = core.issues.create(
      { taskId: root.id, title: '详情问题', criteria: ['问题标准一', '问题标准二'] },
      ui()
    )
    const issueCriteria = core.issues.get(issue.id).criteria
    core.issues.verify(
      {
        issueId: issue.id,
        passed: false,
        mode: 'ai_self',
        results: [
          { criterionId: issueCriteria[0]!.id, result: 'failed', evidence: '失败证据' },
          { criterionId: issueCriteria[1]!.id, result: 'pending' }
        ]
      },
      ui()
    )
    for (let index = 0; index < 50; index += 1) {
      core.issues.create({ taskId: root.id, title: `更多问题 ${index + 1}` }, ui())
    }

    const page = expectValid(
      validateMobileTaskPage,
      core.mobile.listTasks(['tasks:read'], {
        limit: 20,
        priority: 'high',
        tag: 'mobile',
        rootOnly: true,
        search: '详情',
        parentId: undefined
      })
    )
    expect(page.items.every((task) => task.title === '详情任务')).toBe(true)
    expectValid(
      validateMobileTaskTreeResponse,
      core.mobile.getTaskTree(['tasks:read'], { rootTaskId: root.id, maxDepth: 1 })
    )

    const detail = expectValid(
      validateMobileTaskDetail,
      core.mobile.getTaskDetail(['tasks:read'], root.id)
    )
    expect(detail.criteria).toHaveLength(2)
    expect(detail.criteria[0]).not.toHaveProperty('taskId')
    expect(detail.childSummaries).toHaveLength(50)
    expect(detail.childCount).toBe(51)
    expect(detail.issueSummaries).toHaveLength(50)
    expect(detail.issueCount).toBe(51)
    expect(detail.task).toMatchObject({ id: root.id, revision: 1 })
    expect(detail.parent).toBeNull()
    expect(detail.issueSummaries[0]).not.toHaveProperty('criteria')
    expect(JSON.stringify(detail)).not.toContain('relativePath')
    expect(JSON.stringify(detail)).not.toContain('brainstormSources')

    const issuePage = expectValid(
      validateMobileIssuePage,
      core.mobile.listIssues(['issues:read'], { taskId: root.id, limit: 20 })
    )
    expect(issuePage.items).toHaveLength(20)
    expect(issuePage.nextCursor).not.toBeNull()
    expect(issuePage.items.every((item) => !('criteria' in item))).toBe(true)
    const issueDetail = expectValid(
      validateMobileIssueDetail,
      core.mobile.getIssueDetail(['issues:read'], issue.id)
    )
    expect(issueDetail.criteria).toHaveLength(2)
    expect(issueDetail.verifications).toHaveLength(1)
    expect(issueDetail.verifications[0]).toMatchObject({
      passed: false,
      source: 'ui'
    })
    expect(issueDetail.verifications[0]!.results[0]).toEqual({
      criterionId: issueCriteria[0]!.id,
      result: 'failed',
      evidence: '失败证据'
    })
    const issueJson = JSON.stringify(issueDetail)
    expect(issueJson).not.toContain('issueId')
    expect(issueJson).not.toContain('issue_id')

    core.evidence.add(
      { taskId: root.id, kind: 'note', title: '笔记证据', content: '只读笔记内容' },
      ui()
    )
    core.evidence.add(
      { taskId: root.id, kind: 'link', title: '链接证据', content: 'https://example.com/report' },
      ui()
    )
    const uploadSource = path.join(dirOf(core), 'upload-source.txt')
    fs.writeFileSync(uploadSource, 'query artifact', 'utf8')
    core.evidence.uploadFile({ taskId: root.id, title: '文件证据' }, uploadSource, ui())
    const firstEvidence = expectValid(
      validateMobileEvidencePage,
      core.mobile.listEvidence(['evidence:read'], root.id, { limit: 2 })
    )
    expect(firstEvidence.items).toHaveLength(2)
    expect(firstEvidence.nextCursor).not.toBeNull()
    const secondEvidence = expectValid(
      validateMobileEvidencePage,
      core.mobile.listEvidence(['evidence:read'], root.id, {
        limit: 10,
        cursor: firstEvidence.nextCursor!
      })
    )
    const allEvidence = [...firstEvidence.items, ...secondEvidence.items]
    expect(allEvidence).toHaveLength(3)
    const fileEvidence = allEvidence.find((item) => item.kind === 'file')!
    expect(fileEvidence.artifact).toMatchObject({ originalName: 'upload-source.txt' })
    expect(fileEvidence).not.toHaveProperty('content')
    expect(fileEvidence.artifact).not.toHaveProperty('relativePath')
    const noteEvidence = allEvidence.find((item) => item.kind === 'note')!
    expect(noteEvidence).toMatchObject({ content: '只读笔记内容' })
    expect(noteEvidence).not.toHaveProperty('artifact')

    const commitRows = Array.from({ length: 2 }, (_item, index) => ({
      id: index === 0
        ? '30000000-0000-4000-8000-000000000811'
        : '30000000-0000-4000-8000-000000000812',
      taskId: root.id,
      sha: `${index === 0 ? 'a' : 'b'}`.repeat(40),
      branch: 'main',
      subject: `提交 ${index + 1}`,
      author: 'FlowTask Test',
      committedAt: `2026-12-28T10:0${index}:00.000Z`,
      filesChanged: 1,
      insertions: 2,
      deletions: 0,
      source: 'ui' as const,
      createdAt: '2026-12-28T10:00:00.000Z'
    }))
    core.context.db.insert(taskGitCommits).values(commitRows).run()
    const commits = expectValid(
      validateMobileGitCommitListResponse,
      core.mobile.listGitCommits(['evidence:read'], root.id, { limit: 1 })
    )
    expect(commits).toMatchObject({ truncated: true, limit: 1 })
    expect(commits.items).toHaveLength(1)
    expect(commits.items[0]).not.toHaveProperty('repoPath')
    const commitJson = JSON.stringify(commits)
    expect(commitJson).not.toContain('relativePath')
    expect(commitJson).not.toContain('repoPath')
    expect(
      errorCode(() => core.mobile.listEvidence(['evidence:read'], root.id, { limit: 51 }))
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() => core.mobile.listGitCommits(['evidence:read'], root.id, { limit: 101 }))
    ).toBe('VALIDATION_FAILED')
    expect(errorCode(() => core.mobile.listTasks(['activity:read'], { limit: 20 }))).toBe('FORBIDDEN')
  })

  it('任务树超过 500 节点确定性截断，且任务树 maxDepth 上限受控', () => {
    const { core } = setup()
    for (let index = 0; index < 501; index += 1) {
      insertTaskNode(core.context, null, { title: `根 ${index + 1}` })
    }
    const tree = expectValid(
      validateMobileTaskTreeResponse,
      core.mobile.getTaskTree(['tasks:read'], { maxDepth: 3 })
    )
    expect(tree).toMatchObject({ truncated: true, maxDepth: 3, maxNodes: 500 })
    expect(tree.items).toHaveLength(500)
    expect(errorCode(() => core.mobile.getTaskTree(['tasks:read'], { maxDepth: 11 }))).toBe(
      'VALIDATION_FAILED'
    )
    expect(errorCode(() => core.mobile.getTaskTree(['tasks:read'], { maxDepth: 0 }))).toBe(
      'VALIDATION_FAILED'
    )
  })

  it('认知会话/详情/周期只读投影标注最近上报，不暴露策略/触发内部键或控制能力', () => {
    const { core } = setup()
    const root = core.tasks.create({ title: '运行任务', description: '用于只读运行投影' }, ui())
    const created = core.cognitive.createSession({ rootTaskId: root.id }, fcvm('query-test'))
    const started = core.cognitive.start(created.session.id, 'query-start-1', fcvm('query-test'))

    const sessions = expectValid(
      validateMobileCognitiveSessionPage,
      core.mobile.listCognitiveSessions(['runs:read'], {
        limit: 20,
        rootTaskId: root.id,
        origin: 'manual'
      })
    )
    expect(sessions.items).toHaveLength(1)
    expect(sessions.items[0]).toMatchObject({
      id: created.session.id,
      rootTaskId: root.id,
      origin: 'manual',
      objective: { title: '运行任务', description: '用于只读运行投影' }
    })
    expect(sessions.items[0]).not.toHaveProperty('policy')
    expect(JSON.stringify(sessions)).not.toContain('triggerKey')

    const detail = expectValid(
      validateMobileCognitiveSessionDetail,
      core.mobile.getCognitiveSessionDetail(['runs:read'], created.session.id)
    )
    expect(detail.session.id).toBe(created.session.id)
    expect(detail.cycleCount).toBeGreaterThanOrEqual(1)
    expect(detail.decisionCount).toBeGreaterThanOrEqual(1)
    if (started.state) {
      expect(detail.state).not.toBeNull()
      expect(detail.state!.dataUpdatedAt).toBe(started.state.updatedAt)
      expect(detail.state!.execution.lastReportedAt).toBe(
        started.state.state.execution.innerLoop.updatedAt
      )
      expect(detail.state!.execution.innerLoop.updatedAt).toBe(
        started.state.state.execution.innerLoop.updatedAt
      )
    } else {
      expect(detail.state).toBeNull()
    }
    const detailJson = JSON.stringify(detail)
    expect(detailJson).not.toContain('schemaVersion')
    expect(detailJson).not.toContain('triggerKey')
    expect(detailJson).not.toContain('"policy"')
    expect(detailJson).not.toContain('lastDecision')

    const cycles = expectValid(
      validateMobileCognitiveCyclePage,
      core.mobile.listCognitiveCycles(['runs:read'], created.session.id, { limit: 20 })
    )
    expect(cycles.items.length).toBe(detail.cycleCount)
    expect(cycles.items[0]).toMatchObject({
      triggerKind: 'start',
      status: 'completed',
      verifyOk: true
    })
    expect(cycles.items[0]).not.toHaveProperty('triggerKey')
    expect(cycles.items[0]).not.toHaveProperty('action')
    expect(errorCode(() => core.mobile.listCognitiveCycles(['tasks:read'], created.session.id, { limit: 20 }))).toBe(
      'FORBIDDEN'
    )
  })

  it('Gate 概览/历史/详情只读白名单不返回策略、命令、路径与环境；权限/数组上限受控', async () => {
    const { core } = setup()
    const workspace = makeTempDir('flowtask-mobile-gate-query-', { 'src/a.txt': 'v1' })
    cleanups.push(workspace.cleanup)
    const { rootId } = createReadyRoot(core)
    saveBasePolicy(core, rootId, workspace.path)
    const run = currentRun(core, rootId)
    await core.deliveryGate.startValidation(run.id, mcp('query-test'))
    core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        summary: '移动查询审查摘要',
        review: reviewReport(),
        relatedTaskIds: [rootId],
        filePaths: [],
        idempotencyKey: 'mobile-query-review-0001'
      },
      mcp('query-test')
    )

    const overview = expectValid(
      validateMobileDeliveryGateOverview,
      core.mobile.getTaskDeliveryGate(['gates:read'], rootId)
    )
    expect(overview).toMatchObject({
      rootTaskId: rootId,
      rootExists: true,
      required: true,
      enforced: true,
      workspaceBound: true
    })
    const overviewJson = JSON.stringify(overview)
    expect(overviewJson).not.toContain('workspaceRoot')
    expect(overviewJson).not.toContain('policySnapshot')
    expect(overviewJson).not.toContain('currentSnapshotHash')
    expect(overviewJson).not.toContain('workspaceError')
    expect(overviewJson).not.toContain(workspace.path)

    const history = expectValid(
      validateMobileDeliveryGateRunsResponse,
      core.mobile.listDeliveryGateRuns(['gates:read'], rootId, { limit: 20 })
    )
    expect(history.items.some((item) => item.id === run.id)).toBe(true)
    expect(JSON.stringify(history)).not.toContain('policySnapshot')

    const detail = expectValid(
      validateMobileDeliveryGateRunDetail,
      core.mobile.getDeliveryGateRunDetail(['gates:read'], run.id)
    )
    expect(detail.id).toBe(run.id)
    expect(detail.checks.length).toBeGreaterThan(0)
    expect(detail.evidence.length).toBeGreaterThan(0)
    expect(detail.evidence.some((item) => item.evidenceType === 'ai_review')).toBe(true)
    expect(detail.checks[0]).not.toHaveProperty('details')
    expect(detail.evidence[0]).not.toHaveProperty('content')
    expect(detail.evidence[0]).not.toHaveProperty('idempotencyKey')
    const detailJson = JSON.stringify(detail)
    expect(detailJson).not.toContain('environment')
    expect(detailJson).not.toContain('outputLocation')
    expect(detailJson).not.toContain('relativePath')
    expect(detailJson).not.toContain(workspace.path)
    expect(
      errorCode(() => core.mobile.listDeliveryGateRuns(['gates:read'], rootId, { limit: 51 }))
    ).toBe('VALIDATION_FAILED')
    expect(errorCode(() => core.mobile.getTaskDeliveryGate(['tasks:read'], rootId))).toBe(
      'FORBIDDEN'
    )
  })

  it('所有查询入口默认拒绝缺失所需能力，非法分页/深度不会进入业务查询', () => {
    const { core } = setup()
    const uuid = '11111111-1111-4111-8111-111111111111'
    const checks = [
      () => core.mobile.getDashboard([]),
      () => core.mobile.getAttention([], { limit: 20 }),
      () => core.mobile.getActivities([], { limit: 20 }),
      () => core.mobile.listTasks([], { limit: 20 }),
      () => core.mobile.getTaskTree([], { maxDepth: 3 }),
      () => core.mobile.getTaskDetail([], uuid),
      () => core.mobile.listIssues([], { limit: 20 }),
      () => core.mobile.getIssueDetail([], uuid),
      () => core.mobile.listEvidence([], uuid, { limit: 20 }),
      () => core.mobile.listGitCommits([], uuid, { limit: 50 }),
      () => core.mobile.listCognitiveSessions([], { limit: 20 }),
      () => core.mobile.getCognitiveSessionDetail([], uuid),
      () => core.mobile.listCognitiveCycles([], uuid, { limit: 20 }),
      () => core.mobile.getTaskDeliveryGate([], uuid),
      () => core.mobile.listDeliveryGateRuns([], uuid, { limit: 20 }),
      () => core.mobile.getDeliveryGateRunDetail([], uuid),
      () => core.mobile.listAudit([], { limit: 20 }),
      () => core.mobile.getAuditDetail([], uuid)
    ]
    for (const check of checks) expect(errorCode(check)).toBe('FORBIDDEN')
    expect(errorCode(() => core.mobile.listTasks(['tasks:read'], { limit: 51 }))).toBe(
      'VALIDATION_FAILED'
    )
    expect(errorCode(() => core.mobile.listIssues(['issues:read'], { limit: 0 }))).toBe(
      'VALIDATION_FAILED'
    )
    expect(errorCode(() => core.mobile.listAudit(['audit:read'], { limit: 51 }))).toBe(
      'VALIDATION_FAILED'
    )
    expect(errorCode(() => core.mobile.listCognitiveSessions(['runs:read'], { limit: 51 }))).toBe(
      'VALIDATION_FAILED'
    )
  })
})

function dirOf(core: TestCore['core']): string {
  return core.dataDir
}
