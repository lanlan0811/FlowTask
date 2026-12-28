import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import type {
  AcceptanceCriterion,
  AcceptanceMode,
  AcceptanceSubmission,
  AuditLog,
  IssueCriterion,
  IssueDetail,
  IssueCriterionResultInput,
  IssueSummary,
  Source,
  Task,
  TaskAggregateSnapshot,
  TaskSnapshotsPayload,
  WriteContext
} from '@flowtask/contracts'
import { isTaskSnapshotsPayload } from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import {
  acceptanceCriteria,
  acceptanceSubmissions,
  auditLogs,
  issueCriteria,
  issueVerifications,
  issues,
  taskDependencies,
  tasks
} from '../db/schema'
import { newId } from '../util'

export type Db = CoreContext['db']

export function actorOf(wc: WriteContext): string {
  const actor = wc.actor?.trim()
  if (actor) return actor.slice(0, 200)
  return wc.source === 'ui' ? 'user' : wc.source
}

export function taskRevisionIncrementSql(): SQL {
  return sql`${tasks.revision} + 1`
}

export function issueRevisionIncrementSql(): SQL {
  return sql`${issues.revision} + 1`
}

/**
 * 事务内比较交换：只在调用方提供期望修订号时强制校验；不匹配返回稳定
 * REVISION_CONFLICT 与最新 currentRevision，不写入任何业务字段。
 */
export function assertExpectedRevision(
  entityLabel: string,
  currentRevision: number,
  expectedRevision?: number
): void {
  if (expectedRevision === undefined) return
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw new FlowTaskError('VALIDATION_FAILED', '期望修订号必须为正整数')
  }
  if (currentRevision !== expectedRevision) {
    throw new FlowTaskError(
      'REVISION_CONFLICT',
      `${entityLabel}已被其他端更新，请刷新后重试。`,
      { currentRevision }
    )
  }
}

const TRUSTED_DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Core 审计归属不可由客户端伪造：只有移动可信门面构造的 source=mobile
 * 写入上下文才能携带稳定的 deviceId；其他来源不得携带设备 ID。
 */
export function assertAuditWriteContext(wc: WriteContext): void {
  const deviceId = wc.deviceId
  if (wc.source === 'mobile') {
    if (typeof deviceId !== 'string' || !TRUSTED_DEVICE_ID_PATTERN.test(deviceId)) {
      throw new FlowTaskError('FORBIDDEN', '移动端审计写入缺少可信设备上下文')
    }
    if (!wc.actor?.trim()) {
      throw new FlowTaskError('FORBIDDEN', '移动端审计写入缺少设备操作者')
    }
    return
  }
  if (deviceId !== undefined) {
    throw new FlowTaskError('FORBIDDEN', '非移动端写入不得携带设备标识')
  }
}

export function getTaskOrThrow(ctx: CoreContext, taskId: string): Task {
  const row = ctx.db.select().from(tasks).where(eq(tasks.id, taskId)).get()
  if (!row) throw new FlowTaskError('NOT_FOUND', '任务不存在')
  return row
}

export function getTaskById(ctx: CoreContext, taskId: string): Task | null {
  return ctx.db.select().from(tasks).where(eq(tasks.id, taskId)).get() ?? null
}

export function childrenOf(ctx: CoreContext, parentId: string | null): Task[] {
  return ctx.db
    .select()
    .from(tasks)
    .where(parentId === null ? sql`${tasks.parentId} IS NULL` : eq(tasks.parentId, parentId))
    .orderBy(asc(tasks.position), asc(tasks.id))
    .all()
}

export function getCriteriaForTask(ctx: CoreContext, taskId: string): AcceptanceCriterion[] {
  return ctx.db
    .select()
    .from(acceptanceCriteria)
    .where(eq(acceptanceCriteria.taskId, taskId))
    .orderBy(asc(acceptanceCriteria.position), asc(acceptanceCriteria.id))
    .all()
}

export function getIssueCriteriaForIssue(ctx: CoreContext, issueId: string): IssueCriterion[] {
  return ctx.db
    .select()
    .from(issueCriteria)
    .where(eq(issueCriteria.issueId, issueId))
    .orderBy(asc(issueCriteria.position), asc(issueCriteria.id))
    .all()
}

export function getIssueRowsForTask(ctx: CoreContext, taskId: string) {
  return ctx.db
    .select()
    .from(issues)
    .where(eq(issues.taskId, taskId))
    .orderBy(asc(issues.createdAt), asc(issues.id))
    .all()
}

export function getIssueSummariesForTask(ctx: CoreContext, taskId: string): IssueSummary[] {
  const rows = getIssueRowsForTask(ctx, taskId)
  return withIssueCriteria(ctx, rows)
}

export function withIssueCriteria(
  ctx: CoreContext,
  rows: Array<typeof issues.$inferSelect>
): IssueSummary[] {
  if (rows.length === 0) return []
  const criteriaRows = ctx.db
    .select()
    .from(issueCriteria)
    .where(
      inArray(
        issueCriteria.issueId,
        rows.map((row) => row.id)
      )
    )
    .orderBy(asc(issueCriteria.position), asc(issueCriteria.id))
    .all()
  const byIssue = new Map<string, IssueCriterion[]>()
  for (const criterion of criteriaRows) {
    const list = byIssue.get(criterion.issueId) ?? []
    list.push(criterion)
    byIssue.set(criterion.issueId, list)
  }
  return rows.map((row) => ({ ...row, criteria: byIssue.get(row.id) ?? [] }))
}

export function getIssueDetail(ctx: CoreContext, issueId: string): IssueDetail {
  const row = ctx.db.select().from(issues).where(eq(issues.id, issueId)).get()
  if (!row) throw new FlowTaskError('NOT_FOUND', '问题不存在')
  const criteria = getIssueCriteriaForIssue(ctx, issueId)
  const verifications = ctx.db
    .select()
    .from(issueVerifications)
    .where(eq(issueVerifications.issueId, issueId))
    .orderBy(asc(issueVerifications.createdAt), asc(issueVerifications.id))
    .all()
  return { ...row, criteria, verifications } as IssueDetail
}

export function getDependenciesForTask(ctx: CoreContext, taskId: string): string[] {
  return ctx.db
    .select({ dependsOnTaskId: taskDependencies.dependsOnTaskId })
    .from(taskDependencies)
    .where(eq(taskDependencies.taskId, taskId))
    .orderBy(asc(taskDependencies.dependsOnTaskId))
    .all()
    .map((row) => row.dependsOnTaskId)
}

export function getAllDependencies(ctx: CoreContext): Array<typeof taskDependencies.$inferSelect> {
  return ctx.db.select().from(taskDependencies).all()
}

export function buildTaskSnapshots(
  ctx: CoreContext,
  taskIds: Iterable<string>
): TaskAggregateSnapshot[] {
  const uniqueIds = [...new Set(taskIds)]
  if (uniqueIds.length === 0) return []
  const taskRows = ctx.db.select().from(tasks).where(inArray(tasks.id, uniqueIds)).all()
  const taskById = new Map(taskRows.map((task) => [task.id, task]))
  const criteriaRows = ctx.db
    .select()
    .from(acceptanceCriteria)
    .where(inArray(acceptanceCriteria.taskId, uniqueIds))
    .orderBy(asc(acceptanceCriteria.position), asc(acceptanceCriteria.id))
    .all()
  const issueRows = ctx.db
    .select()
    .from(issues)
    .where(inArray(issues.taskId, uniqueIds))
    .orderBy(asc(issues.createdAt), asc(issues.id))
    .all()
  const issueSummaries = withIssueCriteria(ctx, issueRows)
  const dependencyRows = ctx.db
    .select()
    .from(taskDependencies)
    .where(inArray(taskDependencies.taskId, uniqueIds))
    .all()

  const criteriaByTask = new Map<string, AcceptanceCriterion[]>()
  for (const criterion of criteriaRows) {
    const list = criteriaByTask.get(criterion.taskId) ?? []
    list.push(criterion)
    criteriaByTask.set(criterion.taskId, list)
  }
  const issuesByTask = new Map<string, IssueSummary[]>()
  for (const issue of issueSummaries) {
    const list = issuesByTask.get(issue.taskId) ?? []
    list.push(issue)
    issuesByTask.set(issue.taskId, list)
  }
  const depsByTask = new Map<string, string[]>()
  for (const dependency of dependencyRows) {
    const list = depsByTask.get(dependency.taskId) ?? []
    list.push(dependency.dependsOnTaskId)
    depsByTask.set(dependency.taskId, list)
  }

  const snapshots: TaskAggregateSnapshot[] = []
  for (const taskId of uniqueIds) {
    const task = taskById.get(taskId)
    if (!task) continue
    snapshots.push({
      task,
      criteria: criteriaByTask.get(taskId) ?? [],
      issues: issuesByTask.get(taskId) ?? [],
      dependsOnTaskIds: depsByTask.get(taskId) ?? []
    })
  }
  return snapshots
}

export function snapshotPayload(snapshots: TaskAggregateSnapshot[]): TaskSnapshotsPayload {
  return { version: 1, tasks: snapshots }
}

export function writeAudit(
  ctx: CoreContext,
  params: {
    entityType: string
    entityId: string
    action: string
    summary: string
    before: unknown | null
    after: unknown | null
    wc: WriteContext
  }
): string {
  assertAuditWriteContext(params.wc)
  const id = newId()
  ctx.db
    .insert(auditLogs)
    .values({
      id,
      entityType: params.entityType,
      entityId: params.entityId,
      action: params.action,
      source: params.wc.source,
      actor: actorOf(params.wc),
      deviceId: params.wc.source === 'mobile' ? params.wc.deviceId ?? null : null,
      before: params.before,
      after: params.after,
      summary: params.summary,
      createdAt: ctx.nowIso()
    })
    .run()
  ctx.emitEvent('logs.changed', params.action, params.wc.source, id)
  return id
}

export function writeTaskAudit(
  ctx: CoreContext,
  params: {
    action: string
    entityId: string
    entityType?: string
    summary: string
    before: TaskAggregateSnapshot[]
    after: TaskAggregateSnapshot[]
    wc: WriteContext
  }
): string {
  return writeAudit(ctx, {
    entityType: params.entityType ?? 'task',
    entityId: params.entityId,
    action: params.action,
    summary: params.summary,
    before: snapshotPayload(params.before),
    after: snapshotPayload(params.after),
    wc: params.wc
  })
}

export function getSubtreeIds(ctx: CoreContext, rootId: string): string[] {
  const all = ctx.db.select({ id: tasks.id, parentId: tasks.parentId }).from(tasks).all()
  const children = new Map<string | null, string[]>()
  for (const row of all) {
    const list = children.get(row.parentId) ?? []
    list.push(row.id)
    children.set(row.parentId, list)
  }
  const result: string[] = []
  const stack = [rootId]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) continue
    result.push(current)
    for (const child of children.get(current) ?? []) stack.push(child)
  }
  return result
}

export function isDescendant(
  ctx: CoreContext,
  ancestorId: string,
  candidateId: string
): boolean {
  if (ancestorId === candidateId) return true
  let current = getTaskById(ctx, candidateId)
  const visited = new Set<string>()
  while (current?.parentId) {
    if (current.parentId === ancestorId) return true
    if (visited.has(current.parentId)) return false
    visited.add(current.parentId)
    current = getTaskById(ctx, current.parentId)
  }
  return false
}

export function nextSiblingPosition(ctx: CoreContext, parentId: string | null): number {
  const row = ctx.db
    .select({ max: sql<number | null>`max(${tasks.position})` })
    .from(tasks)
    .where(parentId === null ? sql`${tasks.parentId} IS NULL` : eq(tasks.parentId, parentId))
    .get()
  return row?.max === null || row?.max === undefined ? 0 : row.max + 1
}

export function reorderSiblings(ctx: CoreContext, parentId: string | null): void {
  const siblings = childrenOf(ctx, parentId)
  for (let index = 0; index < siblings.length; index += 1) {
    const sibling = siblings[index]
    if (sibling && sibling.position !== index) {
      ctx.db
        .update(tasks)
        .set({ position: index, updatedAt: ctx.nowIso(), revision: taskRevisionIncrementSql() })
        .where(eq(tasks.id, sibling.id))
        .run()
    }
  }
}

export function assertTaskCanComplete(ctx: CoreContext, taskId: string): void {
  const criteria = getCriteriaForTask(ctx, taskId)
  if (criteria.length > 0 && criteria.some((criterion) => criterion.status !== 'passed')) {
    throw new FlowTaskError('STATE_CONFLICT', '存在未通过的验收标准，任务不能完成')
  }
  const openIssues = ctx.db
    .select({ id: issues.id })
    .from(issues)
    .where(and(eq(issues.taskId, taskId), inArray(issues.status, ['open', 'in_progress'])))
    .all()
  if (openIssues.length > 0) {
    throw new FlowTaskError('STATE_CONFLICT', '存在未解决的问题，任务不能完成')
  }
}

export function effectiveAcceptanceMode(
  severity: 'fatal' | 'serious' | 'normal' | 'suggestion',
  requested: AcceptanceMode | undefined
): AcceptanceMode {
  if (severity === 'fatal' || severity === 'serious') {
    if (requested === 'ai_self') {
      throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '严重或致命问题禁止 AI 自验')
    }
    return requested ?? 'user_manual'
  }
  return requested ?? 'ai_self'
}

export function assertIssueResultsCover(
  criteria: IssueCriterion[],
  results: IssueCriterionResultInput[]
): void {
  const criteriaIds = new Set(criteria.map((criterion) => criterion.id))
  const seen = new Set<string>()
  for (const result of results) {
    if (!criteriaIds.has(result.criterionId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '验收结果包含不属于该问题的标准')
    }
    if (seen.has(result.criterionId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '验收结果包含重复的标准')
    }
    seen.add(result.criterionId)
  }
  if (seen.size !== criteriaIds.size) {
    throw new FlowTaskError('VALIDATION_FAILED', '验收结果必须覆盖全部问题标准')
  }
}

export function getLatestIssueVerification(ctx: CoreContext, issueId: string) {
  return ctx.db
    .select()
    .from(issueVerifications)
    .where(eq(issueVerifications.issueId, issueId))
    .orderBy(desc(issueVerifications.createdAt), desc(issueVerifications.id))
    .get()
}

export function listAcceptanceSubmissionsForTask(
  ctx: CoreContext,
  taskId: string
): AcceptanceSubmission[] {
  return ctx.db
    .select()
    .from(acceptanceSubmissions)
    .where(eq(acceptanceSubmissions.taskId, taskId))
    .orderBy(desc(acceptanceSubmissions.createdAt), desc(acceptanceSubmissions.id))
    .all() as AcceptanceSubmission[]
}

export function sourceLabel(source: Source): string {
  if (source === 'ui') return '界面'
  if (source === 'rest') return 'REST'
  if (source === 'fcvm') return 'FCVM'
  if (source === 'mobile') return '移动端'
  return 'MCP'
}

export function auditRowToDto(row: typeof auditLogs.$inferSelect): AuditLog {
  return {
    ...row,
    deviceId: row.deviceId ?? null,
    rollbackable: isTaskSnapshotsPayload(row.before) || isTaskSnapshotsPayload(row.after)
  }
}

export function listAuditLogsForTask(ctx: CoreContext, taskId: string, limit = 100): AuditLog[] {
  const rows = ctx.db
    .select()
    .from(auditLogs)
    .where(
      sql`(
        (${auditLogs.entityType} = 'task' AND ${auditLogs.entityId} = ${taskId})
        OR EXISTS (
          SELECT 1 FROM json_each(COALESCE(${auditLogs.before}, '{"tasks":[]}'), '$.tasks') AS before_tasks
          WHERE json_extract(before_tasks.value, '$.task.id') = ${taskId}
        )
        OR EXISTS (
          SELECT 1 FROM json_each(COALESCE(${auditLogs.after}, '{"tasks":[]}'), '$.tasks') AS after_tasks
          WHERE json_extract(after_tasks.value, '$.task.id') = ${taskId}
        )
      )`
    )
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(limit)
    .all()
  return rows.map(auditRowToDto)
}
