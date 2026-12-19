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
  pending: 'bg-slate-400',
  in_progress: 'bg-sky-500',
  completed: 'bg-emerald-500',
  cancelled: 'bg-zinc-500'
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
    <div className="flex flex-col gap-0.5">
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
  const progress = node.status === 'in_progress' ? node.progressPercent : null

  return (
    <div>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            data-testid={`task-node-${node.id}`}
            className={cn(
              'group flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-sm transition-colors',
              isSelected
                ? 'bg-accent text-accent-foreground shadow-sm'
                : 'text-foreground hover:bg-muted/70'
            )}
            style={{ paddingLeft: 6 + depth * 16 }}
          >
            <button
              type="button"
              className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
              onClick={(event) => {
                event.stopPropagation()
                if (hasChildren) actions.onToggle(node.id)
              }}
              aria-label={isCollapsed ? '展开子任务' : '折叠子任务'}
            >
              {hasChildren ? (
                isCollapsed ? (
                  <ChevronRight className="size-3.5" />
                ) : (
                  <ChevronDown className="size-3.5" />
                )
              ) : (
                <span className="size-1.5 rounded-full bg-border" />
              )}
            </button>
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              onClick={() => navigate(`/tasks/${node.id}`)}
            >
              <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[node.status])} />
              <span className="truncate font-medium">{node.title}</span>
              {progress !== null ? (
                <span
                  className="ml-auto shrink-0 text-xs font-normal tabular-nums text-muted-foreground"
                  data-testid={`task-progress-${node.id}`}
                  title={node.progressNote ?? undefined}
                >
                  {progress}%
                </span>
              ) : null}
              {node.blockDeep ? <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="blockDeep" /> : null}
            </button>
            <span className="flex size-5 shrink-0 items-center justify-center">
              <button
                type="button"
                className="hidden size-5 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground group-hover:flex"
                onClick={(event) => {
                  event.stopPropagation()
                  actions.onCreateChild(node)
                }}
                aria-label="新建子任务"
              >
                <Plus className="size-3.5" />
              </button>
            </span>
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
