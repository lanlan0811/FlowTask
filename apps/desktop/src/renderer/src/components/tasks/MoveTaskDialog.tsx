import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { toast } from 'sonner'
import type { TaskTreeNode } from '@flowtask/contracts'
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
import { Label } from '@/components/ui/label'
import { TaskSelect } from '@/components/common/TaskSelect'
import { errorMessage } from '@/lib/format'

export function MoveTaskDialog({
  open,
  onOpenChange,
  task,
  tree
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: { id: string; title: string; parentId: string | null } | null
  tree: TaskTreeNode[]
}) {
  const queryClient = useQueryClient()
  const [parentId, setParentId] = useState<string | null>(null)
  const [position, setPosition] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !task) return
    setParentId(task.parentId)
    setPosition('')
  }, [open, task])

  const move = async () => {
    if (!task) return
    const parsedPosition = position.trim() === '' ? undefined : Number(position)
    if (parsedPosition !== undefined && (!Number.isInteger(parsedPosition) || parsedPosition < 0)) {
      toast.error('位置必须是非负整数')
      return
    }
    setSaving(true)
    try {
      await window.flowtask.tasks.move({
        taskId: task.id,
        parentId,
        ...(parsedPosition !== undefined ? { position: parsedPosition } : {})
      })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      toast.success('任务已移动')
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
          <DialogTitle>移动任务</DialogTitle>
          <DialogDescription>
            移动「{task?.title ?? ''}」。不能移动到自身或自身子树下；位置从 0 开始，留空表示放到末尾。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>目标父任务</Label>
            <TaskSelect
              tasks={tree}
              value={parentId}
              onChange={setParentId}
              includeRoot
              rootLabel="根任务（不挂父任务）"
              excludeSubtreeId={task?.id}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="move-position">同级位置</Label>
            <Input
              id="move-position"
              type="number"
              min={0}
              placeholder="留空放到末尾"
              value={position}
              onChange={(event) => setPosition(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void move()} disabled={saving}>
            {saving ? '移动中…' : '确认移动'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
