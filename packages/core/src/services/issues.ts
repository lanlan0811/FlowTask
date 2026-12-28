import { and, desc, eq, lt, or, type SQL } from 'drizzle-orm'
import {
  type CreateIssueInput,
  type IssueDetail,
  type IssueSummary,
  type ListIssuesInput,
  type UpdateIssueInput,
  type VerifyIssueInput,
  type WriteContext,
  type PageResult,
  type IssueSeverity,
  type AcceptanceMode,
  type IssueCriterionResultInput
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import { issueCriteria, issueVerifications, issues } from '../db/schema'
import { newId } from '../util'
import { decodeListCursor, encodeListCursor } from '../util'
import {
  assertExpectedRevision,
  assertIssueResultsCover,
  effectiveAcceptanceMode,
  getIssueCriteriaForIssue,
  getIssueDetail,
  getTaskOrThrow,
  writeTaskAudit,
  buildTaskSnapshots,
  issueRevisionIncrementSql,
  withIssueCriteria
} from './shared'

export interface IssueRecordInput {
  taskId: string
  title: string
  description?: string
  severity?: IssueSeverity
  acceptanceMode?: AcceptanceMode
  criteria?: string[]
}

export function insertIssueRecord(ctx: CoreContext, input: IssueRecordInput): string {
  getTaskOrThrow(ctx, input.taskId)
  const title = input.title.trim()
  if (!title) throw new FlowTaskError('VALIDATION_FAILED', '问题标题不能为空')
  const severity = input.severity ?? 'normal'
  const acceptanceMode = effectiveAcceptanceMode(severity, input.acceptanceMode)
  const id = newId()
  const now = ctx.nowIso()
  ctx.db
    .insert(issues)
    .values({
      id,
      taskId: input.taskId,
      title,
      description: input.description ?? '',
      severity,
      status: 'open',
      acceptanceMode,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
      revision: 1
    })
    .run()
  const criteria = (input.criteria ?? []).map((content) => content.trim()).filter(Boolean)
  criteria.forEach((content, index) => {
    ctx.db
      .insert(issueCriteria)
      .values({
        id: newId(),
        issueId: id,
        content,
        status: 'pending',
        position: index
      })
      .run()
  })
  return id
}

export class IssuesService {
  constructor(private readonly ctx: CoreContext) {}

  list(input: ListIssuesInput = {}): PageResult<IssueSummary> {
    const conditions: SQL[] = []
    if (input.taskId) conditions.push(eq(issues.taskId, input.taskId))
    if (input.status) conditions.push(eq(issues.status, input.status))
    if (input.severity) conditions.push(eq(issues.severity, input.severity))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(issues.createdAt, cursor.createdAt),
        and(eq(issues.createdAt, cursor.createdAt), lt(issues.id, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(issues)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(issues.createdAt), desc(issues.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: withIssueCriteria(this.ctx, page),
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  get(issueId: string): IssueDetail {
    return getIssueDetail(this.ctx, issueId)
  }

  create(input: CreateIssueInput, wc: WriteContext, expectedTaskRevision?: number): IssueDetail {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      assertExpectedRevision('任务', task.revision, expectedTaskRevision)
      const before = buildTaskSnapshots(this.ctx, [task.id])
      const id = insertIssueRecord(this.ctx, input)
      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action: 'issue.create',
        entityId: id,
        entityType: 'issue',
        summary: `为任务「${task.title}」新建问题「${input.title.trim()}」`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('issues.changed', 'issue.create', wc.source, id, [task.id], wc.actor)
      return getIssueDetail(this.ctx, id)
    })
  }

  update(input: UpdateIssueInput, wc: WriteContext): IssueDetail {
    return this.ctx.runWrite(() => {
      if (
        input.title === undefined &&
        input.description === undefined &&
        input.severity === undefined &&
        input.acceptanceMode === undefined
      ) {
        throw new FlowTaskError('VALIDATION_FAILED', '问题更新至少需要修改一个字段')
      }
      const issue = this.ctx.db.select().from(issues).where(eq(issues.id, input.issueId)).get()
      if (!issue) throw new FlowTaskError('NOT_FOUND', '问题不存在')
      const task = getTaskOrThrow(this.ctx, issue.taskId)
      const before = buildTaskSnapshots(this.ctx, [task.id])
      const severity = input.severity ?? issue.severity
      const acceptanceMode = effectiveAcceptanceMode(
        severity,
        input.acceptanceMode ?? issue.acceptanceMode
      )
      const changed: string[] = []
      if (input.title !== undefined) changed.push('标题')
      if (input.description !== undefined) changed.push('描述')
      if (input.severity !== undefined) changed.push('严重程度')
      if (input.acceptanceMode !== undefined) changed.push('验收方式')
      this.ctx.db
        .update(issues)
        .set({
          title: input.title?.trim() ?? issue.title,
          description: input.description ?? issue.description,
          severity,
          acceptanceMode,
          updatedAt: this.ctx.nowIso(),
          revision: issueRevisionIncrementSql()
        })
        .where(eq(issues.id, issue.id))
        .run()
      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action: 'issue.update',
        entityId: issue.id,
        entityType: 'issue',
        summary: `更新问题「${issue.title}」：${changed.join('、')}`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('issues.changed', 'issue.update', wc.source, issue.id, [task.id], wc.actor)
      return getIssueDetail(this.ctx, issue.id)
    })
  }

  verify(input: VerifyIssueInput, wc: WriteContext): IssueDetail {
    return this.ctx.runWrite(() => {
      const issue = this.ctx.db.select().from(issues).where(eq(issues.id, input.issueId)).get()
      if (!issue) throw new FlowTaskError('NOT_FOUND', '问题不存在')
      if (issue.status === 'resolved') {
        throw new FlowTaskError('STATE_CONFLICT', '问题已解决，不能重复验收')
      }
      const task = getTaskOrThrow(this.ctx, issue.taskId)
      const criteria = getIssueCriteriaForIssue(this.ctx, issue.id)
      assertIssueResultsCover(criteria, input.results)

      if ((issue.severity === 'fatal' || issue.severity === 'serious') && input.mode === 'ai_self') {
        throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '严重或致命问题禁止 AI 自验')
      }
      if (input.mode !== 'ai_self' && wc.source !== 'ui') {
        throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '人工验收只能由界面中的用户提交')
      }
      if (
        input.mode === 'user_manual' &&
        input.results.some((result) => result.result === 'pending')
      ) {
        throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '人工验收要求所有问题标准都经过人工确认')
      }
      if (input.mode === 'user_spot') {
        const confirmed = input.results.filter((result) => result.result !== 'pending').length
        if (confirmed === 0) {
          throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '用户抽查至少需要人工确认一条问题标准')
        }
      }
      if (input.passed) {
        if (input.results.some((result) => result.result !== 'passed')) {
          throw new FlowTaskError('VALIDATION_FAILED', '问题验收通过时所有标准必须为通过')
        }
      } else if (criteria.length > 0) {
        if (input.results.every((result) => result.result === 'passed')) {
          throw new FlowTaskError('VALIDATION_FAILED', '问题验收失败时至少需要一条未通过的标准')
        }
      }

      const before = buildTaskSnapshots(this.ctx, [task.id])
      const now = this.ctx.nowIso()
      for (const result of input.results) {
        this.ctx.db
          .update(issueCriteria)
          .set({ status: result.result })
          .where(and(eq(issueCriteria.id, result.criterionId), eq(issueCriteria.issueId, issue.id)))
          .run()
      }
      const nextStatus = input.passed ? 'resolved' : 'in_progress'
      this.ctx.db
        .update(issues)
        .set({
          status: nextStatus,
          resolvedAt: input.passed ? now : null,
          updatedAt: now,
          revision: issueRevisionIncrementSql()
        })
        .where(eq(issues.id, issue.id))
        .run()
      this.ctx.db
        .insert(issueVerifications)
        .values({
          id: newId(),
          issueId: issue.id,
          passed: input.passed,
          mode: input.mode,
          notes: input.notes ?? null,
          results: input.results as IssueCriterionResultInput[],
          source: wc.source,
          createdAt: now
        })
        .run()
      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action: 'issue.verify',
        entityId: issue.id,
        entityType: 'issue',
        summary: `${input.passed ? '通过' : '未通过'}问题「${issue.title}」验收`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('issues.changed', 'issue.verify', wc.source, issue.id, [task.id], wc.actor)
      return getIssueDetail(this.ctx, issue.id)
    })
  }
}
