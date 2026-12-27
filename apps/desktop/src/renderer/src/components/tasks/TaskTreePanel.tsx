import { useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FolderInput,
  Lock,
  Plus,
  Save,
  Trash2
} from 'lucide-react'
import type { TaskTreeNode } from '@flowtask/contracts'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { cn } from '@/lib/utils'

const STATUS_DOT: Record<string, string> = {
  pending: '',
  in_progress: 'ft-dot--blue',
  completed: 'ft-dot--green',
  cancelled: ''
}

function countDescendants(node: TaskTreeNode): number {
  return node.children.reduce((total, child) => total + 1 + countDescendants(child), 0)
}

function isOverdue(node: TaskTreeNode, now: number): boolean {
  return Boolean(
    node.dueAt &&
      new Date(node.dueAt).getTime() < now &&
      node.status !== 'completed' &&
      node.status !== 'cancelled'
  )
}

export interface TaskTreeActions {
  selectedId?: string
  collapsedIds: Set<string>
  onToggle: (id: string) => void
  onCreateChild: (task: TaskTreeNode) => void
  onMoveUp: (task: TaskTreeNode) => void
  onMoveDown: (task: TaskTreeNode) => void
  onMove: (task: TaskTreeNode) => void
  onDelete: (task: TaskTreeNode) => void
  onSaveTemplate: (task: TaskTreeNode) => void
}

export function TaskTreePanel({ nodes, actions }: { nodes: TaskTreeNode[]; actions: TaskTreeActions }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      {nodes.map((node) => (
        <TaskTreeRow key={node.id} node={node} depth={0} actions={actions} />
      ))}
    </div>
  )
}

function TaskTreeRow({
  node,
  depth,
  actions
}: {
  node: TaskTreeNode
  depth: number
  actions: TaskTreeActions
}) {
  const navigate = useNavigate()
  const isSelected = actions.selectedId === node.id
  const isCollapsed = actions.collapsedIds.has(node.id)
  const hasChildren = node.children.length > 0
  const now = Date.now()
  const children = countDescendants(node)
  const overdue = isOverdue(node, now)

  return (
    <div className="min-w-0">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            data-testid={`task-node-${node.id}`}
            className={cn(
              'ft-treerow group relative min-w-0',
              depth === 0 && 'ft-treerow--root',
              isSelected && 'ft-treerow--active'
            )}
            style={{ paddingLeft: 8 + depth * 16 }}
          >
            {hasChildren ? (
              <button
                type="button"
                className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
                onClick={(event) => {
                  event.stopPropagation()
                  actions.onToggle(node.id)
                }}
                aria-label={isCollapsed ? '展开子任务' : '折叠子任务'}
              >
                {isCollapsed ? (
                  <ChevronRight className="ts-icon ft-chev" />
                ) : (
                  <ChevronDown className="ts-icon ft-chev" />
                )}
              </button>
            ) : null}
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              onClick={() => navigate(`/tasks/${node.id}`)}
              aria-current={isSelected ? 'page' : undefined}
            >
              <span className={cn('ft-dot', STATUS_DOT[node.status])} />
              <span className="ft-treetitle" title={node.title}>
                {node.title}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {overdue ? (
                  <span className="ts-badge ts-badge--warning">逾期</span>
                ) : node.priority === 'urgent' ? (
                  <span className="ts-badge ts-badge--danger">紧急</span>
                ) : null}
              </span>
              {node.status === 'in_progress' && node.progressPercent !== null ? (
                <span
                  className="ft-treecount"
                  data-testid={`task-progress-${node.id}`}
                  title={node.progressNote ?? undefined}
                >
                  {node.progressPercent}%
                </span>
              ) : hasChildren ? (
                <span className="ft-treecount">{children}</span>
              ) : null}
              {node.blockDeep ? <Lock className="ts-icon ft-chev" aria-label="blockDeep" /> : null}
            </button>
            <button
              type="button"
              className="ft-treerow-action absolute right-1 top-1/2 z-10 hidden size-5 -translate-y-1/2 items-center justify-center rounded bg-card text-muted-foreground shadow-sm hover:bg-background hover:text-foreground group-hover:flex group-focus-within:flex"
              onClick={(event) => {
                event.stopPropagation()
                actions.onCreateChild(node)
              }}
              aria-label="新建子任务"
            >
              <Plus className="size-3.5" />
            </button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuLabel>{node.title}</ContextMenuLabel>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => actions.onCreateChild(node)}>
            <Plus />
            新建子任务
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.onMoveUp(node)}>
            <ArrowUp />
            上移
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.onMoveDown(node)}>
            <ArrowDown />
            下移
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.onMove(node)}>
            <FolderInput />
            移动到…
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => actions.onSaveTemplate(node)}>
            <Save />
            另存为模板
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            className="text-destructive focus:bg-destructive/10 focus:text-destructive"
            onSelect={() => actions.onDelete(node)}
          >
            <Trash2 />
            删除任务
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {hasChildren && !isCollapsed ? (
        <div>
          {node.children.map((child) => (
            <TaskTreeRow key={child.id} node={child} depth={depth + 1} actions={actions} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
