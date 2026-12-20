import { createHash } from 'node:crypto'
import type {
  CognitiveEvaluation,
  CognitivePerception,
  CognitivePolicy,
  CognitiveStatePayload,
  CognitiveTaskFacts,
  TaskStatus
} from '@flowtask/contracts'
import { COGNITIVE_SCHEMA_VERSION } from '@flowtask/contracts'
import { retryEntryForTask } from './retry'

/**
 * 确定性事实指纹：用于判断事件/恢复周期是否真的看到了新事实。
 * observedAt 每次都会变化，必须排除；任务顺序按 id 归一。
 */
export function perceptionFingerprint(perception: CognitivePerception): string {
  const tasks = [...perception.tasks].sort((a, b) => a.id.localeCompare(b.id))
  const dependencies = [...perception.dependencies].sort(
    (a, b) =>
      a.taskId.localeCompare(b.taskId) || a.dependsOnTaskId.localeCompare(b.dependsOnTaskId)
  )
  return createHash('sha256')
    .update(
      JSON.stringify({
        rootTaskId: perception.rootTaskId,
        rootExists: perception.rootExists,
        rootStatus: perception.rootStatus,
        structureHash: perception.structureHash,
        tasks,
        dependencies,
        nextTask: perception.nextTask,
        lastActivityAt: perception.lastActivityAt,
        deliveryGate: perception.deliveryGate ?? null
      })
    )
    .digest('hex')
}

function countStatus(tasks: CognitiveTaskFacts[], status: TaskStatus): number {
  return tasks.filter((task) => task.status === status).length
}

function ratio(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

/**
 * 确定性评估：只依赖感知快照、策略与上一轮认知状态，不调用模型。
 * 风险、动量、稳定性是认知解释，不写回任务事实。
 */
export function evaluatePerception(
  perception: CognitivePerception,
  policy: CognitivePolicy,
  previousState: CognitiveStatePayload | null,
  now: Date,
  stallBaselineAt: string | null = perception.lastActivityAt
): CognitiveEvaluation {
  const tasks = perception.tasks
  const rootMissing = !perception.rootExists
  const total = tasks.length
  const pending = countStatus(tasks, 'pending')
  const inProgress = countStatus(tasks, 'in_progress')
  const completed = countStatus(tasks, 'completed')
  const cancelled = countStatus(tasks, 'cancelled')
  const unfinished = pending + inProgress
  const blocked = tasks.filter((task) => task.blocked).length
  const dependencyBlocked = tasks.filter((task) => task.dependencyBlocked).length
  const unresolvedIssuesTotal = tasks.reduce((sum, task) => sum + task.unresolvedIssues.total, 0)
  const unresolvedSevereIssues = tasks.reduce((sum, task) => sum + task.unresolvedIssues.severe, 0)

  const activeTask = perception.nextTask
    ? (tasks.find((task) => task.id === perception.nextTask?.taskId) ?? null)
    : null
  const consecutiveFailures = activeTask?.consecutiveFailures ?? 0
  const latestSubmissionPassed = activeTask?.latestSubmission?.passed ?? null
  const latestSubmissionAt = activeTask?.latestSubmission?.createdAt ?? null
  const tasksWithFailedAcceptance = tasks.filter(
    (task) => task.latestSubmission !== null && !task.latestSubmission.passed
  ).length

  const criteria = tasks.reduce(
    (sum, task) => ({
      total: sum.total + task.criteria.total,
      passed: sum.passed + task.criteria.passed,
      pending: sum.pending + task.criteria.pending,
      rejected: sum.rejected + task.criteria.rejected,
      manualPending: sum.manualPending + task.criteria.manualPending
    }),
    { total: 0, passed: 0, pending: 0, rejected: 0, manualPending: 0 }
  )

  const tasksWithCriteria = tasks.filter((task) => task.criteria.total > 0).length
  const tasksWithEvidence = tasks.filter((task) => task.evidenceCount > 0).length
  const evidenceCount = tasks.reduce((sum, task) => sum + task.evidenceCount, 0)
  const coverageRatio =
    tasksWithCriteria === 0 ? 0 : ratio(Math.min(1, tasksWithEvidence / tasksWithCriteria))
  const criteriaWithEvidence = tasks.reduce(
    (sum, task) => sum + (task.criteria.withEvidence ?? 0),
    0
  )
  const criteriaCoverageRatio = ratio(
    criteria.total === 0 ? 0 : Math.min(1, criteriaWithEvidence / criteria.total)
  )

  const rawLastActivityAt = perception.lastActivityAt
  // 停滞基准取“最近任务活动时间”与会话开始/恢复基准（stallBaselineAt）的较晚者，
  // 避免对放置较久的历史任务首次启动会话时立即判定停滞。任务事实本身不变。
  const stallReferenceAt = stallBaselineAt ?? rawLastActivityAt
  const lastActivityMs = stallReferenceAt ? Date.parse(stallReferenceAt) : null
  const idleMs = lastActivityMs === null ? 0 : Math.max(0, now.getTime() - lastActivityMs)
  const stalled = lastActivityMs !== null && idleMs >= policy.stallThresholdMs

  const success =
    perception.rootExists &&
    total > 0 &&
    tasks.every((task) => task.status === 'completed') &&
    unresolvedIssuesTotal === 0
  const noExecutableTask = perception.nextTask === null
  const isBlocked =
    noExecutableTask &&
    !rootMissing &&
    !success &&
    (unfinished > 0 || unresolvedIssuesTotal > 0 || cancelled > 0)

  const previousCompleted = previousState?.progress.completed ?? completed
  const momentum = {
    schemaVersion: 1 as const,
    completedDelta: completed - previousCompleted,
    previousCompleted,
    completed
  }

  const activeRetries =
    activeTask && previousState
      ? retryEntryForTask(previousState, activeTask.id).retriesUsed
      : 0
  const retryBudgetExhausted = activeRetries >= policy.maxRetriesPerTask

  const manualReview = {
    schemaVersion: 1 as const,
    pendingManualCriteria: criteria.manualPending,
    unresolvedSevereIssues,
    required: criteria.manualPending > 0 || unresolvedSevereIssues > 0
  }

  const highRisk =
    rootMissing || stalled || retryBudgetExhausted || unresolvedSevereIssues > 0
  const mediumRisk =
    consecutiveFailures > 0 ||
    isBlocked ||
    tasksWithFailedAcceptance > 0 ||
    criteria.manualPending > 0 ||
    blocked > 0

  const riskLevel = highRisk ? 'high' : mediumRisk ? 'medium' : 'low'
  const stability = highRisk ? 'unstable' : mediumRisk ? 'degraded' : 'stable'

  return {
    schemaVersion: COGNITIVE_SCHEMA_VERSION,
    progress: {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      total,
      pending,
      inProgress,
      completed,
      cancelled,
      blocked,
      unfinished,
      completionRatio: total === 0 ? 0 : ratio(completed / total),
      lastActivityAt: rawLastActivityAt
    },
    dependencyHealth: {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      blockedTaskCount: blocked,
      dependencyBlockedTaskCount: dependencyBlocked,
      cancelledTaskCount: cancelled,
      hasBlockedTasks: blocked > 0
    },
    acceptanceHealth: {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      criteria,
      tasksWithFailedAcceptance,
      consecutiveFailedSubmissions: consecutiveFailures,
      latestSubmissionPassed,
      latestSubmissionAt
    },
    evidenceCoverage: {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      evidenceCount,
      tasksWithEvidence,
      tasksWithCriteria,
      coverageRatio,
      criteriaWithEvidence,
      criteriaCoverageRatio
    },
    manualReview,
    stagnation: {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      stalled,
      idleMs,
      thresholdMs: policy.stallThresholdMs,
      lastActivityAt: stallReferenceAt
    },
    momentum,
    riskLevel,
    stability,
    consecutiveFailures,
    rootMissing,
    success,
    noExecutableTask,
    blocked: isBlocked
  }
}
