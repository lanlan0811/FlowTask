import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2, FileStack, Pencil, Play, Trash2 } from 'lucide-react'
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
    <div className="flex h-full flex-col gap-4 overflow-hidden p-6">
      <PageHeader
        eyebrow="TEMPLATES"
        title="模板"
        description="把可复用的任务子树保存为模板，下次在任意父任务下一次性生成整棵待办子树。"
        actions={
          <Button asChild variant="outline">
            <Link to="/tasks">
              到任务树另存
              <ArrowRight />
            </Link>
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
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_304px]">
            <div className="grid content-start gap-4 xl:grid-cols-2">
              {templates.data?.items.map((template) => (
                <Card key={template.id} className="transition-colors hover:border-primary/40">
                  <CardHeader className="gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate">{template.name}</span>
                        <Badge variant="secondary">{template.nodeCount} 个节点</Badge>
                      </CardTitle>
                      <Badge variant="outline">来源：任务树另存</Badge>
                    </div>
                    <p className="line-clamp-2 text-sm text-muted-foreground">
                      {template.description || template.definition.description || '暂无说明'}
                    </p>
                  </CardHeader>
                  <CardContent className="grid gap-4">
                    <div className="grid gap-1 rounded-md border border-border bg-background p-3 text-xs text-muted-foreground">
                      <div className="text-sm font-medium text-foreground">{template.definition.title}</div>
                      <div>{template.nodeCount} 个节点 · 更新于 {formatDateTime(template.updatedAt)}</div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <Button variant="ghost" size="sm" onClick={() => setEditTemplate(template)}>
                        <Pencil />
                        重命名
                      </Button>
                      <div className="flex items-center gap-1">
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
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <aside className="grid content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
              <Card>
                <CardHeader className="gap-2">
                  <CardTitle>模板从哪来</CardTitle>
                  <p className="text-sm leading-normal text-muted-foreground">
                    在任务树里选中一个有子树的节点，另存为模板即可；不需要在模板页单独维护一份定义。
                  </p>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <GuideStep number="1" title="打开任务树" description="找到想复用的任务及其子树。" />
                  <GuideStep number="2" title="右键另存为模板" description="填写模板名称与说明。" />
                  <GuideStep number="3" title="在任意父任务下应用" description="一次生成整棵待办子树。" />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>模板包含什么</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2.5">
                  {['子树结构与同级顺序', '优先级与 blockDeep', '验收标准与人工复核要求', '任务描述与标签'].map((item) => (
                    <div key={item} className="flex items-start gap-2 text-sm text-secondary-foreground">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                      <span>{item}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </aside>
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

function GuideStep({
  number,
  title,
  description
}: {
  number: string
  title: string
  description: string
}) {
  return (
    <div className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-3">
      <span className="flex size-7 items-center justify-center rounded-full bg-muted text-xs font-medium text-secondary-foreground">
        {number}
      </span>
      <div>
        <div className="text-sm font-medium text-foreground">{title}</div>
        <p className="mt-0.5 text-xs leading-normal text-muted-foreground">{description}</p>
      </div>
    </div>
  )
}
