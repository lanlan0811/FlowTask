import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TaskSelect } from '@/components/common/TaskSelect'
import { errorMessage } from '@/lib/format'

export function TemplateApplyDialog({
  open,
  onOpenChange,
  tree,
  defaultParentId,
  defaultTemplateId
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tree: TaskTreeNode[]
  defaultParentId?: string | null
  defaultTemplateId?: string | null
}) {
  const queryClient = useQueryClient()
  const [templateId, setTemplateId] = useState('')
  const [parentId, setParentId] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const templates = useQuery({
    queryKey: ['templates', 'list'],
    queryFn: () => window.flowtask.templates.list({ limit: 100 }),
    enabled: open
  })

  useEffect(() => {
    if (!open) return
    setTemplateId(defaultTemplateId ?? '')
    setParentId(defaultParentId ?? null)
  }, [open, defaultParentId, defaultTemplateId])

  const apply = async () => {
    if (!templateId) {
      toast.error('请选择模板')
      return
    }
    setApplying(true)
    try {
      const result = await window.flowtask.templates.apply({ templateId, parentTaskId: parentId })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      toast.success(`模板已应用，新建 ${result.createdTaskIds.length} 个任务`)
      onOpenChange(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setApplying(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>套用模板</DialogTitle>
          <DialogDescription>在所选父任务下生成整棵子树，所有新任务均为待办状态。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>模板</Label>
            <Select value={templateId} onValueChange={setTemplateId}>
              <SelectTrigger data-testid="template-select">
                <SelectValue placeholder={templates.isLoading ? '加载模板…' : '选择模板'} />
              </SelectTrigger>
              <SelectContent>
                {(templates.data?.items ?? []).map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.name} · {template.nodeCount} 个节点
                    {template.builtIn ? ' · 内置' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!templates.isLoading && (templates.data?.items.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">还没有模板，可在任务树右键菜单中另存。</p>
            ) : null}
          </div>
          <div className="grid gap-2">
            <Label>挂到父任务下</Label>
            <TaskSelect tasks={tree} value={parentId} onChange={setParentId} includeRoot rootLabel="作为根任务" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button data-testid="template-apply-submit" onClick={() => void apply()} disabled={applying || !templateId}>
            {applying ? '应用中…' : '应用模板'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
