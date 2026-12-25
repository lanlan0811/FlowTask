import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { toast } from 'sonner'
import type { Task } from '@flowtask/contracts'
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
import { errorMessage } from '@/lib/format'

export function SaveTemplateDialog({
  open,
  onOpenChange,
  task
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: Pick<Task, 'id' | 'title'> | null
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !task) return
    setName(`${task.title} 模板`)
    setDescription('')
  }, [open, task?.id])

  const save = async () => {
    if (!task) return
    if (!name.trim()) {
      toast.error('请输入模板名称')
      return
    }
    setSaving(true)
    try {
      await window.flowtask.templates.createFromTask({
        taskId: task.id,
        name,
        description
      })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.templateWrite)
      toast.success('模板已保存')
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
          <DialogTitle>另存为模板</DialogTitle>
          <DialogDescription>
            保存任务「{task?.title ?? ''}」及其子树的标题、描述、优先级、blockDeep 与验收标准；不会保存状态和 ID。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="template-name">模板名称</Label>
            <Input id="template-name" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="template-description">说明</Label>
            <Textarea
              id="template-description"
              rows={3}
              placeholder="可选：说明适用场景"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存模板'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
