import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { CircleAlert, ListTree } from 'lucide-react'
import { toast } from 'sonner'
import type { OutlineNode, OutlinePreview, TaskTreeNode } from '@flowtask/contracts'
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
import { TaskSelect } from '@/components/common/TaskSelect'
import { EmptyState } from '@/components/common/EmptyState'
import { errorMessage } from '@/lib/format'

function OutlineTree({ nodes, depth = 0 }: { nodes: OutlineNode[]; depth?: number }) {
  return (
    <div className="grid gap-1">
      {nodes.map((node, index) => (
        <div key={`${depth}-${index}-${node.title}`}>
          <div
            className="flex items-start gap-2 rounded-md px-2 py-1 text-sm"
            style={{ marginLeft: depth * 16 }}
          >
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/70" />
            <span className="min-w-0 break-words">{node.title}</span>
          </div>
          {node.children.length > 0 ? <OutlineTree nodes={node.children} depth={depth + 1} /> : null}
        </div>
      ))}
    </div>
  )
}

export function OutlineDialog({
  open,
  onOpenChange,
  tree,
  defaultParentId
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tree: TaskTreeNode[]
  defaultParentId?: string | null
}) {
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [parentId, setParentId] = useState<string | null>(null)
  const [preview, setPreview] = useState<OutlinePreview | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [applying, setApplying] = useState(false)

  useEffect(() => {
    if (!open) return
    setText('')
    setPreview(null)
    setParentId(defaultParentId ?? null)
  }, [open, defaultParentId])

  const runPreview = async () => {
    if (!text.trim()) {
      toast.error('请先粘贴 Markdown 列表或缩进大纲')
      return
    }
    setPreviewing(true)
    try {
      const result = await window.flowtask.tasks.outlinePreview({ text })
      setPreview(result)
      if (!result.ok) {
        toast.error(result.errors.length > 0 ? '大纲存在解析错误，未写入任何任务' : '没有解析到任何节点')
      }
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setPreviewing(false)
    }
  }

  const apply = async () => {
    if (!preview?.ok) return
    setApplying(true)
    try {
      const result = await window.flowtask.tasks.outlineApply({ text, parentTaskId: parentId })
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
      toast.success(`已批量新建 ${result.createdTaskIds.length} 个任务`)
      onOpenChange(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setApplying(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>批量拆解</DialogTitle>
          <DialogDescription>
            粘贴 Markdown 列表或缩进大纲。支持 -、*、+、数字列表和 [ ] 复选标记；空行忽略；解析失败时不会写入任何任务。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>挂到父任务下</Label>
            <TaskSelect tasks={tree} value={parentId} onChange={setParentId} includeRoot rootLabel="作为根任务" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="outline-text">大纲内容</Label>
            <Textarea
              id="outline-text"
              rows={10}
              className="font-mono text-xs leading-relaxed"
              placeholder={`- 根任务\n  - 子任务 A\n    - 验收：功能可用\n  - 子任务 B\n- 另一个根任务`}
              value={text}
              onChange={(event) => {
                setText(event.target.value)
                setPreview(null)
              }}
            />
          </div>
          {preview ? (
            <div className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <ListTree className="size-3.5" />
                  预览（{preview.total} 个任务）
                </span>
                {!preview.ok ? <span className="text-destructive">存在错误，不能写入</span> : null}
              </div>
              {preview.errors.length > 0 ? (
                <div className="grid gap-1 rounded-md border border-destructive/30 bg-destructive/5 p-2">
                  {preview.errors.map((error) => (
                    <div key={`${error.line}-${error.message}`} className="flex items-start gap-1.5 text-xs text-destructive">
                      <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                      第 {error.line} 行：{error.message}
                    </div>
                  ))}
                </div>
              ) : null}
              {preview.nodes.length > 0 ? (
                <div className="max-h-56 overflow-y-auto rounded-md border border-border bg-card p-2">
                  <OutlineTree nodes={preview.nodes} />
                </div>
              ) : (
                <EmptyState title="没有可预览的节点" description="请检查输入的大纲内容。" className="min-h-20" />
              )}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="outline" onClick={() => void runPreview()} disabled={previewing}>
            {previewing ? '解析中…' : '预览'}
          </Button>
          <Button onClick={() => void apply()} disabled={!preview?.ok || applying}>
            {applying ? '写入中…' : '确认写入'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
