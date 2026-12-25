import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { AcceptanceMode, IssueDetail, IssueSeverity } from '@flowtask/contracts'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ACCEPTANCE_MODE_LABEL, ISSUE_SEVERITY_LABEL } from '@/lib/labels'
import { errorMessage } from '@/lib/format'

const SEVERITIES: IssueSeverity[] = ['fatal', 'serious', 'normal', 'suggestion']
const MODES: AcceptanceMode[] = ['ai_self', 'user_spot', 'user_manual']

export function IssueFormDialog({
  open,
  onOpenChange,
  taskId,
  issue
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  issue?: IssueDetail | null
}) {
  const queryClient = useQueryClient()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [severity, setSeverity] = useState<IssueSeverity>('normal')
  const [mode, setMode] = useState<AcceptanceMode>('ai_self')
  const [criteria, setCriteria] = useState<string[]>([''])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(issue?.title ?? '')
    setDescription(issue?.description ?? '')
    setSeverity(issue?.severity ?? 'normal')
    setMode(issue?.acceptanceMode ?? 'ai_self')
    setCriteria(issue?.criteria.map((criterion) => criterion.content) ?? [''])
  }, [open, issue?.id])

  const modeOptions = severity === 'fatal' || severity === 'serious' ? MODES.filter((item) => item !== 'ai_self') : MODES

  const changeSeverity = (next: IssueSeverity) => {
    setSeverity(next)
    if ((next === 'fatal' || next === 'serious') && mode === 'ai_self') setMode('user_manual')
  }

  const save = async () => {
    if (!title.trim()) {
      toast.error('请输入问题标题')
      return
    }
    setSaving(true)
    try {
      if (issue) {
        await window.flowtask.issues.update({
          issueId: issue.id,
          title,
          description,
          severity,
          acceptanceMode: mode
        })
        toast.success('问题已更新')
      } else {
        await window.flowtask.issues.create({
          taskId,
          title,
          description,
          severity,
          acceptanceMode: mode,
          criteria: criteria.map((item) => item.trim()).filter(Boolean)
        })
        toast.success('问题已创建')
      }
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
          <DialogTitle>{issue ? '编辑问题' : '新建问题'}</DialogTitle>
          <DialogDescription>
            问题是验收失败后的修复单元。fatal / serious 问题禁止 AI 自验，默认采用人工验收。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="issue-title">标题</Label>
            <Input id="issue-title" value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="issue-description">描述</Label>
            <Textarea
              id="issue-description"
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>严重程度</Label>
              <Select value={severity} onValueChange={(value) => changeSeverity(value as IssueSeverity)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SEVERITIES.map((item) => (
                    <SelectItem key={item} value={item}>
                      {ISSUE_SEVERITY_LABEL[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <Label>问题验收标准</Label>
              {!issue ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCriteria((current) => [...current, ''])}
                >
                  <Plus />
                  添加标准
                </Button>
              ) : null}
            </div>
            {issue ? (
              issue.criteria.length === 0 ? (
                <p className="text-xs text-muted-foreground">该问题没有验收标准。</p>
              ) : (
                <ul className="grid gap-1.5 rounded-lg border border-border p-3 text-sm">
                  {issue.criteria.map((criterion) => (
                    <li key={criterion.id} className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary/70" />
                      {criterion.content}
                    </li>
                  ))}
                </ul>
              )
            ) : criteria.length === 0 ? (
              <p className="text-xs text-muted-foreground">没有标准的修复问题在验收时只按备注和处理结果判断。</p>
            ) : (
              <div className="grid gap-2">
                {criteria.map((content, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <Input
                      placeholder={`问题验收标准 ${index + 1}`}
                      value={content}
                      onChange={(event) =>
                        setCriteria((current) =>
                          current.map((item, itemIndex) => (itemIndex === index ? event.target.value : item))
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setCriteria((current) => current.filter((_item, itemIndex) => itemIndex !== index))}
                      aria-label="删除问题验收标准"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : issue ? '保存修改' : '创建问题'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
