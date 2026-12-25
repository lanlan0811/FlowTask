import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { toast } from 'sonner'
import type { AcceptanceCriterion } from '@flowtask/contracts'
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
import { Checkbox } from '@/components/ui/checkbox'
import { errorMessage } from '@/lib/format'

export function CriterionDialog({
  open,
  onOpenChange,
  taskId,
  criterion
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  criterion: AcceptanceCriterion | null
}) {
  const queryClient = useQueryClient()
  const [content, setContent] = useState('')
  const [manual, setManual] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setContent(criterion?.content ?? '')
    setManual(criterion?.requireManualReview ?? false)
  }, [open, criterion?.id])

  const save = async () => {
    if (!content.trim()) {
      toast.error('请输入验收标准内容')
      return
    }
    setSaving(true)
    try {
      if (criterion) {
        await window.flowtask.acceptance.updateCriterion({
          taskId,
          criterionId: criterion.id,
          content,
          requireManualReview: manual
        })
        toast.success(criterion.status === 'passed' ? '验收标准已更新，并重置为待验证' : '验收标准已更新')
      } else {
        await window.flowtask.acceptance.addCriterion({
          taskId,
          content,
          requireManualReview: manual
        })
        toast.success('验收标准已添加')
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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{criterion ? '编辑验收标准' : '新增验收标准'}</DialogTitle>
          <DialogDescription>
            修改已通过验收标准的内容或人工复核标记时，该标准会重置为待验证，且已完成的任务会重新打开验收。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="criterion-content">标准内容</Label>
            <Textarea
              id="criterion-content"
              rows={4}
              placeholder="例如：拖动节点后刷新页面，位置仍然保持"
              value={content}
              onChange={(event) => setContent(event.target.value)}
            />
          </div>
          <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
            <Checkbox checked={manual} onCheckedChange={(checked) => setManual(checked === true)} />
            <span>
              <span className="block font-medium">需要人工复核</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                外部 REST/MCP 不能把这条标准标记为通过，只能由界面中的用户确认。
              </span>
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
