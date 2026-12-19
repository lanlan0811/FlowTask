import { useEffect, useMemo, useState } from 'react'
import { Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronRight,
  FileStack,
  ListTree,
  Play,
  Plus,
  Search,
  TriangleAlert
} from 'lucide-react'
import { toast } from 'sonner'
import type { Task, TaskPriority, TaskStatus, TaskTreeNode } from '@flowtask/contracts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TaskTreePanel } from '@/components/tasks/TaskTreePanel'
import { TaskFormDialog } from '@/components/tasks/TaskFormDialog'
import { SaveTemplateDialog } from '@/components/tasks/SaveTemplateDialog'
import { MoveTaskDialog } from '@/components/tasks/MoveTaskDialog'
import { OutlineDialog } from '@/components/tasks/OutlineDialog'
import { TemplateApplyDialog } from '@/components/templates/TemplateApplyDialog'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { findPath, filterTaskTree, flattenTree } from '@/lib/tree'
import { errorMessage } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface TasksOutletContext {
  tree: TaskTreeNode[]
}

export function useTasksTree(): TaskTreeNode[] {
  return useOutletContext<TasksOutletContext>().tree
}

function countDescendants(node: TaskTreeNode): number {
  return node.children.reduce((total, child) => total + 1 + countDescendants(child), 0)
}

function NextTaskBanner() {
  const navigate = useNavigate()
  const next = useQuery({
    queryKey: ['tasks', 'next'],
    queryFn: () => window.flowtask.tasks.next()
  })
  if (next.isLoading) {
    return (
      <Card className="flex items-center gap-3 border-primary/20 bg-accent px-4 py-3 shadow-none">
        <Play className="size-4 text-primary" />
        <span className="text-sm text-muted-foreground">正在计算下一个任务…</span>
      </Card>
    )
  }
  if (next.isError) {
    return (
      <Card className="flex items-center gap-3 border-destructive/30 bg-destructive/5 px-4 py-3 shadow-none">
        <TriangleAlert className="size-4 text-destructive" />
        <span className="text-sm text-destructive">下一个任务计算失败：{errorMessage(next.error)}</span>
      </Card>
    )
  }
  const result = next.data
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 border-primary/25 bg-accent px-4 py-3 shadow-none">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-card text-primary shadow-sm">
          <Play className="size-4" />
        </div>
        {result ? (
          <div className="min-w-0">
            <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-primary">下一个可执行</div>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
              {result.path.map((item, index) => (
                <span key={item.id} className="inline-flex min-w-0 items-center gap-1">
                  {index > 0 ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" /> : null}
                  <span className={cn('truncate', index === result.path.length - 1 ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                    {item.title}
                  </span>
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-primary">下一个可执行</div>
            <div className="mt-0.5 text-sm text-muted-foreground">
              当前没有可调度任务（任务已完成、依赖未满足或状态不可执行）。
            </div>
          </div>
        )}
      </div>
      {result ? (
        <Button size="sm" variant="outline" onClick={() => navigate(`/tasks/${result.task.id}`)}>
          打开任务
          <ChevronRight />
        </Button>
      ) : null}
    </Card>
  )
}

export function TasksLayout() {
  const { taskId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all')
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all')
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('flowtask.collapsedTasks')
      return new Set(raw ? (JSON.parse(raw) as string[]) : [])
    } catch {
      return new Set()
    }
  })
  const [createDialog, setCreateDialog] = useState<{ parentId: string | null } | null>(null)
  const [saveTemplateTask, setSaveTemplateTask] = useState<TaskTreeNode | null>(null)
  const [moveTask, setMoveTask] = useState<TaskTreeNode | null>(null)
  const [deleteTask, setDeleteTask] = useState<TaskTreeNode | null>(null)
  const [cascadeConfirmed, setCascadeConfirmed] = useState(false)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [templateApplyOpen, setTemplateApplyOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const treeQuery = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 })
  })
  const tree = treeQuery.data ?? []

  useEffect(() => {
    try {
      localStorage.setItem('flowtask.collapsedTasks', JSON.stringify([...collapsedIds]))
    } catch {
      // 本地偏好写入失败时忽略
    }
  }, [collapsedIds])

  const filteredTree = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword && statusFilter === 'all' && priorityFilter === 'all') return tree
    return filterTaskTree(tree, (task: Task) => {
      const matchesKeyword =
        !keyword ||
        task.title.toLowerCase().includes(keyword) ||
        task.description.toLowerCase().includes(keyword)
      const matchesStatus = statusFilter === 'all' || task.status === statusFilter
      const matchesPriority = priorityFilter === 'all' || task.priority === priorityFilter
      return matchesKeyword && matchesStatus && matchesPriority
    })
  }, [tree, search, statusFilter, priorityFilter])

  const toggleCollapsed = (id: string) => {
    setCollapsedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const moveBy = async (task: TaskTreeNode, direction: -1 | 1) => {
    const path = findPath(tree, task.id)
    if (path.length === 0) return
    const parent = path.length > 1 ? path[path.length - 2] : null
    const siblings = parent ? parent.children : tree
    const index = siblings.findIndex((item) => item.id === task.id)
    const targetPosition = index + direction
    if (index < 0 || targetPosition < 0 || targetPosition >= siblings.length) return
    try {
      await window.flowtask.tasks.move({
        taskId: task.id,
        parentId: parent?.id ?? null,
        position: targetPosition
      })
      await queryClient.invalidateQueries()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const confirmDelete = async () => {
    if (!deleteTask) return
    setDeleting(true)
    try {
      const cascade = deleteTask.children.length > 0
      await window.flowtask.tasks.delete({ taskId: deleteTask.id, cascade })
      await queryClient.invalidateQueries()
      toast.success(cascade ? '任务及子树已删除' : '任务已删除')
      if (taskId && (taskId === deleteTask.id || findPath(tree, taskId).some((item) => item.id === deleteTask.id))) {
        navigate('/tasks')
      }
      setDeleteTask(null)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden p-6">
      <PageHeader
        eyebrow="TASKS"
        title="任务"
        description="用任务树组织工作；同级 position 决定执行顺序，依赖与 blockDeep 约束调度。外部 AI 的写入会实时同步到这里。"
        actions={
          <>
            <Button variant="outline" data-testid="open-template-apply" onClick={() => setTemplateApplyOpen(true)}>
              <FileStack />
              套用模板
            </Button>
            <Button variant="outline" data-testid="open-outline-dialog" onClick={() => setOutlineOpen(true)}>
              <ListTree />
              批量拆解
            </Button>
            <Button data-testid="new-root-task" onClick={() => setCreateDialog({ parentId: null })}>
              <Plus />
              新建根任务
            </Button>
          </>
        }
      />
      <NextTaskBanner />
      <div className="flex min-h-0 flex-1 gap-4">
        <aside className="flex w-[312px] shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
          <div className="grid gap-3 border-b border-border p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-foreground">任务树</span>
                <Badge variant="secondary">{flattenTree(tree).length} 个任务</Badge>
              </div>
              <span className="text-[11px] text-muted-foreground">按 position 排序</span>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="搜索标题或描述"
                className="pl-9"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as 'all' | TaskStatus)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部状态</SelectItem>
                  <SelectItem value="pending">待办</SelectItem>
                  <SelectItem value="in_progress">进行中</SelectItem>
                  <SelectItem value="completed">已完成</SelectItem>
                  <SelectItem value="cancelled">已取消</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={priorityFilter}
                onValueChange={(value) => setPriorityFilter(value as 'all' | TaskPriority)}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部优先级</SelectItem>
                  <SelectItem value="low">低</SelectItem>
                  <SelectItem value="medium">中</SelectItem>
                  <SelectItem value="high">高</SelectItem>
                  <SelectItem value="urgent">紧急</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{filteredTree.length > 0 ? '右键节点可移动、另存模板或删除' : '任务树'}</span>
              <Badge variant="outline">{statusFilter === 'all' && priorityFilter === 'all' && !search ? `${tree.length} 个根任务` : '已筛选'}</Badge>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2" data-testid="task-tree">
            {treeQuery.isLoading ? (
              <LoadingState label="加载任务树…" />
            ) : treeQuery.isError ? (
              <ErrorState message={errorMessage(treeQuery.error)} onRetry={() => void treeQuery.refetch()} />
            ) : tree.length === 0 ? (
              <EmptyState
                icon={ListTree}
                title="还没有任务"
                description="新建一个根任务，或从头脑风暴、模板、批量拆解开始。"
                action={
                  <Button size="sm" onClick={() => setCreateDialog({ parentId: null })}>
                    <Plus />
                    新建根任务
                  </Button>
                }
              />
            ) : filteredTree.length === 0 ? (
              <EmptyState icon={Search} title="没有匹配的任务" description="调整搜索关键词或状态、优先级筛选。" />
            ) : (
              <TaskTreePanel
                nodes={filteredTree}
                actions={{
                  selectedId: taskId,
                  collapsedIds,
                  onToggle: toggleCollapsed,
                  onCreateChild: (task) => setCreateDialog({ parentId: task.id }),
                  onMoveUp: (task) => void moveBy(task, -1),
                  onMoveDown: (task) => void moveBy(task, 1),
                  onMove: (task) => setMoveTask(task),
                  onDelete: (task) => {
                    setCascadeConfirmed(false)
                    setDeleteTask(task)
                  },
                  onSaveTemplate: (task) => setSaveTemplateTask(task)
                }}
              />
            )}
          </div>
        </aside>
        <section className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-card">
          <Outlet context={{ tree } satisfies TasksOutletContext} />
        </section>
      </div>

      <TaskFormDialog
        open={Boolean(createDialog)}
        onOpenChange={(open) => {
          if (!open) setCreateDialog(null)
        }}
        mode="create"
        parentId={createDialog?.parentId ?? null}
        onCreated={(task) => {
          setCreateDialog(null)
          navigate(`/tasks/${task.id}`)
        }}
      />
      <SaveTemplateDialog
        open={Boolean(saveTemplateTask)}
        onOpenChange={(open) => {
          if (!open) setSaveTemplateTask(null)
        }}
        task={saveTemplateTask}
      />
      <MoveTaskDialog
        open={Boolean(moveTask)}
        onOpenChange={(open) => {
          if (!open) setMoveTask(null)
        }}
        task={moveTask ? { id: moveTask.id, title: moveTask.title, parentId: moveTask.parentId } : null}
        tree={tree}
      />
      <OutlineDialog
        open={outlineOpen}
        onOpenChange={setOutlineOpen}
        tree={tree}
        defaultParentId={taskId ?? null}
      />
      <TemplateApplyDialog
        open={templateApplyOpen}
        onOpenChange={setTemplateApplyOpen}
        tree={tree}
        defaultParentId={taskId ?? null}
      />
      <ConfirmDialog
        open={Boolean(deleteTask)}
        onOpenChange={(open) => {
          if (!open) setDeleteTask(null)
        }}
        title={deleteTask?.children.length ? '级联删除任务子树' : '删除任务'}
        description={
          deleteTask?.children.length
            ? `任务「${deleteTask.title}」还有 ${countDescendants(deleteTask)} 个子任务。级联删除会移除整棵子树及其验收、问题与证据，相关依赖也会一并清理。`
            : `确认删除任务「${deleteTask?.title ?? ''}」？该操作会写入审计日志，可在日志页回滚。`
        }
        confirmLabel={deleteTask?.children.length ? '级联删除' : '删除'}
        destructive
        disabled={deleting || (Boolean(deleteTask?.children.length) && !cascadeConfirmed)}
        onConfirm={() => void confirmDelete()}
      >
        {deleteTask?.children.length ? (
          <label className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs">
            <Checkbox
              checked={cascadeConfirmed}
              onCheckedChange={(checked) => setCascadeConfirmed(checked === true)}
            />
            <span>我确认级联删除该任务及其全部子任务</span>
          </label>
        ) : null}
      </ConfirmDialog>
    </div>
  )
}
