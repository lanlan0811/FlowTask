import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { toast } from 'sonner'
import type {
  AcceptanceMode,
  IssueDetail,
  IssueCriterionResultInput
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
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { CriterionStatusBadge, IssueSeverityBadge } from '@/components/common/Badges'
import { ACCEPTANCE_MODE_LABEL } from '@/lib/labels'
import { errorMessage } from '@/lib/format'

const MODES: AcceptanceMode[] = ['user_manual', 'user_spot', 'ai_self']
const RESULTS: Array<'passed' | 'failed' | 'pending'> = ['passed', 'failed', 'pending']

export function IssueVerifyDialog({
  open,
  onOpenChange,
  issue
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  issue: IssueDetail | null
}) {
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<AcceptanceMode>('ai_self')
  const [passed, setPassed] = useState(true)
  const [notes, setNotes] = useState('')
  const [results, setResults] = useState<Record<string, 'passed' | 'failed' | 'pending'>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !issue) return
    setMode(issue.acceptanceMode)
    setPassed(true)
    setNotes('')
    setResults(Object.fromEntries(issue.criteria.map((criterion) => [criterion.id, 'passed'])))
  }, [open, issue?.id])

  if (!issue) return null

  const modeOptions = issue.severity === 'fatal' || issue.severity === 'serious'
    ? MODES.filter((item) => item !== 'ai_self')
    : MODES

  const handlePassedChange = (checked: boolean) => {
    setPassed(checked)
    if (checked) {
      setResults(Object.fromEntries(issue.criteria.map((criterion) => [criterion.id, 'passed'])))
    }
  }

  const handleResultChange = (criterionId: string, result: 'passed' | 'failed' | 'pending') => {
    const next = { ...results, [criterionId]: result }
    setResults(next)
    if (result !== 'passed') setPassed(false)
    else if (issue.criteria.length > 0 && issue.criteria.every((criterion) => next[criterion.id] === 'passed')) {
      setPassed(true)
    }
  }

  const submit = async () => {
    setSaving(true)
    try {
      const criteriaResults: IssueCriterionResultInput[] = issue.criteria.map((criterion) => ({
        criterionId: criterion.id,
        result: results[criterion.id] ?? 'pending'
      }))
      await window.flowtask.issues.verify({
        issueId: issue.id,
        passed,
        mode,
        notes: notes.trim() || undefined,
        results: criteriaResults
      })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      toast.success(passed ? '问题验收已通过' : '问题验收未通过')
      onOpenChange(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>问题级验收</DialogTitle>
          <DialogDescription>
            通过后问题变为已解决；失败则回到处理中。问题全部解决后，仍需回到任务级验收重新提交。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <IssueSeverityBadge severity={issue.severity} />
              <span className="font-medium">{issue.title}</span>
            </div>
            {issue.description ? (
              <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                {issue.description}
              </p>
            ) : null}
          </div>
          <div className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">本次验收通过</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {passed ? '问题将标记为已解决' : '问题将回到处理中'}
                </div>
              </div>
              <Switch checked={passed} onCheckedChange={handlePassedChange} data-testid="issue-acceptance-passed" />
            </div>
            <div className="grid gap-2">
              <Label>验收方式</Label>
              <Select value={mode} onValueChange={(value) => setMode(value as AcceptanceMode)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {modeOptions.map((item) => (
                    <SelectItem key={item} value={item}>
                      {ACCEPTANCE_MODE_LABEL[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {issue.criteria.length > 0 ? (
            <div className="grid max-h-[38vh] gap-2 overflow-y-auto pr-1">
              {issue.criteria.map((criterion) => (
                <div key={criterion.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border p-3">
                  <div className="min-w-0 flex-1">
                    <CriterionStatusBadge status={criterion.status} />
                    <p className="mt-1.5 text-sm leading-relaxed">{criterion.content}</p>
                  </div>
                  <Select
                    value={results[criterion.id] ?? 'pending'}
                    onValueChange={(value) =>
                      handleResultChange(criterion.id, value as 'passed' | 'failed' | 'pending')
                    }
                  >
                    <SelectTrigger className="w-[120px]" data-testid={`issue-result-${criterion.id}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {RESULTS.map((item) => (
                        <SelectItem key={item} value={item}>
                          {item === 'passed' ? '通过' : item === 'failed' ? '未通过' : '待验证'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
              该问题没有验收标准，验收结果由处理结果与备注判断。
            </p>
          )}
          <div className="grid gap-2">
            <Label htmlFor="issue-verify-notes">验收备注</Label>
            <Textarea
              id="issue-verify-notes"
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button data-testid="issue-acceptance-submit" onClick={() => void submit()} disabled={saving}>
            {saving ? '提交中…' : '提交问题验收'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
