import { useEffect, useState, type ComponentType } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as SelectPrimitive from '@radix-ui/react-select'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Eye,
  Info,
  User,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  AcceptanceMode,
  CriterionResultInput,
  TaskDetail
} from '@flowtask/contracts'
import { SelectContent, SelectItem } from '@/components/ui/select'
import { CanvasBadge } from '@/components/common/CanvasBadges'
import { errorMessage } from '@/lib/format'
import { ACCEPTANCE_MODE_LABEL, TASK_STATUS_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'

const MODE_OPTIONS: Array<{
  value: AcceptanceMode
  label: string
  icon: ComponentType<{ className?: string }>
}> = [
  { value: 'ai_self', label: ACCEPTANCE_MODE_LABEL.ai_self, icon: CheckCircle2 },
  { value: 'user_spot', label: ACCEPTANCE_MODE_LABEL.user_spot, icon: Eye },
  { value: 'user_manual', label: ACCEPTANCE_MODE_LABEL.user_manual, icon: User }
]

const RESULTS: Array<{ value: 'passed' | 'rejected' | 'pending'; label: string }> = [
  { value: 'passed', label: '通过' },
  { value: 'rejected', label: '未通过' },
  { value: 'pending', label: '待验证' }
]

const RESULT_TONE: Record<'passed' | 'rejected' | 'pending', string> = {
  passed: 'ts-badge--success',
  rejected: 'ts-badge--danger',
  pending: 'ts-badge--warning'
}

export function AcceptanceDialog({
  open,
  onOpenChange,
  detail,
  path
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  detail: TaskDetail
  path?: Array<{ id: string; title: string }>
}) {
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<AcceptanceMode>('user_manual')
  const [notes, setNotes] = useState('')
  const [results, setResults] = useState<Record<string, 'passed' | 'rejected' | 'pending'>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setMode('user_manual')
    setNotes('')
    setResults(Object.fromEntries(detail.criteria.map((criterion) => [criterion.id, 'passed'])))
    setSaving(false)
  }, [open, detail.task.id])

  const openIssues = detail.issues.filter((issue) => issue.status !== 'resolved')
  const parent =
    path && path.length > 1 ? path[path.length - 2] : null
  const currentResults = detail.criteria.map((criterion) => results[criterion.id] ?? 'pending')
  const pendingCount = currentResults.filter((result) => result === 'pending').length
  const rejectedCount = currentResults.filter((result) => result === 'rejected').length
  const allCriteriaPassed = currentResults.every((result) => result === 'passed')
  const willPass = allCriteriaPassed && openIssues.length === 0
  const manualCriteriaPassedWithAi =
    mode === 'ai_self' &&
    detail.criteria.some(
      (criterion) => criterion.requireManualReview && results[criterion.id] === 'passed'
    )

  const handleResultChange = (criterionId: string, result: 'passed' | 'rejected' | 'pending') => {
    setResults({ ...results, [criterionId]: result })
  }

  const submit = async () => {
    setSaving(true)
    try {
      const criteriaResults: CriterionResultInput[] = detail.criteria.map((criterion) => ({
        criterionId: criterion.id,
        result: results[criterion.id] ?? 'pending'
      }))
      const result = await window.flowtask.acceptance.submit({
        taskId: detail.task.id,
        passed: willPass,
        mode,
        notes: notes.trim() || undefined,
        criteriaResults
      })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      if (result.submission.passed) {
        toast.success('任务验收已通过')
      } else {
        toast.warning(`验收未通过，已生成 ${result.issues.length} 个问题`)
      }
      onOpenChange(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ft-scrim" />
        <DialogPrimitive.Content
          className="ft-modal acceptance-modal focus:outline-none"
          data-testid="acceptance-dialog"
        >
          <header className="ft-modal-head">
            <div>
              <DialogPrimitive.Title>提交任务验收</DialogPrimitive.Title>
              <DialogPrimitive.Description>
                提交后按所选方式执行验收。未通过的标准会生成问题，问题全部解决后仍需重新提交任务级验收。
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close className="ts-icon-btn" aria-label="关闭">
              <X className="ts-icon" />
            </DialogPrimitive.Close>
          </header>

          <div className="ft-modal-body">
            <div className="ft-taskline">
              <strong>{detail.task.title}</strong>
              {parent ? (
                <>
                  <span className="ft-sep">/</span>
                  <span className="ft-small ft-muted">{parent.title}</span>
                </>
              ) : null}
              <CanvasBadge tone={detail.task.status === 'in_progress' ? 'info' : 'neutral'}>
                {TASK_STATUS_LABEL[detail.task.status]}
              </CanvasBadge>
              {openIssues.length > 0 ? (
                <CanvasBadge tone="warning">{openIssues.length} 个问题未解决</CanvasBadge>
              ) : null}
            </div>

            <div className="ft-field">
              <span className="ft-label">验收方式</span>
              <div className="ft-segmented" role="radiogroup" aria-label="验收方式">
                {MODE_OPTIONS.map((option) => {
                  const Icon = option.icon
                  return (
                    <label className="ft-seg" key={option.value}>
                      <input
                        type="radio"
                        name={`accept-mode-${detail.task.id}`}
                        checked={mode === option.value}
                        onChange={() => setMode(option.value)}
                      />
                      <Icon className="ts-icon" />
                      {option.label}
                    </label>
                  )
                })}
              </div>
              <div className="ft-hint">
                AI 自验由外部 AI 提交证据；用户抽查与人工验收需要在界面中明确确认。fatal / serious 问题禁止 AI 自验通过。
              </div>
            </div>

            <div className="ft-field">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="ft-label">本次验收范围</span>
                {detail.criteria.length > 0 ? (
                  <button
                    className="ts-btn ts-btn--ghost ts-btn--sm"
                    type="button"
                    onClick={() =>
                      setResults(
                        Object.fromEntries(
                          detail.criteria.map((criterion) => [criterion.id, 'pending'])
                        )
                      )
                    }
                  >
                    全部设为待验证
                  </button>
                ) : null}
              </div>
              {detail.criteria.length === 0 ? (
                <div className="ft-section-note">
                  <CheckCircle2 className="ts-icon" />
                  <span>这个任务没有验收标准，任务级验收只检查是否还有未解决问题。</span>
                </div>
              ) : (
                <div className="ft-accept-list">
                  {detail.criteria.map((criterion, index) => {
                    const result = results[criterion.id] ?? 'pending'
                    const ResultIcon =
                      result === 'passed'
                        ? CheckCircle2
                        : criterion.requireManualReview
                          ? User
                          : CircleAlert
                    return (
                      <div className="ft-accept-row" key={criterion.id}>
                        <ResultIcon className="ts-icon" />
                        <div className="ft-accept-main">
                          <div className="ft-accept-title">{criterion.content}</div>
                          <div className="ft-accept-meta">
                            标准 {String(index + 1).padStart(2, '0')} ·{' '}
                            {criterion.requireManualReview ? '人工复核 · 需用户明确标记' : '自动验证'}
                          </div>
                        </div>
                        <SelectPrimitive.Root
                          value={result}
                          onValueChange={(value) =>
                            handleResultChange(
                              criterion.id,
                              value as 'passed' | 'rejected' | 'pending'
                            )
                          }
                        >
                          <SelectPrimitive.Trigger
                            data-testid={`acceptance-result-${criterion.id}`}
                            className={cn(
                              'ts-badge cursor-pointer gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              RESULT_TONE[result]
                            )}
                          >
                            <SelectPrimitive.Value />
                            <SelectPrimitive.Icon asChild>
                              <ChevronDown className="size-3" />
                            </SelectPrimitive.Icon>
                          </SelectPrimitive.Trigger>
                          <SelectContent>
                            {RESULTS.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </SelectPrimitive.Root>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="ft-field">
              <label className="ft-label" htmlFor="acceptance-notes">
                验收说明
              </label>
              <textarea
                id="acceptance-notes"
                className="ts-input ft-textarea"
                rows={4}
                placeholder="可选：说明判定理由、复现步骤或后续修复建议"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
              <div className="ft-hint">说明会写入验收记录，并随任务快照一并进入审计日志。</div>
            </div>

            {mode === 'user_manual' && pendingCount > 0 ? (
              <div className="ft-note">
                <CircleAlert className="ts-icon" />
                <span>人工验收要求所有验收标准都经过人工确认；当前仍有 {pendingCount} 条待验证。</span>
              </div>
            ) : mode === 'user_spot' && pendingCount === detail.criteria.length ? (
              <div className="ft-note">
                <CircleAlert className="ts-icon" />
                <span>用户抽查至少需要人工确认一条验收标准。</span>
              </div>
            ) : manualCriteriaPassedWithAi ? (
              <div className="ft-note">
                <CircleAlert className="ts-icon" />
                <span>需人工复核的标准不能用 AI 自验标记通过。请切换为人工验收或用户抽查。</span>
              </div>
            ) : openIssues.length > 0 ? (
              <div className="ft-note">
                <CircleAlert className="ts-icon" />
                <span>
                  还有 {openIssues.length} 个问题未解决，本次验收不能通过。请先在问题页完成修复与问题级验收。
                </span>
              </div>
            ) : !willPass ? (
              <div className="ft-note">
                <CircleAlert className="ts-icon" />
                <span>
                  本次有 {rejectedCount} 条标准未通过、{pendingCount} 条待验证。提交后未通过标准会生成问题，任务不会完成。
                </span>
              </div>
            ) : (
              <div className="ft-section-note">
                <Info className="ts-icon" />
                <span>所有验收标准已通过，且没有未解决问题；本次提交将使任务完成。</span>
              </div>
            )}
          </div>

          <footer className="ft-modal-foot">
            <span className="ft-foot-meta">提交写入验收记录与审计日志</span>
            <div className="ft-foot-actions">
              <DialogPrimitive.Close asChild>
                <button className="ts-btn ts-btn--secondary ts-btn--sm" type="button">
                  取消
                </button>
              </DialogPrimitive.Close>
              <button
                className="ts-btn ts-btn--primary ts-btn--sm"
                type="button"
                data-testid="acceptance-submit"
                onClick={() => void submit()}
                disabled={saving}
              >
                <CheckCircle2 className="ts-icon" />
                {saving ? '提交中…' : '提交验收'}
              </button>
            </div>
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
