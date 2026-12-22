import type {
  CognitiveAutomationMode,
  CognitiveGoalPhase,
  CognitiveSessionController,
  CognitiveSessionOrigin,
  CognitiveSessionStatus
} from '@flowtask/contracts'

/**
 * V2 自动编排的固定资源限制。初版不做设置项，常量集中在这里便于测试与文档
 * 引用；以后开放为偏好时必须保持保守默认值。
 */
export const COGNITIVE_AUTOMATION_LIMITS = {
  /** 同一目标周期最多创建的自动会话数（含首次，最多两次 failed 替代）。 */
  maxAutoAttemptsPerEpoch: 3,
  /** 单个自动会话首轮 start 的自动重试次数。 */
  maxStartAttempts: 5,
  retryBaseMs: 2000,
  retryCapMs: 60_000,
  /** 全局待处理作业上限，超出则只保留诊断记录，不再排队。 */
  maxPendingJobs: 1000
} as const

export const AUTO_TRIGGER_REASON_TEXT: Record<string, string> = {
  switch_disabled: '全局自动触发开关已关闭',
  tree_manual: '任务树处于人工控制模式',
  task_missing: '受影响任务不存在',
  parent_cycle: '任务父链存在环',
  root_goal_completed: '根目标已达成',
  goal_inactive: '根目标不可用',
  user_paused: '会话已暂停，等待用户恢复',
  awaiting_human: '会话已升级，等待人工处理',
  user_halted_rearm_required: '本周期会话已终止，需重新启用自动',
  session_completed_epoch: '本周期会话已完成',
  session_failed_retry: '会话失败，等待退避后自动替代',
  retry_backoff: '会话失败后处于退避等待',
  retry_budget_exhausted: '本周期自动尝试预算已耗尽，需人工重新启用',
  scope_occupied: '作用域存在未结束的认知会话',
  user_controlled: '会话由人工接管，自动不推进',
  manual_session: '会话由人工管理，自动不推进',
  overlapping_session: '任务树存在重叠的未结束认知会话',
  root_scope_changed: '任务树顶层归属已变化',
  goal_scope_changed: '任务树顶层归属已变化，旧目标范围会话已归档',
  goal_removed: '根任务已删除',
  goal_reopened: '根目标重新打开，旧周期会话已归档',
  cancelled_by_manual: '任务树切换为人工模式，自动作业已取消',
  cancelled_by_switch: '全局自动触发关闭，自动作业已取消',
  cancelled_goal_inactive: '根目标已不可用，自动作业已取消',
  start_failed: '自动会话首轮启动失败',
  start_retry_exhausted: '自动会话启动重试耗尽，需人工重新启用',
  queue_limit: '全局待处理自动作业已达上限，本次未入队'
}

export const TERMINAL_COGNITIVE_STATUSES: ReadonlySet<CognitiveSessionStatus> = new Set([
  'halted',
  'completed',
  'failed',
  'superseded'
])

export function isTerminalCognitiveStatus(status: CognitiveSessionStatus): boolean {
  return TERMINAL_COGNITIVE_STATUSES.has(status)
}

export function isUnfinishedCognitiveStatus(status: CognitiveSessionStatus): boolean {
  return (
    status === 'created' ||
    status === 'running' ||
    status === 'waiting' ||
    status === 'paused' ||
    status === 'escalated'
  )
}

export interface AutomationSessionFact {
  id: string
  rootTaskId: string
  status: CognitiveSessionStatus
  origin: CognitiveSessionOrigin
  controller: CognitiveSessionController
  goalEpoch: number
  createdAt: string
}

export interface AutoRegistrationInput {
  globalEnabled: boolean
  rootMode: CognitiveAutomationMode
  rootMissing: boolean
  goalPhase: CognitiveGoalPhase
  goalEpoch: number
  autoAttempts: number
  backoffUntil: string | null
  rearmedAt: string | null
  nowMs: number
  /** 任意祖先/后代重叠的未结束会话；自动绝不抢占/绕过。 */
  activeSession: AutomationSessionFact | null
  /** 当前根最近创建的会话，可能来自本周期或旧周期、可能已终态。 */
  latestSession: AutomationSessionFact | null
}

export type AutoRegistrationDecision =
  | { kind: 'skip'; reason: string; sessionId: string | null }
  | { kind: 'reuse'; sessionId: string; start: boolean }
  | { kind: 'create'; replaceSessionId: string | null }

/**
 * 自动注册唯一决策入口。授权（全局开关/根模式）与运行状态分开判断；
 * 只有“没有任何未结束会话且预算/退避允许”时才创建。
 */
export function decideAutoRegistration(input: AutoRegistrationInput): AutoRegistrationDecision {
  if (!input.globalEnabled) {
    return { kind: 'skip', reason: 'switch_disabled', sessionId: null }
  }
  if (input.rootMissing) {
    return { kind: 'skip', reason: 'task_missing', sessionId: null }
  }
  if (input.rootMode !== 'auto') {
    return { kind: 'skip', reason: 'tree_manual', sessionId: null }
  }
  const active = input.activeSession
  if (active) {
    if (active.goalEpoch !== input.goalEpoch) {
      return { kind: 'skip', reason: 'scope_occupied', sessionId: active.id }
    }
    if (active.controller !== 'auto') {
      return {
        kind: 'skip',
        reason: active.origin === 'manual' ? 'manual_session' : 'user_controlled',
        sessionId: active.id
      }
    }
    if (active.status === 'created') {
      return { kind: 'reuse', sessionId: active.id, start: true }
    }
    if (active.status === 'running' || active.status === 'waiting') {
      return { kind: 'reuse', sessionId: active.id, start: false }
    }
    if (active.status === 'paused') {
      return { kind: 'skip', reason: 'user_paused', sessionId: active.id }
    }
    if (active.status === 'escalated') {
      return { kind: 'skip', reason: 'awaiting_human', sessionId: active.id }
    }
    return { kind: 'skip', reason: 'scope_occupied', sessionId: active.id }
  }

  // 已有未结束会话时优先复用/等待它，即使本次写入刚好达成目标或根已不活跃，
  // 也要让现有会话观察到新事实并走自己的 complete/halt 规则。
  if (input.goalPhase === 'achieved') {
    return { kind: 'skip', reason: 'root_goal_completed', sessionId: null }
  }
  if (input.goalPhase !== 'active') {
    return { kind: 'skip', reason: 'goal_inactive', sessionId: null }
  }

  if (
    input.autoAttempts >= COGNITIVE_AUTOMATION_LIMITS.maxAutoAttemptsPerEpoch
  ) {
    return { kind: 'skip', reason: 'retry_budget_exhausted', sessionId: null }
  }

  const latest =
    input.latestSession && input.latestSession.goalEpoch === input.goalEpoch
      ? input.latestSession
      : null
  const rearmedAfterLatest =
    input.rearmedAt !== null &&
    latest !== null &&
    Date.parse(input.rearmedAt) >= Date.parse(latest.createdAt)
  if (latest && latest.controller === 'auto' && !rearmedAfterLatest) {
    if (latest.status === 'failed') {
      if (input.backoffUntil && Date.parse(input.backoffUntil) > input.nowMs) {
        return { kind: 'skip', reason: 'retry_backoff', sessionId: latest.id }
      }
      return { kind: 'create', replaceSessionId: latest.id }
    }
    if (latest.status === 'halted') {
      return { kind: 'skip', reason: 'user_halted_rearm_required', sessionId: latest.id }
    }
    if (latest.status === 'completed') {
      return { kind: 'skip', reason: 'session_completed_epoch', sessionId: latest.id }
    }
    if (latest.status === 'paused') {
      return { kind: 'skip', reason: 'user_paused', sessionId: latest.id }
    }
    if (latest.status === 'escalated') {
      return { kind: 'skip', reason: 'awaiting_human', sessionId: latest.id }
    }
    if (latest.status === 'superseded') {
      return { kind: 'skip', reason: 'scope_occupied', sessionId: latest.id }
    }
  }

  return { kind: 'create', replaceSessionId: null }
}

export function automationRetryDelayMs(attempt: number): number {
  const power = Math.max(0, Math.min(attempt - 1, 20))
  return Math.min(
    COGNITIVE_AUTOMATION_LIMITS.retryBaseMs * 2 ** power,
    COGNITIVE_AUTOMATION_LIMITS.retryCapMs
  )
}

export function automationReasonText(reason: string | null | undefined): string {
  if (!reason) return '未知原因'
  return AUTO_TRIGGER_REASON_TEXT[reason] ?? reason
}
