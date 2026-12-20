import { asc, inArray } from 'drizzle-orm'
import type { DeliveryCheckKey, DeliveryJsonObject } from '@flowtask/contracts'
import type { CoreContext } from '../../context'
import {
  acceptanceCriteria,
  acceptanceSubmissions,
  evidence,
  issues,
  taskDependencies,
  tasks
} from '../../db/schema'
import { getSubtreeIds } from '../shared'

export type CoreCheckKey = 'task_tree' | 'acceptance_coverage' | 'issue_closure' | 'evidence_coverage'

export interface CoreCheckFact {
  checkKey: CoreCheckKey
  status: 'passed' | 'failed'
  summary: string
  details: DeliveryJsonObject
}

export interface CoreFactsResult {
  facts: Record<CoreCheckKey, CoreCheckFact>
  workReady: boolean
  workReasons: string[]
  subtreeIds: string[]
  rootExists: boolean
}

export function computeCoreCheckFacts(ctx: CoreContext, rootTaskId: string): CoreFactsResult {
  const root = ctx.db.select().from(tasks).where(inArray(tasks.id, [rootTaskId])).get()
  const subtreeIds = root ? getSubtreeIds(ctx, rootTaskId) : []
  const taskRows = subtreeIds.length
    ? ctx.db.select().from(tasks).where(inArray(tasks.id, subtreeIds)).all()
    : []
  const criteriaRows = subtreeIds.length
    ? ctx.db
        .select()
        .from(acceptanceCriteria)
        .where(inArray(acceptanceCriteria.taskId, subtreeIds))
        .orderBy(asc(acceptanceCriteria.taskId), asc(acceptanceCriteria.position), asc(acceptanceCriteria.id))
        .all()
    : []
  const submissionRows = subtreeIds.length
    ? ctx.db
        .select()
        .from(acceptanceSubmissions)
        .where(inArray(acceptanceSubmissions.taskId, subtreeIds))
        .all()
    : []
  const issueRows = subtreeIds.length
    ? ctx.db.select().from(issues).where(inArray(issues.taskId, subtreeIds)).all()
    : []
  const dependencyRows = subtreeIds.length
    ? ctx.db.select().from(taskDependencies).where(inArray(taskDependencies.taskId, subtreeIds)).all()
    : []
  const dependencyTargetIds = [...new Set(dependencyRows.map((row) => row.dependsOnTaskId))]
  const dependencyTargetRows = dependencyTargetIds.length
    ? ctx.db.select({ id: tasks.id, status: tasks.status }).from(tasks).where(inArray(tasks.id, dependencyTargetIds)).all()
    : []
  const dependencyTargetById = new Map(dependencyTargetRows.map((row) => [row.id, row.status]))
  const evidenceRows = subtreeIds.length
    ? ctx.db.select({ id: evidence.id, taskId: evidence.taskId, criterionId: evidence.criterionId }).from(evidence).where(inArray(evidence.taskId, subtreeIds)).all()
    : []

  const taskByStatus = taskRows.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1
    return acc
  }, {})
  const incompleteTasks = taskRows.filter((row) => row.status !== 'completed').map((row) => row.id)
  const unsatisfiedDependencies = dependencyRows.filter(
    (row) => dependencyTargetById.get(row.dependsOnTaskId) !== 'completed'
  )
  const missingTaskIds = [...new Set(dependencyRows.map((row) => row.taskId))].filter(
    (id) => root && id === rootTaskId && !taskRows.some((row) => row.id === id)
  )
  const taskTreePassed = Boolean(root) && taskRows.length > 0 && incompleteTasks.length === 0 && unsatisfiedDependencies.length === 0 && taskRows.every((row) => row.status === 'completed')
  const taskTree: CoreCheckFact = {
    checkKey: 'task_tree',
    status: taskTreePassed ? 'passed' : 'failed',
    summary: taskTreePassed
      ? `根任务与子树全部完成（${taskRows.length} 个任务），依赖均满足`
      : `任务树尚未完成：${incompleteTasks.length} 个未完成任务，${unsatisfiedDependencies.length} 个依赖未满足`,
    details: {
      rootExists: Boolean(root),
      totalTasks: taskRows.length,
      byStatus: taskByStatus,
      incompleteTaskIds: incompleteTasks.slice(0, 100),
      unsatisfiedDependencyCount: unsatisfiedDependencies.length,
      missingTaskIds: missingTaskIds.slice(0, 100)
    }
  }

  const criteriaByTask = new Map<string, typeof criteriaRows>()
  for (const criterion of criteriaRows) {
    const list = criteriaByTask.get(criterion.taskId) ?? []
    list.push(criterion)
    criteriaByTask.set(criterion.taskId, list)
  }
  const latestSubmissionByTask = new Map<string, typeof submissionRows[number]>()
  for (const submission of submissionRows) {
    const current = latestSubmissionByTask.get(submission.taskId)
    if (!current || submission.createdAt > current.createdAt || (submission.createdAt === current.createdAt && submission.id > current.id)) {
      latestSubmissionByTask.set(submission.taskId, submission)
    }
  }
  const tasksWithoutPassedSubmission = taskRows
    .filter((row) => latestSubmissionByTask.get(row.id)?.passed !== true)
    .map((row) => row.id)
  const failedCriteria = criteriaRows.filter((row) => row.status !== 'passed')
  const pendingManualCriteria = criteriaRows.filter((row) => row.requireManualReview && row.status !== 'passed')
  const acceptancePassed =
    taskRows.length > 0 &&
    tasksWithoutPassedSubmission.length === 0 &&
    failedCriteria.length === 0 &&
    pendingManualCriteria.length === 0
  const acceptanceCoverage: CoreCheckFact = {
    checkKey: 'acceptance_coverage',
    status: acceptancePassed ? 'passed' : 'failed',
    summary: acceptancePassed
      ? `所有任务均有最新通过验收记录，${criteriaRows.length} 条验收标准全部通过`
      : `验收覆盖不足：${tasksWithoutPassedSubmission.length} 个任务未有通过验收，${failedCriteria.length} 条标准未通过，${pendingManualCriteria.length} 条强制人工审核待完成`,
    details: {
      totalCriteria: criteriaRows.length,
      failedCriteriaCount: failedCriteria.length,
      pendingManualCriteria: pendingManualCriteria.length,
      tasksWithoutPassedSubmission: tasksWithoutPassedSubmission.slice(0, 100)
    }
  }

  const unresolvedIssues = issueRows.filter((row) => row.status === 'open' || row.status === 'in_progress')
  const issueClosure: CoreCheckFact = {
    checkKey: 'issue_closure',
    status: unresolvedIssues.length === 0 ? 'passed' : 'failed',
    summary:
      unresolvedIssues.length === 0
        ? `子树内 ${issueRows.length} 个问题均已解决`
        : `仍有 ${unresolvedIssues.length} 个未解决问题`,
    details: {
      totalIssues: issueRows.length,
      unresolvedIssueIds: unresolvedIssues.map((row) => row.id).slice(0, 100)
    }
  }

  const criterionIdsWithEvidence = new Set(evidenceRows.map((row) => row.criterionId).filter((id): id is string => Boolean(id)))
  const taskIdsWithEvidence = new Set(evidenceRows.map((row) => row.taskId))
  const criteriaWithoutEvidence: string[] = []
  const tasksWithoutEvidence: string[] = []
  for (const task of taskRows) {
    const criteria = criteriaByTask.get(task.id) ?? []
    if (criteria.length === 0) {
      if (!taskIdsWithEvidence.has(task.id)) tasksWithoutEvidence.push(task.id)
      continue
    }
    for (const criterion of criteria) {
      if (!criterionIdsWithEvidence.has(criterion.id)) criteriaWithoutEvidence.push(criterion.id)
    }
  }
  const evidencePassed = criteriaWithoutEvidence.length === 0 && tasksWithoutEvidence.length === 0
  const evidenceCoverage: CoreCheckFact = {
    checkKey: 'evidence_coverage',
    status: evidencePassed ? 'passed' : 'failed',
    summary: evidencePassed
      ? '每条有效验收标准都有对应证据'
      : `证据覆盖不足：${criteriaWithoutEvidence.length} 条验收标准无证据，${tasksWithoutEvidence.length} 个无标准任务无证据`,
    details: {
      evidenceCount: evidenceRows.length,
      criteriaWithoutEvidence: criteriaWithoutEvidence.slice(0, 100),
      taskIdsWithoutEvidence: tasksWithoutEvidence.slice(0, 100)
    }
  }

  const facts = {
    task_tree: taskTree,
    acceptance_coverage: acceptanceCoverage,
    issue_closure: issueClosure,
    evidence_coverage: evidenceCoverage
  } satisfies Record<CoreCheckKey, CoreCheckFact>
  const workReasons: string[] = []
  if (!root) workReasons.push('根任务不存在')
  if (taskTree.status !== 'passed') workReasons.push(taskTree.summary)
  if (acceptanceCoverage.status !== 'passed') workReasons.push(acceptanceCoverage.summary)
  if (issueClosure.status !== 'passed') workReasons.push(issueClosure.summary)
  return {
    facts,
    workReady: Boolean(root) && taskTree.status === 'passed' && acceptanceCoverage.status === 'passed' && issueClosure.status === 'passed',
    workReasons,
    subtreeIds,
    rootExists: Boolean(root)
  }
}

export const CORE_FACT_KEYS: readonly CoreCheckKey[] = [
  'task_tree',
  'acceptance_coverage',
  'issue_closure',
  'evidence_coverage'
]

export function isCoreCheckKey(key: DeliveryCheckKey): key is CoreCheckKey {
  return (CORE_FACT_KEYS as readonly string[]).includes(key)
}
