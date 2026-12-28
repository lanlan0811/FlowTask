import type {
  AcceptanceMode,
  IssueSeverity,
  IssueStatus,
  TaskPriority,
  TaskStatus
} from '@flowtask/contracts'
import { Badge } from '@/components/ui/badge'
import {
  ACCEPTANCE_MODE_LABEL,
  BRAINSTORM_STATUS_LABEL,
  CRITERION_STATUS_LABEL,
  ISSUE_SEVERITY_LABEL,
  ISSUE_STATUS_LABEL,
  NODE_STATUS_LABEL,
  NODE_TYPE_LABEL,
  STAGE_LABEL,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL
} from '@/lib/labels'

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const variant =
    status === 'pending'
      ? 'muted'
      : status === 'in_progress'
        ? 'info'
        : status === 'completed'
          ? 'success'
          : 'muted'
  return <Badge variant={variant}>{TASK_STATUS_LABEL[status]}</Badge>
}

export function TaskPriorityBadge({ priority }: { priority: TaskPriority }) {
  const variant = priority === 'urgent' ? 'danger' : priority === 'high' ? 'warning' : 'secondary'
  return <Badge variant={variant}>{TASK_PRIORITY_LABEL[priority]}</Badge>
}

export function AcceptanceModeBadge({ mode }: { mode: AcceptanceMode }) {
  const variant = mode === 'user_manual' ? 'warning' : mode === 'user_spot' ? 'info' : 'secondary'
  return <Badge variant={variant}>{ACCEPTANCE_MODE_LABEL[mode]}</Badge>
}

export function IssueSeverityBadge({ severity }: { severity: IssueSeverity }) {
  const variant = severity === 'fatal' ? 'danger' : severity === 'serious' ? 'warning' : 'secondary'
  return <Badge variant={variant}>{ISSUE_SEVERITY_LABEL[severity]}</Badge>
}

export function IssueStatusBadge({ status }: { status: IssueStatus }) {
  const variant = status === 'resolved' ? 'success' : status === 'in_progress' ? 'info' : 'warning'
  return <Badge variant={variant}>{ISSUE_STATUS_LABEL[status]}</Badge>
}

export function CriterionStatusBadge({ status }: { status: string }) {
  const variant = status === 'passed' ? 'success' : status === 'rejected' || status === 'failed' ? 'danger' : 'muted'
  return <Badge variant={variant}>{CRITERION_STATUS_LABEL[status] ?? status}</Badge>
}

export function StageBadge({ stage }: { stage: string }) {
  const variant = stage === 'finalized' ? 'success' : stage === 'structure' ? 'info' : 'secondary'
  return <Badge variant={variant}>{STAGE_LABEL[stage as keyof typeof STAGE_LABEL] ?? stage}</Badge>
}

export function BrainstormStatusBadge({ status }: { status: string }) {
  const variant = status === 'archived' ? 'muted' : 'success'
  return <Badge variant={variant}>{BRAINSTORM_STATUS_LABEL[status as keyof typeof BRAINSTORM_STATUS_LABEL] ?? status}</Badge>
}

export function NodeTypeBadge({ type }: { type: string }) {
  const variant =
    type === 'requirement'
      ? 'default'
      : type === 'acceptance'
        ? 'success'
        : type === 'risk'
          ? 'danger'
          : type === 'question'
            ? 'warning'
            : type === 'constraint'
              ? 'info'
              : 'secondary'
  return <Badge variant={variant}>{NODE_TYPE_LABEL[type as keyof typeof NODE_TYPE_LABEL] ?? type}</Badge>
}

export function NodeStatusBadge({ status }: { status: string }) {
  const variant = status === 'accepted' ? 'success' : status === 'rejected' ? 'danger' : 'warning'
  return <Badge variant={variant}>{NODE_STATUS_LABEL[status] ?? status}</Badge>
}

export function SourceBadge({ source }: { source: string }) {
  const label = source === 'ui' ? '界面' : source === 'rest' ? 'REST' : source === 'mcp' ? 'MCP' : source === 'fcvm' ? 'FCVM' : source === 'mobile' ? '移动端' : source === 'user' ? '用户' : source === 'external' ? '外部' : source
  return <Badge variant="outline">{label}</Badge>
}
