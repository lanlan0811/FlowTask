import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import {
  ArrowRight,
  CheckCircle2,
  FileStack,
  FileText,
  List,
  ListTree,
  Lock,
  MoreHorizontal,
  Pencil,
  Play,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import { toast } from 'sonner'
import type { TaskTemplate, TemplateTaskDefinition } from '@flowtask/contracts'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { ErrorState, LoadingState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { TemplateApplyDialog } from '@/components/templates/TemplateApplyDialog'
import { errorMessage, formatShortTime } from '@/lib/format'

const GUIDE_STEPS = [
  { title: '打开任务树', description: '找到想复用的任务及其子树。' },
  { title: '右键另存为模板', description: '填写模板名称与说明。' },
  { title: '在任意父任务下应用', description: '一次生成整棵待办子树。' }
] as const

const INCLUDED_ITEMS = [
  '子树结构与同级顺序',
  '优先级与 blockDeep',
  '验收标准与人工复核要求',
  '任务标题与描述'
] as const

const INCLUDED_CHIPS = ['子树结构', '优先级', 'blockDeep', '验收标准'] as const

/** 根据模板节点的真实内容挑选预览图标，不使用演示数据。 */
function previewIcon(node: TemplateTaskDefinition): LucideIcon {
  if (node.children.length > 0) return ListTree
  if (node.acceptanceCriteria.length > 0) return CheckCircle2
  if (node.blockDeep) return Lock
  return FileText
}

export function TemplatesPage() {
  const queryClient = useQueryClient()
  const [applyOpen, setApplyOpen] = useState(false)
  const [editTemplate, setEditTemplate] = useState<TaskTemplate | null>(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteTemplate, setDeleteTemplate] = useState<TaskTemplate | null>(null)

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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.templateWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.templateWrite)
      toast.success('模板已删除')
      setDeleteTemplate(null)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const items = templates.data?.items ?? []
  const totalNodes = items.reduce((total, template) => total + template.nodeCount, 0)
  const statsLabel = templates.isLoading
    ? '模板加载中…'
    : templates.isError
      ? '模板数量不可用'
      : `${items.length} 个模板 · ${totalNodes} 个可复用节点`

  return (
    <div className="ft-content h-full">
      <div className="ft-page-head">
        <div>
          <h2>任务模板</h2>
          <p>
            把可复用的任务子树保存为模板，应用时在任意父任务下一次性生成整棵待办子树。模板从任务树另存而来，不在模板页单独新建。
          </p>
        </div>
        <div className="ft-btnrow">
          <span className="ts-badge">{statsLabel}</span>
          <Link to="/tasks" className="ts-btn ts-btn--secondary ts-btn--sm">
            <List className="ts-icon" />
            在任务树中另存
            <ArrowRight className="ts-icon" />
          </Link>
        </div>
      </div>

      <div className="ft-tpl-layout">
        {templates.isLoading ? (
          <div className="ft-card">
            <LoadingState label="加载模板…" />
          </div>
        ) : templates.isError ? (
          <ErrorState message={errorMessage(templates.error)} onRetry={() => void templates.refetch()} />
        ) : items.length === 0 ? (
          <div className="ft-card ts-empty">
            <span className="ts-empty__icon">
              <FileStack className="ts-icon" />
            </span>
            <div className="ts-empty__title">还没有模板</div>
            <div className="ts-empty__desc">
              到任务树中右键任意任务节点，选择“另存为模板”，即可保存它的子树结构、优先级、blockDeep 与验收标准。
            </div>
          </div>
        ) : (
          <div className="ft-tpl-grid">
            {items.map((template) => (
              <article key={template.id} className="ft-card ft-tpl">
                <div className="ft-tpl-top">
                  <div className="ft-tpl-title">
                    <h3>{template.name}</h3>
                    <span className="ts-badge">{template.nodeCount} 个节点</span>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="ts-icon-btn" aria-label="模板操作">
                        <MoreHorizontal className="ts-icon" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditTemplate(template)}>
                        <Pencil />
                        重命名
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => setDeleteTemplate(template)}
                      >
                        <Trash2 />
                        删除模板
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <p className="ft-tpl-desc">
                  {template.description || template.definition.description || '暂无说明'}
                </p>

                <div className="ft-minitree" aria-label="模板结构预览">
                  <div className="ft-minirow">
                    <span className="ft-minidot" />
                    <strong>{template.definition.title}</strong>
                  </div>
                  {template.definition.children.slice(0, 3).map((child, index) => {
                    const Icon = previewIcon(child)
                    return (
                      <div key={`${child.title}-${index}`} className="ft-minirow ft-minirow--child">
                        <Icon className="ts-icon" />
                        <span>{child.title}</span>
                      </div>
                    )
                  })}
                </div>

                <div className="ft-tpl-meta">
                  <span>根节点：{template.definition.title}</span>
                  <span>更新于 {formatShortTime(template.updatedAt)}</span>
                </div>

                <div className="ft-tpl-foot">
                  <span className="ft-tiny ft-muted">来源：任务树另存</span>
                  <div className="ft-btnrow">
                    <button
                      type="button"
                      className="ts-btn ts-btn--ghost ts-btn--sm"
                      onClick={() => setEditTemplate(template)}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      className="ts-btn ts-btn--primary ts-btn--sm"
                      onClick={() => setApplyOpen(true)}
                    >
                      <Play className="ts-icon" />
                      应用模板
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        <aside className="ft-side-stack">
          <div className="ft-card ft-sidecard">
            <h3>模板从哪来</h3>
            <p>在任务树里选中一个有子树的节点，另存为模板即可，不需要在设置里维护一份额外定义。</p>
            <div className="ft-steps">
              {GUIDE_STEPS.map((step, index) => (
                <GuideStep
                  key={step.title}
                  number={String(index + 1)}
                  title={step.title}
                  description={step.description}
                />
              ))}
            </div>
          </div>
          <div className="ft-card ft-sidecard">
            <h3>模板包含什么</h3>
            <div className="ft-include">
              {INCLUDED_ITEMS.map((item) => (
                <div key={item} className="ft-include-row">
                  <CheckCircle2 className="ts-icon" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
            <div className="ft-chips">
              {INCLUDED_CHIPS.map((chip) => (
                <span key={chip} className="ts-badge">
                  {chip}
                </span>
              ))}
            </div>
          </div>
        </aside>
      </div>

      <TemplateApplyDialog
        open={applyOpen}
        onOpenChange={setApplyOpen}
        tree={tree.data ?? []}
        defaultParentId={null}
      />
      <Dialog
        open={Boolean(editTemplate)}
        onOpenChange={(open) => {
          if (!open) setEditTemplate(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑模板</DialogTitle>
            <DialogDescription>修改模板名称与说明，不会改变已保存的任务定义。</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-template-name">名称</Label>
              <Input
                id="edit-template-name"
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
              />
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
            <Button variant="outline" onClick={() => setEditTemplate(null)}>
              取消
            </Button>
            <Button onClick={() => void saveEdit()} disabled={saving}>
              {saving ? '保存中…' : '保存修改'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleteTemplate)}
        onOpenChange={(open) => {
          if (!open) setDeleteTemplate(null)
        }}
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
    <div className="ft-step">
      <span className="ft-stepnum">{number}</span>
      <div>
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
    </div>
  )
}
