import type {
  CognitiveDecision,
  CognitiveEvaluation,
  CognitivePerception,
  CognitivePolicy,
  CognitiveStatePayload,
  CognitiveTriggerKind,
  CognitiveWakeKind
} from '@flowtask/contracts'
import { retryDelayMs } from './policy'
import { retryEntryForTask } from './retry'

const ACTIVITY_WAKE_EVENTS = [
  'tasks.changed',
  'issues.changed',
  'evidence.changed',
  'git.changed'
]

export interface CognitiveDecisionOutcome {
  decision: CognitiveDecision
  reasonCode: string
  reasonText: string
  taskId: string | null
  waitReason: string | null
  waitReasonText: string | null
  wakeKind: CognitiveWakeKind
  wakeAt: string | null
  wakeEvents: string[]
  requiresHuman: boolean
  consumesRetry: boolean
  followUpReassess: boolean
  haltStatus: 'halted' | 'failed' | null
  /** 本轮是否把停滞基准重置为 now（重试退避后给一个新的完整观察窗口）。 */
  resetStallBaseline: boolean
}

export interface CognitiveDecisionInput {
  evaluation: CognitiveEvaluation
  perception: CognitivePerception
  previousState: CognitiveStatePayload | null
  policy: CognitivePolicy
  now: Date
  triggerKind: CognitiveTriggerKind
  /** 本轮感知的事实指纹（与 state.perception.factsHash 同算法）。 */
  factsFingerprint: string
}

function stallWakeAt(lastActivityAt: string | null, policy: CognitivePolicy, now: Date): string {
  const thresholdWake =
    lastActivityAt === null ? now.getTime() + policy.stallThresholdMs : Date.parse(lastActivityAt) + policy.stallThresholdMs
  return new Date(Math.max(now.getTime() + 1, thresholdWake)).toISOString()
}

function baseOutcome(partial: Partial<CognitiveDecisionOutcome> & {
  decision: CognitiveDecision
  reasonCode: string
  reasonText: string
}): CognitiveDecisionOutcome {
  return {
    taskId: null,
    waitReason: null,
    waitReasonText: null,
    wakeKind: 'none',
    wakeAt: null,
    wakeEvents: [],
    requiresHuman: false,
    consumesRetry: false,
    followUpReassess: false,
    haltStatus: null,
    resetStallBaseline: false,
    ...partial
  }
}

function escalate(
  reasonCode: string,
  reasonText: string,
  taskId: string | null = null,
  waitReason: string | null = reasonCode
): CognitiveDecisionOutcome {
  return baseOutcome({
    decision: 'escalate',
    reasonCode,
    reasonText,
    taskId,
    waitReason: waitReason ?? reasonCode,
    waitReasonText: reasonText,
    wakeKind: 'manual',
    requiresHuman: true
  })
}

function retryOutcome(
  policy: CognitivePolicy,
  now: Date,
  retriesUsed: number,
  reasonCode: string,
  reasonText: string,
  taskId: string
): CognitiveDecisionOutcome {
  const nextRetryAt = new Date(now.getTime() + retryDelayMs(policy, retriesUsed)).toISOString()
  return baseOutcome({
    decision: 'retry',
    reasonCode,
    reasonText,
    taskId,
    waitReason: 'retry_backoff',
    waitReasonText: `${reasonText}（等待退避至 ${nextRetryAt}）`,
    wakeKind: 'timer',
    wakeAt: nextRetryAt,
    consumesRetry: true
  })
}

/**
 * 确定性决策：优先级为 目标缺失 → 目标达成 → 周期预算 → 重新评估 → 阻塞/等待 → 失败重试 → 停滞重试 → 继续。
 * 重试只增加认知侧预算与退避，不修改任务状态，不代替领域验收。
 */
export function decideCognitive(input: CognitiveDecisionInput): CognitiveDecisionOutcome {
  const { evaluation, perception, previousState, policy, now, factsFingerprint } = input

  if (!perception.rootExists) {
    return baseOutcome({
      decision: 'halt',
      reasonCode: 'root_task_missing',
      reasonText: '根任务已不存在，认知会话无法继续，已停止认知运行（不会取消任务）',
      haltStatus: 'failed'
    })
  }

  if (evaluation.success) {
    const gate = perception.deliveryGate
    if (gate && gate.required && !gate.completionAllowed) {
      const status = gate.status
      let reasonCode = 'delivery_gate_required'
      let reasonText = '任务树已完成，但必须先通过强制 FCVM 交付门禁才能完成认知目标'
      if (status === 'requested' || status === 'pending') {
        reasonCode = 'delivery_gate_requested'
        reasonText = '交付验证请求已生成，等待开始并提交完整验证证据'
      } else if (status === 'validating') {
        reasonCode = 'delivery_gate_validating'
        reasonText = '交付验证正在进行，等待真实命令结果与结构化证据终态'
      } else if (status === 'failed') {
        reasonCode = 'delivery_gate_failed'
        reasonText = '交付验证失败，必须按失败检查项关联的修复要求处理后重新验证'
      } else if (status === 'repair_required') {
        reasonCode = 'delivery_gate_repair_required'
        reasonText = '交付门禁要求修复；完成修复任务与问题验收后将以新快照重新验证'
      } else if (status === 'blocked') {
        reasonCode = 'delivery_gate_blocked'
        reasonText = gate.pendingManualReview
          ? '交付门禁被阻塞：存在尚未完成的强制人工审核，需要用户在桌面端处理'
          : '交付门禁被环境、配置、权限或执行中断阻塞，需要解除阻塞条件后重新验证'
      } else if (status === 'stale' || status === 'passed') {
        reasonCode = 'delivery_gate_stale'
        reasonText = '原有交付通过已不适用于当前快照或策略，必须重新验证'
      }
      return baseOutcome({
        decision: 'wait',
        reasonCode,
        reasonText,
        taskId: perception.rootTaskId,
        waitReason: reasonCode,
        waitReasonText: reasonText,
        wakeKind: 'event',
        wakeEvents: ['delivery_gate.changed'],
        requiresHuman: status === 'blocked' || gate.pendingManualReview
      })
    }
    return baseOutcome({
      decision: 'complete',
      reasonCode: gate?.required ? 'goal_completed_with_delivery_gate' : 'goal_completed',
      reasonText: gate?.required
        ? '根目标工作完成且当前交付门禁为有效 PASS，允许完成认知会话'
        : '根目标下所有任务均已完成，且不存在未解决问题',
      taskId: perception.rootTaskId
    })
  }

  const cyclesRun = previousState?.control.cyclesRun ?? 0
  if (cyclesRun >= policy.maxCyclesPerSession) {
    return escalate(
      'cycle_budget_exhausted',
      `已达到最大认知周期数 ${policy.maxCyclesPerSession}，需要人工介入；可新建认知会话继续运行`
    )
  }

  if (previousState) {
    if (previousState.control.reassessRequested) {
      return baseOutcome({
        decision: 'reassess',
        reasonCode: 'manual_reassess_requested',
        reasonText: '收到人工重新评估请求，重新感知任务树与运行状态',
        wakeKind: 'timer',
        wakeAt: stallWakeAt(evaluation.stagnation.lastActivityAt, policy, now),
        followUpReassess: true
      })
    }
    if (previousState.perception.structureHash !== perception.structureHash) {
      return baseOutcome({
        decision: 'reassess',
        reasonCode: 'task_structure_changed',
        reasonText: '任务树结构或验收标准发生变化，重新评估运行状态',
        wakeKind: 'timer',
        wakeAt: stallWakeAt(evaluation.stagnation.lastActivityAt, policy, now),
        followUpReassess: true
      })
    }
  }

  const activeTask = perception.nextTask
    ? (perception.tasks.find((task) => task.id === perception.nextTask?.taskId) ?? null)
    : null

  if (!activeTask) {
    if (evaluation.stagnation.stalled) {
      return escalate(
        'stalled_without_executable_task',
        '当前没有可执行任务且已超过停滞阈值，需要人工介入'
      )
    }
    const hasUnresolvedIssues = perception.tasks.some((task) => task.unresolvedIssues.total > 0)
    const reasonCode =
      evaluation.dependencyHealth.blockedTaskCount > 0
        ? 'blocked_by_dependencies'
        : hasUnresolvedIssues
          ? 'unresolved_issues_waiting'
          : evaluation.progress.cancelled > 0
            ? 'blocked_by_cancelled_task'
            : 'no_executable_task'
    const reasonText =
      reasonCode === 'blocked_by_dependencies'
        ? '存在依赖未满足的任务，等待前置任务完成'
        : reasonCode === 'unresolved_issues_waiting'
          ? '没有可执行任务，但仍有未解决问题，等待问题闭环'
          : reasonCode === 'blocked_by_cancelled_task'
            ? '存在已取消任务，目标无法自动达成，等待人工处理'
            : '当前没有可执行任务，等待任务事实变化'
    return baseOutcome({
      decision: 'wait',
      reasonCode,
      reasonText,
      waitReason: reasonCode,
      waitReasonText: reasonText,
      wakeKind: 'event',
      wakeEvents: ['tasks.changed', 'issues.changed', 'evidence.changed', 'git.changed'],
      wakeAt: stallWakeAt(evaluation.stagnation.lastActivityAt, policy, now)
    })
  }

  const activeTaskId = activeTask.id
  const retryEntry = retryEntryForTask(previousState, activeTaskId)
  const retriesUsed = retryEntry.retriesUsed
  const nextRetryAt = retryEntry.nextRetryAt
  const factsUnchangedSinceRetry =
    retryEntry.basisFingerprint !== null && retryEntry.basisFingerprint === factsFingerprint

  /**
   * 授权重试前的事实门控：同一 task 上次重试授权后事实从未变化时，纯计时器到点
   * 不再消耗预算；给一个完整的新观察窗口等待外部活动，窗口再到期才升级。
   */
  const authorizeRetry = (
    reasonCode: string,
    reasonText: string
  ): CognitiveDecisionOutcome => {
    if (factsUnchangedSinceRetry) {
      if (previousState?.control.lastDecision === 'retry') {
        const wakeAt = new Date(now.getTime() + policy.stallThresholdMs).toISOString()
        return baseOutcome({
          decision: 'wait',
          reasonCode: 'retry_awaiting_activity',
          reasonText: `任务「${activeTask.title}」已授权重试，等待外部执行者产生新的执行活动`,
          taskId: activeTaskId,
          waitReason: 'retry_awaiting_activity',
          waitReasonText: `重试退避已结束，等待外部执行活动（${wakeAt} 前无新活动则升级）`,
          wakeKind: 'event',
          wakeEvents: ACTIVITY_WAKE_EVENTS,
          wakeAt,
          resetStallBaseline: true
        })
      }
      if (evaluation.stagnation.stalled) {
        return escalate(
          'retry_not_attempted',
          `任务「${activeTask.title}」已授权重试，但观察窗口内仍无新的执行活动，需要人工介入`,
          activeTaskId
        )
      }
      return baseOutcome({
        decision: 'wait',
        reasonCode: 'retry_awaiting_activity',
        reasonText: `任务「${activeTask.title}」已授权重试，等待外部执行者产生新的执行活动`,
        taskId: activeTaskId,
        waitReason: 'retry_awaiting_activity',
        waitReasonText: `等待外部执行活动（事件或停滞复核）`,
        wakeKind: 'event',
        wakeEvents: ACTIVITY_WAKE_EVENTS,
        wakeAt: stallWakeAt(evaluation.stagnation.lastActivityAt, policy, now)
      })
    }
    return retryOutcome(policy, now, retriesUsed, reasonCode, reasonText, activeTaskId)
  }

  const manualOnlyBlocking =
    activeTask.status === 'in_progress' &&
    activeTask.criteria.manualPending > 0 &&
    activeTask.criteria.pending - activeTask.criteria.manualPending === 0 &&
    activeTask.criteria.rejected === 0
  if (manualOnlyBlocking) {
    if (evaluation.stagnation.stalled) {
      return escalate(
        'manual_review_overdue',
        `任务「${activeTask.title}」等待人工复核超过停滞阈值，需要人工介入`,
        activeTaskId
      )
    }
    return baseOutcome({
      decision: 'wait',
      reasonCode: 'manual_review_pending',
      reasonText: `任务「${activeTask.title}」存在需人工复核的验收标准，等待界面人工验收`,
      taskId: activeTaskId,
      waitReason: 'manual_review_pending',
      waitReasonText: `任务「${activeTask.title}」等待界面人工验收`,
      wakeKind: 'event',
      wakeEvents: ['tasks.changed', 'issues.changed', 'git.changed'],
      wakeAt: stallWakeAt(evaluation.stagnation.lastActivityAt, policy, now),
      requiresHuman: true
    })
  }

  const latestFailed = activeTask.latestSubmission !== null && !activeTask.latestSubmission.passed
  if (latestFailed) {
    if (retriesUsed >= policy.maxRetriesPerTask) {
      return escalate(
        'retry_budget_exhausted',
        `任务「${activeTask.title}」验收连续失败且重试预算已用尽，需要人工介入`,
        activeTaskId
      )
    }
    if (nextRetryAt && Date.parse(nextRetryAt) > now.getTime()) {
      return baseOutcome({
        decision: 'wait',
        reasonCode: 'retry_backoff',
        reasonText: `任务「${activeTask.title}」等待重试退避结束`,
        taskId: activeTaskId,
        waitReason: 'retry_backoff',
        waitReasonText: `任务「${activeTask.title}」重试退避至 ${nextRetryAt}`,
        wakeKind: 'timer',
        wakeAt: nextRetryAt
      })
    }
    return authorizeRetry(
      'acceptance_failed',
      `任务「${activeTask.title}」验收未通过，授权第 ${retriesUsed + 1} 次重试`,
    )
  }

  if (evaluation.stagnation.stalled) {
    if (retriesUsed >= policy.maxRetriesPerTask) {
      return escalate(
        'stalled_retry_budget_exhausted',
        `任务「${activeTask.title}」运行停滞且重试预算已用尽，需要人工介入`,
        activeTaskId
      )
    }
    return authorizeRetry(
      'task_stalled',
      `任务「${activeTask.title}」超过停滞阈值，授权第 ${retriesUsed + 1} 次重试`,
    )
  }

  return baseOutcome({
    decision: 'continue',
    reasonCode: activeTask.status === 'in_progress' ? 'task_in_progress' : 'task_ready',
    reasonText:
      activeTask.status === 'in_progress'
        ? `任务「${activeTask.title}」正在执行，继续内环`
        : `任务「${activeTask.title}」等待外部执行者领取`,
    taskId: activeTaskId,
    wakeKind: 'timer',
    wakeAt: stallWakeAt(evaluation.stagnation.lastActivityAt, policy, now)
  })
}
