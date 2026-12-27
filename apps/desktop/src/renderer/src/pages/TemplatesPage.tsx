import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import {
  ArrowRight,
  Bug,
  CheckCircle2,
  ChevronRight,
  Compass,
  FileStack,
  FileText,
  FolderOpen,
  Layers,
  List,
  ListTree,
  Lock,
  MoreHorizontal,
  Pencil,
  Play,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow,
  X,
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
import { cn } from '@/lib/utils'

type TemplateSource = 'all' | 'builtIn' | 'user'

const SOURCE_FILTERS: ReadonlyArray<{
  value: TemplateSource
  label: string
  description: string
}> = [
  { value: 'all', label: '全部模板', description: '同时查看内置与我的模板' },
  { value: 'builtIn', label: '内置模板', description: '随版本提供的只读模板' },
  { value: 'user', label: '我的模板', description: '从任务树另存的模板' }
]

const GUIDE_STEPS = [
  {
    title: '选一个起点',
    description: '从内置清单开始，或把任务树里的子树另存为“我的模板”。'
  },
  {
    title: '直接应用并选父任务',
    description: '卡片上的“应用模板”会预选当前模板，只需决定挂载位置。'
  },
  {
    title: '生成待办子树',
    description: '阶段、顺序、优先级、blockDeep 与验收标准一起展开。'
  }
] as const

const INCLUDED_ITEMS = [
  '阶段子树与同级顺序',
  '优先级与 blockDeep',
  '验收标准与人工复核要求',
  '任务标题与描述'
] as const

const INCLUDED_CHIPS = ['阶段结构', '优先级', 'blockDeep', '验收标准'] as const

const PRIORITY_META: Record<
  TemplateTaskDefinition['priority'],
  { label: string; tone: string }
> = {
  low: { label: '低优先级', tone: 'low' },
  medium: { label: '中优先级', tone: 'medium' },
  high: { label: '高优先级', tone: 'high' },
  urgent: { label: '紧急', tone: 'urgent' }
}

const BUILT_IN_ICONS: Record<string, LucideIcon> = {
  '7c1d2e3f-4a5b-4c6d-8e7f-100000000001': Compass,
  '7c1d2e3f-4a5b-4c6d-8e7f-100000000002': Workflow,
  '7c1d2e3f-4a5b-4c6d-8e7f-100000000003': Bug,
  '7c1d2e3f-4a5b-4c6d-8e7f-100000000004': ShieldCheck,
  '7c1d2e3f-4a5b-4c6d-8e7f-100000000005': Rocket
}

function templateIcon(template: TaskTemplate): LucideIcon {
  return (template.builtIn && BUILT_IN_ICONS[template.id]) || FileStack
}

function collectDefinitionText(node: TemplateTaskDefinition): string[] {
  return [
    node.title,
    node.description,
    ...node.acceptanceCriteria.map((criterion) => criterion.content),
    ...node.children.flatMap(collectDefinitionText)
  ]
}

function collectDefinitionStats(node: TemplateTaskDefinition): {
  criteria: number
  manual: number
} {
  const own = node.acceptanceCriteria
  const children = node.children.map(collectDefinitionStats)
  return {
    criteria: own.length + children.reduce((total, child) => total + child.criteria, 0),
    manual:
      own.filter((criterion) => criterion.requireManualReview).length +
      children.reduce((total, child) => total + child.manual, 0)
  }
}

function matchesQuery(template: TaskTemplate, query: string): boolean {
  if (!query) return true
  return [template.name, template.description, ...collectDefinitionText(template.definition)]
    .join('\n')
    .toLocaleLowerCase()
    .includes(query)
}

function countLabel(source: TemplateSource, count: number): string {
  const label = SOURCE_FILTERS.find((item) => item.value === source)?.label ?? '模板'
  return `${label} ${count}`
}

export function TemplatesPage() {
  const queryClient = useQueryClient()
  const [applyOpen, setApplyOpen] = useState(false)
  const [applyTemplateId, setApplyTemplateId] = useState<string | null>(null)
  const [editTemplate, setEditTemplate] = useState<TaskTemplate | null>(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteTemplate, setDeleteTemplate] = useState<TaskTemplate | null>(null)
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<TemplateSource>('all')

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

  const items = useMemo(() => templates.data?.items ?? [], [templates.data?.items])
  const builtInItems = useMemo(() => items.filter((template) => template.builtIn), [items])
  const userItems = useMemo(() => items.filter((template) => !template.builtIn), [items])
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visibleBuiltIns = useMemo(
    () =>
      source === 'user'
        ? []
        : builtInItems.filter((template) => matchesQuery(template, normalizedQuery)),
    [builtInItems, normalizedQuery, source]
  )
  const visibleUsers = useMemo(
    () =>
      source === 'builtIn'
        ? []
        : userItems.filter((template) => matchesQuery(template, normalizedQuery)),
    [normalizedQuery, source, userItems]
  )
  const visibleCount = visibleBuiltIns.length + visibleUsers.length
  const totalNodes = items.reduce((total, template) => total + template.nodeCount, 0)
  const hasSearchOrFilter = normalizedQuery.length > 0 || source !== 'all'
  const showUserEmpty =
    !templates.isLoading &&
    !templates.isError &&
    source !== 'builtIn' &&
    userItems.length === 0 &&
    normalizedQuery.length === 0
  const showNoMatches =
    !templates.isLoading &&
    !templates.isError &&
    items.length > 0 &&
    hasSearchOrFilter &&
    visibleCount === 0 &&
    !showUserEmpty

  const openApply = (templateId: string | null) => {
    setApplyTemplateId(templateId)
    setApplyOpen(true)
  }

  const resetFilters = () => {
    setQuery('')
    setSource('all')
  }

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

  return (
    <div className="ft-content h-full ft-tpl-page">
      <div className="ft-page-head ft-tpl-hero">
        <div>
          <span className="ft-tpl-eyebrow">
            <Layers className="ts-icon" />
            模板库
          </span>
          <h2>任务模板</h2>
          <p>
            从 5 个只读内置模板起步，或把任务树中可复用的子树保存为“我的模板”。应用时在任意父任务下一次性展开整棵待办子树。
          </p>
          <div className="ft-tpl-summary" aria-live="polite">
            <span className="ft-tpl-summary__item">
              <Sparkles className="ts-icon" />
              <strong>{templates.isLoading ? '—' : builtInItems.length}</strong> 个内置模板
            </span>
            <span className="ft-tpl-summary__item">
              <FolderOpen className="ts-icon" />
              <strong>{templates.isLoading ? '—' : userItems.length}</strong> 个我的模板
            </span>
            <span className="ft-tpl-summary__item">
              <ListTree className="ts-icon" />
              <strong>{templates.isLoading || templates.isError ? '—' : totalNodes}</strong> 个可复用节点
            </span>
          </div>
        </div>
        <div className="ft-btnrow">
          <Link to="/tasks" className="ts-btn ts-btn--secondary ts-btn--sm">
            <List className="ts-icon" />
            在任务树中另存
            <ArrowRight className="ts-icon" />
          </Link>
          <button
            type="button"
            className="ts-btn ts-btn--primary ts-btn--sm"
            onClick={() => openApply(null)}
          >
            <Play className="ts-icon" />
            应用模板
          </button>
        </div>
      </div>

      <div className="ft-tpl-layout">
        <div className="ft-tpl-main">
          <div className="ft-card ft-tpl-toolbar">
            <div className="ft-tpl-search">
              <Search className="ft-tpl-search__icon" aria-hidden="true" />
              <label className="sr-only" htmlFor="template-search">
                搜索模板
              </label>
              <input
                id="template-search"
                type="search"
                className="ts-input ft-tpl-search__input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索名称、说明或阶段"
                autoComplete="off"
              />
              {query ? (
                <button
                  type="button"
                  className="ft-tpl-search__clear"
                  aria-label="清空模板搜索"
                  onClick={() => setQuery('')}
                >
                  <X className="ts-icon" />
                </button>
              ) : null}
            </div>
            <div className="ft-tpl-filters" role="group" aria-label="模板来源筛选">
              {SOURCE_FILTERS.map((filter) => {
                const count =
                  filter.value === 'builtIn'
                    ? builtInItems.length
                    : filter.value === 'user'
                      ? userItems.length
                      : items.length
                const active = source === filter.value
                return (
                  <button
                    key={filter.value}
                    type="button"
                    className={cn('ft-tpl-filter', active && 'ft-tpl-filter--active')}
                    aria-pressed={active}
                    aria-label={countLabel(filter.value, count)}
                    title={filter.description}
                    onClick={() => setSource(filter.value)}
                  >
                    <span>{filter.label}</span>
                    <span className="ft-tpl-filter__count">{count}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <p className="ft-tpl-result" aria-live="polite">
            {templates.isLoading
              ? '正在读取模板…'
              : templates.isError
                ? '模板读取失败'
                : hasSearchOrFilter
                  ? `筛选后显示 ${visibleCount} 个模板`
                  : `共 ${items.length} 个模板，按内置与我的模板分组显示`}
          </p>

          {templates.isLoading ? (
            <div className="ft-card">
              <LoadingState label="加载模板…" />
            </div>
          ) : templates.isError ? (
            <ErrorState
              message={errorMessage(templates.error)}
              onRetry={() => void templates.refetch()}
            />
          ) : showNoMatches ? (
            <div className="ft-card ft-tpl-empty ft-tpl-empty--search">
              <span className="ft-tpl-empty__icon">
                <Search className="ts-icon" />
              </span>
              <div>
                <h3>没有匹配的模板</h3>
                <p>换个关键词，或清除当前来源筛选后再试。内置模板和我的模板都会参与搜索。</p>
              </div>
              <Button variant="outline" size="sm" onClick={resetFilters}>
                清除搜索与筛选
              </Button>
            </div>
          ) : visibleCount === 0 && userItems.length === 0 ? (
            <div className="ft-card ft-tpl-empty">
              <span className="ft-tpl-empty__icon">
                <FileStack className="ts-icon" />
              </span>
              <div>
                <h3>还没有模板</h3>
                <p>到任务树中右键任意任务节点，选择“另存为模板”，即可保存它的子树与验收标准。</p>
              </div>
              <Link to="/tasks" className="ts-btn ts-btn--primary ts-btn--sm">
                去任务树另存
                <ArrowRight className="ts-icon" />
              </Link>
            </div>
          ) : (
            <>
              {visibleBuiltIns.length > 0 ? (
                <section className="ft-tpl-section" aria-labelledby="builtin-templates-heading">
                  <div className="ft-tpl-section__head">
                    <div>
                      <h3 id="builtin-templates-heading">
                        <Sparkles className="ts-icon" />
                        内置模板
                      </h3>
                      <p>随版本提供的只读清单，不写入数据库、不能改名或删除，可反复应用到任意父任务。</p>
                    </div>
                    <span className="ts-badge ts-badge--info">
                      <Lock className="ts-icon" />
                      只读 · {visibleBuiltIns.length} 个
                    </span>
                  </div>
                  <div className="ft-tpl-grid">
                    {visibleBuiltIns.map((template) => (
                      <TemplateCard
                        key={template.id}
                        template={template}
                        onApply={() => openApply(template.id)}
                        onEdit={setEditTemplate}
                        onDelete={setDeleteTemplate}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {visibleUsers.length > 0 ? (
                <section className="ft-tpl-section" aria-labelledby="user-templates-heading">
                  <div className="ft-tpl-section__head">
                    <div>
                      <h3 id="user-templates-heading">
                        <FolderOpen className="ts-icon" />
                        我的模板
                      </h3>
                      <p>从任务树另存而来，只保存在本机，可重命名、删除并反复应用。</p>
                    </div>
                    <span className="ts-badge">{visibleUsers.length} 个</span>
                  </div>
                  <div className="ft-tpl-grid">
                    {visibleUsers.map((template) => (
                      <TemplateCard
                        key={template.id}
                        template={template}
                        onApply={() => openApply(template.id)}
                        onEdit={setEditTemplate}
                        onDelete={setDeleteTemplate}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {showUserEmpty ? (
                <div className="ft-card ft-tpl-empty ft-tpl-empty--inline">
                  <span className="ft-tpl-empty__icon">
                    <FolderOpen className="ts-icon" />
                  </span>
                  <div>
                    <h3 id="user-templates-heading">还没有我的模板</h3>
                    <p>
                      内置模板已经可以直接使用。需要复用你自己的任务结构时，到任务树右键任意任务，选择“另存为模板”。
                    </p>
                  </div>
                  <Link to="/tasks" className="ts-btn ts-btn--secondary ts-btn--sm">
                    去任务树另存
                    <ArrowRight className="ts-icon" />
                  </Link>
                </div>
              ) : null}
            </>
          )}
        </div>

        <aside className="ft-side-stack ft-tpl-aside">
          <div className="ft-card ft-sidecard ft-tpl-guide">
            <span className="ft-tpl-aside__eyebrow">使用路径</span>
            <h3>怎么选、怎么用</h3>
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
            <span className="ft-tpl-aside__eyebrow">模板内容</span>
            <h3>模板会带上什么</h3>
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
            <div className="ft-tpl-note">
              <ShieldCheck className="ts-icon" />
              <p>
                内置模板只读且不占数据库；我的模板可编辑、可删除。应用后生成的是独立任务，后续修改不会回写模板。
              </p>
            </div>
          </div>
        </aside>
      </div>

      <TemplateApplyDialog
        open={applyOpen}
        onOpenChange={(open) => {
          setApplyOpen(open)
          if (!open) setApplyTemplateId(null)
        }}
        tree={tree.data ?? []}
        defaultParentId={null}
        defaultTemplateId={applyTemplateId}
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
            <DialogDescription>修改我的模板名称与说明，不会改变已保存的任务定义。</DialogDescription>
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

function TemplateCard({
  template,
  onApply,
  onEdit,
  onDelete
}: {
  template: TaskTemplate
  onApply: () => void
  onEdit: (template: TaskTemplate) => void
  onDelete: (template: TaskTemplate) => void
}) {
  const Icon = templateIcon(template)
  const stages = template.definition.children
  const visibleStages = stages.slice(0, 4)
  const hiddenStageCount = stages.length - visibleStages.length
  const stats = collectDefinitionStats(template.definition)
  const priority = PRIORITY_META[template.definition.priority]
  const isBuiltIn = template.builtIn === true

  return (
    <article
      className={cn('ft-card ft-tpl', isBuiltIn && 'ft-tpl--builtin')}
      data-testid={`template-card-${template.id}`}
      data-built-in={isBuiltIn ? 'true' : 'false'}
    >
      <div className="ft-tpl-top">
        <span className="ft-tpl-icon" aria-hidden="true">
          <Icon className="ts-icon" />
        </span>
        <div className="ft-tpl-heading">
          <div className="ft-tpl-title">
            <h4>{template.name}</h4>
            {isBuiltIn ? (
              <span className="ts-badge ts-badge--info ft-tpl-badge">
                <Sparkles className="ts-icon" />
                内置
              </span>
            ) : (
              <span className="ts-badge ft-tpl-badge">我的模板</span>
            )}
          </div>
          <p className="ft-tpl-desc">
            <span title={template.description || template.definition.description || '暂无说明'}>
              {template.description || template.definition.description || '暂无说明'}
            </span>
          </p>
        </div>
        {!isBuiltIn ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="ts-icon-btn ft-tpl-menu"
                aria-label={`模板操作：${template.name}`}
              >
                <MoreHorizontal className="ts-icon" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onEdit(template)}>
                <Pencil />
                重命名
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => onDelete(template)}
              >
                <Trash2 />
                删除模板
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      <div className="ft-tpl-facts" role="group" aria-label="模板属性">
        <span>
          <ListTree className="ts-icon" />
          {stages.length} 个阶段
        </span>
        <span>
          <FileStack className="ts-icon" />
          {template.nodeCount} 个节点
        </span>
        <span className={`ft-tpl-priority ft-tpl-priority--${priority.tone}`}>
          <i aria-hidden="true" />
          {priority.label}
        </span>
        {template.definition.blockDeep ? (
          <span>
            <Lock className="ts-icon" />
            深度阻断
          </span>
        ) : null}
      </div>

      <div className="ft-minitree ft-stage-preview">
        <div className="ft-stage-preview__head">
          <span>
            <ListTree className="ts-icon" />
            阶段预览
          </span>
          <span title={template.definition.title}>根节点 · {template.definition.title}</span>
        </div>
        {visibleStages.length > 0 ? (
          <ol className="ft-stage-track" aria-label={`${template.name}的阶段预览`}>
            {visibleStages.map((stage, index) => (
              <li key={`${stage.title}-${index}`} className="ft-stage-step">
                <span className="ft-stage-step__index">{String(index + 1).padStart(2, '0')}</span>
                <span className="ft-stage-step__title">{stage.title}</span>
                {index < visibleStages.length - 1 ? (
                  <ChevronRight className="ft-stage-step__arrow" aria-hidden="true" />
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="ft-stage-preview__none">没有子阶段，应用时只生成根任务。</p>
        )}
        {hiddenStageCount > 0 ? (
          <p className="ft-stage-preview__more">另有 {hiddenStageCount} 个阶段会在应用时一并生成。</p>
        ) : null}
        <div className="ft-stage-preview__acceptance">
          <CheckCircle2 className="ts-icon" />
          <span>
            {stats.criteria} 项验收标准
            {stats.manual > 0 ? ` · ${stats.manual} 项人工复核` : ' · 无需人工复核'}
          </span>
        </div>
      </div>

      <div className="ft-tpl-foot">
        {isBuiltIn ? (
          <span className="ft-tpl-origin">
            <Lock className="ts-icon" />
            内置只读 · 不写入数据库
          </span>
        ) : (
          <span className="ft-tpl-origin">
            <FileText className="ts-icon" />
            从任务树另存 · 更新于 {formatShortTime(template.updatedAt)}
          </span>
        )}
        <div className="ft-btnrow">
          {!isBuiltIn ? (
            <button
              type="button"
              className="ts-btn ts-btn--ghost ts-btn--sm"
              onClick={() => onEdit(template)}
            >
              <Pencil className="ts-icon" />
              重命名
            </button>
          ) : null}
          <button
            type="button"
            className="ts-btn ts-btn--primary ts-btn--sm"
            onClick={onApply}
            aria-label={`应用模板：${template.name}`}
          >
            <Play className="ts-icon" />
            应用模板
          </button>
        </div>
      </div>
    </article>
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
