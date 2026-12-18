import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileStack, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { TaskTemplate } from '@flowtask/contracts'
import { PageHeader } from '@/components/common/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { TemplateApplyDialog } from '@/components/templates/TemplateApplyDialog'
import { errorMessage, formatDateTime } from '@/lib/format'

export function TemplatesPage() {
  const queryClient = useQueryClient()
  const [applyOpen, setApplyOpen] = useState(false)
  const [editTemplate, setEditTemplate] = useState<TaskTemplate | null>(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteTemplate, setDeleteTemplate] = useState<TaskTemplate | null>(null)
  const [applyParentId, setApplyParentId] = useState<string | null>(null)

  const templates = useQuery({
    queryKey: ['templates', 'list'],
    queryFn: () => window.flowtask.templates.list({ limit: 100 })
  })
  const tree = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 }),
    enabled: applyOpen
  })

  useEffect(() => {
    if (!editTemplate) return
    setEditName(editTemplate.name)
    setEditDescription(editTemplate.description)
  }, [editTemplate])

  const saveEdit = async () => {
    if (!editTemplate) return
    if (!editName.trim()) {
      toast.error('请输入模板名称')
      return
    }
    setSaving(true)
    try {
      await window.flowtask.templates.update({
        templateId: editTemplate.id,
        name: editName,
        description: editDescription
      })
      await queryClient.invalidateQueries()
      toast.success('模板已更新')
      setEditTemplate(null)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const deleteNow = async () => {
    if (!deleteTemplate) return
    try {
      await window.flowtask.templates.delete({ templateId: deleteTemplate.id })
      await queryClient.invalidateQueries()
      toast.success('模板已删除')
      setDeleteTemplate(null)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-5">
      <PageHeader
        eyebrow="TEMPLATES"
        title="模板"
        description="把可复用的任务子树保存为模板，下次在任意父任务下一次性生成整棵待办子树。"
        actions={
          <Button variant="outline" disabled title="模板从任务树另存而来">
            <Plus />
            从任务树另存
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {templates.isLoading ? (
          <LoadingState label="加载模板…" />
        ) : templates.isError ? (
          <ErrorState message={errorMessage(templates.error)} onRetry={() => void templates.refetch()} />
        ) : (templates.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            icon={FileStack}
            title="还没有模板"
            description="到任务树中右键任意任务节点，选择“另存为模板”，即可保存它的子树结构、优先级、blockDeep 与验收标准。"
          />
        ) : (
          <div className="grid gap-3 xl:grid-cols-2">
            {templates.data?.items.map((template) => (
              <Card key={template.id}>
                <CardHeader className="flex-row items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="flex flex-wrap items-center gap-2">
                      <span className="truncate">{template.name}</span>
                      <Badge variant="secondary">{template.nodeCount} 个节点</Badge>
                    </CardTitle>
                    <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
                      {template.description || template.definition.description || '暂无说明'}
                    </p>
                  </div>
                  <Badge variant="outline">来源：任务树另存</Badge>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-muted-foreground">
                    <div>根节点：{template.definition.title}</div>
                    <div className="mt-0.5">更新于 {formatDateTime(template.updatedAt)}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setEditTemplate(template)}>
                      <Pencil />
                      重命名
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleteTemplate(template)}
                    >
                      <Trash2 />
                      删除
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        setApplyParentId(null)
                        setApplyOpen(true)
                      }}
                    >
                      <Play />
                      应用模板
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      <TemplateApplyDialog
        open={applyOpen}
        onOpenChange={setApplyOpen}
        tree={tree.data ?? []}
        defaultParentId={applyParentId}
      />
      <Dialog open={Boolean(editTemplate)} onOpenChange={(open) => { if (!open) setEditTemplate(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑模板</DialogTitle>
            <DialogDescription>修改模板名称与说明，不会改变已保存的任务定义。</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-template-name">名称</Label>
              <Input id="edit-template-name" value={editName} onChange={(event) => setEditName(event.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-template-description">说明</Label>
              <Textarea
                id="edit-template-description"
                rows={3}
                value={editDescription}
                onChange={(event) => setEditDescription(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTemplate(null)}>取消</Button>
            <Button onClick={() => void saveEdit()} disabled={saving}>
              {saving ? '保存中…' : '保存修改'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleteTemplate)}
        onOpenChange={(open) => { if (!open) setDeleteTemplate(null) }}
        title="删除模板"
        description={`确认删除模板「${deleteTemplate?.name ?? ''}」？已经由模板生成的任务不会受到影响。`}
        confirmLabel="删除"
        destructive
        onConfirm={() => void deleteNow()}
      />
    </div>
  )
}
