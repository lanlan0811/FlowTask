import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import type {
  AcceptanceMode,
  CriterionResultInput,
  TaskDetail
} from '@flowtask/contracts'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { CriterionStatusBadge } from '@/components/common/Badges'
import { errorMessage } from '@/lib/format'
import { ACCEPTANCE_MODE_LABEL } from '@/lib/labels'

const MODES: AcceptanceMode[] = ['user_manual', 'user_spot', 'ai_self']
const RESULTS: Array<'passed' | 'rejected' | 'pending'> = ['passed', 'rejected', 'pending']

export function AcceptanceDialog({
  open,
  onOpenChange,
  detail
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  detail: TaskDetail
}) {
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<AcceptanceMode>('user_manual')
  const [passed, setPassed] = useState(true)
  const [notes, setNotes] = useState('')
  const [results, setResults] = useState<Record<string, 'passed' | 'rejected' | 'pending'>>({})
  const [evidence, setEvidence] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setMode('user_manual')
    setPassed(true)
    setNotes('')
    setResults(Object.fromEntries(detail.criteria.map((criterion) => [criterion.id, 'passed'])))
    setEvidence({})
  }, [open, detail.task.id])

  const openIssues = detail.issues.filter((issue) => issue.status !== 'resolved')

  const handlePassedChange = (checked: boolean) => {
    setPassed(checked)
    if (checked) {
      const next: Record<string, 'passed'> = {}
      for (const criterion of detail.criteria) next[criterion.id] = 'passed'
      setResults(next)
    }
  }

  const handleResultChange = (criterionId: string, result: 'passed' | 'rejected' | 'pending') => {
    const next = { ...results, [criterionId]: result }
    setResults(next)
    if (result !== 'passed') {
      setPassed(false)
    } else if (detail.criteria.length > 0 && detail.criteria.every((criterion) => next[criterion.id] === 'passed')) {
      setPassed(true)
    }
  }

  const submit = async () => {
    setSaving(true)
    try {
      const criteriaResults: CriterionResultInput[] = detail.criteria.map((criterion) => ({
        criterionId: criterion.id,
        result: results[criterion.id] ?? 'pending',
        ...(evidence[criterion.id]?.trim() ? { evidence: evidence[criterion.id]?.trim() } : {})
      }))
      const result = await window.flowtask.acceptance.submit({
        taskId: detail.task.id,
        passed,
        mode,
        notes: notes.trim() || undefined,
        criteriaResults
      })
      await queryClient.invalidateQueries()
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

  const manualCriteriaPassedWithAi = detail.criteria.some(
    (criterion) => criterion.requireManualReview && results[criterion.id] === 'passed' && mode === 'ai_self'
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>提交任务验收</DialogTitle>
          <DialogDescription>
            验收结果会写入不可变提交记录。任务通过必须所有验收标准通过且没有未解决问题；未通过时会根据失败标准自动生成问题。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">本次验收通过</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {passed ? '所有标准都将按通过处理' : '失败标准会生成问题清单'}
                </div>
              </div>
              <Switch checked={passed} onCheckedChange={handlePassedChange} data-testid="acceptance-passed" />
            </div>
            <div className="grid gap-2">
              <Label>验收方式</Label>
              <Select value={mode} onValueChange={(value) => setMode(value as AcceptanceMode)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODES.map((item) => (
                    <SelectItem key={item} value={item}>
                      {ACCEPTANCE_MODE_LABEL[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {manualCriteriaPassedWithAi ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              需人工复核的标准不能用 AI 自验标记通过。请切换为人工验收或用户抽查。
            </div>
          ) : null}
          {passed && openIssues.length > 0 ? (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              还有 {openIssues.length} 个未解决问题，本次验收不能通过。请先在问题页完成修复与问题级验收。
            </div>
          ) : null}

          {detail.criteria.length === 0 ? (
            <div className="flex items-start gap-2 rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
              这个任务没有验收标准，任务级验收只检查是否还有未解决问题。
            </div>
          ) : (
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label>验收标准结果</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setResults(
                      Object.fromEntries(detail.criteria.map((criterion) => [criterion.id, 'pending']))
                    )
                  }
                >
                  <RotateCcw />
                  全部设为待验证
                </Button>
              </div>
              <div className="grid max-h-[38vh] gap-2 overflow-y-auto pr-1">
                {detail.criteria.map((criterion) => (
                  <div key={criterion.id} className="rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <CriterionStatusBadge status={criterion.status} />
                          {criterion.requireManualReview ? (
                            <span className="text-[11px] font-medium text-amber-600 dark:text-amber-300">需人工复核</span>
                          ) : null}
                        </div>
                        <p className="mt-1.5 text-sm leading-relaxed">{criterion.content}</p>
                      </div>
                      <Select
                        value={results[criterion.id] ?? 'pending'}
                        onValueChange={(value) =>
                          handleResultChange(criterion.id, value as 'passed' | 'rejected' | 'pending')
                        }
                      >
                        <SelectTrigger className="w-[120px]" data-testid={`acceptance-result-${criterion.id}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {RESULTS.map((item) => (
                            <SelectItem key={item} value={item}>
                              {item === 'passed' ? '通过' : item === 'rejected' ? '未通过' : '待验证'}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Input
                      className="mt-2 h-8 text-xs"
                      placeholder="本次判定的证据或备注（可选）"
                      value={evidence[criterion.id] ?? ''}
                      onChange={(event) => setEvidence({ ...evidence, [criterion.id]: event.target.value })}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-2">
            <Label htmlFor="acceptance-notes">验收备注</Label>
            <Textarea
              id="acceptance-notes"
              rows={3}
              placeholder="可选：说明判定理由、复现步骤或后续修复建议"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button data-testid="acceptance-submit" onClick={() => void submit()} disabled={saving}>
            {saving ? '提交中…' : '提交验收'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
