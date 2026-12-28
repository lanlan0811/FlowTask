import { and, desc, eq, inArray, lt, or, type SQL } from 'drizzle-orm'
import type {
  AcceptanceCriterion,
  CognitiveCycle,
  CognitiveInnerLoop,
  CognitiveSession,
  CognitiveSessionDetail,
  DeliveryGateCheck,
  DeliveryGateEvidence,
  DeliveryGateOverview,
  DeliveryGateRepair,
  DeliveryGateRun,
  DeliveryGateRunDetail,
  DeliveryGateRunnerExecution,
  Evidence,
  GitCommit,
  IssueDetail,
  IssueSummary,
  Task,
  TaskTreeNode
} from '@flowtask/contracts'
import {
  MOBILE_AUDIT_ENTITY_TYPES,
  MOBILE_LIMITS,
  hasMobileCapability,
  isMobileUuid,
  type MobileActivityCategory,
  type MobileActivityItem,
  type MobileActivityPage,
  type MobileAttentionItem,
  type MobileAttentionPage,
  type MobileAuditEntityType,
  type MobileAuditItem,
  type MobileAuditPage,
  type MobileAuditQuery,
  type MobileCapability,
  type MobileCognitiveCycle,
  type MobileCognitiveCyclePage,
  type MobileCognitiveInnerLoop,
  type MobileCognitiveSession,
  type MobileCognitiveSessionDetail,
  type MobileCognitiveSessionPage,
  type MobileCognitiveSessionsQuery,
  type MobileCognitiveState,
  type MobileDashboardResponse,
  type MobileDeliveryGateEvidence,
  type MobileDeliveryGateExecution,
  type MobileDeliveryGateOverview,
  type MobileDeliveryGateRepair,
  type MobileDeliveryGateRunDetail,
  type MobileDeliveryGateRunSummary,
  type MobileDeliveryGateRunsQuery,
  type MobileDeliveryGateRunsResponse,
  type MobileEvidenceItem,
  type MobileEvidencePage,
  type MobileGitCommitItem,
  type MobileGitCommitListQuery,
  type MobileGitCommitListResponse,
  type MobileIssueDetail,
  type MobileIssueListQuery,
  type MobileIssuePage,
  type MobileIssueSummary,
  type MobilePageQuery,
  type MobileSource,
  type MobileTaskDetail,
  type MobileTaskListQuery,
  type MobileTaskPage,
  type MobileTaskRef,
  type MobileTaskSummary,
  type MobileTaskTreeNode,
  type MobileTaskTreeQuery,
  type MobileTaskTreeResponse
} from '@flowtask/mobile-contracts'
import type { CoreContext } from '../context'
import {
  acceptanceCriteria,
  auditLogs,
  cognitiveSessions,
  deliveryGateChecks,
  deliveryGateEvidence,
  deliveryGateRuns,
  evidence as evidenceTable,
  gitRepos,
  issues as issuesTable,
  taskDependencies,
  taskGitCommits,
  tasks as tasksTable
} from '../db/schema'
import { FlowTaskError } from '../errors'
import { decodeListCursor, encodeListCursor } from '../util'
import type { CognitiveService } from './cognitive'
import type { DeliveryGateService } from './delivery-gate'
import type { EvidenceService } from './evidence'
import type { GitService } from './git'
import type { IssuesService } from './issues'
import { getTaskOrThrow } from './shared'
import type { TasksService } from './tasks'

const MOBILE_SOURCES: readonly string[] = ['ui', 'rest', 'mcp', 'fcvm', 'mobile']
const ACTION_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/
const ENTITY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/

const ACTIVITY_ENTITY_TYPES = [
  'task',
  'issue',
  'evidence',
  'git_commit',
  'cognitive_session',
  'cognitive_root',
  'delivery_gate',
  'delivery_gate_run',
  'delivery_gate_check',
  'delivery_gate_evidence',
  'delivery_gate_config'
] as const

const AUDIT_COLUMNS = {
  id: auditLogs.id,
  entityType: auditLogs.entityType,
  entityId: auditLogs.entityId,
  action: auditLogs.action,
  source: auditLogs.source,
  actor: auditLogs.actor,
  summary: auditLogs.summary,
  createdAt: auditLogs.createdAt
}

type AuditRow = {
  id: string
  entityType: string
  entityId: string
  action: string
  source: string
  actor: string
  summary: string
  createdAt: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string') return value
  }
  return null
}

/** 移动端输出前的脱敏与长度上限：不把系统绝对路径、堆栈或过长的内部摘要透传给手机。 */
function sanitizeText(value: string | null | undefined, maxLength: number): string | null {
  if (value === null || value === undefined) return null
  const cleaned = value
    .replace(/[A-Za-z]:\\[^\s，。；,;"'<>]+/g, '[路径已隐藏]')
    .replace(/\\\\[^\s，。；,;"'<>]+/g, '[路径已隐藏]')
    .replace(
      /(^|[\s(（[：:])\/(?:usr|home|var|tmp|etc|opt|root|mnt|workspace|Users)\/[^\s，。；,;"'<>)\]]+/g,
      '$1[路径已隐藏]'
    )
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned
}

function requiredText(value: string, maxLength: number): string {
  return sanitizeText(value, maxLength) || '—'
}

function safeLabel(value: string, maxLength: number, fallback: string): string {
  let cleaned = ''
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code > 31 && code !== 127) cleaned += value.charAt(index)
  }
  cleaned = cleaned.trim()
  if (cleaned.length > maxLength) cleaned = cleaned.slice(0, maxLength)
  return cleaned.length > 0 ? cleaned : fallback
}

function normalizeLimit(value: unknown, fallback: number, max: number, label: string): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new FlowTaskError('VALIDATION_FAILED', `${label}超出允许范围`)
  }
  return value
}

function normalizeCursor(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > MOBILE_LIMITS.cursorMaxLength ||
    /\s/.test(value)
  ) {
    throw new FlowTaskError('VALIDATION_FAILED', '分页游标无效')
  }
  return value
}

function requireCapability(permissions: readonly string[], capability: MobileCapability): void {
  if (!Array.isArray(permissions) || !hasMobileCapability(permissions, capability)) {
    throw new FlowTaskError('FORBIDDEN', '移动设备权限不足')
  }
}

export function toTaskSummary(task: Task): MobileTaskSummary {
  return {
    id: task.id,
    parentId: task.parentId,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    dueAt: task.dueAt,
    blockDeep: task.blockDeep,
    position: task.position,
    tags: [...task.tags],
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    progressPercent: task.progressPercent,
    progressNote: task.progressNote,
    progressUpdatedAt: task.progressUpdatedAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    revision: task.revision
  }
}

function toTaskRef(task: Task): MobileTaskRef {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    revision: task.revision,
    updatedAt: task.updatedAt
  }
}

function toTaskTreeNode(task: Task, children: MobileTaskTreeNode[]): MobileTaskTreeNode {
  return { ...toTaskSummary(task), children }
}

function toMobileCriterion(criterion: AcceptanceCriterion) {
  return {
    id: criterion.id,
    content: criterion.content,
    status: criterion.status,
    requireManualReview: criterion.requireManualReview,
    position: criterion.position
  }
}

function issueSource(issue: IssueSummary | IssueDetail): MobileIssueSummary {
  return {
    id: issue.id,
    taskId: issue.taskId,
    title: issue.title,
    description: issue.description,
    severity: issue.severity,
    status: issue.status,
    acceptanceMode: issue.acceptanceMode,
    revision: issue.revision,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    resolvedAt: issue.resolvedAt
  }
}

export function toMobileIssueDetail(issue: IssueDetail): MobileIssueDetail {
  return {
    ...issueSource(issue),
    criteria: issue.criteria.slice(0, MOBILE_LIMITS.issueDetailCriteriaMax).map((criterion) => ({
      id: criterion.id,
      content: criterion.content,
      status: criterion.status,
      position: criterion.position
    })),
    verifications: issue.verifications
      .slice(0, MOBILE_LIMITS.issueDetailVerificationsMax)
      .map((verification) => ({
        id: verification.id,
        passed: verification.passed,
        mode: verification.mode,
        notes: verification.notes,
        results: verification.results
          .slice(0, MOBILE_LIMITS.issueVerificationResultsMax)
          .map((result) => ({
            criterionId: result.criterionId,
            result: result.result,
            ...(result.evidence === undefined ? {} : { evidence: result.evidence })
          })),
        source: verification.source,
        createdAt: verification.createdAt
      }))
  }
}

export function toMobileEvidence(item: Evidence): MobileEvidenceItem {
  const base = {
    id: item.id,
    taskId: item.taskId,
    issueId: item.issueId,
    criterionId: item.criterionId,
    kind: item.kind,
    title: item.title,
    source: item.source,
    createdAt: item.createdAt
  }
  if (item.kind === 'file') {
    if (!item.artifact) {
      throw new FlowTaskError('INTERNAL_ERROR', '文件证据缺少安全元数据')
    }
    return {
      ...base,
      artifact: {
        originalName: safeLabel(item.artifact.originalName, 255, '附件'),
        mime: safeLabel(item.artifact.mime, 127, 'application/octet-stream'),
        size: item.artifact.size,
        sha256: item.artifact.sha256,
        createdAt: item.artifact.createdAt
      }
    }
  }
  return { ...base, content: item.content }
}

function toMobileGitCommit(commit: GitCommit): MobileGitCommitItem {
  return {
    id: commit.id,
    taskId: commit.taskId,
    sha: commit.sha,
    branch: commit.branch,
    subject: commit.subject,
    author: commit.author,
    committedAt: commit.committedAt,
    filesChanged: commit.filesChanged,
    insertions: commit.insertions,
    deletions: commit.deletions,
    source: commit.source,
    createdAt: commit.createdAt
  }
}

function toMobileObjective(objective: { title: string; description: string }) {
  return {
    title: requiredText(objective.title, MOBILE_LIMITS.titleMaxLength),
    description: sanitizeText(objective.description, MOBILE_LIMITS.descriptionMaxLength) ?? ''
  }
}

function toMobileInnerLoop(loop: CognitiveInnerLoop): MobileCognitiveInnerLoop {
  return {
    state: loop.state,
    attempt: loop.attempt,
    taskId: loop.taskId,
    taskTitle: loop.taskTitle,
    detail: sanitizeText(loop.detail, MOBILE_LIMITS.descriptionMaxLength),
    updatedAt: loop.updatedAt
  }
}

function toMobileCognitiveSession(session: CognitiveSession): MobileCognitiveSession {
  return {
    id: session.id,
    rootTaskId: session.rootTaskId,
    status: session.status,
    origin: session.origin,
    controller: session.controller,
    goalEpoch: session.goalEpoch,
    objective: toMobileObjective(session.objective),
    revision: session.revision,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    lastCycleAt: session.lastCycleAt
  }
}

function toMobileCognitiveState(stateRow: NonNullable<CognitiveSessionDetail['state']>): MobileCognitiveState {
  const state = stateRow.state
  const innerLoop = toMobileInnerLoop(state.execution.innerLoop)
  return {
    dataUpdatedAt: stateRow.updatedAt,
    objective: toMobileObjective(state.objective),
    progress: {
      total: state.progress.total,
      pending: state.progress.pending,
      inProgress: state.progress.inProgress,
      completed: state.progress.completed,
      cancelled: state.progress.cancelled,
      blocked: state.progress.blocked,
      unfinished: state.progress.unfinished,
      completionRatio: state.progress.completionRatio,
      lastActivityAt: state.progress.lastActivityAt
    },
    execution: {
      currentTaskId: state.execution.currentTaskId,
      currentTaskTitle: state.execution.currentTaskTitle,
      lastReportedAt: innerLoop.updatedAt,
      innerLoop,
      retriesUsed: state.execution.retriesUsed,
      maxRetries: state.execution.maxRetries,
      nextRetryAt: state.execution.nextRetryAt
    },
    waitReason: sanitizeText(state.control.waitReason, 200),
    waitReasonText: sanitizeText(state.control.waitReasonText, MOBILE_LIMITS.descriptionMaxLength),
    requiresHuman: state.control.requiresHuman
  }
}

function toMobileCognitiveCycle(cycle: CognitiveCycle): MobileCognitiveCycle {
  const action = cycle.action
  return {
    id: cycle.id,
    seq: cycle.seq,
    triggerKind: cycle.triggerKind,
    status: cycle.status,
    startedAt: cycle.startedAt,
    finishedAt: cycle.finishedAt,
    attempt: cycle.attempt,
    innerLoop: toMobileInnerLoop(cycle.innerLoop),
    decision: cycle.decision,
    decisionReason: sanitizeText(
      action ? action.reasonText || action.reasonCode : null,
      MOBILE_LIMITS.descriptionMaxLength
    ),
    verifyOk: cycle.verify.ok
  }
}

function toMobileGateRunSummary(run: DeliveryGateRun): MobileDeliveryGateRunSummary {
  return {
    id: run.id,
    rootTaskId: run.rootTaskId,
    sessionId: run.sessionId,
    status: run.status,
    outcome: run.outcome,
    profile: run.profile,
    attempt: run.attempt,
    revision: run.revision,
    snapshotHash: run.snapshotHash,
    policyVersion: run.policyVersion,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    invalidatedAt: run.invalidatedAt,
    invalidationReason: sanitizeText(run.invalidationReason, MOBILE_LIMITS.summaryMaxLength)
  }
}

function toMobileGateCheck(check: DeliveryGateCheck) {
  return {
    id: check.id,
    checkKey: check.checkKey,
    title: requiredText(check.title, MOBILE_LIMITS.titleMaxLength),
    required: check.required,
    kind: check.kind,
    status: check.status,
    evidenceType: check.evidenceType,
    exitCode: check.exitCode,
    startedAt: check.startedAt,
    completedAt: check.completedAt,
    summary: sanitizeText(check.summary, MOBILE_LIMITS.summaryMaxLength)
  }
}

function toMobileGateEvidence(item: DeliveryGateEvidence): MobileDeliveryGateEvidence {
  const report = isRecord(item.content) && isRecord(item.content['report']) ? item.content['report'] : null
  return {
    id: item.id,
    checkId: item.checkId,
    evidenceType: item.evidenceType,
    valid: item.valid,
    invalidatedAt: item.invalidatedAt,
    invalidatedReason: sanitizeText(item.invalidatedReason, MOBILE_LIMITS.summaryMaxLength),
    conclusion: sanitizeText(
      firstString(report?.['conclusion'], item.content['decision'], item.content['result']),
      MOBILE_LIMITS.summaryMaxLength
    ),
    summary: sanitizeText(
      firstString(item.content['summary'], report?.['summary']),
      MOBILE_LIMITS.summaryMaxLength
    )
  }
}

function toMobileGateExecution(execution: DeliveryGateRunnerExecution): MobileDeliveryGateExecution {
  return {
    id: execution.id,
    checkId: execution.checkId,
    status: execution.status,
    exitCode: execution.exitCode,
    timedOut: execution.timedOut,
    cancelled: execution.cancelled,
    stdoutBytes: execution.stdoutBytes,
    stderrBytes: execution.stderrBytes,
    startedAt: execution.startedAt,
    completedAt: execution.completedAt,
    errorSummary: sanitizeText(execution.errorSummary, MOBILE_LIMITS.summaryMaxLength)
  }
}

function toMobileGateRepair(repair: DeliveryGateRepair): MobileDeliveryGateRepair {
  return {
    id: repair.id,
    checkId: repair.checkId,
    description: requiredText(repair.description, MOBILE_LIMITS.summaryMaxLength),
    targetTaskId: repair.targetTaskId,
    issueId: repair.issueId,
    createdAt: repair.createdAt
  }
}

function toMobileGateOverview(overview: DeliveryGateOverview): MobileDeliveryGateOverview {
  return {
    rootTaskId: overview.rootTaskId,
    rootTitle: sanitizeText(overview.rootTitle, MOBILE_LIMITS.titleMaxLength),
    rootExists: overview.rootExists,
    required: overview.required,
    enforced: overview.enforced,
    profile: overview.policy?.profile ?? null,
    workspaceBound: Boolean(overview.policy?.workspaceRoot),
    currentRun: overview.currentRun ? toMobileGateRunSummary(overview.currentRun) : null,
    readiness: {
      ready: overview.readiness.ready,
      reasons: overview.readiness.reasons
        .slice(0, 100)
        .map((reason) => requiredText(reason, 1000))
    },
    counts: { ...overview.counts },
    completionAllowed: overview.completionAllowed,
    snapshotMatches: overview.snapshotMatches,
    revalidationRequired: overview.revalidationRequired,
    blockingCodes: overview.blockingCodes
      .slice(0, 100)
      .map((code) => requiredText(code, 200))
  }
}

function toMobileGateRunDetail(detail: DeliveryGateRunDetail): MobileDeliveryGateRunDetail {
  return {
    ...toMobileGateRunSummary(detail),
    checks: detail.checks.slice(0, MOBILE_LIMITS.gateRunDetailArrayMax).map(toMobileGateCheck),
    evidence: detail.evidence.slice(0, MOBILE_LIMITS.gateRunDetailArrayMax).map(toMobileGateEvidence),
    executions: detail.executions
      .slice(0, MOBILE_LIMITS.gateRunDetailArrayMax)
      .map(toMobileGateExecution),
    repairs: detail.repairs.slice(0, MOBILE_LIMITS.gateRunDetailArrayMax).map(toMobileGateRepair)
  }
}

function activityCategory(entityType: string): MobileActivityCategory | null {
  if (entityType === 'task') return 'task'
  if (entityType === 'issue') return 'issue'
  if (entityType === 'evidence' || entityType === 'git_commit' || entityType === 'git_repo') {
    return 'evidence'
  }
  if (entityType === 'cognitive_session' || entityType === 'cognitive_root') {
    return 'cognitive_session'
  }
  if (entityType.startsWith('delivery_gate')) return 'delivery_gate'
  return null
}

function isMobileAuditEntityType(value: string): value is MobileAuditEntityType {
  return (MOBILE_AUDIT_ENTITY_TYPES as readonly string[]).includes(value)
}

/**
 * Core 受限查询实现。所有聚合/白名单投影都在 Core 内完成；Gateway 只负责
 * 认证、能力检查、传输校验与转发，不读取数据库也不聚合原始行。
 */
export class MobileQueryService {
  constructor(
    private readonly ctx: CoreContext,
    private readonly tasks: TasksService,
    private readonly issues: IssuesService,
    private readonly evidence: EvidenceService,
    private readonly git: GitService,
    private readonly cognitive: CognitiveService,
    private readonly deliveryGate: DeliveryGateService
  ) {}

  private collectAttentionItems(): MobileAttentionItem[] {
    const taskRows = this.ctx.db
      .select({
        id: tasksTable.id,
        title: tasksTable.title,
        status: tasksTable.status,
        updatedAt: tasksTable.updatedAt
      })
      .from(tasksTable)
      .all()
    const taskById = new Map(taskRows.map((task) => [task.id, task]))
    const dependencyRows = this.ctx.db
      .select({ taskId: taskDependencies.taskId, dependsOnTaskId: taskDependencies.dependsOnTaskId })
      .from(taskDependencies)
      .all()
    const dependenciesByTask = new Map<string, string[]>()
    for (const dependency of dependencyRows) {
      const list = dependenciesByTask.get(dependency.taskId) ?? []
      list.push(dependency.dependsOnTaskId)
      dependenciesByTask.set(dependency.taskId, list)
    }
    const issueRows = this.ctx.db
      .select({
        id: issuesTable.id,
        taskId: issuesTable.taskId,
        title: issuesTable.title,
        severity: issuesTable.severity,
        status: issuesTable.status,
        updatedAt: issuesTable.updatedAt
      })
      .from(issuesTable)
      .all()
    const manualTaskIds = new Set(
      this.ctx.db
        .select({
          taskId: acceptanceCriteria.taskId,
          status: acceptanceCriteria.status,
          requireManualReview: acceptanceCriteria.requireManualReview
        })
        .from(acceptanceCriteria)
        .all()
        .filter((criterion) => criterion.requireManualReview && criterion.status === 'pending')
        .map((criterion) => criterion.taskId)
    )
    const items: MobileAttentionItem[] = []
    for (const issue of issueRows) {
      if (issue.status !== 'open' && issue.status !== 'in_progress') continue
      items.push({
        kind: 'issue',
        id: issue.id,
        title: requiredText(issue.title, MOBILE_LIMITS.titleMaxLength),
        reason: issue.status === 'open' ? 'issue_open' : 'issue_in_progress',
        taskId: issue.taskId,
        severity: issue.severity,
        status: issue.status,
        updatedAt: issue.updatedAt
      })
    }
    for (const task of taskRows) {
      if (task.status !== 'pending' && task.status !== 'in_progress') continue
      const unmet = (dependenciesByTask.get(task.id) ?? []).some(
        (dependencyId) => taskById.get(dependencyId)?.status !== 'completed'
      )
      if (unmet) {
        items.push({
          kind: 'task',
          id: task.id,
          title: requiredText(task.title, MOBILE_LIMITS.titleMaxLength),
          reason: 'unmet_dependency',
          status: task.status,
          updatedAt: task.updatedAt
        })
      }
      if (manualTaskIds.has(task.id)) {
        items.push({
          kind: 'task',
          id: task.id,
          title: requiredText(task.title, MOBILE_LIMITS.titleMaxLength),
          reason: 'manual_review_pending',
          status: task.status,
          updatedAt: task.updatedAt
        })
      }
    }
    const keyOf = (item: MobileAttentionItem) => `${item.kind}:${item.id}:${item.reason}`
    items.sort((left, right) => {
      const time = Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
      return time !== 0 ? time : keyOf(left).localeCompare(keyOf(right))
    })
    return items
  }

  getDashboard(permissions: readonly string[]): MobileDashboardResponse {
    requireCapability(permissions, 'dashboard:read')
    const taskRows = this.ctx.db
      .select({ id: tasksTable.id, status: tasksTable.status })
      .from(tasksTable)
      .all()
    const taskById = new Map(taskRows.map((task) => [task.id, task.status]))
    const taskCounts = {
      total: taskRows.length,
      pending: 0,
      inProgress: 0,
      completed: 0,
      cancelled: 0,
      blockedByDependencies: 0
    }
    for (const task of taskRows) {
      if (task.status === 'pending') taskCounts.pending += 1
      else if (task.status === 'in_progress') taskCounts.inProgress += 1
      else if (task.status === 'completed') taskCounts.completed += 1
      else if (task.status === 'cancelled') taskCounts.cancelled += 1
    }
    const dependencyRows = this.ctx.db
      .select({ taskId: taskDependencies.taskId, dependsOnTaskId: taskDependencies.dependsOnTaskId })
      .from(taskDependencies)
      .all()
    const blocked = new Set<string>()
    for (const dependency of dependencyRows) {
      const status = taskById.get(dependency.taskId)
      if (status !== 'pending' && status !== 'in_progress') continue
      if (taskById.get(dependency.dependsOnTaskId) !== 'completed') blocked.add(dependency.taskId)
    }
    taskCounts.blockedByDependencies = blocked.size
    const issueRows = this.ctx.db
      .select({ status: issuesTable.status, severity: issuesTable.severity })
      .from(issuesTable)
      .all()
    const issueCounts = { open: 0, inProgress: 0, severeOpen: 0 }
    for (const issue of issueRows) {
      if (issue.status === 'open') issueCounts.open += 1
      else if (issue.status === 'in_progress') issueCounts.inProgress += 1
      if (
        (issue.status === 'open' || issue.status === 'in_progress') &&
        (issue.severity === 'fatal' || issue.severity === 'serious')
      ) {
        issueCounts.severeOpen += 1
      }
    }
    const attention = this.collectAttentionItems()
    const recentActivity = this.buildActivityPage(5, undefined).items
    return {
      generatedAt: this.ctx.nowIso(),
      taskCounts,
      issueCounts,
      attentionCount: attention.length,
      recentActivity
    }
  }

  getAttention(permissions: readonly string[], query: MobilePageQuery): MobileAttentionPage {
    requireCapability(permissions, 'dashboard:read')
    const limit = normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit')
    const cursor = decodeListCursor(normalizeCursor(query.cursor))
    let items = this.collectAttentionItems()
    if (cursor) {
      const cursorTime = Date.parse(cursor.createdAt)
      const cursorKey = cursor.id
      items = items.filter((item) => {
        const time = Date.parse(item.updatedAt)
        const key = `${item.kind}:${item.id}:${item.reason}`
        return time < cursorTime || (time === cursorTime && key > cursorKey)
      })
    }
    const page = items.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page,
      nextCursor:
        items.length > limit && last
          ? encodeListCursor({
              createdAt: last.updatedAt,
              id: `${last.kind}:${last.id}:${last.reason}`
            })
          : null
    }
  }

  private activityTaskId(row: AuditRow): string | null {
    const taskIdFromEvidence = (): string | null => {
      const found = this.ctx.db
        .select({ taskId: evidenceTable.taskId })
        .from(evidenceTable)
        .where(eq(evidenceTable.id, row.entityId))
        .get()
      return found?.taskId ?? null
    }
    const taskIdFromGateRun = (runId: string | null | undefined): string | null => {
      if (!runId) return null
      return (
        this.ctx.db
          .select({ rootTaskId: deliveryGateRuns.rootTaskId })
          .from(deliveryGateRuns)
          .where(eq(deliveryGateRuns.id, runId))
          .get()?.rootTaskId ?? null
      )
    }
    switch (row.entityType) {
      case 'task':
      case 'cognitive_root':
      case 'delivery_gate':
      case 'delivery_gate_config':
        return isMobileUuid(row.entityId) ? row.entityId : null
      case 'issue': {
        const found = this.ctx.db
          .select({ taskId: issuesTable.taskId })
          .from(issuesTable)
          .where(eq(issuesTable.id, row.entityId))
          .get()
        return found?.taskId ?? null
      }
      case 'evidence':
        return taskIdFromEvidence()
      case 'git_commit': {
        const found = this.ctx.db
          .select({ taskId: taskGitCommits.taskId })
          .from(taskGitCommits)
          .where(eq(taskGitCommits.id, row.entityId))
          .get()
        return found?.taskId ?? null
      }
      case 'git_repo': {
        const found = this.ctx.db
          .select({ taskId: gitRepos.taskId })
          .from(gitRepos)
          .where(eq(gitRepos.id, row.entityId))
          .get()
        return found?.taskId ?? null
      }
      case 'cognitive_session': {
        const found = this.ctx.db
          .select({ rootTaskId: cognitiveSessions.rootTaskId })
          .from(cognitiveSessions)
          .where(eq(cognitiveSessions.id, row.entityId))
          .get()
        return found?.rootTaskId ?? null
      }
      case 'delivery_gate_run':
        return taskIdFromGateRun(row.entityId)
      case 'delivery_gate_check': {
        const check = this.ctx.db
          .select({ runId: deliveryGateChecks.runId })
          .from(deliveryGateChecks)
          .where(eq(deliveryGateChecks.id, row.entityId))
          .get()
        return taskIdFromGateRun(check?.runId)
      }
      case 'delivery_gate_evidence': {
        const evidence = this.ctx.db
          .select({ runId: deliveryGateEvidence.runId })
          .from(deliveryGateEvidence)
          .where(eq(deliveryGateEvidence.id, row.entityId))
          .get()
        return taskIdFromGateRun(evidence?.runId)
      }
      default:
        return null
    }
  }

  private buildActivityPage(limit: number, cursorValue: string | undefined): MobileActivityPage {
    const conditions: SQL[] = [
      inArray(auditLogs.entityType, [...ACTIVITY_ENTITY_TYPES])
    ]
    const cursor = decodeListCursor(cursorValue)
    if (cursor) {
      const cursorCondition = or(
        lt(auditLogs.createdAt, cursor.createdAt),
        and(eq(auditLogs.createdAt, cursor.createdAt), lt(auditLogs.id, cursor.id))
      )
      if (cursorCondition) conditions.push(cursorCondition)
    }
    const rows = this.ctx.db
      .select(AUDIT_COLUMNS)
      .from(auditLogs)
      .where(and(...conditions))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const items: MobileActivityItem[] = []
    for (const row of page) {
      const category = activityCategory(row.entityType)
      if (!category || !isMobileUuid(row.id) || !isMobileUuid(row.entityId)) continue
      if (!ACTION_PATTERN.test(row.action) || !MOBILE_SOURCES.includes(row.source)) continue
      const taskId = this.activityTaskId(row)
      items.push({
        id: row.id,
        category,
        action: row.action,
        summary: requiredText(row.summary, MOBILE_LIMITS.summaryMaxLength),
        entityId: row.entityId,
        taskId: taskId && isMobileUuid(taskId) ? taskId : null,
        occurredAt: row.createdAt,
        source: row.source as MobileSource
      })
    }
    const last = page[page.length - 1]
    return {
      items,
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  getActivities(permissions: readonly string[], query: MobilePageQuery): MobileActivityPage {
    requireCapability(permissions, 'activity:read')
    return this.buildActivityPage(
      normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit'),
      normalizeCursor(query.cursor)
    )
  }

  listTasks(permissions: readonly string[], query: MobileTaskListQuery): MobileTaskPage {
    requireCapability(permissions, 'tasks:read')
    const limit = normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit')
    const page = this.tasks.list({
      status: query.status,
      priority: query.priority,
      tag: query.tag,
      parentId: query.parentId,
      rootOnly: query.rootOnly,
      search: query.search,
      dueBefore: query.dueBefore,
      cursor: normalizeCursor(query.cursor),
      limit
    })
    return { items: page.items.map(toTaskSummary), nextCursor: page.nextCursor }
  }

  getTaskTree(permissions: readonly string[], query: MobileTaskTreeQuery): MobileTaskTreeResponse {
    requireCapability(permissions, 'tasks:read')
    const maxDepth =
      query.maxDepth === undefined
        ? MOBILE_LIMITS.treeDefaultMaxDepth
        : normalizeLimit(query.maxDepth, MOBILE_LIMITS.treeDefaultMaxDepth, MOBILE_LIMITS.treeMaxDepth, 'maxDepth')
    const nodes = this.tasks.tree({ rootTaskId: query.rootTaskId, maxDepth })
    let remaining = MOBILE_LIMITS.treeMaxNodes
    let truncated = false
    const project = (node: TaskTreeNode): MobileTaskTreeNode | null => {
      if (remaining <= 0) {
        truncated = true
        return null
      }
      remaining -= 1
      const children: MobileTaskTreeNode[] = []
      for (const child of node.children) {
        const projected = project(child)
        if (!projected) break
        children.push(projected)
      }
      return toTaskTreeNode(node, children)
    }
    const items: MobileTaskTreeNode[] = []
    for (const node of nodes) {
      const projected = project(node)
      if (!projected) break
      items.push(projected)
    }
    return { items, truncated, maxDepth, maxNodes: MOBILE_LIMITS.treeMaxNodes }
  }

  getTaskDetail(permissions: readonly string[], taskId: string): MobileTaskDetail {
    requireCapability(permissions, 'tasks:read')
    const detail = this.tasks.detail(taskId)
    return {
      task: toTaskSummary(detail.task),
      parent: detail.parent ? toTaskRef(detail.parent) : null,
      criteria: detail.criteria
        .slice(0, MOBILE_LIMITS.taskDetailCriteriaMax)
        .map(toMobileCriterion),
      childSummaries: detail.children
        .slice(0, MOBILE_LIMITS.taskDetailChildSummariesMax)
        .map(toTaskRef),
      childCount: detail.children.length,
      issueSummaries: detail.issues
        .slice(0, MOBILE_LIMITS.taskDetailIssueSummariesMax)
        .map(issueSource),
      issueCount: detail.issues.length
    }
  }

  listIssues(permissions: readonly string[], query: MobileIssueListQuery): MobileIssuePage {
    requireCapability(permissions, 'issues:read')
    const limit = normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit')
    const page = this.issues.list({
      taskId: query.taskId,
      status: query.status,
      severity: query.severity,
      cursor: normalizeCursor(query.cursor),
      limit
    })
    return { items: page.items.map(issueSource), nextCursor: page.nextCursor }
  }

  getIssueDetail(permissions: readonly string[], issueId: string): MobileIssueDetail {
    requireCapability(permissions, 'issues:read')
    return toMobileIssueDetail(this.issues.get(issueId))
  }

  listEvidence(permissions: readonly string[], taskId: string, query: MobilePageQuery): MobileEvidencePage {
    requireCapability(permissions, 'evidence:read')
    const limit = normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit')
    const page = this.evidence.listPage({
      taskId,
      cursor: normalizeCursor(query.cursor),
      limit
    })
    return { items: page.items.map(toMobileEvidence), nextCursor: page.nextCursor }
  }

  listGitCommits(
    permissions: readonly string[],
    taskId: string,
    query: MobileGitCommitListQuery
  ): MobileGitCommitListResponse {
    requireCapability(permissions, 'evidence:read')
    const limit = normalizeLimit(
      query.limit,
      MOBILE_LIMITS.gitCommitDefaultLimit,
      MOBILE_LIMITS.gitCommitMaxLimit,
      'limit'
    )
    const all = this.git.listCommits({ taskId })
    return {
      items: all.slice(0, limit).map(toMobileGitCommit),
      truncated: all.length > limit,
      limit
    }
  }

  listCognitiveSessions(
    permissions: readonly string[],
    query: MobileCognitiveSessionsQuery
  ): MobileCognitiveSessionPage {
    requireCapability(permissions, 'runs:read')
    const limit = normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit')
    const page = this.cognitive.listSessions({
      status: query.status,
      rootTaskId: query.rootTaskId,
      origin: query.origin,
      controller: query.controller,
      cursor: normalizeCursor(query.cursor),
      limit
    })
    return { items: page.items.map(toMobileCognitiveSession), nextCursor: page.nextCursor }
  }

  getCognitiveSessionDetail(permissions: readonly string[], sessionId: string): MobileCognitiveSessionDetail {
    requireCapability(permissions, 'runs:read')
    const detail = this.cognitive.getSession(sessionId)
    return {
      session: toMobileCognitiveSession(detail.session),
      state: detail.state ? toMobileCognitiveState(detail.state) : null,
      cycleCount: detail.cycleCount,
      decisionCount: detail.decisionCount
    }
  }

  listCognitiveCycles(
    permissions: readonly string[],
    sessionId: string,
    query: MobilePageQuery
  ): MobileCognitiveCyclePage {
    requireCapability(permissions, 'runs:read')
    const limit = normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit')
    const page = this.cognitive.listCycles({
      sessionId,
      cursor: normalizeCursor(query.cursor),
      limit
    })
    return { items: page.items.map(toMobileCognitiveCycle), nextCursor: page.nextCursor }
  }

  getTaskDeliveryGate(permissions: readonly string[], taskId: string): MobileDeliveryGateOverview {
    requireCapability(permissions, 'gates:read')
    getTaskOrThrow(this.ctx, taskId)
    return toMobileGateOverview(this.deliveryGate.getOverview(this.deliveryGate.resolveGateRootId(taskId)))
  }

  listDeliveryGateRuns(
    permissions: readonly string[],
    taskId: string,
    query: MobileDeliveryGateRunsQuery
  ): MobileDeliveryGateRunsResponse {
    requireCapability(permissions, 'gates:read')
    getTaskOrThrow(this.ctx, taskId)
    const limit = normalizeLimit(
      query.limit,
      MOBILE_LIMITS.gateRunsDefaultLimit,
      MOBILE_LIMITS.gateRunsMaxLimit,
      'limit'
    )
    const history = this.deliveryGate.listRuns({
      rootTaskId: this.deliveryGate.resolveGateRootId(taskId),
      limit
    })
    return { items: history.items.map(toMobileGateRunSummary) }
  }

  getDeliveryGateRunDetail(permissions: readonly string[], runId: string): MobileDeliveryGateRunDetail {
    requireCapability(permissions, 'gates:read')
    return toMobileGateRunDetail(this.deliveryGate.getRunDetail(runId))
  }

  listAudit(permissions: readonly string[], query: MobileAuditQuery): MobileAuditPage {
    requireCapability(permissions, 'audit:read')
    const limit = normalizeLimit(query.limit, MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit, 'limit')
    const cursor = decodeListCursor(normalizeCursor(query.cursor))
    const conditions: SQL[] = [inArray(auditLogs.entityType, [...MOBILE_AUDIT_ENTITY_TYPES])]
    if (query.entityType) {
      if (!isMobileAuditEntityType(query.entityType)) {
        throw new FlowTaskError('VALIDATION_FAILED', '审计筛选实体类型无效')
      }
      conditions.push(eq(auditLogs.entityType, query.entityType))
    }
    if (query.entityId) conditions.push(eq(auditLogs.entityId, query.entityId))
    if (cursor) {
      const cursorCondition = or(
        lt(auditLogs.createdAt, cursor.createdAt),
        and(eq(auditLogs.createdAt, cursor.createdAt), lt(auditLogs.id, cursor.id))
      )
      if (cursorCondition) conditions.push(cursorCondition)
    }
    const rows = this.ctx.db
      .select(AUDIT_COLUMNS)
      .from(auditLogs)
      .where(and(...conditions))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    const items: MobileAuditItem[] = []
    for (const row of page) {
      const item = this.tryToMobileAuditItem(row)
      if (item) items.push(item)
    }
    return {
      items,
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  getAuditDetail(permissions: readonly string[], auditId: string): MobileAuditItem {
    requireCapability(permissions, 'audit:read')
    const row = this.ctx.db
      .select(AUDIT_COLUMNS)
      .from(auditLogs)
      .where(eq(auditLogs.id, auditId))
      .get()
    if (!row || !isMobileAuditEntityType(row.entityType)) {
      throw new FlowTaskError('NOT_FOUND', '审计记录不存在')
    }
    const item = this.tryToMobileAuditItem(row)
    if (!item) throw new FlowTaskError('NOT_FOUND', '审计记录不存在')
    return item
  }

  private tryToMobileAuditItem(row: AuditRow): MobileAuditItem | null {
    if (!isMobileAuditEntityType(row.entityType)) {
      return null
    }
    if (!isMobileUuid(row.id) || !ENTITY_ID_PATTERN.test(row.entityId)) {
      return null
    }
    if (!ACTION_PATTERN.test(row.action) || !MOBILE_SOURCES.includes(row.source)) {
      return null
    }
    return {
      id: row.id,
      entityType: row.entityType,
      entityId: row.entityId,
      action: row.action,
      source: row.source as MobileSource,
      actor: safeLabel(row.actor, MOBILE_LIMITS.actorMaxLength, 'unknown'),
      summary: requiredText(row.summary, MOBILE_LIMITS.summaryMaxLength),
      createdAt: row.createdAt
    }
  }
}
