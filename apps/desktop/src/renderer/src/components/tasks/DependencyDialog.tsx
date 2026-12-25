import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { Search } from 'lucide-react'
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
import { Checkbox } from '@/components/ui/checkbox'
import { flattenTree } from '@/lib/tree'
import { errorMessage } from '@/lib/format'

export function DependencyDialog({
  open,
  onOpenChange,
  taskId,
  tree,
  currentDependencies
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  tree: TaskTreeNode[]
  currentDependencies: string[]
}) {
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setSelected(new Set(currentDependencies))
    setSearch('')
  }, [open, currentDependencies])

  const options = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return flattenTree(tree)
      .filter((task) => task.id !== taskId)
      .filter((task) => !keyword || task.title.toLowerCase().includes(keyword))
  }, [tree, taskId, search])

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const save = async () => {
    setSaving(true)
    try {
      await window.flowtask.tasks.setDependencies({
        taskId,
        dependsOnTaskIds: [...selected]
      })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      toast.success('依赖已更新')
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
          <DialogTitle>设置依赖</DialogTitle>
          <DialogDescription>
            只有已完成（completed）的依赖才算满足；cancelled 视为未满足并会阻塞任务及其子树。系统会阻止自依赖与成环。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="搜索任务"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="max-h-[46vh] overflow-y-auto rounded-lg border border-border p-2">
            {options.length === 0 ? (
              <p className="px-2 py-4 text-sm text-muted-foreground">没有可选任务。</p>
            ) : (
              options.map((task) => (
                <label
                  key={task.id}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60"
                >
                  <Checkbox
                    checked={selected.has(task.id)}
                    onCheckedChange={() => toggle(task.id)}
                  />
                  <span className="truncate" style={{ paddingLeft: task.depth * 12 }}>
                    {task.title}
                  </span>
                </label>
              ))
            )}
          </div>
          <div className="text-xs text-muted-foreground">已选择 {selected.size} 个前置任务。</div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存依赖'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
