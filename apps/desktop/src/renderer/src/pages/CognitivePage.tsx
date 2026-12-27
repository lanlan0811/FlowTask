import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  BrainCircuit,
  ChartLine,
  CheckCircle2,
  Clock,
  Eye,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Square,
  UserRound
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  CognitiveAutomationJob,
  CognitiveCycle,
  CognitiveDecision,
  CognitiveDecisionRecord,
  CognitiveRiskLevel,
  CognitiveSession,
  CognitiveSessionStatus,
  CognitiveSignal
} from '@flowtask/contracts'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { ErrorState, LoadingState } from '@/components/common/EmptyState'
import { TaskSelect } from '@/components/common/TaskSelect'
import { cn } from '@/lib/utils'
import { errorMessage, formatDateTime, formatShortTime, shortId, truncateText } from '@/lib/format'
import { describeCognitivePolicy } from '@/lib/cognitive-policy'
import {
  COGNITIVE_AUTOMATION_JOB_STATUS_LABEL,
  COGNITIVE_AUTOMATION_MODE_LABEL,
  COGNITIVE_AUTOMATION_OUTCOME_LABEL,
  COGNITIVE_CONTROLLER_LABEL,
  COGNITIVE_DECISION_LABEL,
  COGNITIVE_DELIVERY_WAIT_REASON_LABEL,
  COGNITIVE_INNER_STATE_LABEL,
  COGNITIVE_RISK_LEVEL_LABEL,
  COGNITIVE_SESSION_STATUS_LABEL,
  COGNITIVE_SIGNAL_KIND_LABEL,
  COGNITIVE_STABILITY_LABEL,
  COGNITIVE_TRIGGER_KIND_LABEL,
  COGNITIVE_WAKE_KIND_LABEL
} from '@/lib/labels'

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'

const TONE_CLASS: Record<Tone, string> = {
  neutral: '',
  success: 'ts-badge--success',
  warning: 'ts-badge--warning',
  danger: 'ts-badge--danger',
  info: 'ts-badge--info'
}

function ToneBadge({
  tone = 'neutral',
  children,
  className
}: {
  tone?: Tone
  children: ReactNode
  className?: string
}) {
  return <span className={cn('ts-badge', TONE_CLASS[tone], className)}>{children}</span>
}

function sessionStatusTone(status: CognitiveSessionStatus): Tone {
  if (status === 'completed') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'running') return 'info'
  if (status === 'waiting' || status === 'escalated') return 'warning'
  return 'neutral'
}

function decisionTone(decision: CognitiveDecision): Tone {
  if (decision === 'complete' || decision === 'continue') return 'success'
  if (decision === 'retry' || decision === 'reassess') return 'info'
  if (decision === 'escalate' || decision === 'halt') return 'warning'
  return 'neutral'
}

function riskTone(risk: CognitiveRiskLevel): Tone {
  return risk === 'high' ? 'danger' : risk === 'medium' ? 'warning' : 'success'
}

function signalTone(kind: CognitiveSignal['kind']): Tone {
  if (kind === 'failure') return 'danger'
  if (
    kind === 'stall' ||
    kind === 'retry' ||
    kind === 'risk' ||
    kind === 'manual_review' ||
    kind === 'dependency'
  ) {
    return 'warning'
  }
  if (kind === 'progress' || kind === 'acceptance' || kind === 'evidence') return 'info'
  return 'neutral'
}

function makeRequestId(): string {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID()
    }
  } catch {
    // 忽略安全上下文限制，使用降级随机串
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value * 100)))
}

const LOOP_STEPS = [
  { label: '感知', english: 'PERCEIVE', icon: Eye, active: false },
  { label: '评估', english: 'EVALUATE', icon: ChartLine, active: false },
  { label: '决策', english: 'DECIDE', icon: Layers, active: true },
  { label: '调控', english: 'CONTROL', icon: Play, active: false },
  { label: '验证', english: 'VERIFY', icon: CheckCircle2, active: false }
] as const

const ORIGIN_FILTERS: Array<{ value: 'all' | 'manual' | 'mcp-auto'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'manual', label: '手动' },
  { value: 'mcp-auto', label: 'MCP 自动' }
]

const JOB_STATUS_FILTERS: Array<{ value: 'all' | CognitiveAutomationJob['status']; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'start_pending', label: '等待首轮' },
  { value: 'succeeded', label: '成功' },
  { value: 'skipped', label: '跳过' },
  { value: 'retrying', label: '重试中' },
  { value: 'dead', label: '失败待处理' },
  { value: 'cancelled', label: '已取消' }
]

const AUTOMATION_REASON_LABEL: Record<string, string> = {
  switch_disabled: '全局自动触发开关已关闭',
  tree_manual: '任务树处于人工模式',
  task_missing: '受影响任务不存在',
  root_goal_completed: '根目标已达成',
  goal_inactive: '根目标不可用',
  user_paused: '会话已暂停，等待用户恢复',
  awaiting_human: '会话已升级，等待人工处理',
  user_halted_rearm_required: '本周期已终止，需重新启用自动',
  session_completed_epoch: '本周期会话已完成',
  retry_backoff: '失败退避中',
  retry_budget_exhausted: '本周期自动尝试预算耗尽，需人工重新启用',
  user_controlled: '会话由人工接管，自动不推进',
  manual_session: '手动会话，自动不抢占',
  scope_occupied: '作用域已有未结束会话',
  start_failed: '首轮启动失败，等待重试',
  start_retry_exhausted: '首轮启动重试耗尽，需人工重新启用',
  registration_failed: '自动注册失败',
  goal_reopened: '目标重开，旧周期会话已归档',
  replaced_failed_session: '替代失败的自动会话',
  queue_limit: '待处理队列已达上限'
}

const AUTOMATION_CAUSE_LABEL: Record<string, string> = {
  task_created: '任务创建',
  task_updated: '任务更新',
  task_changed: '任务变更',
  progress_reported: '进度上报',
  task_scope_changed: '任务范围变更',
  dependency_changed: '依赖变更',
  acceptance_changed: '验收结果变更',
  issue_changed: '问题变更',
  evidence_changed: '证据变更',
  task_deleted: '任务删除',
  recovery_start: '启动恢复'
}

const MAX_AUTO_ATTEMPTS_PER_EPOCH = 3

function Kpi({
  label,
  value,
  note,
  warning = false
}: {
  label: string
  value: ReactNode
  note?: ReactNode
  warning?: boolean
}) {
  return (
    <div className={cn('ft-kpi', warning && 'ft-kpi--warning')}>
      <span className="ft-kpi-label">{label}</span>
      <span className="ft-kpi-value">{value}</span>
      {note ? <span className="ft-kpi-note">{note}</span> : null}
    </div>
  )
}

function CanvasEmpty({
  icon: Icon,
  title,
  description
}: {
  icon: typeof Clock
  title: string
  description?: string
}) {
  return (
    <div className="ts-empty">
      <span className="ts-empty__icon">
        <Icon className="ts-icon" />
      </span>
      <div className="ts-empty__title">{title}</div>
      {description ? <div className="ts-empty__desc">{description}</div> : null}
    </div>
  )
}

function SessionListItem({
  session,
  selected,
  progress,
  onSelect
}: {
  session: CognitiveSession
  selected: boolean
  progress?: { cycles: number; percent: number }
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={cn('ft-session w-full text-left', selected && 'ft-session--active')}
    >
      <span className="ft-session-top">
        <span className="ft-session-title" title={session.objective.title}>
          {session.objective.title}
        </span>
        <ToneBadge tone={sessionStatusTone(session.status)}>
          {COGNITIVE_SESSION_STATUS_LABEL[session.status]}
        </ToneBadge>
      </span>
      <span className="ft-session-meta">
        <span className="truncate" title={`根任务 ${session.rootTaskId}`}>
          {progress
            ? `${progress.cycles} 轮 · 进展 ${progress.percent}%`
            : `根任务 ${shortId(session.rootTaskId)}`}
        </span>
        <span className="shrink-0">{formatShortTime(session.updatedAt)}</span>
      </span>
      <span className="ft-session-meta">
        <ToneBadge tone={session.origin === 'mcp-auto' ? 'info' : 'neutral'}>
          {session.origin === 'mcp-auto' ? 'MCP 自动触发' : '手动'}
        </ToneBadge>
        <ToneBadge tone={session.controller === 'user' ? 'warning' : 'success'}>
          {COGNITIVE_CONTROLLER_LABEL[session.controller] ?? session.controller}
        </ToneBadge>
        {session.origin === 'mcp-auto' ? (
          <span
            className="truncate"
            title={`${session.triggerTool ?? '未知工具'} · ${session.triggerClient ?? '未知客户端'}`}
          >
            {session.triggerTool ?? '未知工具'} · {session.triggerClient ?? '未知客户端'}
          </span>
        ) : null}
      </span>
      <span className="ts-progress block" aria-hidden="true">
        <span
          className="ts-progress__bar"
          style={{ width: `${progress?.percent ?? 0}%` }}
        />
      </span>
    </button>
  )
}

function CycleCard({ cycle }: { cycle: CognitiveCycle }) {
  const action = cycle.action
  const decision = cycle.decision
  return (
    <details className="ft-cycle">
      <summary className="grid cursor-pointer list-none gap-2 [&::-webkit-details-marker]:hidden">
        <div className="ft-cycle-head">
          <ToneBadge tone="info">周期 #{cycle.seq}</ToneBadge>
          {decision ? (
            <ToneBadge tone={decisionTone(decision)}>{COGNITIVE_DECISION_LABEL[decision]}</ToneBadge>
          ) : null}
          <ToneBadge tone={cycle.verify.ok ? 'success' : 'danger'}>
            {cycle.verify.ok ? '写后校验通过' : '写后校验失败'}
          </ToneBadge>
          <time>{formatDateTime(cycle.createdAt)}</time>
        </div>
        <p>{action?.reasonText ?? '—'}</p>
        <div className="ft-cycle-meta">
          <span>触发：{COGNITIVE_TRIGGER_KIND_LABEL[cycle.triggerKind]}</span>
          <span>决策：{decision ?? '—'}</span>
          <span>
            内环：{COGNITIVE_INNER_STATE_LABEL[cycle.innerLoop.state]} · 第{' '}
            {cycle.innerLoop.attempt} 次尝试
          </span>
        </div>
      </summary>
      <div className="mt-1 grid gap-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
        <div className="grid gap-1.5 sm:grid-cols-2">
          <div>
            内环：{COGNITIVE_INNER_STATE_LABEL[cycle.innerLoop.state]}（第{' '}
            {cycle.innerLoop.attempt} 次尝试）
            {cycle.innerLoop.taskTitle ? ` · ${cycle.innerLoop.taskTitle}` : ''}
          </div>
          <div>
            进度：{cycle.evaluation.progress.completed}/{cycle.evaluation.progress.total} · 待处理{' '}
            {cycle.evaluation.progress.pending} · 进行中 {cycle.evaluation.progress.inProgress} ·
            阻塞 {cycle.evaluation.progress.blocked}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span>风险：</span>
            <ToneBadge tone={riskTone(cycle.evaluation.riskLevel)}>
              {COGNITIVE_RISK_LEVEL_LABEL[cycle.evaluation.riskLevel]}
            </ToneBadge>
            <span className="ml-2">
              稳定性：{COGNITIVE_STABILITY_LABEL[cycle.evaluation.stability]}
            </span>
            <span className="ml-2">规则启发式信号，非任务状态</span>
          </div>
          <div>
            唤醒：{COGNITIVE_WAKE_KIND_LABEL[action?.wakeKind ?? 'none']}
            {action?.wakeAt ? ` · ${formatDateTime(action.wakeAt)}` : ''}
          </div>
          <div>
            验收健康：连续失败 {cycle.evaluation.consecutiveFailures} 次 · 需人工复核标准{' '}
            {cycle.evaluation.manualReview.pendingManualCriteria}
          </div>
          <div>
            证据覆盖：任务级 {cycle.evaluation.evidenceCoverage.tasksWithEvidence}/
            {cycle.evaluation.evidenceCoverage.tasksWithCriteria} · 标准级{' '}
            {cycle.evaluation.evidenceCoverage.criteriaWithEvidence ?? '—'}/
            {cycle.evaluation.acceptanceHealth.criteria.total} · 依赖阻塞{' '}
            {cycle.evaluation.dependencyHealth.blockedTaskCount}
          </div>
          <div>
            停滞：{cycle.evaluation.stagnation.stalled ? '是' : '否'}（闲置{' '}
            {Math.floor(cycle.evaluation.stagnation.idleMs / 1000)} 秒）· 动量{' '}
            {cycle.evaluation.momentum.completedDelta >= 0 ? '+' : ''}
            {cycle.evaluation.momentum.completedDelta}
          </div>
          <div>
            触发键：<span className="font-mono">{truncateText(cycle.triggerKey, 42)}</span>
          </div>
        </div>
        {action?.waitReasonText ? (
          <div>
            等待原因：
            {action.waitReason ? `${COGNITIVE_DELIVERY_WAIT_REASON_LABEL[action.waitReason] ?? action.waitReason} · ` : ''}
            {action.waitReasonText}
          </div>
        ) : null}
        {cycle.innerLoop.detail ? <div>内环说明：{cycle.innerLoop.detail}</div> : null}
        {cycle.verify.checks.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {cycle.verify.checks.map((check) => (
              <ToneBadge key={check.name} tone={check.ok ? 'success' : 'danger'}>
                {check.name}
              </ToneBadge>
            ))}
          </div>
        ) : null}
      </div>
    </details>
  )
}

function DecisionItem({ decision }: { decision: CognitiveDecisionRecord }) {
  const action = decision.action
  return (
    <div className="ft-cycle">
      <div className="ft-cycle-head">
        <ToneBadge tone={decisionTone(decision.decision)}>
          {COGNITIVE_DECISION_LABEL[decision.decision]}
        </ToneBadge>
        <span className="ft-tiny ft-muted ft-mono">
          {COGNITIVE_DELIVERY_WAIT_REASON_LABEL[decision.reasonCode] ?? decision.reasonCode}
        </span>
        <time>{formatDateTime(decision.createdAt)}</time>
      </div>
      <p>{decision.reason}</p>
      <div className="ft-cycle-meta">
        <span>
          重试 {action.retriesUsed ?? 0} 次 · 第 {action.attempt ?? '—'} 次尝试
        </span>
        <span>任务：{action.taskId ? shortId(action.taskId) : '—'}</span>
        <span>会话状态：{COGNITIVE_SESSION_STATUS_LABEL[action.sessionStatusAfter]}</span>
        <span>
          唤醒：{action.wakeKind ? COGNITIVE_WAKE_KIND_LABEL[action.wakeKind] : '—'}
        </span>
        <span className="ft-mono">幂等键：{truncateText(action.idempotencyKey, 60)}</span>
      </div>
    </div>
  )
}

function SignalItem({ signal }: { signal: CognitiveSignal }) {
  return (
    <div className="ft-feed-row">
      <ToneBadge tone={signalTone(signal.kind)}>
        {COGNITIVE_SIGNAL_KIND_LABEL[signal.kind]}
      </ToneBadge>
      <div className="ft-feed-main">
        <strong>信号 {shortId(signal.id)}</strong>
        <p>
          {signal.cycleId ? `来自周期 ${shortId(signal.cycleId)}` : '不关联具体周期'}
          {' · '}
          {formatDateTime(signal.createdAt)}
        </p>
        <div className="mt-2">
          <pre className="ft-code whitespace-pre-wrap break-all">
            {truncateText(JSON.stringify(signal.value), 400)}
          </pre>
        </div>
      </div>
      <time className="ft-feed-time">{formatDateTime(signal.createdAt)}</time>
    </div>
  )
}

function getActiveTab(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  total: number
): string | null {
  if (event.key === 'ArrowRight') return String((index + 1) % total)
  if (event.key === 'ArrowLeft') return String((index - 1 + total) % total)
  if (event.key === 'Home') return '0'
  if (event.key === 'End') return String(total - 1)
  return null
}

export function CognitivePage() {
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const requestedSessionId = searchParams.get('session')
  const [selectedId, setSelectedId] = useState<string | null>(requestedSessionId)
  const [createOpen, setCreateOpen] = useState(false)
  const [rootTaskId, setRootTaskId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [tab, setTab] = useState<'cycles' | 'decisions' | 'signals' | 'checkpoints'>('cycles')
  const [originFilter, setOriginFilter] = useState<'all' | 'manual' | 'mcp-auto'>('all')
  const [jobStatusFilter, setJobStatusFilter] = useState<'all' | CognitiveAutomationJob['status']>('all')
  const tabListRef = useRef<HTMLDivElement>(null)

  const sessions = useQuery({
    queryKey: ['cognitive', 'sessions', originFilter],
    queryFn: () =>
      window.flowtask.cognitive.list({
        limit: 100,
        ...(originFilter === 'all' ? {} : { origin: originFilter })
      })
  })
  const sessionItems = sessions.data?.items ?? []
  const sessionDetails = useQueries({
    queries: sessionItems.map((item) => ({
      queryKey: ['cognitive', 'detail', item.id],
      queryFn: () => window.flowtask.cognitive.get({ sessionId: item.id })
    }))
  })
  const tree = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 }),
    enabled: createOpen
  })
  const detail = useQuery({
    queryKey: ['cognitive', 'detail', selectedId],
    queryFn: () => window.flowtask.cognitive.get({ sessionId: selectedId! }),
    enabled: Boolean(selectedId)
  })
  const selectedRootId = detail.data?.session.rootTaskId ?? null
  const rootControl = useQuery({
    queryKey: ['cognitive', 'root-control', selectedRootId],
    queryFn: () => window.flowtask.cognitive.rootControl({ rootTaskId: selectedRootId! }),
    enabled: Boolean(selectedRootId)
  })
  const automationJobs = useQuery({
    queryKey: ['cognitive', 'automation-jobs', selectedRootId, jobStatusFilter],
    queryFn: () =>
      window.flowtask.cognitive.automationJobs({
        rootTaskId: selectedRootId!,
        limit: 50,
        ...(jobStatusFilter === 'all' ? {} : { status: jobStatusFilter })
      }),
    enabled: Boolean(selectedRootId)
  })
  const cycles = useQuery({
    queryKey: ['cognitive', 'cycles', selectedId],
    queryFn: () => window.flowtask.cognitive.cycles({ sessionId: selectedId!, limit: 50 }),
    enabled: Boolean(selectedId)
  })
  const decisions = useQuery({
    queryKey: ['cognitive', 'decisions', selectedId],
    queryFn: () => window.flowtask.cognitive.decisions({ sessionId: selectedId!, limit: 50 }),
    enabled: Boolean(selectedId)
  })
  const signals = useQuery({
    queryKey: ['cognitive', 'signals', selectedId],
    queryFn: () => window.flowtask.cognitive.signals({ sessionId: selectedId!, limit: 100 }),
    enabled: Boolean(selectedId)
  })
  const checkpoints = useQuery({
    queryKey: ['cognitive', 'checkpoints', selectedId],
    queryFn: () => window.flowtask.cognitive.checkpoints({ sessionId: selectedId!, limit: 50 }),
    enabled: Boolean(selectedId)
  })

  useEffect(() => {
    if (requestedSessionId) setSelectedId(requestedSessionId)
  }, [requestedSessionId])

  useEffect(() => {
    if (
      selectedId &&
      (sessionItems.some((item) => item.id === selectedId) || selectedId === requestedSessionId)
    ) {
      return
    }
    if (sessionItems.length > 0) setSelectedId(sessionItems[0]!.id)
    else if (!sessions.isLoading) setSelectedId(null)
  }, [sessionItems, sessions.isLoading, selectedId, requestedSessionId])

  // 会话列表进度来自各会话详情的真实状态；未加载完成时显示根任务占位。
  const progressById = new Map<string, { cycles: number; percent: number }>()
  sessionItems.forEach((item, index) => {
    const data = sessionDetails[index]?.data
    if (!data) return
    progressById.set(item.id, {
      cycles: data.cycleCount,
      percent: clampPercent(data.state?.state.progress.completionRatio ?? 0)
    })
  })

  const runAction = async (successMessage: string, action: () => Promise<unknown>) => {
    setBusy(successMessage)
    try {
      await action()
      await queryClient.invalidateQueries({ queryKey: ['cognitive'] })
      toast.success(successMessage)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(null)
    }
  }

  const createSession = async () => {
    if (!rootTaskId) {
      toast.error('请选择根任务')
      return
    }
    setBusy('create')
    try {
      const created = await window.flowtask.cognitive.create({ rootTaskId })
      setSelectedId(created.session.id)
      setCreateOpen(false)
      setRootTaskId(null)
      await queryClient.invalidateQueries({ queryKey: ['cognitive'] })
      toast.success('认知会话已创建')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(null)
    }
  }

  const current = detail.data
  const state = current?.state?.state ?? null
  const control = state?.control ?? null
  const progress = state?.progress ?? null
  const perception = state?.perception ?? null
  const execution = state?.execution ?? null
  const innerLoop = execution?.innerLoop ?? null
  const completionPercent = progress ? Math.round(progress.completionRatio * 100) : 0
  const latestCycle = cycles.data?.items[0] ?? null
  const disabled = busy !== null
  const session = current?.session ?? null

  const act = (message: string, action: (sessionId: string, requestId: string) => Promise<unknown>) => {
    if (!session) return
    void runAction(message, () => action(session.id, makeRequestId()))
  }

  const setRootMode = (mode: 'auto' | 'manual') => {
    if (!selectedRootId) return
    void runAction(mode === 'manual' ? '已切换为人工模式' : '已恢复自动模式', () =>
      window.flowtask.cognitive.setRootMode({
        rootTaskId: selectedRootId,
        mode,
        requestId: makeRequestId()
      })
    )
  }

  const rearmAutomation = () => {
    if (!selectedRootId) return
    void runAction('已重新启用本任务树的自动触发', () =>
      window.flowtask.cognitive.rearm({
        rootTaskId: selectedRootId,
        requestId: makeRequestId()
      })
    )
  }

  const automationJobItems = automationJobs.data?.items ?? []
  const rootMode = rootControl.data?.mode ?? 'auto'

  const tabDefs: Array<{ value: 'cycles' | 'decisions' | 'signals' | 'checkpoints'; label: string }> =
    [
      { value: 'cycles', label: `周期 ${current?.cycleCount ?? 0}` },
      { value: 'decisions', label: `决策 ${current?.decisionCount ?? 0}` },
      { value: 'signals', label: signals.data ? `信号 ${signals.data.items.length}` : '信号' },
      {
        value: 'checkpoints',
        label: checkpoints.data ? `检查点 ${checkpoints.data.items.length}` : '检查点'
      }
    ]

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = getActiveTab(event, index, tabDefs.length)
    if (next === null) return
    const nextTab = tabDefs[Number(next)]
    if (!nextTab) return
    event.preventDefault()
    setTab(nextTab.value)
    const buttons = tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons?.[Number(next)]?.focus()
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="ft-content">
        <div className="ft-page-head">
          <div>
            <h2>认知虚拟机</h2>
            <p>
              任务树定义目标结构，内环是任务事实的只读认知投影（不推进任务），外环持续感知、评估、决策、写入认知状态与建议并做写后一致性校验。外部执行者通过既有
              UI/MCP/REST 通道推进任务，Core 领域服务保证规则与事实可信；不改变任务状态机与人工验收边界。
            </p>
          </div>
          <div className="ft-btnrow">
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              onClick={() => void queryClient.invalidateQueries({ queryKey: ['cognitive'] })}
            >
              <RefreshCw className="ts-icon" />
              刷新
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              onClick={() => {
                setRootTaskId(null)
                setCreateOpen(true)
              }}
            >
              <Plus className="ts-icon" />
              新建会话
            </button>
          </div>
        </div>

        <div className="ft-cog-grid">
          <aside className="ft-card ft-cog-side">
            <div className="ft-card-head">
              <h3>认知会话</h3>
              <span className="ts-badge">
                {sessions.data ? `${sessionItems.length} 个` : '—'}
              </span>
            </div>
            <div
              className="ft-btnrow"
              style={{ padding: '0 var(--ts-space-3) var(--ts-space-2)' }}
              role="group"
              aria-label="按来源筛选认知会话"
            >
              {ORIGIN_FILTERS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={cn(
                    'ts-btn ts-btn--sm',
                    originFilter === option.value ? 'ts-btn--primary' : 'ts-btn--secondary'
                  )}
                  aria-pressed={originFilter === option.value}
                  data-testid={`cognitive-origin-filter-${option.value}`}
                  onClick={() => setOriginFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="ft-session-list">
              {sessions.isLoading ? (
                <LoadingState label="加载认知会话…" />
              ) : sessions.isError ? (
                <ErrorState
                  message={errorMessage(sessions.error)}
                  onRetry={() => void sessions.refetch()}
                />
              ) : sessionItems.length === 0 ? (
                originFilter === 'all' ? (
                  <CanvasEmpty
                    icon={BrainCircuit}
                    title="还没有认知会话"
                    description="选择一个根任务创建会话，FCVM 会按确定性规则感知任务树并给出下一步认知决策。"
                  />
                ) : (
                  <CanvasEmpty
                    icon={BrainCircuit}
                    title="没有符合条件的会话"
                    description="切换来源筛选查看其他认知会话。"
                  />
                )
              ) : (
                sessionItems.map((item) => (
                  <SessionListItem
                    key={item.id}
                    session={item}
                    selected={item.id === selectedId}
                    progress={progressById.get(item.id)}
                    onSelect={() => setSelectedId(item.id)}
                  />
                ))
              )}
            </div>
            <div className="ft-side-note">
              认知状态、周期、决策、信号与检查点可持久化、恢复与追溯；改变任务状态仍需经过领域服务与验收边界。
            </div>
          </aside>

          <div className="ft-cog-main">
            {!selectedId ? (
              <div className="ft-card">
                <CanvasEmpty
                  icon={BrainCircuit}
                  title="选择一个认知会话"
                  description="会话的感知结果、认知决策与检查点会显示在这里。"
                />
              </div>
            ) : detail.isLoading ? (
              <div className="ft-card">
                <LoadingState label="加载会话详情…" />
              </div>
            ) : detail.isError ? (
              <ErrorState
                message={errorMessage(detail.error)}
                onRetry={() => void detail.refetch()}
              />
            ) : current && session ? (
              <>
                {rootControl.data ? (
                  <div className="ft-card" data-testid="cognitive-root-automation">
                    <div className="ft-card-head">
                      <h3>根任务自动化 · {shortId(rootControl.data.rootTaskId)}</h3>
                      <div className="ft-btnrow">
                        {rootControl.data.mode === 'auto' ? (
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            disabled={disabled}
                            data-testid="cognitive-root-mode-manual"
                            onClick={() => setRootMode('manual')}
                          >
                            <Pause className="ts-icon" />
                            切换为人工模式
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="ts-btn ts-btn--primary ts-btn--sm"
                            disabled={disabled}
                            data-testid="cognitive-root-mode-auto"
                            onClick={() => setRootMode('auto')}
                          >
                            <Play className="ts-icon" />
                            恢复自动模式
                          </button>
                        )}
                        {rootControl.data.mode === 'auto' ? (
                          <button
                            type="button"
                            className="ts-btn ts-btn--ghost ts-btn--sm"
                            disabled={disabled}
                            data-testid="cognitive-root-rearm"
                            onClick={rearmAutomation}
                          >
                            <RotateCcw className="ts-icon" />
                            重新启用自动
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div style={{ padding: '0 var(--ts-space-4) var(--ts-space-3)' }}>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <ToneBadge
                          tone={rootControl.data.mode === 'auto' ? 'success' : 'warning'}
                          className="text-xs"
                        >
                          <span data-testid="cognitive-root-mode">
                            {COGNITIVE_AUTOMATION_MODE_LABEL[rootControl.data.mode]}
                          </span>
                        </ToneBadge>
                        <span className="text-muted-foreground">
                          {rootControl.data.mode === 'auto'
                            ? '本任务树允许自动创建、补启动或复用自动会话；人工接管/暂停/等待人工的会话仍受尊重。'
                            : '本任务树处于人工控制：自动触发只记录跳过，事件/定时自动推进暂停；仍可在下方手动操作。'}
                        </span>
                      </div>
                      <div className="ft-tiny ft-muted mt-2">
                        目标周期 #{rootControl.data.goalEpoch} · 阶段{' '}
                        {rootControl.data.goalPhase === 'active'
                          ? '进行中'
                          : rootControl.data.goalPhase === 'achieved'
                            ? '已达成'
                            : '不可用'}{' '}
                        · 本周期自动尝试 {rootControl.data.autoAttempts}/
                        {MAX_AUTO_ATTEMPTS_PER_EPOCH} · 连续失败{' '}
                        {rootControl.data.failureCount}
                        {rootControl.data.backoffUntil
                          ? ` · 退避至 ${formatDateTime(rootControl.data.backoffUntil)}`
                          : ''}
                        {rootControl.data.updatedAt
                          ? ` · 更新于 ${formatDateTime(rootControl.data.updatedAt)}`
                          : ''}
                      </div>
                    </div>
                  </div>
                ) : null}
                <div className="ft-card">
                  <div className="ft-summary-head">
                    <div className="min-w-0">
                      <div className="ft-summary-title">
                        <h3>{session.objective.title}</h3>
                        <ToneBadge tone={sessionStatusTone(session.status)}>
                          {COGNITIVE_SESSION_STATUS_LABEL[session.status]}
                        </ToneBadge>
                        <ToneBadge tone={session.origin === 'mcp-auto' ? 'info' : 'neutral'}>
                          {session.origin === 'mcp-auto' ? 'MCP 自动触发' : '手动'}
                        </ToneBadge>
                        <ToneBadge tone={session.controller === 'user' ? 'warning' : 'success'}>
                          控制权：{COGNITIVE_CONTROLLER_LABEL[session.controller] ?? session.controller}
                        </ToneBadge>
                        {control?.requiresHuman ? (
                          <ToneBadge tone="warning">需要人工</ToneBadge>
                        ) : null}
                      </div>
                      <p className="ft-summary-desc">
                        {session.objective.description || '（无目标说明）'}
                      </p>
                      <div className="ft-meta-line">
                        根任务 {shortId(session.rootTaskId)} · 创建{' '}
                        {formatDateTime(session.createdAt)} · 目标周期 {session.goalEpoch} · 策略：重试上限{' '}
                        {session.policy.maxRetriesPerTask} · 退避基数{' '}
                        {session.policy.retryBaseDelayMs}ms · 停滞阈值{' '}
                        {session.policy.stallThresholdMs}ms · 周期上限{' '}
                        {session.policy.maxCyclesPerSession}
                      </div>
                      <div className="ft-meta-line" data-testid="cognitive-session-origin">
                        {session.origin === 'mcp-auto'
                          ? `来源：MCP 自动触发 · 触发工具 ${
                              session.triggerTool ?? '未知工具'
                            } · MCP 客户端 ${
                              session.triggerClient ?? '未知客户端'
                            }${
                              session.triggeredAt
                                ? ` · 触发时间 ${formatDateTime(session.triggeredAt)}`
                                : ''
                            }`
                          : '来源：手动创建'}
                      </div>
                    </div>
                    <div className="ft-btnrow">
                      {!['halted', 'completed', 'failed', 'superseded'].includes(session.status) ? (
                        session.controller === 'auto' ? (
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            disabled={disabled}
                            data-testid="cognitive-session-takeover"
                            onClick={() =>
                              act('会话已由人工接管', (id, requestId) =>
                                window.flowtask.cognitive.takeOver({ sessionId: id, requestId })
                              )
                            }
                          >
                            <UserRound className="ts-icon" />
                            人工接管
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            disabled={disabled || rootMode !== 'auto'}
                            data-testid="cognitive-session-handback"
                            title={rootMode === 'manual' ? '请先把根任务恢复为自动模式' : undefined}
                            onClick={() =>
                              act('会话已交还自动管理', (id, requestId) =>
                                window.flowtask.cognitive.handBack({ sessionId: id, requestId })
                              )
                            }
                          >
                            <RotateCcw className="ts-icon" />
                            交还自动
                          </button>
                        )
                      ) : null}
                      {session.status === 'created' ? (
                        <button
                          type="button"
                          className="ts-btn ts-btn--primary ts-btn--sm"
                          disabled={disabled}
                          onClick={() =>
                            act('会话已开始', (id, requestId) =>
                              window.flowtask.cognitive.start({ sessionId: id, requestId })
                            )
                          }
                        >
                          <Play className="ts-icon" />
                          开始
                        </button>
                      ) : null}
                      {session.status === 'running' || session.status === 'waiting' ? (
                        <>
                          <button
                            type="button"
                            className="ts-btn ts-btn--primary ts-btn--sm"
                            disabled={disabled}
                            onClick={() =>
                              act('已推进一轮', (id, requestId) =>
                                window.flowtask.cognitive.step({ sessionId: id, requestId })
                              )
                            }
                          >
                            <Play className="ts-icon" />
                            推进一轮
                          </button>
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            disabled={disabled}
                            onClick={() =>
                              act('已重新评估', (id, requestId) =>
                                window.flowtask.cognitive.reassess({ sessionId: id, requestId })
                              )
                            }
                          >
                            <RefreshCw className="ts-icon" />
                            重新评估
                          </button>
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            disabled={disabled}
                            onClick={() =>
                              act('会话已暂停', (id, requestId) =>
                                window.flowtask.cognitive.pause({ sessionId: id, requestId })
                              )
                            }
                          >
                            <Pause className="ts-icon" />
                            暂停
                          </button>
                        </>
                      ) : null}
                      {session.status === 'paused' || session.status === 'escalated' ? (
                        <button
                          type="button"
                          className="ts-btn ts-btn--primary ts-btn--sm"
                          disabled={disabled}
                          onClick={() =>
                            act('会话已恢复', (id, requestId) =>
                              window.flowtask.cognitive.resume({ sessionId: id, requestId })
                            )
                          }
                        >
                          <RotateCcw className="ts-icon" />
                          恢复
                        </button>
                      ) : null}
                      {session.status !== 'halted' &&
                      session.status !== 'completed' &&
                      session.status !== 'failed' &&
                      session.status !== 'superseded' ? (
                        <button
                          type="button"
                          className="ts-btn ts-btn--ghost ts-btn--sm"
                          disabled={disabled}
                          onClick={() =>
                            act('会话已终止', (id, requestId) =>
                              window.flowtask.cognitive.halt({ sessionId: id, requestId })
                            )
                          }
                        >
                          <Square className="ts-icon" />
                          终止
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="ft-summary-body">
                    {progress ? (
                      <div>
                        <div className="ft-progress-head">
                          <span>整体进度</span>
                          <span>
                            {progress.completed} / {progress.total} 已完成 · {completionPercent}%
                          </span>
                        </div>
                        <div className="ts-progress">
                          <span
                            className="ts-progress__bar"
                            style={{
                              width: `${Math.min(100, Math.max(0, completionPercent))}%`
                            }}
                          />
                        </div>
                        <div className="ft-tiny ft-muted mt-2">
                          待处理 {progress.pending} · 进行中 {progress.inProgress} · 已完成{' '}
                          {progress.completed} · 已取消 {progress.cancelled} · 阻塞{' '}
                          {progress.blocked}
                        </div>
                      </div>
                    ) : (
                      <div className="ft-section-note">
                        会话尚未运行，点击「开始」后将生成第一轮感知与认知决策。
                      </div>
                    )}

                    {control && (control.waitReasonText || control.requiresHuman) ? (
                      <div className="ft-waitnote">
                        <UserRound className="ts-icon" />
                        <div className="min-w-0">
                          <div>
                            {control.requiresHuman ? '需要人工介入' : '等待原因'}
                            {control.waitReasonText ? `：${control.waitReasonText}` : ''}
                          </div>
                          <div className="ft-tiny ft-muted mt-1">
                            唤醒方式：{COGNITIVE_WAKE_KIND_LABEL[control.wakeKind]}
                            {control.wakeAt ? ` · ${formatDateTime(control.wakeAt)}` : ''}
                            {control.wakeEvents.length > 0
                              ? ` · 事件：${control.wakeEvents.join('、')}`
                              : ''}
                          </div>
                        </div>
                      </div>
                    ) : null}

                    <div
                      className="ft-loop"
                      aria-label="认知外环：感知、评估、决策、调控、验证"
                    >
                      {LOOP_STEPS.map((step) => {
                        const Icon = step.icon
                        return (
                          <div
                            key={step.english}
                            className={cn('ft-loop-step', step.active && 'ft-loop-step--active')}
                            aria-current={step.active ? 'step' : undefined}
                          >
                            <Icon className="ts-icon" />
                            <strong>{step.label}</strong>
                            <small>{step.english}</small>
                          </div>
                        )
                      })}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      调控仅写入本轮认知状态与建议，不修改任务事实；验证是写后一致性校验与 complete
                      的成功条件复核，不验证外部业务效果。
                    </p>
                  </div>
                </div>

                <div className="ft-card ft-kpi-grid">
                  <Kpi
                    label="内环状态"
                    value={
                      innerLoop
                        ? `${COGNITIVE_INNER_STATE_LABEL[innerLoop.state]} · 第 ${innerLoop.attempt} 次尝试`
                        : '—'
                    }
                    note={innerLoop?.taskTitle ?? (innerLoop ? '—' : '会话尚未运行')}
                  />
                  <Kpi
                    label="最近决策"
                    value={
                      control?.lastDecision ? (
                        <>
                          <ToneBadge tone={decisionTone(control.lastDecision)}>
                            {COGNITIVE_DECISION_LABEL[control.lastDecision]}
                          </ToneBadge>
                          <span>{formatDateTime(control.lastDecisionAt)}</span>
                        </>
                      ) : (
                        '—'
                      )
                    }
                    note={latestCycle?.action?.reasonText ?? '—'}
                  />
                  <Kpi
                    label="风险 · 稳定性"
                    warning={perception?.riskLevel === 'high'}
                    value={
                      perception ? (
                        <>
                          <ToneBadge tone={riskTone(perception.riskLevel)}>
                            {COGNITIVE_RISK_LEVEL_LABEL[perception.riskLevel]}
                          </ToneBadge>
                          <span>{COGNITIVE_STABILITY_LABEL[perception.stability]}</span>
                        </>
                      ) : (
                        '—'
                      )
                    }
                    note={
                      perception
                        ? `待人工复核标准 ${perception.manualReview.pendingManualCriteria} 项 · 依赖阻塞 ${perception.dependencyHealth.blockedTaskCount} 个`
                        : '—'
                    }
                  />
                  <Kpi
                    label="证据覆盖（任务级 / 标准级）"
                    value={
                      perception
                        ? `任务级 ${perception.evidenceCoverage.tasksWithEvidence}/${perception.evidenceCoverage.tasksWithCriteria}（${Math.round(
                            perception.evidenceCoverage.coverageRatio * 100
                          )}%）${
                            perception.evidenceCoverage.criteriaWithEvidence !== undefined
                              ? ` · 标准级 ${perception.evidenceCoverage.criteriaWithEvidence}/${perception.acceptanceHealth.criteria.total}（${Math.round(
                                  (perception.evidenceCoverage.criteriaCoverageRatio ?? 0) * 100
                                )}%）`
                              : ''
                          }`
                        : '—'
                    }
                    note={
                      perception
                        ? `证据 ${perception.evidenceCoverage.evidenceCount} 条 · 任务级=任务有任意证据，标准级=证据通过 criterionId 关联到标准`
                        : '—'
                    }
                  />
                  <Kpi
                    label="人工复核"
                    warning={Boolean(
                      perception &&
                        (perception.manualReview.required ||
                          perception.manualReview.pendingManualCriteria > 0)
                    )}
                    value={
                      perception
                        ? `待人工复核标准 ${perception.manualReview.pendingManualCriteria} · ${
                            perception.manualReview.required
                              ? '需要人工验收'
                              : '当前无需人工验收'
                          }`
                        : '—'
                    }
                    note="人工验收边界保持不变，AI 不能代为通过"
                  />
                  <Kpi
                    label="依赖与验收健康"
                    value={
                      perception
                        ? `依赖阻塞 ${perception.dependencyHealth.blockedTaskCount} · 连续失败 ${perception.acceptanceHealth.consecutiveFailedSubmissions} 次`
                        : '—'
                    }
                    note={
                      perception
                        ? `未解决严重问题 ${perception.manualReview.unresolvedSevereIssues} 个`
                        : '—'
                    }
                  />
                  <Kpi
                    label="停滞与动量"
                    warning={perception?.stagnation.stalled}
                    value={
                      perception
                        ? `${perception.stagnation.stalled ? '已停滞' : '未停滞'} · 本轮完成 ${
                            perception.momentum.completedDelta >= 0 ? '+' : ''
                          }${perception.momentum.completedDelta}`
                        : '—'
                    }
                    note={
                      perception
                        ? `闲置 ${Math.floor(perception.stagnation.idleMs / 1000)} 秒 · 阈值 ${Math.floor(
                            perception.stagnation.thresholdMs / 1000
                          )} 秒`
                        : '—'
                    }
                  />
                  <Kpi
                    label="重试与周期"
                    value={
                      execution && control
                        ? `当前任务重试 ${execution.retriesUsed}/${execution.maxRetries} · 已运行 ${control.cyclesRun} 轮`
                        : '—'
                    }
                    note={
                      execution
                        ? execution.nextRetryAt
                          ? `下次重试 ${formatDateTime(execution.nextRetryAt)}`
                          : '当前没有待执行的重试'
                        : '—'
                    }
                  />
                </div>

                <div className="ft-card" data-testid="cognitive-automation-jobs">
                  <div className="ft-card-head">
                    <h3>自动触发诊断</h3>
                    <span className="ts-badge" data-testid="cognitive-automation-job-count">
                      {automationJobs.data ? `${automationJobItems.length} 条` : '—'}
                    </span>
                  </div>
                  <div
                    style={{ padding: '0 var(--ts-space-4) var(--ts-space-4)' }}
                    className="grid gap-3"
                  >
                    <p className="text-xs text-muted-foreground">
                      展示本任务树最近 50 条自动触发记录：谁声明触发、为什么创建/复用/跳过，以及重试时间。客户端名为
                      MCP 自报标识，不等于已认证身份。
                    </p>
                    <div
                      className="ft-btnrow"
                      role="group"
                      aria-label="按自动触发作业状态筛选"
                    >
                      {JOB_STATUS_FILTERS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={cn(
                            'ts-btn ts-btn--sm',
                            jobStatusFilter === option.value
                              ? 'ts-btn--primary'
                              : 'ts-btn--secondary'
                          )}
                          aria-pressed={jobStatusFilter === option.value}
                          data-testid={`cognitive-job-filter-${option.value}`}
                          onClick={() => setJobStatusFilter(option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    {automationJobs.isLoading ? (
                      <LoadingState label="加载自动触发诊断…" />
                    ) : automationJobs.isError ? (
                      <ErrorState
                        message={errorMessage(automationJobs.error)}
                        onRetry={() => void automationJobs.refetch()}
                      />
                    ) : automationJobItems.length === 0 ? (
                      <div className="ft-tiny ft-muted" data-testid="cognitive-automation-empty">
                        该筛选下暂无自动触发记录。
                      </div>
                    ) : (
                      <div className="grid gap-2">
                        {automationJobItems.map((job) => {
                          const tone: Tone =
                            job.status === 'succeeded'
                              ? 'success'
                              : job.status === 'dead'
                                ? 'danger'
                                : job.status === 'skipped' || job.status === 'cancelled'
                                  ? 'neutral'
                                  : 'warning'
                          return (
                            <div
                              key={job.id}
                              className="ft-feed-row"
                              data-testid="cognitive-automation-job"
                              data-status={job.status}
                              data-outcome={job.outcome ?? ''}
                            >
                              <ToneBadge tone={tone}>
                                {COGNITIVE_AUTOMATION_JOB_STATUS_LABEL[job.status] ?? job.status}
                              </ToneBadge>
                              <div className="ft-feed-main">
                                <strong>
                                  {COGNITIVE_AUTOMATION_OUTCOME_LABEL[job.outcome ?? ''] ??
                                    AUTOMATION_REASON_LABEL[job.reasonCode ?? ''] ??
                                    '自动触发处理'}
                                </strong>
                                <p>
                                  {AUTOMATION_CAUSE_LABEL[job.cause] ?? job.cause}
                                  {` · 客户端 ${job.actorClient ?? '—'}`}
                                  {` · 周期 #${job.goalEpoch ?? '—'}`}
                                  {` · ${formatDateTime(job.createdAt)}`}
                                </p>
                                <div className="ft-tiny ft-muted mt-1">
                                  {job.reasonCode
                                    ? `原因：${
                                        AUTOMATION_REASON_LABEL[job.reasonCode] ?? job.reasonCode
                                      }`
                                    : job.detail ?? '—'}
                                  {` · 尝试 ${job.attempts}/${job.maxAttempts}`}
                                  {job.nextAttemptAt
                                    ? ` · 下次重试 ${formatDateTime(job.nextAttemptAt)}`
                                    : ''}
                                  {job.sessionId ? ` · 会话 ${shortId(job.sessionId)}` : ''}
                                </div>
                              </div>
                              <time className="ft-feed-time">
                                {job.finishedAt ? formatDateTime(job.finishedAt) : ''}
                              </time>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="ft-card">
                  <div className="ft-card-head">
                    <h3>运行轨迹</h3>
                    <span className="ts-badge">只读</span>
                  </div>
                  <div
                    ref={tabListRef}
                    className="ft-tabbar ts-tabs"
                    role="tablist"
                    aria-label="认知运行轨迹"
                  >
                    {tabDefs.map((tabDef, index) => (
                      <button
                        key={tabDef.value}
                        type="button"
                        role="tab"
                        id={`cognitive-tab-${tabDef.value}`}
                        aria-selected={tab === tabDef.value}
                        aria-controls={`cognitive-panel-${tabDef.value}`}
                        tabIndex={tab === tabDef.value ? 0 : -1}
                        className={cn('ts-tab', tab === tabDef.value && 'ts-tab--active')}
                        onClick={() => setTab(tabDef.value)}
                        onKeyDown={(event) => handleTabKeyDown(event, index)}
                      >
                        {tabDef.label}
                      </button>
                    ))}
                  </div>

                  {tab === 'cycles' ? (
                    <div
                      className="ft-cog-panel"
                      role="tabpanel"
                      id="cognitive-panel-cycles"
                      aria-labelledby="cognitive-tab-cycles"
                    >
                      <div className="ft-panelinner">
                        {cycles.isLoading ? (
                          <LoadingState label="加载认知周期…" />
                        ) : (cycles.data?.items.length ?? 0) === 0 ? (
                          <CanvasEmpty icon={Clock} title="尚无认知周期" />
                        ) : (
                          cycles.data?.items.map((cycle) => (
                            <CycleCard key={cycle.id} cycle={cycle} />
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}

                  {tab === 'decisions' ? (
                    <div
                      className="ft-cog-panel"
                      role="tabpanel"
                      id="cognitive-panel-decisions"
                      aria-labelledby="cognitive-tab-decisions"
                    >
                      <div className="ft-panelinner">
                        {decisions.isLoading ? (
                          <LoadingState label="加载认知决策…" />
                        ) : (decisions.data?.items.length ?? 0) === 0 ? (
                          <CanvasEmpty icon={ShieldAlert} title="尚无认知决策" />
                        ) : (
                          decisions.data?.items.map((decision) => (
                            <DecisionItem key={decision.id} decision={decision} />
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}

                  {tab === 'signals' ? (
                    <div
                      className="ft-cog-panel"
                      role="tabpanel"
                      id="cognitive-panel-signals"
                      aria-labelledby="cognitive-tab-signals"
                    >
                      <div className="ft-panelinner">
                        {signals.isLoading ? (
                          <LoadingState label="加载认知信号…" />
                        ) : (signals.data?.items.length ?? 0) === 0 ? (
                          <CanvasEmpty icon={Activity} title="尚无认知信号" />
                        ) : (
                          signals.data?.items.map((signal) => (
                            <SignalItem key={signal.id} signal={signal} />
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}

                  {tab === 'checkpoints' ? (
                    <div
                      className="ft-cog-panel"
                      role="tabpanel"
                      id="cognitive-panel-checkpoints"
                      aria-labelledby="cognitive-tab-checkpoints"
                    >
                      <div className="ft-panelinner">
                        {checkpoints.isLoading ? (
                          <LoadingState label="加载检查点…" />
                        ) : (checkpoints.data?.items.length ?? 0) === 0 ? (
                          <CanvasEmpty icon={Clock} title="尚无检查点" />
                        ) : (
                          checkpoints.data?.items.map((checkpoint) => (
                            <details key={checkpoint.id} className="ft-checkpoint">
                              <summary>
                                <span className="ts-badge">revision {checkpoint.revision}</span>
                                <span className="ft-mono">{checkpoint.reason}</span>
                                <time>{formatDateTime(checkpoint.createdAt)}</time>
                              </summary>
                              <div className="ft-checkpoint-body">
                                <pre className="ft-code max-h-64 overflow-auto whitespace-pre-wrap break-all">
                                  {JSON.stringify(checkpoint.state, null, 2)}
                                </pre>
                              </div>
                            </details>
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="ft-card">
                <CanvasEmpty icon={BrainCircuit} title="会话不存在" />
              </div>
            )}
          </div>
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建认知会话</DialogTitle>
            <DialogDescription>
              选择一个顶层根任务作为目标边界（子任务随根树共同纳入，不再单独建会话）。FCVM 默认使用确定性规则与保守策略；不会自动修改任务目标、验收标准或人工复核边界。
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="cognitive-root-task">根任务</Label>
            {tree.isLoading ? (
              <LoadingState label="加载任务树…" />
            ) : tree.isError ? (
              <ErrorState message={errorMessage(tree.error)} onRetry={() => void tree.refetch()} />
            ) : (
              <TaskSelect
                tasks={(tree.data ?? []).map((node) => ({ ...node, children: [] }))}
                value={rootTaskId}
                onChange={setRootTaskId}
                placeholder="选择根任务"
              />
            )}
            <p className="text-xs text-muted-foreground">
              默认策略：{describeCognitivePolicy()}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button disabled={busy !== null || !rootTaskId} onClick={() => void createSession()}>
              {busy === 'create' ? '创建中…' : '创建会话'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
