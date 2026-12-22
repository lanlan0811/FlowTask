import type {
  AcceptanceMode,
  BrainstormNodeType,
  BrainstormStage,
  BrainstormStatus,
  CognitiveDecision,
  CognitiveInnerState,
  CognitiveRiskLevel,
  CognitiveSessionStatus,
  CognitiveSignalKind,
  CognitiveStability,
  CognitiveTriggerKind,
  CognitiveWakeKind,
  IssueSeverity,
  IssueStatus,
  TaskPriority,
  TaskStatus
} from '@flowtask/contracts'

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  pending: '待办',
  in_progress: '进行中',
  completed: '已完成',
  cancelled: '已取消'
}

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急'
}

export const ACCEPTANCE_MODE_LABEL: Record<AcceptanceMode, string> = {
  ai_self: 'AI 自验',
  user_spot: '用户抽查',
  user_manual: '人工验收'
}

export const ISSUE_SEVERITY_LABEL: Record<IssueSeverity, string> = {
  fatal: '致命',
  serious: '严重',
  normal: '一般',
  suggestion: '建议'
}

export const ISSUE_STATUS_LABEL: Record<IssueStatus, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '已解决'
}

export const CRITERION_STATUS_LABEL: Record<string, string> = {
  pending: '待验证',
  passed: '已通过',
  rejected: '未通过',
  failed: '未通过'
}

export const STAGE_LABEL: Record<BrainstormStage, string> = {
  idea: '想法',
  clarify: '澄清',
  structure: '结构化',
  finalized: '已定稿'
}

export const BRAINSTORM_STATUS_LABEL: Record<BrainstormStatus, string> = {
  active: '进行中',
  archived: '已归档'
}

export const NODE_TYPE_LABEL: Record<BrainstormNodeType, string> = {
  idea: '想法',
  question: '问题',
  answer: '回答',
  requirement: '需求',
  acceptance: '验收要点',
  constraint: '约束',
  risk: '风险'
}

export const NODE_STATUS_LABEL: Record<string, string> = {
  proposed: '待处理提议',
  accepted: '已采纳',
  rejected: '已拒绝',
  merged: '已合并'
}

export const COGNITIVE_SESSION_STATUS_LABEL: Record<CognitiveSessionStatus, string> = {
  created: '已创建',
  running: '运行中',
  waiting: '等待中',
  paused: '已暂停',
  escalated: '待人工介入',
  halted: '已终止',
  completed: '已完成',
  failed: '已失败',
  superseded: '归档（范围已变更）'
}

export const COGNITIVE_CONTROLLER_LABEL: Record<string, string> = {
  auto: '自动管理',
  user: '人工控制'
}

export const COGNITIVE_AUTOMATION_MODE_LABEL: Record<string, string> = {
  auto: '自动模式',
  manual: '人工模式'
}

export const COGNITIVE_AUTOMATION_JOB_STATUS_LABEL: Record<string, string> = {
  queued: '排队中',
  start_pending: '等待首轮',
  running: '执行中',
  retrying: '重试中',
  succeeded: '已完成',
  skipped: '已跳过',
  dead: '失败待处理',
  cancelled: '已取消'
}

export const COGNITIVE_AUTOMATION_OUTCOME_LABEL: Record<string, string> = {
  created: '已创建会话',
  started: '已启动首轮',
  reused: '已复用会话',
  skipped: '已跳过',
  failed: '失败'
}

export const COGNITIVE_DECISION_LABEL: Record<CognitiveDecision, string> = {
  continue: '继续',
  wait: '等待',
  retry: '重试',
  reassess: '重新评估',
  escalate: '升级',
  halt: '终止',
  complete: '完成'
}

export const COGNITIVE_INNER_STATE_LABEL: Record<CognitiveInnerState, string> = {
  idle: '空闲',
  ready: '就绪',
  executing: '执行中',
  completed: '已完成',
  feedback: '验收反馈',
  blocked: '阻塞',
  failed: '失败'
}

export const COGNITIVE_RISK_LEVEL_LABEL: Record<CognitiveRiskLevel, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险'
}

export const COGNITIVE_STABILITY_LABEL: Record<CognitiveStability, string> = {
  stable: '稳定',
  degraded: '降级',
  unstable: '不稳定'
}

export const COGNITIVE_SIGNAL_KIND_LABEL: Record<CognitiveSignalKind, string> = {
  progress: '进度',
  dependency: '依赖',
  acceptance: '验收',
  evidence: '证据',
  manual_review: '人工复核',
  failure: '失败',
  retry: '重试',
  stall: '停滞',
  risk: '风险'
}

export const COGNITIVE_TRIGGER_KIND_LABEL: Record<CognitiveTriggerKind, string> = {
  start: '开始',
  manual: '手动',
  event: '领域事件',
  timer: '定时器',
  recovery: '重启恢复',
  resume: '恢复',
  reassess: '重新评估'
}

export const COGNITIVE_WAKE_KIND_LABEL: Record<CognitiveWakeKind, string> = {
  event: '等待领域事件',
  timer: '定时唤醒',
  manual: '等待人工操作',
  none: '无'
}

export const COGNITIVE_DELIVERY_WAIT_REASON_LABEL: Record<string, string> = {
  delivery_gate_required: '需要交付门禁验证',
  delivery_gate_requested: '等待开始交付验证',
  delivery_gate_validating: '交付验证进行中',
  delivery_gate_failed: '交付验证失败',
  delivery_gate_repair_required: '交付门禁待修复',
  delivery_gate_blocked: '交付门禁被阻塞',
  delivery_gate_stale: '交付验证已失效',
  goal_completed_with_delivery_gate: '工作完成且交付门禁有效通过'
}
