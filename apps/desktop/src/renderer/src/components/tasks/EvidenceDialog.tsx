import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { toast } from 'sonner'
import type { AcceptanceCriterion, IssueDetail } from '@flowtask/contracts'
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
import { errorMessage } from '@/lib/format'

const NONE = '__none__'

export function EvidenceDialog({
  open,
  onOpenChange,
  taskId,
  issues,
  criteria
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  issues: IssueDetail[]
  criteria: AcceptanceCriterion[]
}) {
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<'note' | 'link'>('note')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [issueId, setIssueId] = useState<string>(NONE)
  const [criterionId, setCriterionId] = useState<string>(NONE)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setKind('note')
    setTitle('')
    setContent('')
    setIssueId(NONE)
    setCriterionId(NONE)
  }, [open])

  const save = async () => {
    if (!title.trim() || !content.trim()) {
      toast.error('请填写证据标题和内容')
      return
    }
    setSaving(true)
    try {
      await window.flowtask.evidence.add({
        taskId,
        kind,
        title,
        content,
        ...(issueId !== NONE ? { issueId } : {}),
        ...(criterionId !== NONE ? { criterionId } : {})
      })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      toast.success('证据已添加')
      onOpenChange(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>添加证据</DialogTitle>
          <DialogDescription>
            笔记与链接可由界面、REST 或 MCP 写入；附件只能通过界面选择文件并复制到数据目录的 artifacts/。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>类型</Label>
              <Select value={kind} onValueChange={(value) => setKind(value as 'note' | 'link')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="note">笔记</SelectItem>
                  <SelectItem value="link">链接</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="evidence-title">标题</Label>
              <Input id="evidence-title" value={title} onChange={(event) => setTitle(event.target.value)} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="evidence-content">{kind === 'link' ? '链接（http/https）' : '内容（支持 Markdown）'}</Label>
            <Textarea
              id="evidence-content"
              rows={kind === 'link' ? 2 : 5}
              placeholder={kind === 'link' ? 'https://example.com/report' : '记录复现步骤、命令输出或判断依据'}
              value={content}
              onChange={(event) => setContent(event.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>关联问题</Label>
              <Select value={issueId} onValueChange={setIssueId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>不关联问题</SelectItem>
                  {issues.map((issue) => (
                    <SelectItem key={issue.id} value={issue.id}>
                      {issue.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>关联验收标准</Label>
              <Select value={criterionId} onValueChange={setCriterionId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>不关联标准</SelectItem>
                  {criteria.map((criterion) => (
                    <SelectItem key={criterion.id} value={criterion.id}>
                      {criterion.content}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '添加证据'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
