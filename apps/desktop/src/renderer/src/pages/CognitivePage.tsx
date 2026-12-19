import { useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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
  Square
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  CognitiveCycle,
  CognitiveDecision,
  CognitiveDecisionRecord,
  CognitiveRiskLevel,
  CognitiveSession,
  CognitiveSessionStatus,
  CognitiveSignal
} from '@flowtask/contracts'
import { PageHeader } from '@/components/common/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import { TaskSelect } from '@/components/common/TaskSelect'
import { cn } from '@/lib/utils'
import { errorMessage, formatDateTime, shortId, truncateText } from '@/lib/format'
import {
  COGNITIVE_DECISION_LABEL,
  COGNITIVE_INNER_STATE_LABEL,
  COGNITIVE_RISK_LEVEL_LABEL,
  COGNITIVE_SESSION_STATUS_LABEL,
  COGNITIVE_SIGNAL_KIND_LABEL,
  COGNITIVE_STABILITY_LABEL,
  COGNITIVE_TRIGGER_KIND_LABEL,
  COGNITIVE_WAKE_KIND_LABEL
} from '@/lib/labels'

type Variant = NonNullable<BadgeProps['variant']>

function sessionStatusVariant(status: CognitiveSessionStatus): Variant {
  if (status === 'completed') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'escalated') return 'warning'
  if (status === 'running') return 'info'
  if (status === 'waiting' || status === 'paused') return 'secondary'
  return 'muted'
}

function decisionVariant(decision: CognitiveDecision): Variant {
  if (decision === 'complete' || decision === 'continue') return 'success'
  if (decision === 'retry' || decision === 'reassess') return 'info'
  if (decision === 'escalate' || decision === 'halt') return 'warning'
  return 'secondary'
}

function riskVariant(risk: CognitiveRiskLevel): Variant {
  return risk === 'high' ? 'danger' : risk === 'medium' ? 'warning' : 'success'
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

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm font-medium text-foreground">{children}</div>
    </div>
  )
}

function CycleCard({ cycle }: { cycle: CognitiveCycle }) {
  const action = cycle.action
  const decision = cycle.decision
  return (
    <details className="rounded-lg border border-border bg-card/60 p-3">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
        <span className="font-mono text-xs text-muted-foreground">#{cycle.seq}</span>
        <Badge variant="outline">{COGNITIVE_TRIGGER_KIND_LABEL[cycle.triggerKind]}</Badge>
        {decision ? (
          <Badge variant={decisionVariant(decision)}>{COGNITIVE_DECISION_LABEL[decision]}</Badge>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {action?.reasonText ?? '—'}
        </span>
        <Badge variant={cycle.verify.ok ? 'success' : 'danger'}>
          {cycle.verify.ok ? '验证通过' : '验证失败'}
        </Badge>
        <span className="text-[11px] text-muted-foreground">
          {formatDateTime(cycle.createdAt)}
        </span>
      </summary>
      <div className="mt-3 grid gap-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
        <div className="grid gap-1.5 sm:grid-cols-2">
          <div>
            内环：{COGNITIVE_INNER_STATE_LABEL[cycle.innerLoop.state]}（第 {cycle.innerLoop.attempt}{' '}
            次尝试）
            {cycle.innerLoop.taskTitle ? ` · ${cycle.innerLoop.taskTitle}` : ''}
          </div>
          <div>
            进度：{cycle.evaluation.progress.completed}/{cycle.evaluation.progress.total} · 待处理{' '}
            {cycle.evaluation.progress.pending} · 进行中 {cycle.evaluation.progress.inProgress} ·
            阻塞 {cycle.evaluation.progress.blocked}
          </div>
          <div>
            风险：
            <Badge variant={riskVariant(cycle.evaluation.riskLevel)} className="ml-1">
              {COGNITIVE_RISK_LEVEL_LABEL[cycle.evaluation.riskLevel]}
            </Badge>
            <span className="ml-2">
              稳定性：{COGNITIVE_STABILITY_LABEL[cycle.evaluation.stability]}
            </span>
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
            证据覆盖：{cycle.evaluation.evidenceCoverage.tasksWithEvidence}/
            {cycle.evaluation.evidenceCoverage.tasksWithCriteria} · 依赖阻塞{' '}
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
        {action?.waitReasonText ? <div>等待原因：{action.waitReasonText}</div> : null}
        {cycle.innerLoop.detail ? <div>内环说明：{cycle.innerLoop.detail}</div> : null}
        {cycle.verify.checks.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {cycle.verify.checks.map((check) => (
              <Badge key={check.name} variant={check.ok ? 'success' : 'danger'}>
                {check.name}
              </Badge>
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
    <div className="rounded-lg border border-border bg-card/60 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={decisionVariant(decision.decision)}>
          {COGNITIVE_DECISION_LABEL[decision.decision]}
        </Badge>
        <span className="font-mono text-[11px] text-muted-foreground">{decision.reasonCode}</span>
        <span className="min-w-0 flex-1 text-muted-foreground">{decision.reason}</span>
        <span className="text-[11px] text-muted-foreground">
          {formatDateTime(decision.createdAt)}
        </span>
      </div>
      <div className="mt-2 grid gap-1 text-muted-foreground sm:grid-cols-2">
        <div>
          任务：{action.taskId ? shortId(action.taskId) : '—'} · 会话状态：
          {COGNITIVE_SESSION_STATUS_LABEL[action.sessionStatusAfter]}
        </div>
        <div>
          重试 {action.retriesUsed ?? 0} 次 · 第 {action.attempt ?? '—'} 次尝试 · 唤醒：
          {action.wakeKind ? COGNITIVE_WAKE_KIND_LABEL[action.wakeKind] : '—'}
        </div>
        <div className="sm:col-span-2">
          幂等键：<span className="font-mono">{truncateText(action.idempotencyKey, 60)}</span>
        </div>
      </div>
    </div>
  )
}

function SignalItem({ signal }: { signal: CognitiveSignal }) {
  return (
    <div className="rounded-lg border border-border bg-card/60 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{COGNITIVE_SIGNAL_KIND_LABEL[signal.kind]}</Badge>
        <span className="text-[11px] text-muted-foreground">
          {formatDateTime(signal.createdAt)}
        </span>
      </div>
      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
        {truncateText(JSON.stringify(signal.value), 400)}
      </pre>
    </div>
  )
}

function SessionListItem({
  session,
  selected,
  onSelect
}: {
  session: CognitiveSession
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'w-full rounded-lg border px-3 py-2 text-left transition-colors',
        selected
          ? 'border-primary/60 bg-primary/5'
          : 'border-transparent hover:border-border hover:bg-muted/40'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium">{session.objective.title}</span>
        <Badge variant={sessionStatusVariant(session.status)}>
          {COGNITIVE_SESSION_STATUS_LABEL[session.status]}
        </Badge>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>根任务 {shortId(session.rootTaskId)}</span>
        <span>{formatDateTime(session.updatedAt)}</span>
      </div>
    </button>
  )
}

export function CognitivePage() {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [rootTaskId, setRootTaskId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const sessions = useQuery({
    queryKey: ['cognitive', 'sessions'],
    queryFn: () => window.flowtask.cognitive.list({ limit: 100 })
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
    const items = sessions.data?.items ?? []
    if (selectedId && items.some((item) => item.id === selectedId)) return
    if (items.length > 0) setSelectedId(items[0]!.id)
    else if (!sessions.isLoading) setSelectedId(null)
  }, [sessions.data, sessions.isLoading, selectedId])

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
  const completionPercent = progress ? Math.round(progress.completionRatio * 100) : 0
  const latestCycle = cycles.data?.items[0] ?? null
  const disabled = busy !== null
  const session = current?.session ?? null

  const act = (message: string, action: (sessionId: string, requestId: string) => Promise<unknown>) => {
    if (!session) return
    void runAction(message, () => action(session.id, makeRequestId()))
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-6">
      <PageHeader
        eyebrow="FCVM"
        title="认知虚拟机"
        description="任务树定义目标结构，内环推进任务生命周期，外环持续感知、评估、决策、调控与验证，Core 领域服务保证规则与事实可信。"
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => void queryClient.invalidateQueries({ queryKey: ['cognitive'] })}
            >
              <RefreshCw />
              刷新
            </Button>
            <Button
              onClick={() => {
                setRootTaskId(null)
                setCreateOpen(true)
              }}
            >
              <Plus />
              新建会话
            </Button>
          </>
        }
      />

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">认知会话</CardTitle>
          </CardHeader>
          <CardContent className="min-h-0 flex-1 overflow-y-auto">
            {sessions.isLoading ? (
              <LoadingState label="加载认知会话…" />
            ) : sessions.isError ? (
              <ErrorState
                message={errorMessage(sessions.error)}
                onRetry={() => void sessions.refetch()}
              />
            ) : (sessions.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                icon={BrainCircuit}
                title="还没有认知会话"
                description="选择一个根任务创建会话，FCVM 会按确定性规则感知任务树并给出下一步认知决策。"
              />
            ) : (
              <div className="flex flex-col gap-1.5">
                {sessions.data?.items.map((item) => (
                  <SessionListItem
                    key={item.id}
                    session={item}
                    selected={item.id === selectedId}
                    onSelect={() => setSelectedId(item.id)}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
          {!selectedId ? (
            <EmptyState
              icon={BrainCircuit}
              title="选择一个认知会话"
              description="会话的感知结果、认知决策与检查点会显示在这里。"
            />
          ) : detail.isLoading ? (
            <LoadingState label="加载会话详情…" />
          ) : detail.isError ? (
            <ErrorState
              message={errorMessage(detail.error)}
              onRetry={() => void detail.refetch()}
            />
          ) : current && session ? (
            <>
              <Card>
                <CardHeader className="gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="truncate text-lg">
                          {session.objective.title}
                        </CardTitle>
                        <Badge variant={sessionStatusVariant(session.status)}>
                          {COGNITIVE_SESSION_STATUS_LABEL[session.status]}
                        </Badge>
                        {control?.requiresHuman ? (
                          <Badge variant="warning">需要人工</Badge>
                        ) : null}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                        {session.objective.description || '（无目标说明）'}
                      </p>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        根任务 {shortId(session.rootTaskId)} · 创建{' '}
                        {formatDateTime(session.createdAt)} · 策略：重试上限{' '}
                        {session.policy.maxRetriesPerTask} · 退避基数{' '}
                        {session.policy.retryBaseDelayMs}ms · 停滞阈值{' '}
                        {session.policy.stallThresholdMs}ms · 周期上限{' '}
                        {session.policy.maxCyclesPerSession}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {session.status === 'created' ? (
                        <Button
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            act('会话已开始', (id, requestId) =>
                              window.flowtask.cognitive.start({ sessionId: id, requestId })
                            )
                          }
                        >
                          <Play />
                          开始
                        </Button>
                      ) : null}
                      {session.status === 'running' || session.status === 'waiting' ? (
                        <>
                          <Button
                            size="sm"
                            disabled={disabled}
                            onClick={() =>
                              act('已推进一轮', (id, requestId) =>
                                window.flowtask.cognitive.step({ sessionId: id, requestId })
                              )
                            }
                          >
                            <Play />
                            推进一轮
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={disabled}
                            onClick={() =>
                              act('已重新评估', (id, requestId) =>
                                window.flowtask.cognitive.reassess({ sessionId: id, requestId })
                              )
                            }
                          >
                            <RotateCcw />
                            重新评估
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={disabled}
                            onClick={() =>
                              act('会话已暂停', (id, requestId) =>
                                window.flowtask.cognitive.pause({ sessionId: id, requestId })
                              )
                            }
                          >
                            <Pause />
                            暂停
                          </Button>
                        </>
                      ) : null}
                      {session.status === 'paused' || session.status === 'escalated' ? (
                        <Button
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            act('会话已恢复', (id, requestId) =>
                              window.flowtask.cognitive.resume({ sessionId: id, requestId })
                            )
                          }
                        >
                          <RotateCcw />
                          恢复
                        </Button>
                      ) : null}
                      {session.status !== 'halted' &&
                      session.status !== 'completed' &&
                      session.status !== 'failed' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive hover:text-destructive"
                          disabled={disabled}
                          onClick={() =>
                            act('会话已终止', (id, requestId) =>
                              window.flowtask.cognitive.halt({ sessionId: id, requestId })
                            )
                          }
                        >
                          <Square />
                          终止
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-4">
                  {!state || !control || !progress ? (
                    <div className="text-sm text-muted-foreground">
                      会话尚未运行，点击「开始」后将生成第一轮感知与认知决策。
                    </div>
                  ) : (
                    <>
                      <div>
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>整体进度</span>
                          <span>
                            {progress.completed}/{progress.total} 已完成 · {completionPercent}%
                          </span>
                        </div>
                        <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${Math.min(100, Math.max(0, completionPercent))}%` }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-5 gap-2" aria-label="FCVM 外环：感知、评估、决策、调控、验证">
                        {[
                          { label: '感知', english: 'PERCEIVE', icon: Eye },
                          { label: '评估', english: 'EVALUATE', icon: ChartLine },
                          { label: '决策', english: 'DECIDE', icon: Layers },
                          { label: '调控', english: 'CONTROL', icon: Play },
                          { label: '验证', english: 'VERIFY', icon: CheckCircle2 }
                        ].map((step) => {
                          const Icon = step.icon
                          return (
                            <div
                              key={step.english}
                              className="flex flex-col items-center gap-1 rounded-md border border-border bg-background px-2 py-2.5 text-center"
                            >
                              <Icon className="size-4 text-muted-foreground" />
                              <span className="text-xs font-medium text-secondary-foreground">{step.label}</span>
                              <span className="text-[10px] tracking-wide text-muted-foreground">{step.english}</span>
                            </div>
                          )
                        })}
                      </div>

                      {control.waitReasonText || control.requiresHuman ? (
                        <div className="rounded-md border border-warning/30 bg-warning-bg p-3 text-xs">
                          <div className="font-medium text-warning">
                            {control.requiresHuman ? '需要人工介入' : '等待原因'}
                          </div>
                          {control.waitReasonText ? (
                            <div className="mt-1 text-muted-foreground">
                              {control.waitReasonText}
                            </div>
                          ) : null}
                          <div className="mt-1 text-muted-foreground">
                            唤醒方式：{COGNITIVE_WAKE_KIND_LABEL[control.wakeKind]}
                            {control.wakeAt ? ` · ${formatDateTime(control.wakeAt)}` : ''}
                            {control.wakeEvents.length > 0
                              ? ` · 事件：${control.wakeEvents.join('、')}`
                              : ''}
                          </div>
                        </div>
                      ) : null}

                      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                        <Stat label="内环状态">
                          {COGNITIVE_INNER_STATE_LABEL[state.execution.innerLoop.state]} · 第{' '}
                          {state.execution.innerLoop.attempt} 次尝试
                          {state.execution.innerLoop.taskTitle ? (
                            <div className="mt-0.5 truncate text-xs font-normal text-muted-foreground">
                              {state.execution.innerLoop.taskTitle}
                            </div>
                          ) : null}
                        </Stat>
                        <Stat label="最近决策">
                          {control.lastDecision ? (
                            <span className="flex flex-wrap items-center gap-2">
                              <Badge variant={decisionVariant(control.lastDecision)}>
                                {COGNITIVE_DECISION_LABEL[control.lastDecision]}
                              </Badge>
                              <span className="text-xs font-normal text-muted-foreground">
                                {formatDateTime(control.lastDecisionAt)}
                              </span>
                            </span>
                          ) : (
                            '—'
                          )}
                          <div className="mt-0.5 truncate text-xs font-normal text-muted-foreground">
                            {latestCycle?.action?.reasonText ?? ''}
                          </div>
                        </Stat>
                        <Stat label="风险 · 稳定性">
                          <span className="mr-2">
                            <Badge variant={riskVariant(state.perception.riskLevel)}>
                              {COGNITIVE_RISK_LEVEL_LABEL[state.perception.riskLevel]}
                            </Badge>
                          </span>
                          {COGNITIVE_STABILITY_LABEL[state.perception.stability]}
                        </Stat>
                        <Stat label="任务状态分布">
                          <span className="text-xs font-normal">
                            待处理 {progress.pending} · 进行中 {progress.inProgress} · 已完成{' '}
                            {progress.completed} · 已取消 {progress.cancelled} · 阻塞{' '}
                            {progress.blocked}
                          </span>
                        </Stat>
                        <Stat label="证据覆盖">
                          {state.perception.evidenceCoverage.tasksWithEvidence}/
                          {state.perception.evidenceCoverage.tasksWithCriteria} 任务有证据 ·{' '}
                          {Math.round(state.perception.evidenceCoverage.coverageRatio * 100)}%
                        </Stat>
                        <Stat label="依赖与验收健康">
                          <span className="text-xs font-normal">
                            依赖阻塞 {state.perception.dependencyHealth.blockedTaskCount} · 连续失败{' '}
                            {state.perception.acceptanceHealth.consecutiveFailedSubmissions} 次 ·
                            未解决问题 {state.perception.manualReview.unresolvedSevereIssues} 个严重
                          </span>
                        </Stat>
                        <Stat label="人工复核">
                          <span className="text-xs font-normal">
                            待人工复核标准 {state.perception.manualReview.pendingManualCriteria} ·
                            {state.perception.manualReview.required ? '需要人工验收' : '当前无需人工验收'}
                          </span>
                        </Stat>
                        <Stat label="停滞与动量">
                          <span className="text-xs font-normal">
                            {state.perception.stagnation.stalled ? '已停滞' : '未停滞'} · 闲置{' '}
                            {Math.floor(state.perception.stagnation.idleMs / 1000)} 秒 · 本轮完成{' '}
                            {state.perception.momentum.completedDelta >= 0 ? '+' : ''}
                            {state.perception.momentum.completedDelta}
                          </span>
                        </Stat>
                        <Stat label="重试与周期">
                          <span className="text-xs font-normal">
                            当前任务重试 {state.execution.retriesUsed}/
                            {state.execution.maxRetries} · 已运行 {control.cyclesRun} 轮
                            {state.execution.nextRetryAt
                              ? ` · 下次重试 ${formatDateTime(state.execution.nextRetryAt)}`
                              : ''}
                          </span>
                        </Stat>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card className="flex min-h-0 flex-col">
                <CardContent className="pt-4">
                  <Tabs defaultValue="cycles">
                    <TabsList>
                      <TabsTrigger value="cycles">
                        <Activity />
                        周期 {current.cycleCount}
                      </TabsTrigger>
                      <TabsTrigger value="decisions">决策 {current.decisionCount}</TabsTrigger>
                      <TabsTrigger value="signals">信号</TabsTrigger>
                      <TabsTrigger value="checkpoints">检查点</TabsTrigger>
                    </TabsList>

                    <TabsContent value="cycles" className="grid gap-2">
                      {cycles.isLoading ? (
                        <LoadingState label="加载认知周期…" />
                      ) : (cycles.data?.items.length ?? 0) === 0 ? (
                        <EmptyState icon={Clock} title="尚无认知周期" />
                      ) : (
                        cycles.data?.items.map((cycle) => (
                          <CycleCard key={cycle.id} cycle={cycle} />
                        ))
                      )}
                    </TabsContent>

                    <TabsContent value="decisions" className="grid gap-2">
                      {decisions.isLoading ? (
                        <LoadingState label="加载认知决策…" />
                      ) : (decisions.data?.items.length ?? 0) === 0 ? (
                        <EmptyState icon={ShieldAlert} title="尚无认知决策" />
                      ) : (
                        decisions.data?.items.map((decision) => (
                          <DecisionItem key={decision.id} decision={decision} />
                        ))
                      )}
                    </TabsContent>

                    <TabsContent value="signals" className="grid gap-2">
                      {signals.isLoading ? (
                        <LoadingState label="加载认知信号…" />
                      ) : (signals.data?.items.length ?? 0) === 0 ? (
                        <EmptyState icon={Activity} title="尚无认知信号" />
                      ) : (
                        signals.data?.items.map((signal) => (
                          <SignalItem key={signal.id} signal={signal} />
                        ))
                      )}
                    </TabsContent>

                    <TabsContent value="checkpoints" className="grid gap-2">
                      {checkpoints.isLoading ? (
                        <LoadingState label="加载检查点…" />
                      ) : (checkpoints.data?.items.length ?? 0) === 0 ? (
                        <EmptyState icon={Clock} title="尚无检查点" />
                      ) : (
                        checkpoints.data?.items.map((checkpoint) => (
                          <details
                            key={checkpoint.id}
                            className="rounded-lg border border-border bg-card/60 p-3 text-xs"
                          >
                            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
                              <Badge variant="outline">revision {checkpoint.revision}</Badge>
                              <span className="font-mono text-xs text-muted-foreground">
                                {checkpoint.reason}
                              </span>
                              <span className="ml-auto text-[11px] text-muted-foreground">
                                {formatDateTime(checkpoint.createdAt)}
                              </span>
                            </summary>
                            <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/40 p-2 font-mono text-[11px] text-muted-foreground">
                              {JSON.stringify(checkpoint.state, null, 2)}
                            </pre>
                          </details>
                        ))
                      )}
                    </TabsContent>
                  </Tabs>
                </CardContent>
              </Card>
            </>
          ) : (
            <EmptyState icon={BrainCircuit} title="会话不存在" />
          )}
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建认知会话</DialogTitle>
            <DialogDescription>
              选择一个根任务作为目标边界。FCVM 默认使用确定性规则与保守策略；不会自动修改任务目标、验收标准或人工复核边界。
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
                tasks={tree.data ?? []}
                value={rootTaskId}
                onChange={setRootTaskId}
                placeholder="选择根任务"
              />
            )}
            <p className="text-xs text-muted-foreground">
              默认策略：每任务最多重试 3 次，退避基数 30 秒，停滞阈值 5 分钟，最多 1000 个认知周期。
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
