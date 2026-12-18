import type {
  AcceptanceMode,
  BrainstormNodeType,
  BrainstormStage,
  BrainstormStatus,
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
  rejected: '已拒绝'
}
