import { and, desc, eq, inArray, lt, or, type SQL } from 'drizzle-orm'
import {
  type AcceptanceCriterion,
  type AcceptanceSubmission,
  type AddCriterionInput,
  type CriterionOperation,
  type CriterionResultInput,
  type DeleteCriterionInput,
  type IssueDraft,
  type ListAcceptanceSubmissionsInput,
  type MutateCriteriaInput,
  type PageResult,
  type SubmitAcceptanceInput,
  type SubmitAcceptanceResult,
  type UpdateCriterionInput,
  type WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import {
  acceptanceCriteria,
  acceptanceSubmissions,
  issues,
  tasks
} from '../db/schema'
import { decodeListCursor, encodeListCursor, newId } from '../util'
import {
  buildTaskSnapshots,
  getCriteriaForTask,
  getIssueDetail,
  getTaskOrThrow,
  taskRevisionIncrementSql,
  writeTaskAudit
} from './shared'
import { insertIssueRecord } from './issues'

export type AcceptanceServiceResult = SubmitAcceptanceResult

const RESULT_STATUS = {
  passed: 'passed',
  rejected: 'rejected',
  pending: 'pending'
} as const

export class AcceptanceService {
  constructor(private readonly ctx: CoreContext) {}

  addCriterion(input: AddCriterionInput, wc: WriteContext): AcceptanceCriterion[] {
    return this.applyCriteriaOperations(
      input.taskId,
      [
        {
          op: 'add',
          content: input.content,
          requireManualReview: input.requireManualReview,
          position: input.position
        }
      ],
      wc,
      'task.criteria.add',
      '新增验收标准'
    )
  }

  updateCriterion(input: UpdateCriterionInput, wc: WriteContext): AcceptanceCriterion[] {
    return this.applyCriteriaOperations(
      input.taskId,
      [
        {
          op: 'update',
          criterionId: input.criterionId,
          content: input.content,
          requireManualReview: input.requireManualReview,
          position: input.position
        }
      ],
      wc,
      'task.criteria.update',
      '修改验收标准'
    )
  }

  deleteCriterion(input: DeleteCriterionInput, wc: WriteContext): AcceptanceCriterion[] {
    return this.applyCriteriaOperations(
      input.taskId,
      [{ op: 'delete', criterionId: input.criterionId }],
      wc,
      'task.criteria.delete',
      '删除验收标准'
    )
  }

  mutateCriteria(input: MutateCriteriaInput, wc: WriteContext): AcceptanceCriterion[] {
    return this.applyCriteriaOperations(
      input.taskId,
      input.operations,
      wc,
      'task.criteria.update_batch',
      `批量修改验收标准（${input.operations.length} 项操作）`
    )
  }

  listSubmissions(input: ListAcceptanceSubmissionsInput): PageResult<AcceptanceSubmission> {
    getTaskOrThrow(this.ctx, input.taskId)
    const conditions: SQL[] = [eq(acceptanceSubmissions.taskId, input.taskId)]
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(acceptanceSubmissions.createdAt, cursor.createdAt),
        and(eq(acceptanceSubmissions.createdAt, cursor.createdAt), lt(acceptanceSubmissions.id, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(acceptanceSubmissions)
      .where(and(...conditions))
      .orderBy(desc(acceptanceSubmissions.createdAt), desc(acceptanceSubmissions.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit) as AcceptanceSubmission[]
    const last = page[page.length - 1]
    return {
      items: page,
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  submit(input: SubmitAcceptanceInput, wc: WriteContext): AcceptanceServiceResult {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      if (task.status === 'cancelled') {
        throw new FlowTaskError('STATE_CONFLICT', '已取消的任务不能提交验收')
      }
      const criteria = getCriteriaForTask(this.ctx, task.id)
      validateTaskResults(criteria, input.criteriaResults)
      validateTaskMode(input, criteria, wc)
      if (input.passed && (input.issues?.length ?? 0) > 0) {
        throw new FlowTaskError('VALIDATION_FAILED', '验收通过时不能提交问题草稿')
      }

      const unresolvedIssues = this.ctx.db
        .select({ id: issues.id })
        .from(issues)
        .where(and(eq(issues.taskId, task.id), inArray(issues.status, ['open', 'in_progress'])))
        .all()

      if (input.passed) {
        if (input.criteriaResults.some((result) => result.result !== 'passed')) {
          throw new FlowTaskError('STATE_CONFLICT', '验收通过时所有标准必须为 passed')
        }
        if (unresolvedIssues.length > 0) {
          throw new FlowTaskError('STATE_CONFLICT', '存在未解决的问题，任务不能通过验收')
        }
      }

      const before = buildTaskSnapshots(this.ctx, [task.id])
      const now = this.ctx.nowIso()
      const createdIssueIds: string[] = []
      const resultsByCriterion = new Map(
        input.criteriaResults.map((result) => [result.criterionId, result])
      )

      for (const criterion of criteria) {
        const result = resultsByCriterion.get(criterion.id)
        if (!result) continue
        this.ctx.db
          .update(acceptanceCriteria)
          .set({ status: RESULT_STATUS[result.result], updatedAt: now })
          .where(eq(acceptanceCriteria.id, criterion.id))
          .run()
      }

      if (!input.passed) {
        const drafts = input.issues ?? []
        const coveredCriterionIds = new Set<string>()
        for (const draft of drafts) {
          if (draft.criterionId) {
            const criterion = criteria.find((item) => item.id === draft.criterionId)
            if (!criterion) {
              throw new FlowTaskError('VALIDATION_FAILED', '问题草稿引用了不存在的验收标准', {
                criterionId: draft.criterionId
              })
            }
            if (resultsByCriterion.get(criterion.id)?.result !== 'rejected') {
              throw new FlowTaskError('VALIDATION_FAILED', '问题草稿只能关联本次验收失败的标准', {
                criterionId: draft.criterionId
              })
            }
            coveredCriterionIds.add(criterion.id)
          }
          createdIssueIds.push(insertIssueRecord(this.ctx, mapIssueDraft(task.id, draft)))
        }

        const rejectedResults = input.criteriaResults.filter(
          (result) => result.result === 'rejected'
        )
        for (const result of rejectedResults) {
          const criterion = criteria.find((item) => item.id === result.criterionId)
          if (!criterion || coveredCriterionIds.has(criterion.id)) continue
          const descriptionParts: string[] = []
          if (input.notes?.trim()) descriptionParts.push(input.notes.trim())
          if (result.evidence?.trim()) descriptionParts.push(`证据：${result.evidence.trim()}`)
          createdIssueIds.push(
            insertIssueRecord(this.ctx, {
              taskId: task.id,
              title: criterion.content,
              description: descriptionParts.join('\n\n'),
              severity: 'normal',
              acceptanceMode: 'ai_self',
              criteria: [`原验收标准已满足：${criterion.content}`]
            })
          )
        }

        if (drafts.length === 0 && rejectedResults.length === 0) {
          const notes = input.notes?.trim() ?? ''
          createdIssueIds.push(
            insertIssueRecord(this.ctx, {
              taskId: task.id,
              title: notes || '验收未通过',
              description: notes ? '' : '验收未通过，请补充说明并修复。',
              severity: 'normal',
              acceptanceMode: 'ai_self'
            })
          )
        }
      }

      const submissionId = newId()
      this.ctx.db
        .insert(acceptanceSubmissions)
        .values({
          id: submissionId,
          taskId: task.id,
          passed: input.passed,
          mode: input.mode,
          notes: input.notes ?? null,
          criteriaResults: input.criteriaResults,
          source: wc.source,
          createdAt: now
        })
        .run()

      if (input.passed) {
        this.ctx.db
          .update(tasks)
          .set({
            status: 'completed',
            startedAt: task.startedAt ?? now,
            completedAt: now,
            progressPercent: 100,
            progressUpdatedAt: now,
            updatedAt: now,
            revision: taskRevisionIncrementSql()
          })
          .where(eq(tasks.id, task.id))
          .run()
      } else {
        this.ctx.db
          .update(tasks)
          .set({
            status: 'in_progress',
            startedAt: task.startedAt ?? now,
            completedAt: null,
            ...(task.status === 'completed'
              ? { progressPercent: null, progressNote: null, progressUpdatedAt: null }
              : {}),
            updatedAt: now,
            revision: taskRevisionIncrementSql()
          })
          .where(eq(tasks.id, task.id))
          .run()
      }

      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action: 'task.acceptance.submit',
        entityId: task.id,
        summary: `任务「${task.title}」验收${input.passed ? '通过' : '未通过'}`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('tasks.changed', 'task.acceptance.submit', wc.source, task.id, [task.id], wc.actor)
      for (const issueId of createdIssueIds) {
        this.ctx.emitEvent('issues.changed', 'task.acceptance.issues_created', wc.source, issueId, [
          task.id
        ], wc.actor)
      }
      const submission = this.ctx.db
        .select()
        .from(acceptanceSubmissions)
        .where(eq(acceptanceSubmissions.id, submissionId))
        .get() as AcceptanceSubmission
      const updatedTask = getTaskOrThrow(this.ctx, task.id)
      return {
        submission,
        task: updatedTask,
        issues: createdIssueIds.map((id) => getIssueDetail(this.ctx, id))
      }
    })
  }

  private applyCriteriaOperations(
    taskId: string,
    operations: CriterionOperation[],
    wc: WriteContext,
    action: string,
    summary: string
  ): AcceptanceCriterion[] {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, taskId)
      const before = buildTaskSnapshots(this.ctx, [task.id])
      let reopenCompleted = false
      const now = this.ctx.nowIso()

      for (const operation of operations) {
        if (operation.op === 'add') {
          const myNow = this.ctx.nowIso()
          const current = getCriteriaForTask(this.ctx, task.id)
          const position = Math.min(
            Math.max(operation.position ?? current.length, 0),
            current.length
          )
          if (position < current.length) {
            this.ctx.sqlite
              .prepare(
                'UPDATE acceptance_criteria SET position = position + 1, updated_at = ? WHERE task_id = ? AND position >= ?'
              )
              .run(myNow, task.id, position)
          }
          this.ctx.db
            .insert(acceptanceCriteria)
            .values({
              id: newId(),
              taskId: task.id,
              content: operation.content.trim(),
              status: 'pending',
              requireManualReview: operation.requireManualReview ?? false,
              position,
              createdAt: myNow,
              updatedAt: myNow
            })
            .run()
          if (task.status === 'completed') reopenCompleted = true
        } else if (operation.op === 'update') {
          const criterion = getCriteriaForTask(this.ctx, task.id).find(
            (item) => item.id === operation.criterionId
          )
          if (!criterion) throw new FlowTaskError('NOT_FOUND', '验收标准不存在')
          if (
            operation.content === undefined &&
            operation.requireManualReview === undefined &&
            operation.position === undefined
          ) {
            throw new FlowTaskError('VALIDATION_FAILED', '验收标准更新至少需要修改一个字段')
          }
          const contentChanged =
            operation.content !== undefined && operation.content.trim() !== criterion.content
          const manualChanged =
            operation.requireManualReview !== undefined &&
            operation.requireManualReview !== criterion.requireManualReview
          let nextStatus = criterion.status
          if (criterion.status === 'passed' && (contentChanged || manualChanged)) {
            nextStatus = 'pending'
            if (task.status === 'completed') reopenCompleted = true
          }
          const myNow = this.ctx.nowIso()
          this.ctx.db
            .update(acceptanceCriteria)
            .set({
              content: operation.content?.trim() ?? criterion.content,
              requireManualReview: operation.requireManualReview ?? criterion.requireManualReview,
              status: nextStatus,
              updatedAt: myNow
            })
            .where(eq(acceptanceCriteria.id, criterion.id))
            .run()
          if (operation.position !== undefined) {
            const list = getCriteriaForTask(this.ctx, task.id)
            const current = list.find((item) => item.id === criterion.id)
            const remaining = list.filter((item) => item.id !== criterion.id)
            const position = Math.min(Math.max(operation.position, 0), remaining.length)
            if (current) {
              remaining.splice(position, 0, current)
              remaining.forEach((item, index) => {
                if (item.position !== index) {
                  this.ctx.db
                    .update(acceptanceCriteria)
                    .set({ position: index })
                    .where(eq(acceptanceCriteria.id, item.id))
                    .run()
                }
              })
            }
          }
        } else {
          const criterion = getCriteriaForTask(this.ctx, task.id).find(
            (item) => item.id === operation.criterionId
          )
          if (!criterion) throw new FlowTaskError('NOT_FOUND', '验收标准不存在')
          this.ctx.db.delete(acceptanceCriteria).where(eq(acceptanceCriteria.id, criterion.id)).run()
          const remaining = getCriteriaForTask(this.ctx, task.id)
          remaining.forEach((item, index) => {
            if (item.position !== index) {
              this.ctx.db
                .update(acceptanceCriteria)
                .set({ position: index })
                .where(eq(acceptanceCriteria.id, item.id))
                .run()
            }
          })
        }
      }

      if (reopenCompleted && task.status === 'completed') {
        this.ctx.db
          .update(tasks)
          .set({
            status: 'in_progress',
            completedAt: null,
            startedAt: task.startedAt ?? now,
            progressPercent: null,
            progressNote: null,
            progressUpdatedAt: null,
            updatedAt: now,
            revision: taskRevisionIncrementSql()
          })
          .where(eq(tasks.id, task.id))
          .run()
      }

      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action,
        entityId: task.id,
        summary: `任务「${task.title}」${summary}`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('tasks.changed', action, wc.source, task.id, [task.id], wc.actor)
      return getCriteriaForTask(this.ctx, task.id)
    })
  }
}

function validateTaskResults(
  criteria: AcceptanceCriterion[],
  results: CriterionResultInput[]
): void {
  const ids = new Set(criteria.map((criterion) => criterion.id))
  const seen = new Set<string>()
  for (const result of results) {
    if (!ids.has(result.criterionId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '验收结果包含不属于该任务的标准')
    }
    if (seen.has(result.criterionId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '验收结果包含重复的标准')
    }
    seen.add(result.criterionId)
  }
  if (criteria.length > 0 && seen.size !== criteria.length) {
    throw new FlowTaskError('VALIDATION_FAILED', '验收结果必须覆盖每一条验收标准')
  }
  if (criteria.length === 0 && results.length > 0) {
    throw new FlowTaskError('VALIDATION_FAILED', '任务没有验收标准，不能提交标准结果')
  }
}

function validateTaskMode(
  input: SubmitAcceptanceInput,
  criteria: AcceptanceCriterion[],
  wc: WriteContext
): void {
  if (input.mode !== 'ai_self' && wc.source !== 'ui') {
    throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '人工验收只能由界面中的用户提交')
  }
  if (input.mode === 'user_manual' && input.criteriaResults.some((result) => result.result === 'pending')) {
    throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '人工验收要求所有验收标准都经过人工确认')
  }
  if (input.mode === 'user_spot') {
    const confirmed = input.criteriaResults.filter((result) => result.result !== 'pending').length
    if (confirmed === 0) {
      throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '用户抽查至少需要人工确认一条验收标准')
    }
  }
  for (const result of input.criteriaResults) {
    if (result.result !== 'passed') continue
    const criterion = criteria.find((item) => item.id === result.criterionId)
    if (criterion?.requireManualReview) {
      if (wc.source !== 'ui' || input.mode === 'ai_self') {
        throw new FlowTaskError('MANUAL_REVIEW_FORBIDDEN', '需人工复核的标准只能由界面中的用户标记为通过')
      }
    }
  }
}

function mapIssueDraft(
  taskId: string,
  draft: IssueDraft
): {
  taskId: string
  title: string
  description?: string
  severity?: 'fatal' | 'serious' | 'normal' | 'suggestion'
  acceptanceMode?: 'ai_self' | 'user_spot' | 'user_manual'
  criteria?: string[]
} {
  return {
    taskId,
    title: draft.title,
    description: draft.description,
    severity: draft.severity,
    acceptanceMode: draft.acceptanceMode,
    criteria: draft.criteria
  }
}
