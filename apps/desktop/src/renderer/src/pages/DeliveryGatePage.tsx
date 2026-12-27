import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileSearch,
  History,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Terminal,
  UserCheck,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'
import {
  type DeliveryEvidenceType,
  type DeliveryGateCheck,
  type DeliveryGateExecutionLog,
  type DeliveryGateRunDetail,
  type DeliveryGateRunnerExecution,
  type DeliveryGateStatus,
  type DeliveryProfile
} from '@flowtask/contracts'
import { PageHeader } from '@/components/common/PageHeader'
import { ErrorState, LoadingState } from '@/components/common/EmptyState'
import { Badge, type BadgeProps } from '@/components/ui/badge'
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
import { Textarea } from '@/components/ui/textarea'
import { PolicyDialog } from '@/components/delivery-gate/PolicyDialog'
import { errorMessage, formatDateTime, shortId, truncateText } from '@/lib/format'
import { cn } from '@/lib/utils'

type BadgeVariant = NonNullable<BadgeProps['variant']>

const GATE_STATUS_LABEL: Record<DeliveryGateStatus, string> = {
  pending: '待生成请求',
  requested: '等待验证',
  validating: '验证中',
  passed: '已通过',
  failed: '验证失败',
  repair_required: '需要修复',
  blocked: '已阻断',
  stale: '已失效'
}

const GATE_STATUS_VARIANT: Record<DeliveryGateStatus, BadgeVariant> = {
  pending: 'muted',
  requested: 'info',
  validating: 'info',
  passed: 'success',
  failed: 'danger',
  repair_required: 'warning',
  blocked: 'warning',
  stale: 'muted'
}

const CHECK_STATUS_LABEL: Record<DeliveryGateCheck['status'], string> = {
  pending: '待验证',
  running: '执行中',
  passed: '通过',
  failed: '失败',
  blocked: '阻断',
  skipped: '已跳过'
}

const CHECK_STATUS_VARIANT: Record<DeliveryGateCheck['status'], BadgeVariant> = {
  pending: 'muted',
  running: 'info',
  passed: 'success',
  failed: 'danger',
  blocked: 'warning',
  skipped: 'muted'
}

const PROFILE_LABEL: Record<DeliveryProfile, string> = {
  development: '功能开发',
  bugfix: '缺陷修复',
  custom: '自定义'
}

const EVIDENCE_LABEL: Record<DeliveryEvidenceType, string> = {
  deterministic: '确定性命令',
  ai_review: 'AI 结构化审查',
  acceptance: 'Core 验收事实',
  regression: 'Bug 回归报告',
  manual: '桌面人工审核',
  environment: '环境信息'
}

const EXECUTION_LABEL: Record<DeliveryGateRunnerExecution['status'], string> = {
  running: '执行中',
  exited: '已退出',
  timed_out: '超时',
  cancelled: '已取消',
  interrupted: '已中断',
  spawn_failed: '启动失败',
  output_limit: '输出超限'
}

function makeRequestId(): string {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID()
    }
  } catch {
    // 使用时间与随机串降级
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

function Panel({
  title,
  icon: Icon,
  actions,
  children
}: {
  title: string
  icon?: typeof ShieldCheck
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="rounded-lg border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          {Icon ? <Icon className="size-4 text-primary" /> : null}
          {title}
        </h3>
        {actions}
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

function CheckRow({
  check,
  run,
  isCurrent,
  canReview,
  onManual,
  onLog
}: {
  check: DeliveryGateCheck
  run: DeliveryGateRunDetail
  isCurrent: boolean
  canReview: boolean
  onManual: (check: DeliveryGateCheck, decision: 'approved' | 'rejected') => void
  onLog: (execution: DeliveryGateRunnerExecution) => void
}) {
  const evidence = run.evidence.filter((item) => item.checkId === check.id)
  const executions = run.executions.filter((item) => item.checkId === check.id)
  const isManual = check.checkKey === 'manual_review'
  return (
    <div
      className={cn(
        'rounded-lg border border-border/80 p-3',
        check.status === 'failed' && 'border-danger/40 bg-danger-bg/30',
        check.status === 'blocked' && 'border-warning/50 bg-warning-bg/30'
      )}
      data-testid={`delivery-gate-check-${check.checkKey}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{check.title}</span>
            <Badge variant={check.required ? 'default' : 'outline'}>
              {check.required ? '必检' : '选检'}
            </Badge>
            <code className="text-[11px] text-muted-foreground">{check.checkKey}</code>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {check.summary ?? '尚未产生结果'}
          </p>
        </div>
        <Badge variant={CHECK_STATUS_VARIANT[check.status]} data-testid={`delivery-gate-check-status-${check.checkKey}`}>
          {CHECK_STATUS_LABEL[check.status]}
        </Badge>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {check.evidenceType ? <span>证据：{EVIDENCE_LABEL[check.evidenceType]}</span> : null}
        {check.exitCode !== null ? <span>退出码：{check.exitCode}</span> : null}
        {check.startedAt ? <span>开始：{formatDateTime(check.startedAt)}</span> : null}
        {check.completedAt ? <span>完成：{formatDateTime(check.completedAt)}</span> : null}
        {check.details && typeof check.details.code === 'string' ? (
          <span>原因：{String(check.details.code)}</span>
        ) : null}
      </div>

      {isManual && check.required && canReview && isCurrent ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            data-testid="delivery-gate-manual-approve"
            onClick={() => onManual(check, 'approved')}
          >
            <UserCheck className="size-4" />
            人工通过
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="delivery-gate-manual-reject"
            onClick={() => onManual(check, 'rejected')}
          >
            <XCircle className="size-4" />
            人工拒绝
          </Button>
          <span className="self-center text-[11px] text-muted-foreground">
            仅当前桌面用户可提交；AI 不能代审。
          </span>
        </div>
      ) : null}

      {executions.length > 0 ? (
        <div className="mt-3 grid gap-1.5">
          <div className="text-[11px] font-medium text-muted-foreground">受控命令执行</div>
          {executions.map((execution) => (
            <div
              key={execution.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-2.5 py-2 text-xs"
            >
              <span className="min-w-0 break-all">
                {EXECUTION_LABEL[execution.status]}
                {execution.exitCode !== null ? ` · 退出码 ${execution.exitCode}` : ''}
                {' · '}
                {formatDateTime(execution.startedAt)}
                {execution.errorSummary ? ` · ${truncateText(execution.errorSummary, 100)}` : ''}
              </span>
              {execution.outputLocation ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid={`delivery-gate-log-${execution.id}`}
                  onClick={() => onLog(execution)}
                >
                  <Terminal className="size-3.5" />
                  查看日志
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {evidence.length > 0 ? (
        <details className="mt-3 rounded-md border border-border/70 bg-muted/20">
          <summary className="cursor-pointer px-2.5 py-2 text-xs font-medium">
            查看证据（{evidence.length}）
          </summary>
          <div className="grid gap-2 border-t border-border/60 p-2.5">
            {evidence.map((item) => (
              <div key={item.id} className="rounded border border-border/60 bg-card p-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={item.valid ? 'success' : 'muted'}>{item.valid ? '有效' : '已失效'}</Badge>
                  <span>{EVIDENCE_LABEL[item.evidenceType]}</span>
                  <span className="text-muted-foreground">来源 {item.source}</span>
                  <span className="text-muted-foreground">{formatDateTime(item.createdAt)}</span>
                  {item.invalidatedReason ? (
                    <span className="text-danger">{item.invalidatedReason}</span>
                  ) : null}
                </div>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-muted-foreground">
                  {JSON.stringify(item.content, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  )
}

function RunChecks({
  run,
  isCurrent,
  canReview,
  onManual,
  onLog
}: {
  run: DeliveryGateRunDetail
  isCurrent: boolean
  canReview: boolean
  onManual: (check: DeliveryGateCheck, decision: 'approved' | 'rejected') => void
  onLog: (execution: DeliveryGateRunnerExecution) => void
}) {
  return (
    <div className="grid gap-2.5">
      {run.checks.map((check) => (
        <CheckRow
          key={check.id}
          check={check}
          run={run}
          isCurrent={isCurrent}
          canReview={canReview}
          onManual={onManual}
          onLog={onLog}
        />
      ))}
    </div>
  )
}

export function DeliveryGatePage() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [policyOpen, setPolicyOpen] = useState(false)
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null)
  const [manualTarget, setManualTarget] = useState<{
    check: DeliveryGateCheck
    decision: 'approved' | 'rejected'
  } | null>(null)
  const [manualNote, setManualNote] = useState('')
  const [logTarget, setLogTarget] = useState<DeliveryGateRunnerExecution | null>(null)
  const [logData, setLogData] = useState<DeliveryGateExecutionLog | null>(null)
  const [logLoading, setLogLoading] = useState(false)
  const [requestOpen, setRequestOpen] = useState(false)

  const rootsQuery = useQuery({
    queryKey: ['deliveryGate', 'rootTasks'],
    queryFn: async () => {
      const items: Array<{ id: string; title: string }> = []
      let cursor: string | null = null
      do {
        const page = await window.flowtask.tasks.list({
          rootOnly: true,
          limit: 100,
          ...(cursor ? { cursor } : {})
        })
        items.push(...page.items)
        cursor = page.nextCursor
      } while (cursor && items.length < 5000)
      return { items, nextCursor: null }
    }
  })
  const roots = rootsQuery.data?.items ?? []
  const requestedRootId = searchParams.get('rootTaskId')
  const rootTaskId = roots.some((task) => task.id === requestedRootId)
    ? (requestedRootId as string)
    : roots[0]?.id ?? ''

  const overviewQuery = useQuery({
    queryKey: ['deliveryGate', 'overview', rootTaskId],
    queryFn: () => window.flowtask.deliveryGate.overview({ rootTaskId }),
    enabled: Boolean(rootTaskId),
    refetchInterval: 1000
  })
  const historyQuery = useQuery({
    queryKey: ['deliveryGate', 'history', rootTaskId],
    queryFn: () => window.flowtask.deliveryGate.history({ rootTaskId, limit: 50 }),
    enabled: Boolean(rootTaskId)
  })
  const historyDetailQuery = useQuery({
    queryKey: ['deliveryGate', 'historyRun', selectedHistoryId],
    queryFn: () => window.flowtask.deliveryGate.run({ runId: selectedHistoryId as string }),
    enabled: Boolean(selectedHistoryId)
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['deliveryGate'] })
  const overview = overviewQuery.data
  const activeRun = selectedHistoryId
    ? historyDetailQuery.data ?? null
    : overview?.currentRun ?? null
  const isCurrent = Boolean(
    activeRun && overview?.currentRun && activeRun.id === overview.currentRun.id
  )
  const requestQuery = useQuery({
    queryKey: ['deliveryGate', 'request', activeRun?.id],
    queryFn: () => window.flowtask.deliveryGate.request({ runId: activeRun!.id }),
    enabled: requestOpen && Boolean(activeRun) && isCurrent
  })

  const actionMutation = useMutationLike(async (variables: {
    kind: 'start' | 'cancel' | 'retry'
    runId: string
  }) => {
    if (variables.kind === 'start') return window.flowtask.deliveryGate.start({ runId: variables.runId })
    if (variables.kind === 'cancel') return window.flowtask.deliveryGate.cancel({ runId: variables.runId })
    return window.flowtask.deliveryGate.retry({ runId: variables.runId })
  })
  const reviewMutation = useMutationLike(async (variables: {
    runId: string
    snapshotHash: string
    decision: 'approved' | 'rejected'
    note: string
  }) =>
    window.flowtask.deliveryGate.manualReview({
      runId: variables.runId,
      snapshotHash: variables.snapshotHash,
      decision: variables.decision,
      note: variables.note,
      idempotencyKey: makeRequestId()
    })
  )

  function runAction(kind: 'start' | 'cancel' | 'retry'): void {
    if (!activeRun || !isCurrent) return
    actionMutation.mutate(
      { kind, runId: activeRun.id },
      {
        onSuccess: () => {
          toast.success(
            kind === 'start' ? '已开始交付验证' : kind === 'cancel' ? '已取消验证' : '已生成新的验证请求'
          )
          void invalidate()
        },
        onError: (error) => toast.error(errorMessage(error))
      }
    )
  }

  async function openLog(execution: DeliveryGateRunnerExecution): Promise<void> {
    setLogTarget(execution)
    setLogData(null)
    setLogLoading(true)
    try {
      setLogData(await window.flowtask.deliveryGate.executionLog({ executionId: execution.id }))
    } catch (error) {
      toast.error(errorMessage(error))
      setLogTarget(null)
    } finally {
      setLogLoading(false)
    }
  }

  function submitManualReview(): void {
    if (!activeRun || !manualTarget || !isCurrent) return
    const note = manualNote.trim()
    if (!note) {
      toast.error('请填写人工审核说明')
      return
    }
    reviewMutation.mutate(
      {
        runId: activeRun.id,
        snapshotHash: activeRun.snapshotHash,
        decision: manualTarget.decision,
        note
      },
      {
        onSuccess: (updated) => {
          toast.success(
            manualTarget.decision === 'approved'
              ? `人工审核已通过，当前门禁：${GATE_STATUS_LABEL[updated.status]}`
              : '人工审核已拒绝，门禁进入失败修复流程'
          )
          setManualTarget(null)
          setManualNote('')
          void invalidate()
        },
        onError: (error) => toast.error(errorMessage(error))
      }
    )
  }

  const ready = overview?.readiness.ready ?? false
  const cancelledTerminal = Boolean(
    activeRun &&
      activeRun.status === 'blocked' &&
      overview?.autoRevalidationSuppressedReason === 'cancelled'
  )
  const manualPending = Boolean(
    activeRun?.checks.some(
      (check) =>
        check.checkKey === 'manual_review' &&
        check.required &&
        (check.status === 'pending' || check.status === 'blocked')
    )
  )
  const manualReviewActionable = Boolean(manualPending && !cancelledTerminal)
  const canReview = Boolean(
    isCurrent &&
      overview?.currentSnapshotAvailable &&
      overview.snapshotMatches &&
      activeRun &&
      (activeRun.status === 'validating' || activeRun.status === 'blocked') &&
      manualReviewActionable
  )
  const counts = activeRun
    ? {
        total: activeRun.checks.length,
        passed: activeRun.checks.filter((check) => check.status === 'passed').length,
        failed: activeRun.checks.filter((check) => check.status === 'failed').length,
        blocked: activeRun.checks.filter((check) => check.status === 'blocked').length,
        pending: activeRun.checks.filter((check) => check.status === 'pending').length,
        running: activeRun.checks.filter((check) => check.status === 'running').length
      }
    : null
  const snapshotCurrent = Boolean(
    activeRun &&
      overview?.currentSnapshotAvailable &&
      overview?.currentSnapshotHash &&
      activeRun.snapshotHash === overview.currentSnapshotHash &&
      activeRun.policyVersion === overview.policy?.version
  )
  const showRetry = Boolean(
    isCurrent &&
      overview?.currentSnapshotAvailable &&
      activeRun &&
      ready &&
      (!manualPending || cancelledTerminal) &&
      (activeRun.status === 'blocked' ||
        activeRun.status === 'repair_required' ||
        (activeRun.status === 'stale' && overview.revalidationRequired))
  )

  if (rootsQuery.isLoading) {
    return (
      <div className="ft-content h-full">
        <LoadingState label="加载根任务…" />
      </div>
    )
  }
  if (rootsQuery.isError) {
    return (
      <div className="ft-content h-full">
        <ErrorState message={errorMessage(rootsQuery.error)} onRetry={() => void rootsQuery.refetch()} />
      </div>
    )
  }

  return (
    <div className="ft-content h-full">
      <PageHeader
        eyebrow="FCVM DELIVERY GATE"
        title="交付门禁"
        description="任务完成不等于交付完成。门禁自动强制的默认策略无需启用或手动开始；系统按根任务核验当前代码快照、任务验收、问题闭环、证据覆盖、AI 审查与受控命令结果，只有当前快照的有效 PASS 才允许 FCVM 完成。"
        actions={
          <>
            {roots.length > 0 ? (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                根任务
                <select
                  aria-label="选择根任务"
                  data-testid="delivery-gate-root"
                  className="h-9 max-w-[280px] rounded-md border border-input bg-card px-2 text-sm text-foreground"
                  value={rootTaskId}
                  onChange={(event) => {
                    setSelectedHistoryId(null)
                    setSearchParams({ rootTaskId: event.target.value })
                  }}
                >
                  {roots.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="delivery-gate-refresh"
              disabled={!rootTaskId}
              onClick={() => void invalidate()}
            >
              <RefreshCw className="size-4" />
              刷新
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="delivery-gate-config"
              disabled={!rootTaskId}
              onClick={() => setPolicyOpen(true)}
            >
              <SlidersHorizontal className="size-4" />
              {overview?.legacyUngated ? '为历史任务复验' : '门禁设置'}
            </Button>
          </>
        }
      />

      {roots.length === 0 ? (
        <div className="ts-empty">
          <ShieldCheck className="ts-icon mx-auto size-8 text-muted-foreground/70" />
          <div className="ts-empty__title">还没有可配置的根任务</div>
          <p className="ts-empty__desc">请先在任务页创建根任务，再回到这里为该根任务配置交付策略。</p>
        </div>
      ) : overviewQuery.isLoading ? (
        <LoadingState label="加载交付门禁状态…" />
      ) : overviewQuery.isError ? (
        <ErrorState message={errorMessage(overviewQuery.error)} onRetry={() => void overviewQuery.refetch()} />
      ) : overview ? (
        <div className="grid gap-5">
          <section className="rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-lg font-medium">{overview.rootTitle ?? '根任务'}</h2>
                  {overview.legacyUngated ? (
                    <Badge variant="warning">历史未门禁</Badge>
                  ) : overview.policy ? (
                    <Badge variant={overview.enforced ? 'info' : 'muted'}>
                      {PROFILE_LABEL[overview.policy.profile]} · v{overview.policy.version}
                    </Badge>
                  ) : (
                    <Badge variant="muted">自动初始化</Badge>
                  )}
                  {overview.policy ? (
                    <Badge variant={overview.enforced ? 'warning' : 'outline'}>
                      {overview.policyOrigin === 'automatic' ? '自动强制' : overview.enforced ? '用户强制' : '仅提示'}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {overview.legacyUngated
                    ? '该记录在自动强制生效前已完成，未经过交付门禁；历史记录不会被当作门禁通过。重新打开任务或新建会话后会按当前规则自动强制。'
                    : overview.policy && overview.policy.workspaceRoot === null
                      ? '自动强制已生效，但尚未绑定唯一的 Git 工作区；门禁会明确阻断，绑定或选择工作区后自动生成新验证。'
                      : overview.enforced
                        ? '系统默认自动强制；只有当前快照的有效 PASS 才允许 FCVM COMPLETE。'
                        : '用户明确保存的非强制自定义策略只记录门禁结果，不阻断 FCVM COMPLETE。'}
                </p>
              </div>
              {overview.policy ? (
                <div className="text-right">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground">完成判定</div>
                  <div
                    className={cn(
                      'mt-1 flex items-center justify-end gap-1.5 text-sm font-medium',
                      overview.completionAllowed ? 'text-success' : 'text-warning'
                    )}
                    data-testid="delivery-gate-completion"
                  >
                    {overview.completionAllowed ? (
                      <CheckCircle2 className="size-4" />
                    ) : (
                      <AlertTriangle className="size-4" />
                    )}
                    {overview.completionAllowed ? '允许 FCVM 完成' : '门禁尚未通过'}
                  </div>
                </div>
              ) : overview.legacyUngated ? (
                <div className="text-right">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground">完成判定</div>
                  <div className="mt-1 flex items-center justify-end gap-1.5 text-sm font-medium text-warning" data-testid="delivery-gate-legacy-status">
                    <AlertTriangle className="size-4" />
                    历史已完成，未经门禁
                  </div>
                </div>
              ) : null}
            </div>

            {overview.legacyUngated ? (
              <div role="note" data-testid="delivery-gate-legacy" className="mt-3 rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                这不是一次门禁通过。若需要验证该历史交付，可在桌面端重新打开任务或显式保存门禁要求；系统不会追溯生成虚假的 PASS，也不会改写已完成记录。
              </div>
            ) : null}

            {overview.policy ? (
              <>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-md border border-border/70 p-3">
                    <div className="text-[11px] text-muted-foreground">当前门禁状态</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {activeRun ? (
                        <Badge variant={GATE_STATUS_VARIANT[activeRun.status]}>
                          {GATE_STATUS_LABEL[activeRun.status]}
                        </Badge>
                      ) : (
                        <Badge variant="muted">未触发</Badge>
                      )}
                      {activeRun ? (
                        <span className="text-xs text-muted-foreground">
                          第 {activeRun.attempt} 次尝试
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="rounded-md border border-border/70 p-3">
                    <div className="text-[11px] text-muted-foreground">交付快照</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <code className="text-xs">{activeRun ? shortId(activeRun.snapshotHash, 14) : '—'}</code>
                      {activeRun ? (
                        <Badge variant={snapshotCurrent ? 'success' : 'warning'}>
                          {overview.policy && !overview.currentSnapshotAvailable ? '不可用' : snapshotCurrent ? '当前一致' : '已变化/过期'}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  <div className="rounded-md border border-border/70 p-3">
                    <div className="text-[11px] text-muted-foreground">工作完成条件</div>
                    <div className="mt-1 flex items-center gap-1.5 text-sm">
                      {ready ? (
                        <CheckCircle2 className="size-4 text-success" />
                      ) : (
                        <Clock className="size-4 text-warning" />
                      )}
                      {ready ? '已达到，可进入验证' : '尚未达到'}
                    </div>
                  </div>
                  <div className="rounded-md border border-border/70 p-3">
                    <div className="text-[11px] text-muted-foreground">检查计数</div>
                    <div className="mt-1 text-sm">
                      {counts
                        ? `${counts.passed}/${counts.total} 通过 · ${counts.failed} 失败 · ${counts.blocked} 阻断 · ${counts.running} 执行中`
                        : '尚无运行'}
                    </div>
                  </div>
                </div>
                {overview.workspaceError ? (
                  <div role="alert" data-testid="delivery-gate-workspace-error" className="mt-3 break-words rounded-md bg-muted/50 px-3 py-2 text-sm text-warning">
                    交付快照不可用：{overview.workspaceError}
                  </div>
                ) : null}
                {overview.revalidationRequired && overview.autoRevalidationSuppressedReason ? (
                  <div
                    role="status"
                    data-testid="delivery-gate-revalidation-needed"
                    className="mt-3 rounded-md border border-warning/40 bg-warning-bg/30 px-3 py-2 text-xs text-foreground"
                  >
                    {overview.autoRevalidationSuppressedReason === 'cancelled'
                      ? '本次验证已由用户取消，系统不会在后台自动重开；确认需要继续时请点击“重新验证”。'
                      : '此前通过的交付快照已经变化，旧 PASS 已失效；系统不会自动重开，请确认当前内容后点击“重新验证”。'}
                  </div>
                ) : null}
                {!ready && overview.readiness.reasons.length > 0 ? (
                  <div className="mt-3 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    等待原因：{overview.readiness.reasons.join('；')}
                  </div>
                ) : null}
                {overview.blockingCodes.length > 0 ? (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>阻断码：</span>
                    {overview.blockingCodes.map((code) => (
                      <code key={code} className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
                        {code}
                      </code>
                    ))}
                  </div>
                ) : null}
                {overview.currentRun ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {isCurrent && activeRun ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="delivery-gate-view-request"
                        onClick={() => setRequestOpen(true)}
                      >
                        <FileSearch className="size-4" />
                        查看验证请求
                      </Button>
                    ) : null}
                    {isCurrent &&
                    (activeRun?.status === 'validating' || activeRun?.status === 'requested') ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="delivery-gate-cancel"
                        disabled={actionMutation.isPending}
                        onClick={() => runAction('cancel')}
                      >
                        <Square className="size-4" />
                        取消验证
                      </Button>
                    ) : null}
                    {showRetry ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="delivery-gate-retry"
                        disabled={actionMutation.isPending}
                        onClick={() => runAction('retry')}
                      >
                        <RotateCcw className="size-4" />
                        重新验证
                      </Button>
                    ) : null}
                    {selectedHistoryId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelectedHistoryId(null)}
                      >
                        返回当前验证
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </section>

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="grid gap-4">
              <Panel
                title={
                  activeRun
                    ? selectedHistoryId
                      ? `历史验证 #${activeRun.attempt}`
                      : `当前验证 #${activeRun.attempt}`
                    : '检查项'
                }
                icon={ClipboardList}
                actions={
                  activeRun ? (
                    <Badge variant={GATE_STATUS_VARIANT[activeRun.status]}>
                      {GATE_STATUS_LABEL[activeRun.status]}
                    </Badge>
                  ) : null
                }
              >
                {!activeRun ? (
                  <div className="ts-empty py-8">
                    <ClipboardList className="ts-icon mx-auto size-7 text-muted-foreground/70" />
                    <div className="ts-empty__title">尚无交付验证运行</div>
                    <p className="ts-empty__desc">
                      {overview.policy
                        ? '完成全部任务与问题闭环、并满足验收与证据条件后，FCVM 会自动发起验证请求。'
                        : '门禁自动初始化；若这是历史未门禁记录，重新打开后将自动强制。'}
                    </p>
                  </div>
                ) : selectedHistoryId && historyDetailQuery.isLoading ? (
                  <LoadingState label="加载历史验证详情…" />
                ) : (
                  <>
                    {activeRun.repairs.length > 0 ? (
                      <div className="mb-4 rounded-md border border-warning/40 bg-warning-bg/30 p-3">
                        <div className="text-xs font-medium">修复关联</div>
                        <div className="mt-1 grid gap-1 text-xs text-muted-foreground">
                          {activeRun.repairs.map((repair) => (
                            <div key={repair.id} className="break-all">
                              {repair.wasTaskCreated ? '已创建修复任务' : '已关联原任务'}{' '}
                              {repair.targetTaskId ? (
                                <Link
                                  to={`/tasks/${repair.targetTaskId}`}
                                  className="font-medium text-primary hover:underline"
                                >
                                  在任务详情查看
                                </Link>
                              ) : null}{' '}
                              <code>{repair.targetTaskId}</code>
                              {repair.issueId ? (
                                <>
                                  {' '}
                                  · 问题 <code>{repair.issueId}</code>
                                </>
                              ) : null}
                              {repair.filePaths.length > 0
                                ? ` · 文件 ${repair.filePaths.join('、')}`
                                : ''}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    <RunChecks
                      run={activeRun}
                      isCurrent={isCurrent}
                      canReview={canReview}
                      onManual={(check, decision) => {
                        setManualTarget({ check, decision })
                        setManualNote('')
                      }}
                      onLog={(execution) => void openLog(execution)}
                    />
                  </>
                )}
              </Panel>
            </div>

            <div className="grid gap-4">
              <Panel title="验证历史" icon={History}>
                {historyQuery.isLoading ? (
                  <LoadingState label="加载历史…" />
                ) : historyQuery.isError ? (
                  <ErrorState message={errorMessage(historyQuery.error)} />
                ) : (historyQuery.data?.items.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted-foreground">尚无验证历史。</p>
                ) : (
                  <div className="grid gap-2">
                    {historyQuery.data!.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`delivery-gate-history-${item.attempt}`}
                        onClick={() => setSelectedHistoryId(item.id)}
                        className={cn(
                          'rounded-md border border-border p-2 text-left text-xs transition-colors hover:bg-accent',
                          selectedHistoryId === item.id && 'border-primary bg-accent'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">第 {item.attempt} 次尝试</span>
                          <Badge variant={GATE_STATUS_VARIANT[item.status]}>
                            {GATE_STATUS_LABEL[item.status]}
                          </Badge>
                        </div>
                        <div className="mt-1 text-muted-foreground">
                          {formatDateTime(item.createdAt)} · {shortId(item.snapshotHash, 10)}
                        </div>
                        <div className="mt-1 text-muted-foreground">
                          {item.outcome ? `结论：${GATE_STATUS_LABEL[item.outcome]}` : '尚无最终结论'}
                          {item.invalidationReason ? ` · ${item.invalidationReason}` : ''}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel title="证据规则与操作边界" icon={FileSearch}>
                <ul className="grid gap-2 text-xs leading-relaxed text-muted-foreground">
                  <li>只有 DeliveryRunner 的真实退出码/输出证明 deterministic 检查通过。</li>
                  <li>AI 只能提交结构化 code_review / requirement_coverage / bugfix 报告，不能自宣 PASS。</li>
                  <li>人工审核只能由你在此桌面页面提交；MCP/REST 没有人工或策略入口。</li>
                  <li>代码、任务、验收、问题、证据或策略变化后旧 PASS 立即失效，必须重新验证。</li>
                  <li>失败会关联或创建修复任务/问题；修复完成后由 FCVM 生成新 attempt。</li>
                </ul>
              </Panel>
            </div>
          </div>
        </div>
      ) : null}

      {policyOpen && overview && rootTaskId ? (
        <PolicyDialog
          rootTaskId={rootTaskId}
          policy={overview.policy}
          enforced={overview.policy ? overview.enforced : true}
          onClose={() => setPolicyOpen(false)}
          onSaved={invalidate}
        />
      ) : null}

      {requestOpen && activeRun && isCurrent ? (
        <Dialog open onOpenChange={(next) => !next && setRequestOpen(false)}>
          <DialogContent className="max-w-3xl" data-testid="delivery-gate-request-dialog">
            <DialogHeader>
              <DialogTitle>交付验证请求</DialogTitle>
              <DialogDescription>
                当前 run 的冻结策略、完整检查清单、需求覆盖清单与提交格式。外部 AI 不能修改该请求。
              </DialogDescription>
            </DialogHeader>
            {requestQuery.isLoading ? (
              <LoadingState label="加载验证请求…" />
            ) : requestQuery.isError ? (
              <ErrorState
                message={errorMessage(requestQuery.error)}
                onRetry={() => void requestQuery.refetch()}
              />
            ) : requestQuery.data ? (
              <div className="grid gap-3 text-sm" data-testid="delivery-gate-request-content">
                <div className="grid gap-1 text-xs text-muted-foreground">
                  <span>runId：{requestQuery.data.runId}</span>
                  <span>
                    attempt {requestQuery.data.attempt} · policyVersion {requestQuery.data.policyVersion} · snapshot{' '}
                    {shortId(requestQuery.data.snapshotHash, 16)}
                  </span>
                </div>
                <div>
                  <h4 className="text-xs font-medium">需求覆盖清单（requirementChecklist）</h4>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                    {requestQuery.data.requirementChecklist.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-medium">必检 / 选检项</h4>
                  <div className="mt-1 grid gap-1 text-xs text-muted-foreground">
                    {[...requestQuery.data.requiredChecks, ...requestQuery.data.optionalChecks].map((item) => (
                      <div key={item.checkKey} className="rounded border border-border/70 px-2.5 py-1.5">
                        <span className="font-medium text-foreground">{item.required ? '必检' : '选检'} · {item.title}</span>
                        <span>（{item.checkKey}）· 证据类型：{item.evidenceTypes.join(' / ')}</span>
                        {item.command ? (
                          <div className="mt-1 break-all font-mono">
                            {item.command.executable} {item.command.args.join(' ')} · cwd={item.command.cwd} · timeout={item.command.timeoutMs}ms
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
                <details className="rounded-md border border-border/70">
                  <summary className="cursor-pointer px-2.5 py-2 text-xs font-medium">查看完整请求与提交说明</summary>
                  <div className="grid gap-2 border-t border-border/60 p-2.5">
                    <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                      {requestQuery.data.instructions.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted/60 p-2 font-mono text-[11px]">
                      {JSON.stringify(requestQuery.data, null, 2)}
                    </pre>
                  </div>
                </details>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">当前没有可用的验证请求。</p>
            )}
          </DialogContent>
        </Dialog>
      ) : null}

      {manualTarget && activeRun && isCurrent ? (
        <Dialog open onOpenChange={(next) => !next && setManualTarget(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>记录人工审核</DialogTitle>
              <DialogDescription>
                {manualTarget.decision === 'approved'
                  ? '当前桌面用户确认通过该人工审核项；该决定绑定当前 run 与快照。'
                  : '当前桌面用户拒绝该人工审核项；门禁将进入失败修复流程。'}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="gate-manual-note">审核说明</Label>
              <Textarea
                id="gate-manual-note"
                data-testid="delivery-gate-manual-note"
                value={manualNote}
                onChange={(event) => setManualNote(event.target.value)}
                placeholder="写明已核对的内容、证据和判断依据"
                maxLength={4000}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setManualTarget(null)}>
                取消
              </Button>
              <Button
                type="button"
                data-testid="delivery-gate-manual-submit"
                disabled={!manualNote.trim() || reviewMutation.isPending}
                onClick={submitManualReview}
              >
                {manualTarget.decision === 'approved' ? '确认通过' : '确认拒绝'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {logTarget ? (
        <Dialog open onOpenChange={(next) => !next && setLogTarget(null)}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>执行日志</DialogTitle>
              <DialogDescription>
                {logTarget.status} · 真实退出码 {logTarget.exitCode ?? '—'} · 输出上限截断
              </DialogDescription>
            </DialogHeader>
            {logLoading ? (
              <LoadingState label="读取日志…" />
            ) : logData ? (
              <div className="grid gap-3">
                <div>
                  <div className="mb-1 text-xs font-medium">stdout {logData.stdoutTruncated ? '（已截断）' : ''}</div>
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-code-bg p-3 font-mono text-xs text-code-fg">
                    {logData.stdout || '（空）'}
                  </pre>
                </div>
                <div>
                  <div className="mb-1 text-xs font-medium">stderr {logData.stderrTruncated ? '（已截断）' : ''}</div>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-code-bg p-3 font-mono text-xs text-code-fg">
                    {logData.stderr || '（空）'}
                  </pre>
                </div>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}

/**
 * 页面内的小型 mutation 容器：保持页面可读，不引入额外状态库。
 * 使用 mutation 语义（pending/error）并在成功后由调用方显式 invalidate。
 */
function useMutationLike<TVariables, TResult>(
  mutationFn: (variables: TVariables) => Promise<TResult>
): {
  isPending: boolean
  mutate: (
    variables: TVariables,
    callbacks?: {
      onSuccess?: (data: TResult) => void
      onError?: (error: unknown) => void
    }
  ) => void
} {
  const [isPending, setIsPending] = useState(false)
  const mutate = (
    variables: TVariables,
    callbacks?: {
      onSuccess?: (data: TResult) => void
      onError?: (error: unknown) => void
    }
  ): void => {
    setIsPending(true)
    void mutationFn(variables)
      .then((data) => callbacks?.onSuccess?.(data))
      .catch((error) => callbacks?.onError?.(error))
      .finally(() => setIsPending(false))
  }
  return { isPending, mutate }
}
