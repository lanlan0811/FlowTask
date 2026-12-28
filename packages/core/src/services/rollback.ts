import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm'
import {
  isTaskSnapshotsPayload,
  type AuditLog,
  type RollbackResult,
  type TaskAggregateSnapshot,
  type WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import {
  acceptanceCriteria,
  acceptanceSubmissions,
  auditLogs,
  evidence,
  gitRepos,
  issueCriteria,
  issueVerifications,
  issues,
  taskDependencies,
  taskGitCommits,
  tasks,
  type Schema
} from '../db/schema'
import {
  auditRowToDto,
  buildTaskSnapshots,
  taskRevisionIncrementSql,
  writeTaskAudit
} from './shared'

export interface RollbackAnalysis {
  log: AuditLog
  before: TaskAggregateSnapshot[]
  after: TaskAggregateSnapshot[]
  createdTaskIds: string[]
  conflicts: string[]
  warnings: string[]
  changes: string[]
  canRollback: boolean
}

function payloadTasks(value: unknown): TaskAggregateSnapshot[] {
  return isTaskSnapshotsPayload(value) ? value.tasks : []
}

function uniqueTasks(current: TaskAggregateSnapshot[]): Map<string, TaskAggregateSnapshot> {
  return new Map(current.map((snapshot) => [snapshot.task.id, snapshot]))
}

function canonical(value: unknown): string {
  // 修订号表示“发生过写入”而非业务内容；回滚差异/警告比较忽略它，避免回滚本身
  // 递增修订号后把同一批数据误判成后续修改，同时历史快照缺少 revision 也能兼容。
  return JSON.stringify(value, (key, fieldValue) => (key === 'revision' ? undefined : fieldValue))
}

function restoredRevision(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : 1
}

function describeDiff(current: TaskAggregateSnapshot, target: TaskAggregateSnapshot): string {
  const differences: string[] = []
  const fields: Array<[keyof TaskAggregateSnapshot['task'], string]> = [
    ['title', '标题'],
    ['description', '描述'],
    ['status', '状态'],
    ['priority', '优先级'],
    ['dueAt', '截止时间'],
    ['blockDeep', 'blockDeep'],
    ['parentId', '父任务'],
    ['position', '位置'],
    ['tags', '标签'],
    ['startedAt', '开始时间'],
    ['completedAt', '完成时间'],
    ['progressPercent', '执行进度'],
    ['progressNote', '进度说明'],
    ['progressUpdatedAt', '进度更新时间'],
    ['updatedAt', '更新时间']
  ]
  for (const [field, label] of fields) {
    if (canonical(current.task[field]) !== canonical(target.task[field])) {
      if (field === 'title' || field === 'description' || field === 'status' || field === 'priority') {
        differences.push(`${label}：${String(current.task[field] ?? '无')} → ${String(target.task[field] ?? '无')}`)
      } else {
        differences.push(`${label}不同`)
      }
    }
  }
  if (canonical(current.criteria) !== canonical(target.criteria)) {
    differences.push(`验收标准 ${current.criteria.length} → ${target.criteria.length}`)
  }
  if (canonical(current.issues) !== canonical(target.issues)) {
    differences.push(`问题 ${current.issues.length} → ${target.issues.length}`)
  }
  if (
    canonical([...current.dependsOnTaskIds].sort()) !==
    canonical([...target.dependsOnTaskIds].sort())
  ) {
    differences.push(`依赖 ${current.dependsOnTaskIds.length} → ${target.dependsOnTaskIds.length}`)
  }
  return differences.join('；')
}

function taskDepth(
  currentTasks: Map<string, { id: string; parentId: string | null }>,
  id: string
): number {
  let depth = 0
  let current = currentTasks.get(id)
  const seen = new Set<string>()
  while (current?.parentId && !seen.has(current.id)) {
    seen.add(current.id)
    current = currentTasks.get(current.parentId)
    depth += 1
  }
  return depth
}

export function analyzeRollback(ctx: CoreContext, log: AuditLog): RollbackAnalysis {
  if (!isTaskSnapshotsPayload(log.before) && !isTaskSnapshotsPayload(log.after)) {
    throw new FlowTaskError('VALIDATION_FAILED', '该操作不包含任务聚合快照，不能回滚')
  }
  const before = payloadTasks(log.before)
  const after = payloadTasks(log.after)
  const beforeMap = uniqueTasks(before)
  const afterMap = uniqueTasks(after)
  const createdTaskIds = [...afterMap.keys()].filter((id) => !beforeMap.has(id))
  const createdSet = new Set(createdTaskIds)
  const allTasks = ctx.db.select().from(tasks).all()
  const currentById = new Map(allTasks.map((task) => [task.id, task]))
  const affectedIds = [...new Set([...beforeMap.keys(), ...afterMap.keys()])]
  const currentSnapshots = buildTaskSnapshots(
    ctx,
    affectedIds.filter((id) => currentById.has(id))
  )
  const currentSnapshotMap = new Map(currentSnapshots.map((snapshot) => [snapshot.task.id, snapshot]))
  const conflicts: string[] = []
  const warnings: string[] = []
  const changes: string[] = []

  if (before.length === 0 && after.length === 0) {
    conflicts.push('该日志没有可回滚的任务快照')
  }

  // 新建任务若已有后来增加的子任务/依赖或证据、提交等依从数据，删除它会造成孤立或数据丢失。
  for (const task of allTasks) {
    if (task.parentId && createdSet.has(task.parentId) && !createdSet.has(task.id)) {
      if (!beforeMap.has(task.id)) {
        conflicts.push(`任务「${task.title}」后来成为本操作新建任务的子任务，回滚会使其孤立`)
      }
    }
  }
  if (createdTaskIds.length > 0) {
    const dependencyRows = ctx.db
      .select({ taskId: taskDependencies.taskId, dependsOnTaskId: taskDependencies.dependsOnTaskId })
      .from(taskDependencies)
      .where(inArray(taskDependencies.dependsOnTaskId, createdTaskIds))
      .all()
    const currentTaskMap = new Map(allTasks.map((task) => [task.id, task]))
    for (const dependency of dependencyRows) {
      if (createdSet.has(dependency.taskId) || beforeMap.has(dependency.taskId)) continue
      conflicts.push(
        `任务「${currentTaskMap.get(dependency.taskId)?.title ?? dependency.taskId}」后来依赖了本操作新建的任务，回滚会留下孤立依赖`
      )
    }
    const evidenceCount =
      ctx.db
        .select({ id: evidence.id })
        .from(evidence)
        .where(inArray(evidence.taskId, createdTaskIds))
        .all().length
    if (evidenceCount > 0) {
      conflicts.push(`本操作新建的任务已有 ${evidenceCount} 条证据，回滚删除任务会丢失证据`)
    }
    const repoCount =
      ctx.db
        .select({ id: gitRepos.id })
        .from(gitRepos)
        .where(inArray(gitRepos.taskId, createdTaskIds))
        .all().length
    if (repoCount > 0) {
      conflicts.push('本操作新建的任务已绑定 Git 仓库，回滚删除任务会解除绑定')
    }
    const commitCount =
      ctx.db
        .select({ id: taskGitCommits.id })
        .from(taskGitCommits)
        .where(inArray(taskGitCommits.taskId, createdTaskIds))
        .all().length
    if (commitCount > 0) {
      conflicts.push('本操作新建的任务已关联 Git 提交，回滚删除任务会丢失关联记录')
    }
    const submissionCount =
      ctx.db
        .select({ id: acceptanceSubmissions.id })
        .from(acceptanceSubmissions)
        .where(inArray(acceptanceSubmissions.taskId, createdTaskIds))
        .all().length
    if (submissionCount > 0) {
      conflicts.push('本操作新建的任务已有验收提交记录，回滚删除任务会丢失这些记录')
    }
    const verificationCount = ctx.db
      .select({ id: issueVerifications.id })
      .from(issueVerifications)
      .innerJoin(issues, eq(issueVerifications.issueId, issues.id))
      .where(inArray(issues.taskId, createdTaskIds))
      .all().length
    if (verificationCount > 0) {
      conflicts.push('本操作新建的任务下已有问题验证记录，回滚删除任务会丢失这些记录')
    }
  }

  // 需要恢复的任务：其父任务与依赖必须在回滚完成后仍然存在。
  for (const [taskId, snapshot] of beforeMap) {
    const parentId = snapshot.task.parentId
    if (parentId) {
      const parentAvailable =
        beforeMap.has(parentId) ||
        (currentById.has(parentId) && !createdSet.has(parentId))
      if (!parentAvailable) {
        conflicts.push(`恢复任务「${snapshot.task.title}」会使其父任务不存在（任务 ${parentId}）`)
      }
    }
    for (const dependencyId of snapshot.dependsOnTaskIds) {
      const dependencyAvailable =
        beforeMap.has(dependencyId) ||
        (currentById.has(dependencyId) && !createdSet.has(dependencyId))
      if (!dependencyAvailable) {
        conflicts.push(
          `恢复任务「${snapshot.task.title}」会使其依赖「${dependencyId}」不存在，回滚会留下孤立依赖`
        )
      }
    }
    const current = currentSnapshotMap.get(taskId)
    if (!current) {
      changes.push(`恢复已删除任务「${snapshot.task.title}」`)
    } else {
      const description = describeDiff(current, snapshot)
      if (description) changes.push(`恢复任务「${snapshot.task.title}」：${description}`)
    }
  }

  for (const id of createdTaskIds) {
    const current = currentSnapshotMap.get(id)
    if (current) changes.push(`删除本操作新建的任务「${current.task.title}」`)
  }

  for (const id of affectedIds) {
    const current = currentSnapshotMap.get(id)
    const afterSnapshot = afterMap.get(id)
    const beforeSnapshot = beforeMap.get(id)
    if (!current) continue
    if (createdSet.has(id)) {
      if (afterSnapshot && canonical(current) !== canonical(afterSnapshot)) {
        warnings.push(`任务「${current.task.title}」在创建后又被修改，回滚会删除该任务`)
      }
    } else if (beforeSnapshot) {
      if (canonical(current) !== canonical(beforeSnapshot)) {
        if (afterSnapshot && canonical(current) !== canonical(afterSnapshot)) {
          warnings.push(`任务「${current.task.title}」在本操作之后又被修改，回滚会覆盖此后修改`)
        } else if (!afterSnapshot) {
          warnings.push(`任务「${current.task.title}」当前状态与操作前不同，回滚会覆盖当前修改`)
        }
      }
      const currentCriteriaIds = new Set(current.criteria.map((criterion) => criterion.id))
      const targetCriteriaIds = new Set(beforeSnapshot.criteria.map((criterion) => criterion.id))
      const extraCriteria = [...currentCriteriaIds].filter((id) => !targetCriteriaIds.has(id)).length
      if (extraCriteria > 0) {
        warnings.push(`任务「${current.task.title}」将移除后来新增的 ${extraCriteria} 条验收标准`)
      }
      const currentIssueIds = new Set(current.issues.map((issue) => issue.id))
      const targetIssueIds = new Set(beforeSnapshot.issues.map((issue) => issue.id))
      const extraIssues = [...currentIssueIds].filter((id) => !targetIssueIds.has(id)).length
      if (extraIssues > 0) {
        warnings.push(`任务「${current.task.title}」将移除后来新增的 ${extraIssues} 个问题及其验证记录`)
      }
    }
  }

  return {
    log,
    before,
    after,
    createdTaskIds,
    conflicts: [...new Set(conflicts)],
    warnings: [...new Set(warnings)],
    changes,
    canRollback: conflicts.length === 0 && (before.length > 0 || after.length > 0)
  }
}

function upsertTask(ctx: CoreContext, snapshot: TaskAggregateSnapshot): void {
  const task = snapshot.task
  const { id, revision: _snapshotRevision, ...rest } = task
  const existing = ctx.db
    .select({ revision: tasks.revision })
    .from(tasks)
    .where(eq(tasks.id, id))
    .get()
  if (existing) {
    // 回滚是可追溯的新写入，绝不把在线修订号恢复成历史旧值。
    ctx.db
      .update(tasks)
      .set({ ...rest, revision: existing.revision + 1 })
      .where(eq(tasks.id, id))
      .run()
  } else {
    ctx.db
      .insert(tasks)
      .values({ ...rest, id, revision: restoredRevision(task.revision) + 1 })
      .run()
  }
}

function restoreCriteria(ctx: CoreContext, snapshot: TaskAggregateSnapshot): void {
  const ids = snapshot.criteria.map((criterion) => criterion.id)
  for (const criterion of snapshot.criteria) {
    ctx.db
      .insert(acceptanceCriteria)
      .values(criterion)
      .onConflictDoUpdate({
        target: acceptanceCriteria.id,
        set: {
          taskId: criterion.taskId,
          content: criterion.content,
          status: criterion.status,
          requireManualReview: criterion.requireManualReview,
          position: criterion.position,
          createdAt: criterion.createdAt,
          updatedAt: criterion.updatedAt
        }
      })
      .run()
  }
  if (ids.length > 0) {
    ctx.db
      .delete(acceptanceCriteria)
      .where(and(eq(acceptanceCriteria.taskId, snapshot.task.id), notInArray(acceptanceCriteria.id, ids)))
      .run()
  } else {
    ctx.db.delete(acceptanceCriteria).where(eq(acceptanceCriteria.taskId, snapshot.task.id)).run()
  }
}

function restoreIssues(ctx: CoreContext, snapshot: TaskAggregateSnapshot): void {
  const issueIds = snapshot.issues.map((issue) => issue.id)
  for (const issue of snapshot.issues) {
    const { criteria: issueCriteriaRows, ...issueRow } = issue
    const { id, revision: _snapshotRevision, ...issueFields } = issueRow
    const existing = ctx.db
      .select({ revision: issues.revision })
      .from(issues)
      .where(eq(issues.id, id))
      .get()
    if (existing) {
      ctx.db
        .update(issues)
        .set({ ...issueFields, revision: existing.revision + 1 })
        .where(eq(issues.id, id))
        .run()
    } else {
      ctx.db
        .insert(issues)
        .values({ ...issueFields, id, revision: restoredRevision(issue.revision) + 1 })
        .run()
    }
    const criterionIds = issueCriteriaRows.map((criterion) => criterion.id)
    for (const criterion of issueCriteriaRows) {
      ctx.db
        .insert(issueCriteria)
        .values(criterion)
        .onConflictDoUpdate({
          target: issueCriteria.id,
          set: {
            issueId: criterion.issueId,
            content: criterion.content,
            status: criterion.status,
            position: criterion.position
          }
        })
        .run()
    }
    if (criterionIds.length > 0) {
      ctx.db
        .delete(issueCriteria)
        .where(and(eq(issueCriteria.issueId, issue.id), notInArray(issueCriteria.id, criterionIds)))
        .run()
    } else {
      ctx.db.delete(issueCriteria).where(eq(issueCriteria.issueId, issue.id)).run()
    }
  }
  if (issueIds.length > 0) {
    ctx.db
      .delete(issues)
      .where(and(eq(issues.taskId, snapshot.task.id), notInArray(issues.id, issueIds)))
      .run()
  } else {
    ctx.db.delete(issues).where(eq(issues.taskId, snapshot.task.id)).run()
  }
}

function restoreDependencies(ctx: CoreContext, snapshot: TaskAggregateSnapshot): void {
  ctx.db.delete(taskDependencies).where(eq(taskDependencies.taskId, snapshot.task.id)).run()
  const ids = [...new Set(snapshot.dependsOnTaskIds)]
  for (const dependencyId of ids) {
    ctx.db
      .insert(taskDependencies)
      .values({ taskId: snapshot.task.id, dependsOnTaskId: dependencyId })
      .run()
  }
}

export function applyRollback(ctx: CoreContext, log: AuditLog, wc: WriteContext): RollbackResult {
  return ctx.runWrite(() => {
    const analysis = analyzeRollback(ctx, log)
    if (!analysis.canRollback) {
      throw new FlowTaskError(
        'ROLLBACK_CONFLICT',
        `无法回滚：${analysis.conflicts.join('；') || '存在冲突'}`,
        { conflicts: analysis.conflicts }
      )
    }
    const beforeMap = new Map(analysis.before.map((snapshot) => [snapshot.task.id, snapshot]))
    const afterMap = new Map(analysis.after.map((snapshot) => [snapshot.task.id, snapshot]))
    const affectedIds = [...new Set([...beforeMap.keys(), ...afterMap.keys()])]
    const allTasksBefore = ctx.db.select().from(tasks).all()
    const allBeforeById = new Map(allTasksBefore.map((task) => [task.id, task]))
    const currentBefore = buildTaskSnapshots(
      ctx,
      affectedIds.filter((id) => allBeforeById.has(id))
    )

    const createdExisting = analysis.createdTaskIds.filter((id) => allBeforeById.has(id))
    const deletedTaskIds: string[] = []
    const parentsToReorder = new Set<string>()
    let rootSiblingsAffected = false
    const depths = new Map(
      createdExisting.map((id) => [id, taskDepth(allBeforeById, id)])
    )
    const createdSorted = [...createdExisting].sort(
      (a, b) => (depths.get(b) ?? 0) - (depths.get(a) ?? 0)
    )
    for (const id of createdSorted) {
      const task = allBeforeById.get(id)
      if (!task) continue
      if (task.parentId) parentsToReorder.add(task.parentId)
      else rootSiblingsAffected = true
      ctx.db.delete(tasks).where(eq(tasks.id, id)).run()
      deletedTaskIds.push(id)
    }

    const restoreDepths = new Map<string, number>()
    const computeRestoreDepth = (id: string, seen = new Set<string>()): number => {
      if (restoreDepths.has(id)) return restoreDepths.get(id) ?? 0
      if (seen.has(id)) return 0
      const snapshot = beforeMap.get(id)
      if (!snapshot) return 0
      const parentId = snapshot.task.parentId
      let depth = 0
      if (parentId && beforeMap.has(parentId)) {
        seen.add(id)
        depth = computeRestoreDepth(parentId, seen) + 1
      }
      restoreDepths.set(id, depth)
      return depth
    }
    const restoreOrder = [...beforeMap.keys()].sort(
      (a, b) => computeRestoreDepth(a) - computeRestoreDepth(b)
    )
    const restoredTaskIds: string[] = []
    for (const id of restoreOrder) {
      const snapshot = beforeMap.get(id)
      if (!snapshot) continue
      upsertTask(ctx, snapshot)
      restoreCriteria(ctx, snapshot)
      restoreIssues(ctx, snapshot)
      restoreDependencies(ctx, snapshot)
      restoredTaskIds.push(id)
    }

    // 新建任务被回滚删除后，让剩余同级任务仍保持稠密 position。
    for (const parentId of parentsToReorder) {
      if (!allBeforeById.has(parentId)) continue
      const siblings = ctx.db
        .select()
        .from(tasks)
        .where(eq(tasks.parentId, parentId))
        .all()
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      siblings.forEach((sibling, index) => {
        if (sibling.position !== index) {
          ctx.db
            .update(tasks)
            .set({ position: index, revision: taskRevisionIncrementSql() })
            .where(eq(tasks.id, sibling.id))
            .run()
        }
      })
    }
    if (rootSiblingsAffected) {
      const nullParentSiblings = ctx.db
        .select()
        .from(tasks)
        .where(isNull(tasks.parentId))
        .all()
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      nullParentSiblings.forEach((sibling, index) => {
        if (sibling.position !== index) {
          ctx.db
            .update(tasks)
            .set({ position: index, revision: taskRevisionIncrementSql() })
            .where(eq(tasks.id, sibling.id))
            .run()
        }
      })
    }

    const currentAfter = buildTaskSnapshots(ctx, affectedIds)
    const auditId = writeTaskAudit(ctx, {
      action: 'task.rollback',
      entityId: log.entityId,
      summary: `回滚操作「${log.action}」：${log.summary}`,
      before: currentBefore,
      after: currentAfter,
      wc
    })
    ctx.emitEvent('tasks.changed', 'task.rollback', wc.source, log.entityId, [])
    const row = ctx.db.select().from(auditLogs).where(eq(auditLogs.id, auditId)).get()
    if (!row) throw new FlowTaskError('INTERNAL_ERROR', '回滚审计记录写入失败')
    return {
      log: auditRowToDto(row),
      restoredTaskIds,
      deletedTaskIds
    }
  })
}

export type TaskSnapshotTable = Schema['tasks']
