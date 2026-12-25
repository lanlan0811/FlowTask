import { useEffect, useMemo, useState } from 'react'
import { Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateQueryFamilies, QUERY_FAMILY_SETS } from '@/lib/domain-events'
import { Check, Filter, ListTree, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import type { Task, TaskPriority, TaskStatus, TaskTreeNode } from '@flowtask/contracts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { TaskTreePanel } from '@/components/tasks/TaskTreePanel'
import { SaveTemplateDialog } from '@/components/tasks/SaveTemplateDialog'
import { MoveTaskDialog } from '@/components/tasks/MoveTaskDialog'
import { OutlineDialog } from '@/components/tasks/OutlineDialog'
import { TemplateApplyDialog } from '@/components/templates/TemplateApplyDialog'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import { findPath, filterTaskTree, flattenTree } from '@/lib/tree'
import { errorMessage } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface TasksOutletContext {
  tree: TaskTreeNode[]
  openNewTask: () => void
  openOutline: () => void
  openTemplateApply: () => void
}

export function useTasksTree(): TaskTreeNode[] {
  return useOutletContext<TasksOutletContext>().tree
}

export function useTasksActions(): Pick<TasksOutletContext, 'openNewTask' | 'openOutline' | 'openTemplateApply'> {
  const context = useOutletContext<TasksOutletContext>()
  return {
    openNewTask: context.openNewTask,
    openOutline: context.openOutline,
    openTemplateApply: context.openTemplateApply
  }
}

function countDescendants(node: TaskTreeNode): number {
  return node.children.reduce((total, child) => total + 1 + countDescendants(child), 0)
}

const STATUS_CHIPS: Array<{ value: 'all' | TaskStatus; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'in_progress', label: '进行中' },
  { value: 'pending', label: '待办' },
  { value: 'completed', label: '已完成' }
]

const STATUS_FILTERS: Array<{ value: 'all' | TaskStatus; label: string }> = [
  ...STATUS_CHIPS,
  { value: 'cancelled', label: '已取消' }
]

const PRIORITY_FILTERS: Array<{ value: 'all' | TaskPriority; label: string }> = [
  { value: 'all', label: '全部优先级' },
  { value: 'urgent', label: '紧急' },
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' }
]

export function TasksLayout({ onNewTask }: { onNewTask: (parentId: string | null) => void }) {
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
  const totalTasks = flattenTree(tree).length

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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
      await invalidateQueryFamilies(queryClient, QUERY_FAMILY_SETS.taskWrite)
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
    <>
      <div className="ft-tasks">
        <aside className="ft-tree" aria-label="任务树">
          <div className="ft-tree-head">
            <div className="ft-tree-title">
              <strong>任务树</strong>
              <span className="ts-badge">{totalTasks} 个任务</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="ts-icon-btn" type="button" aria-label="筛选任务" title="筛选任务">
                    <Filter className="ts-icon" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>状态</DropdownMenuLabel>
                  {STATUS_FILTERS.map((filter) => (
                    <DropdownMenuItem key={filter.value} onSelect={() => setStatusFilter(filter.value)}>
                      <Check className={cn('size-4', statusFilter !== filter.value && 'opacity-0')} />
                      {filter.label}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>优先级</DropdownMenuLabel>
                  {PRIORITY_FILTERS.map((filter) => (
                    <DropdownMenuItem key={filter.value} onSelect={() => setPriorityFilter(filter.value)}>
                      <Check className={cn('size-4', priorityFilter !== filter.value && 'opacity-0')} />
                      {filter.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <label className="ft-search">
              <Search className="ts-icon" />
              <input
                className="ts-input ts-input--sm"
                type="search"
                placeholder="搜索标题或描述"
                aria-label="搜索任务"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="ft-filterrow">
              {STATUS_CHIPS.map((chip) => (
                <button
                  key={chip.value}
                  type="button"
                  className={cn('ft-chip', statusFilter === chip.value && 'ft-chip--active')}
                  onClick={() => setStatusFilter(chip.value)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
          <div className="ft-tree-scroll" data-testid="task-tree">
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
                  <Button size="sm" onClick={() => onNewTask(null)}>
                    <Plus />
                    新建根任务
                  </Button>
                }
              />
            ) : filteredTree.length === 0 ? (
              <EmptyState icon={Search} title="没有匹配的任务" description="调整搜索关键词或状态、优先级筛选。" />
            ) : (
              <>
                <div className="ft-tree-label">任务树 · 按 position 排序</div>
                <TaskTreePanel
                  nodes={filteredTree}
                  actions={{
                    selectedId: taskId,
                    collapsedIds,
                    onToggle: toggleCollapsed,
                    onCreateChild: (task) => onNewTask(task.id),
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
              </>
            )}
          </div>
          <div className="ft-treefoot">右键任务可移动、另存为模板或删除；同级顺序由 position 决定。</div>
        </aside>

        <section className={taskId ? 'ft-detail' : 'ft-taskmain'}>
          <Outlet
            context={
              {
                tree,
                openNewTask: () => onNewTask(null),
                openOutline: () => setOutlineOpen(true),
                openTemplateApply: () => setTemplateApplyOpen(true)
              } satisfies TasksOutletContext
            }
          />
        </section>
      </div>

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
    </>
  )
}
