import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance
} from '@xyflow/react'
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  GitFork,
  Info,
  Lightbulb,
  ListChecks,
  LoaderCircle,
  Lock,
  MessageCircle,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Copy,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  TriangleAlert,
  User,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  Brainstorm,
  BrainstormGenerationPreview,
  BrainstormNode,
  BrainstormNodeType,
  BrainstormRoundLens,
  BrainstormStage,
  BrainstormVersion,
  BrainstormVersionDiff,
  FlowTaskApi,
  TaskTreeNode
} from '@flowtask/contracts'
import { CanvasBadge, type CanvasTone } from '@/components/common/CanvasBadges'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { TaskSelect } from '@/components/common/TaskSelect'
import { BrainstormProgressCard } from '@/components/brainstorms/BrainstormProgressCard'
import { BrainstormProgressPopover } from '@/components/brainstorms/BrainstormProgressPopover'
import {
  BrainstormFilterPopover,
  type BrainstormFilters
} from '@/components/brainstorms/BrainstormFilterPopover'
import { BrainstormCanvasHelpPopover } from '@/components/brainstorms/BrainstormCanvasHelpPopover'
import { errorMessage, formatDateTime, formatShortTime, truncateText } from '@/lib/format'
import { BRAINSTORM_STATUS_LABEL, NODE_STATUS_LABEL, NODE_TYPE_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'
import {
  layoutMindmap,
  MINDMAP_BRANCH_COUNT,
  MINDMAP_NODE_HEIGHT,
  MINDMAP_NODE_WIDTH,
  resolveMindmapPosition,
  type MindmapEdgeLayout,
  type MindmapLayout,
  type MindmapSide
} from './mindmapLayout'

const NODE_ICON: Record<BrainstormNodeType, typeof Lightbulb> = {
  idea: Lightbulb,
  question: CircleHelp,
  answer: MessageSquare,
  requirement: ListChecks,
  acceptance: CheckSquare,
  constraint: Lock,
  risk: TriangleAlert
}

const NODE_TYPE_TONE: Record<BrainstormNodeType, CanvasTone> = {
  idea: 'neutral',
  question: 'warning',
  answer: 'info',
  requirement: 'info',
  acceptance: 'success',
  constraint: 'neutral',
  risk: 'danger'
}

const NODE_STATUS_TONE: Record<BrainstormNode['status'], CanvasTone> = {
  proposed: 'warning',
  accepted: 'success',
  rejected: 'danger',
  merged: 'neutral'
}

const ROUND_LENSES: Array<{ value: BrainstormRoundLens; label: string }> = [
  { value: 'diverge', label: '发散想法' },
  { value: 'clarify', label: '澄清问题与假设' },
  { value: 'risk', label: '风险预演（事前验尸）' },
  { value: 'structure', label: '收敛成需求与验收' },
  { value: 'five_whys', label: '五问法追根因' },
  { value: 'first_principles', label: '第一性原理' },
  { value: 'user_journey', label: '用户旅程' },
  { value: 'devil_advocate', label: '反方质疑' },
  { value: 'custom', label: '自定义' }
]

const PRIORITY_OPTIONS = ['low', 'medium', 'high', 'urgent'] as const
const PRIORITY_TEXT: Record<string, string> = { low: '低', medium: '中', high: '高', urgent: '紧急' }
const ASIDE_PREFERENCE_KEY = 'flowtask.brainstormAsideCollapsed'

function initialAsideCollapsed(): boolean {
  try {
    const stored = window.localStorage.getItem(ASIDE_PREFERENCE_KEY)
    if (stored === 'true') return true
    if (stored === 'false') return false
  } catch {
    // localStorage 不可用时仍按当前窗口宽度给出安全默认值。
  }
  return window.innerWidth < 1280
}

type GenerationAdjustmentDraft = {
  include: boolean
  title: string
  priority: (typeof PRIORITY_OPTIONS)[number]
  requireManualReview: boolean
}

function defaultAdjustment(): GenerationAdjustmentDraft {
  return {
    include: true,
    title: '',
    priority: 'medium',
    requireManualReview: false
  }
}

function acceptedNodesForAdjustments(nodes: BrainstormNode[]): BrainstormNode[] {
  return nodes.filter((node) => node.status === 'accepted' && node.type === 'requirement')
}

const FLOW_STYLE = {
  '--xy-background-color': 'var(--ft-canvas-bg)',
  '--xy-background-pattern-color': 'var(--ft-canvas-dot)',
  '--xy-node-background-color': 'var(--ts-color-bg-surface)',
  '--xy-node-border': '1px solid var(--ts-color-border-default)',
  '--xy-node-color': 'var(--ts-color-text-primary)',
  '--xy-node-boxshadow-selected': '0 0 0 2px var(--ts-color-border-focus)',
  '--xy-controls-button-background-color': 'var(--ts-color-bg-surface)',
  '--xy-controls-button-background-color-hover': 'var(--ts-color-bg-sunken)',
  '--xy-controls-button-color': 'var(--ts-color-text-secondary)',
  '--xy-controls-button-color-hover': 'var(--ts-color-text-primary)',
  '--xy-controls-button-border-color': 'var(--ts-color-border-default)',
  '--xy-controls-box-shadow': 'var(--ts-shadow-md)',
  '--xy-minimap-background-color': 'var(--ft-canvas-minimap)',
  '--xy-minimap-mask-background-color': 'var(--ft-canvas-minimap-mask)',
  '--xy-minimap-node-background-color': 'var(--ft-canvas-minimap-node)',
  '--xy-edge-stroke': 'var(--ft-canvas-edge)',
  '--xy-handle-background-color': 'var(--ts-color-action-primary)',
  '--xy-handle-border-color': 'var(--ts-color-bg-surface)',
  '--xy-selection-background-color': 'var(--ts-color-status-info-bg)',
  '--xy-selection-border': '1px dotted var(--ts-color-border-focus)'
} as unknown as CSSProperties

interface FlowNodeData {
  [key: string]: unknown
  node: BrainstormNode
  branch: number | null
  onAccept?: (node: BrainstormNode) => void
  onReject?: (node: BrainstormNode) => void
  onEdit?: (node: BrainstormNode) => void
}

type FlowNode = Node<FlowNodeData, 'brainstorm'>

function BrainstormNodeCard({ data, selected }: NodeProps<FlowNode>) {
  const node = data.node
  const Icon = NODE_ICON[node.type] ?? Lightbulb
  return (
    <div
      className="ft-mind-node"
      data-branch={data.branch === null ? 'root' : data.branch}
      data-status={node.status}
      data-selected={selected ? 'true' : 'false'}
      role="group"
      aria-label={`${NODE_TYPE_LABEL[node.type]}，${NODE_STATUS_LABEL[node.status]}：${node.content}`}
    >
      <Handle id="in-left" type="target" position={Position.Left} isConnectable={false} className="ft-mind-handle" />
      <Handle id="out-left" type="source" position={Position.Left} isConnectable={false} className="ft-mind-handle" />
      <Handle id="in-right" type="target" position={Position.Right} isConnectable={false} className="ft-mind-handle" />
      <Handle id="out-right" type="source" position={Position.Right} isConnectable={false} className="ft-mind-handle" />
      <div className="ft-mind-node__top">
        <span className="ft-mind-node__type">
          <Icon className="ft-mind-node__icon" aria-hidden="true" />
          {NODE_TYPE_LABEL[node.type]}
        </span>
        <CanvasBadge tone={NODE_STATUS_TONE[node.status]}>{NODE_STATUS_LABEL[node.status]}</CanvasBadge>
        {node.parentId === null ? <span className="ft-mind-node__root">根节点</span> : null}
      </div>
      <p className="ft-mind-node__body">{node.content}</p>
      <div className="ft-mind-node__foot">
        <span className="ft-mind-node__meta" title={`${node.source === 'external' ? '外部 AI 提议' : '用户'} · ${formatShortTime(node.updatedAt)}`}>
          {node.source === 'external' ? <MessageCircle className="ts-icon" /> : <User className="ts-icon" />}
          <span>
            {node.source === 'external' ? '外部 AI 提议' : '用户'} · {formatShortTime(node.updatedAt)}
          </span>
        </span>
        <span className="ft-mind-node__actions">
          {node.status === 'proposed' ? (
            <>
              <button
                type="button"
                className="ts-icon-btn"
                style={{ width: 28, height: 28, color: 'var(--ts-color-status-success)' }}
                title="采纳"
                aria-label="采纳提议"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  data.onAccept?.(node)
                }}
              >
                <Check className="size-3.5" />
              </button>
              <button
                type="button"
                className="ts-icon-btn"
                style={{ width: 28, height: 28, color: 'var(--ts-color-status-danger)' }}
                title="拒绝"
                aria-label="拒绝提议"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  data.onReject?.(node)
                }}
              >
                <X className="size-3.5" />
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="ts-icon-btn"
            style={{ width: 28, height: 28 }}
            title="编辑节点"
            aria-label="编辑节点"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              data.onEdit?.(node)
            }}
          >
            <Pencil className="size-3.5" />
          </button>
        </span>
      </div>
    </div>
  )
}

const nodeTypes: NodeTypes = { brainstorm: BrainstormNodeCard as unknown as NodeTypes['brainstorm'] }

function buildNodes(
  nodes: BrainstormNode[],
  layout: MindmapLayout,
  positions: Map<string, { x: number; y: number }>,
  callbacks: Pick<FlowNodeData, 'onAccept' | 'onReject' | 'onEdit'>
): FlowNode[] {
  return nodes.map((node) => {
    const position = positions.get(node.id) ?? { x: 0, y: 0 }
    return {
      id: node.id,
      type: 'brainstorm',
      position,
      data: { node, branch: layout.nodes.get(node.id)?.branch ?? null, ...callbacks },
      draggable: true,
      selectable: true
    }
  })
}

function branchStroke(branch: number | null): string {
  if (branch === null) return 'var(--ft-canvas-edge)'
  return `var(--ft-branch-${(branch % MINDMAP_BRANCH_COUNT) + 1})`
}

function edgeHandles(direction: MindmapSide): Pick<Edge, 'sourceHandle' | 'targetHandle'> {
  return direction === 'right'
    ? { sourceHandle: 'out-right', targetHandle: 'in-left' }
    : { sourceHandle: 'out-left', targetHandle: 'in-right' }
}

function buildEdges(
  nodes: BrainstormNode[],
  layout: MindmapLayout,
  positions: Map<string, { x: number; y: number }>
): Edge[] {
  const visible = new Map(nodes.map((node) => [node.id, node]))
  return layout.edges
    .filter((edge: MindmapEdgeLayout) => visible.has(edge.source) && visible.has(edge.target))
    .map((edge: MindmapEdgeLayout) => {
      const target = visible.get(edge.target) as BrainstormNode
      const sourcePosition = positions.get(edge.source)
      const targetPosition = positions.get(edge.target)
      // 手工拖动跨过父节点后，连线跟随目标所在的左/右侧，不要求用户重新排版。
      const direction: MindmapSide = sourcePosition && targetPosition
        ? targetPosition.x >= sourcePosition.x ? 'right' : 'left'
        : edge.direction
      const proposed = target.status === 'proposed'
      const muted = target.status === 'rejected' || target.status === 'merged'
      const stroke = proposed
        ? 'var(--ts-color-status-warning)'
        : muted
          ? 'var(--ft-canvas-edge-muted)'
          : branchStroke(edge.branch)
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'default',
        ...edgeHandles(direction),
        selectable: false,
        focusable: false,
        style: {
          stroke,
          strokeWidth: target.parentId === null || visible.get(edge.source)?.parentId === null ? 2 : 1.5,
          opacity: muted ? 0.55 : 0.9,
          ...(proposed ? { strokeDasharray: '5 5' } : {})
        }
      }
    })
}

function NodeOutline({
  nodes,
  collapsed,
  onToggle,
  onEdit,
  readOnly,
  onMoveUp,
  onMoveDown,
  onMove,
  onDelete
}: {
  nodes: BrainstormNode[]
  collapsed: Set<string>
  onToggle: (id: string) => void
  onEdit: (node: BrainstormNode) => void
  readOnly: boolean
  onMoveUp: (node: BrainstormNode) => void
  onMoveDown: (node: BrainstormNode) => void
  onMove: (node: BrainstormNode) => void
  onDelete: (node: BrainstormNode) => void
}) {
  const children = new Map<string | null, BrainstormNode[]>()
  for (const node of nodes) {
    const list = children.get(node.parentId) ?? []
    list.push(node)
    children.set(node.parentId, list)
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }
  const render = (node: BrainstormNode, depth: number): ReactNode => {
    const kids = children.get(node.id) ?? []
    const isCollapsed = collapsed.has(node.id)
    return (
      <div key={node.id}>
        <div className="ft-outline-row" style={{ paddingLeft: depth * 14 }}>
          <button
            type="button"
            className="mt-1 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
            onClick={() => onToggle(node.id)}
            disabled={kids.length === 0}
            aria-label={isCollapsed ? '展开子节点' : '折叠子节点'}
          >
            {kids.length > 0 ? (
              isCollapsed ? (
                <ChevronRight className="size-3" />
              ) : (
                <ChevronDown className="size-3" />
              )
            ) : (
              <span className="size-1 rounded-full bg-border" />
            )}
          </button>
          <button
            type="button"
            className="ft-outline-main min-w-0 flex-1 text-left"
            onClick={() => onEdit(node)}
          >
              <strong className={node.status === 'rejected' ? 'ft-muted line-through' : undefined}>
              {truncateText(node.content, 80)}
            </strong>
            <span>
              {NODE_TYPE_LABEL[node.type]} · {NODE_STATUS_LABEL[node.status] ?? node.status} ·{' '}
              {node.source === 'external' ? '外部 AI' : '用户'} · {formatShortTime(node.updatedAt)}
            </span>
          </button>
          {node.status === 'accepted' ? (
            <span className="flex shrink-0 items-center gap-0.5">
              <button type="button" className="ts-icon-btn" title="上移" aria-label="上移节点" disabled={readOnly} onClick={() => onMoveUp(node)}>
                <ArrowUp className="size-3" />
              </button>
              <button type="button" className="ts-icon-btn" title="下移" aria-label="下移节点" disabled={readOnly} onClick={() => onMoveDown(node)}>
                <ArrowDown className="size-3" />
              </button>
              <button type="button" className="ts-icon-btn" title="移动到" aria-label="移动节点到其他父节点" disabled={readOnly} onClick={() => onMove(node)}>
                <GitFork className="size-3" />
              </button>
              <button type="button" className="ts-icon-btn" title="删除节点" aria-label="删除节点" disabled={readOnly} onClick={() => onDelete(node)}>
                <Trash2 className="size-3" />
              </button>
            </span>
          ) : null}
        </div>
        {kids.length > 0 && !isCollapsed ? kids.map((child) => render(child, depth + 1)) : null}
      </div>
    )
  }
  const roots = children.get(null) ?? []
  if (roots.length === 0) return <p className="ft-tiny ft-muted">还没有节点。</p>
  return <div>{roots.map((root) => render(root, 0))}</div>
}

function PreviewTree({ nodes, depth = 0 }: { nodes: BrainstormGenerationPreview['tasks']; depth?: number }) {
  return (
    <div className="grid gap-1.5">
      {nodes.map((node, index) => (
        <div key={`${depth}-${index}-${node.title}`} style={{ marginLeft: depth * 12 }}>
          <div className="ft-proposal">
            <div className="ft-proposal-top">
              <strong className="text-xs font-medium">{node.title}</strong>
            </div>
            {node.description ? <p className="ft-tiny ft-muted">{node.description}</p> : null}
            {node.criteria.length > 0 ? (
              <ul className="grid gap-0.5">
                {node.criteria.map((criterion: string, criterionIndex: number) => (
                  <li key={criterionIndex} className="flex items-start gap-1 ft-tiny ft-muted">
                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-primary" />
                    {criterion}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {node.children.length > 0 ? <PreviewTree nodes={node.children} depth={depth + 1} /> : null}
        </div>
      ))}
    </div>
  )
}

type WorkbenchBrainstormApi = Pick<
  FlowTaskApi['brainstorm'],
  | 'overview'
  | 'traceability'
  | 'similarGroups'
  | 'version'
  | 'versionDiff'
  | 'update'
  | 'createNode'
  | 'updateNode'
  | 'acceptNode'
  | 'acceptSubtree'
  | 'rejectNode'
  | 'mergeNodes'
  | 'vote'
  | 'moveNode'
  | 'deleteNode'
  | 'undo'
  | 'startRound'
  | 'closeRound'
  | 'finalize'
  | 'fork'
  | 'generatePreview'
  | 'generateTasks'
>

export interface BrainstormWorkbenchAdapter {
  brainstorm: WorkbenchBrainstormApi
  tasks: Pick<FlowTaskApi['tasks'], 'tree'>
}

const BrainstormWorkbenchAdapterContext = createContext<BrainstormWorkbenchAdapter | null>(null)

export function BrainstormWorkbenchAdapterProvider({
  adapter,
  children
}: {
  adapter: BrainstormWorkbenchAdapter
  children: ReactNode
}) {
  return (
    <BrainstormWorkbenchAdapterContext.Provider value={adapter}>
      {children}
    </BrainstormWorkbenchAdapterContext.Provider>
  )
}

function useBrainstormWorkbenchAdapter(): BrainstormWorkbenchAdapter {
  const adapter = useContext(BrainstormWorkbenchAdapterContext)
  if (!adapter) throw new Error('BrainstormWorkbench 需要宿主提供数据适配器')
  return adapter
}

export interface BrainstormWorkbenchProps {
  brainstormId: string
  focusNodeId?: string | null
  onBack?: () => void
  onOpenBrainstorm?: (brainstormId: string) => void
  onOpenTask?: (taskId: string) => void
  /** Optional desktop-only whole-storm delete. Embedded DSH hosts omit it. */
  onDeleteStorm?: (storm: Brainstorm) => void
}

export function BrainstormWorkbench({
  brainstormId,
  focusNodeId = null,
  onBack,
  onOpenBrainstorm,
  onOpenTask,
  onDeleteStorm
}: BrainstormWorkbenchProps) {
  const adapter = useBrainstormWorkbenchAdapter()
  const queryClient = useQueryClient()
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [flowInstance, setFlowInstance] = useState<ReactFlowInstance<FlowNode, Edge> | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const initialViewStormRef = useRef<string | null>(null)
  const [sidebarTab, setSidebarTab] = useState<'proposals' | 'outline' | 'versions' | 'rounds' | 'trace'>('proposals')
  const [asideCollapsed, setAsideCollapsed] = useState<boolean>(initialAsideCollapsed)
  const [collapsedOutline, setCollapsedOutline] = useState<Set<string>>(new Set())
  const [nodeDialog, setNodeDialog] = useState<{
    mode: 'create' | 'edit'
    node?: BrainstormNode
    parentId: string | null
  } | null>(null)
  const [nodeContent, setNodeContent] = useState('')
  const [nodeType, setNodeType] = useState<BrainstormNodeType>('requirement')
  const [finalizeOpen, setFinalizeOpen] = useState(false)
  const [finalizeNote, setFinalizeNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [generateVersionId, setGenerateVersionId] = useState('')
  const [generateParentId, setGenerateParentId] = useState<string | null>(null)
  const [generatePreview, setGeneratePreview] = useState<BrainstormGenerationPreview | null>(null)
  const [generatedRootTaskIds, setGeneratedRootTaskIds] = useState<string[]>([])
  const [generateRequestKey, setGenerateRequestKey] = useState('')
  const [acknowledgeWarnings, setAcknowledgeWarnings] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [acceptEditNode, setAcceptEditNode] = useState<BrainstormNode | null>(null)
  const [acceptEditContent, setAcceptEditContent] = useState('')
  const [acceptEditType, setAcceptEditType] = useState<BrainstormNodeType>('requirement')
  const [rejectDialogNode, setRejectDialogNode] = useState<BrainstormNode | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [roundLens, setRoundLens] = useState<BrainstormRoundLens>('diverge')
  const [roundTitle, setRoundTitle] = useState('')
  const [versionView, setVersionView] = useState<BrainstormVersion | null>(null)
  const [diffData, setDiffData] = useState<BrainstormVersionDiff | null>(null)
  const [diffFromId, setDiffFromId] = useState('')
  const [diffToId, setDiffToId] = useState('__draft__')
  const [moveDialogNode, setMoveDialogNode] = useState<BrainstormNode | null>(null)
  const [moveParentId, setMoveParentId] = useState('__root__')
  const [deleteDialogNode, setDeleteDialogNode] = useState<BrainstormNode | null>(null)
  const [searchText, setSearchText] = useState('')
  const [filterType, setFilterType] = useState('all')
  const [filterStatus, setFilterStatus] = useState('all')
  const [filterSource, setFilterSource] = useState('all')
  const [filterRound, setFilterRound] = useState('all')
  const [adjustments, setAdjustments] = useState<Record<string, GenerationAdjustmentDraft>>({})
  const [mergeGroup, setMergeGroup] = useState<string[] | null>(null)
  const [mergeTargetId, setMergeTargetId] = useState('')
  const [mergeContent, setMergeContent] = useState('')

  const detailQuery = useQuery({
    queryKey: ['brainstorm', brainstormId],
    queryFn: () => adapter.brainstorm.overview({ brainstormId: brainstormId as string }),
    enabled: Boolean(brainstormId)
  })
  const treeQuery = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => adapter.tasks.tree({ maxDepth: 100 })
  })
  const traceQuery = useQuery({
    queryKey: ['brainstorm', 'trace', brainstormId],
    queryFn: () => adapter.brainstorm.traceability({ brainstormId: brainstormId as string }),
    enabled: Boolean(brainstormId)
  })
  const similarQuery = useQuery({
    queryKey: ['brainstorm', 'similar', brainstormId, detailQuery.data?.brainstorm.updatedAt],
    queryFn: () => adapter.brainstorm.similarGroups({ brainstormId: brainstormId as string }),
    enabled: Boolean(brainstormId)
  })
  const detail = detailQuery.data
  const currentRevision = detail?.brainstorm.revision ?? -1
  const hasOpenDialog = Boolean(
    nodeDialog ||
      finalizeOpen ||
      acceptEditNode ||
      rejectDialogNode ||
      moveDialogNode ||
      deleteDialogNode ||
      mergeGroup
  )
  // 表单打开时锁定其基础修订：远端刷新可更新背景数据，但旧表单提交必须冲突而非覆盖。
  const dialogBaseRevision = useRef<number | null>(null)
  if (hasOpenDialog) {
    if (dialogBaseRevision.current === null) dialogBaseRevision.current = currentRevision
  } else {
    dialogBaseRevision.current = null
  }
  const expectedRevision = dialogBaseRevision.current ?? currentRevision
  const revisionRef = useRef(currentRevision)
  revisionRef.current = currentRevision
  const versions = detail?.versionSummaries ?? []
  const tasksTree: TaskTreeNode[] = treeQuery.data ?? []
  const readOnly = detail?.brainstorm.status === 'archived'

  const visibleNodes = useMemo(() => {
    if (!detail) return []
    const term = searchText.trim().toLowerCase()
    return detail.nodes.filter((node) => {
      if (term && !node.content.toLowerCase().includes(term)) return false
      if (filterType !== 'all' && node.type !== filterType) return false
      if (filterStatus !== 'all' && node.status !== filterStatus) return false
      if (filterSource !== 'all' && node.source !== filterSource) return false
      if (filterRound !== 'all' && (node.roundId ?? '__none__') !== filterRound) return false
      return true
    })
  }, [detail, searchText, filterType, filterStatus, filterSource, filterRound])

  // 布局只依赖完整树，筛选不会重排。这样搜索时节点留在原位，隐藏父节点也
  // 不会把子节点误当成新的根。
  const fullLayout = useMemo(() => layoutMindmap(detail?.nodes ?? []), [detail?.nodes])

  useEffect(() => {
    initialViewStormRef.current = null
    setFlowInstance(null)
  }, [brainstormId])

  // 先看全图能让缩放低到无法阅读。小图一次看全；大图聚焦种子/根节点，
  // 保持接近实际的阅读比例。React Flow 的适应画布按钮始终可回到全览。
  useEffect(() => {
    if (!flowInstance || !detail || nodes.length === 0) return
    if (initialViewStormRef.current === brainstormId) return
    let cancelled = false
    let frame = 0
    let attempts = 0
    const positionInitialView = (): void => {
      if (cancelled) return
      const flowElement = viewportRef.current?.querySelector('.react-flow') as HTMLElement | null
      const width = flowElement?.clientWidth ?? 0
      const height = flowElement?.clientHeight ?? 0
      if ((width < 80 || height < 80) && attempts < 20) {
        attempts += 1
        frame = requestAnimationFrame(positionInitialView)
        return
      }
      if (width < 80 || height < 80) return
      const bounds = fullLayout.bounds
      const fitZoom = Math.min(
        1,
        (width - 64) / Math.max(bounds.width, 1),
        (height - 64) / Math.max(bounds.height, 1)
      )
      if (fitZoom >= 0.72) {
        flowInstance.setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, {
          zoom: fitZoom,
          duration: 0
        })
      } else {
        const root = detail.nodes.find((node) => node.parentId === null) ?? detail.nodes[0]
        const focusIds = new Set([root.id])
        for (const edge of fullLayout.edges) {
          if (edge.source === root.id) focusIds.add(edge.target)
        }
        let focusMinX = Number.POSITIVE_INFINITY
        let focusMinY = Number.POSITIVE_INFINITY
        let focusMaxX = Number.NEGATIVE_INFINITY
        let focusMaxY = Number.NEGATIVE_INFINITY
        for (const id of focusIds) {
          const node = detail.nodes.find((candidate) => candidate.id === id)
          const automatic = fullLayout.nodes.get(id)
          if (!node || !automatic) continue
          const position = resolveMindmapPosition(node, automatic)
          focusMinX = Math.min(focusMinX, position.x)
          focusMinY = Math.min(focusMinY, position.y)
          focusMaxX = Math.max(focusMaxX, position.x + MINDMAP_NODE_WIDTH)
          focusMaxY = Math.max(focusMaxY, position.y + MINDMAP_NODE_HEIGHT)
        }
        if (Number.isFinite(focusMinX)) {
          const focusZoom = Math.min(
            0.95,
            (width - 40) / Math.max(focusMaxX - focusMinX, 1),
            (height - 40) / Math.max(focusMaxY - focusMinY, 1)
          )
          flowInstance.setCenter((focusMinX + focusMaxX) / 2, (focusMinY + focusMaxY) / 2, {
            zoom: Math.max(0.68, focusZoom),
            duration: 0
          })
        }
      }
      initialViewStormRef.current = brainstormId
    }
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(positionInitialView)
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [flowInstance, brainstormId, detail, nodes.length, fullLayout])

  useEffect(() => {
    if (!focusNodeId || !detail) return
    const focusNode = detail.nodes.find((node) => node.id === focusNodeId)
    if (focusNode) {
      setSearchText(focusNode.content)
      setSidebarTab('outline')
    }
  }, [focusNodeId, detail])

  const acceptNode = async (node: BrainstormNode) => {
    if (!brainstormId) return
    if (readOnly || busyId) return
    setBusyId(node.id)
    try {
      await adapter.brainstorm.acceptNode({ brainstormId, nodeId: node.id, expectedRevision })
      await queryClient.invalidateQueries()
      toast.success('提议已采纳')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyId(null)
    }
  }

  const rejectNode = async (node: BrainstormNode) => {
    if (!brainstormId) return
    if (readOnly || busyId) return
    setBusyId(node.id)
    try {
      await adapter.brainstorm.rejectNode({ brainstormId, nodeId: node.id, expectedRevision })
      await queryClient.invalidateQueries()
      toast.success('提议已拒绝')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyId(null)
    }
  }

  const acceptEdit = async () => {
    if (!brainstormId || !acceptEditNode || !acceptEditContent.trim()) return
    setBusyId(acceptEditNode.id)
    try {
      await adapter.brainstorm.acceptNode({
        brainstormId,
        nodeId: acceptEditNode.id,
        expectedRevision,
        type: acceptEditType,
        content: acceptEditContent
      })
      await queryClient.invalidateQueries()
      setAcceptEditNode(null)
      toast.success('已编辑并采纳')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyId(null)
    }
  }

  const acceptSubtree = async (node: BrainstormNode) => {
    if (!brainstormId || readOnly || busyId) return
    setBusyId(node.id)
    try {
      await adapter.brainstorm.acceptSubtree({ brainstormId, nodeId: node.id, expectedRevision })
      await queryClient.invalidateQueries()
      toast.success('提议子树已采纳')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyId(null)
    }
  }

  const rejectWithReason = async () => {
    if (!brainstormId || !rejectDialogNode) return
    setBusyId(rejectDialogNode.id)
    try {
      await adapter.brainstorm.rejectNode({
        brainstormId,
        nodeId: rejectDialogNode.id,
        expectedRevision,
        reason: rejectReason.trim() || undefined
      })
      await queryClient.invalidateQueries()
      setRejectDialogNode(null)
      setRejectReason('')
      toast.success('提议已拒绝')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyId(null)
    }
  }

  const openEditNode = (node: BrainstormNode) => {
    setNodeContent(node.content)
    setNodeType(node.type)
    setNodeDialog({ mode: 'edit', node, parentId: node.parentId })
  }

  useEffect(() => {
    if (!detail) return
    const callbacks = {
      onAccept: acceptNode,
      onReject: rejectNode,
      onEdit: openEditNode
    }
    const positions = new Map(
      visibleNodes.map((node) => {
        const automatic = fullLayout.nodes.get(node.id) ?? { x: 0, y: 0 }
        return [node.id, resolveMindmapPosition(node, automatic)]
      })
    )
    setNodes(buildNodes(visibleNodes, fullLayout, positions, callbacks))
    setEdges(buildEdges(visibleNodes, fullLayout, positions))
  }, [detail, visibleNodes, fullLayout])

  useEffect(() => {
    if (!detail) return
    if (versions.length === 0) {
      setGenerateVersionId('')
      return
    }
    if (!versions.some((version) => version.id === generateVersionId)) {
      setGenerateVersionId(versions[0]?.id ?? '')
    }
  }, [detail, versions, generateVersionId])

  const proposalNodes = useMemo(
    () => (detail?.nodes ?? []).filter((node) => node.status === 'proposed'),
    [detail]
  )
  const acceptedRequirementCount = useMemo(
    () => (detail?.nodes ?? []).filter((node) => node.status === 'accepted' && node.type === 'requirement').length,
    [detail]
  )
  const visibleProposalNodes = visibleNodes.filter((node) => node.status === 'proposed')

  if (!brainstormId) {
    return (
      <div className="ft-content h-full">
        <div className="ft-card">
          <div className="ts-empty">
            <span className="ts-empty__icon">
              <Lightbulb className="ts-icon" />
            </span>
            <div className="ts-empty__title">未选择头脑风暴</div>
            <div className="ts-empty__desc">请从头脑风暴列表打开一个节点图画布。</div>
            <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={onBack}>
              <ArrowLeft className="ts-icon" />
              返回头脑风暴
            </button>
          </div>
        </div>
      </div>
    )
  }
  if (detailQuery.isLoading) {
    return (
      <div className="ft-content h-full">
        <div className="ft-card">
          <div className="ts-empty">
            <span className="ts-empty__icon">
              <LoaderCircle className="ts-icon animate-spin" />
            </span>
            <div className="ts-empty__title">加载头脑风暴…</div>
          </div>
        </div>
      </div>
    )
  }
  if (detailQuery.isError || !detail) {
    const missing = (detailQuery.error as { code?: string } | null)?.code === 'NOT_FOUND'
    return (
      <div className="ft-content h-full">
        <div className="ft-card">
          <div className="ts-empty">
            <span className="ts-empty__icon">
              <TriangleAlert className="ts-icon" />
            </span>
            <div className="ts-empty__title">
              {missing ? '头脑风暴不存在或已删除' : '加载失败'}
            </div>
            <div className="ts-empty__desc">
              {missing
                ? '它可能已被删除；已生成的任务、历史版本与审计仍会保留。'
                : detailQuery.error
                  ? errorMessage(detailQuery.error)
                  : '头脑风暴不存在'}
            </div>
            <div className="ft-btnrow">
              {onBack ? (
                <button
                  type="button"
                  className="ts-btn ts-btn--secondary ts-btn--sm"
                  onClick={onBack}
                >
                  返回头脑风暴列表
                </button>
              ) : null}
              <button
                type="button"
                className="ts-btn ts-btn--secondary ts-btn--sm"
                onClick={() => void detailQuery.refetch()}
              >
                重试
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }
  const storm = detail.brainstorm
  const generationOptions = {
    adjustments: acceptedNodesForAdjustments(detail.nodes).flatMap((node) => {
      const draft = adjustments[node.id]
      if (!draft) return []
      return [
        {
          nodeId: node.id,
          include: draft.include,
          ...(draft.title.trim() ? { title: draft.title.trim() } : {}),
          priority: draft.priority,
          requireManualReview: draft.requireManualReview
        }
      ]
    })
  }

  const updateStage = async (stage: BrainstormStage) => {
    if (readOnly) {
      toast.error('已归档的头脑风暴只读，请先恢复为进行中')
      return
    }
    if (stage === 'finalized') {
      setAcknowledgeWarnings(false)
      setFinalizeNote('')
      setFinalizeOpen(true)
      return
    }
    if (storm.stage === stage) return
    try {
      await adapter.brainstorm.update({ brainstormId: storm.id, expectedRevision, stage })
      await queryClient.invalidateQueries()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const toggleArchive = async () => {
    try {
      await adapter.brainstorm.update({
        brainstormId: storm.id,
        expectedRevision,
        status: storm.status === 'active' ? 'archived' : 'active'
      })
      await queryClient.invalidateQueries()
      toast.success(storm.status === 'active' ? '已归档' : '已恢复为进行中')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const saveNode = async () => {
    if (!nodeDialog) return
    if (readOnly) {
      toast.error('已归档的头脑风暴只读，请先恢复为进行中')
      return
    }
    if (!nodeContent.trim()) {
      toast.error('请输入节点内容')
      return
    }
    setSaving(true)
    try {
      if (nodeDialog.mode === 'create') {
        await adapter.brainstorm.createNode({
          brainstormId: storm.id,
          expectedRevision,
          parentId: nodeDialog.parentId,
          type: nodeType,
          content: nodeContent
        })
        toast.success('节点已创建')
      } else if (nodeDialog.node) {
        await adapter.brainstorm.updateNode({
          brainstormId: storm.id,
          expectedRevision,
          nodeId: nodeDialog.node.id,
          type: nodeType,
          content: nodeContent
        })
        toast.success('节点已更新')
      }
      await queryClient.invalidateQueries()
      setNodeDialog(null)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const finalize = async () => {
    setSaving(true)
    try {
      const version = await adapter.brainstorm.finalize({
        brainstormId: storm.id,
        expectedRevision,
        note: finalizeNote.trim() || undefined,
        acknowledgeWarnings: acknowledgeWarnings || detail.readiness.warnings.length === 0
      })
      await queryClient.invalidateQueries()
      setGenerateVersionId(version.id)
      setGeneratePreview(null)
      setFinalizeOpen(false)
      setSidebarTab('versions')
      toast.success(`已生成定稿版本 v${version.versionNo}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const forkVersion = async (versionId: string) => {
    try {
      const forked = await adapter.brainstorm.fork({ versionId })
      await queryClient.invalidateQueries()
      toast.success('已从版本 fork 新头脑风暴')
      onOpenBrainstorm?.(forked.brainstorm.id)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const previewGeneration = async () => {
    if (!generateVersionId) {
      toast.error('请先选择已定稿版本')
      return
    }
    try {
      const preview = await adapter.brainstorm.generatePreview({
        brainstormId: storm.id,
        versionId: generateVersionId,
        parentTaskId: generateParentId,
        options: generationOptions
      })
      setGeneratePreview(preview)
      setGeneratedRootTaskIds([])
      setGenerateRequestKey(crypto.randomUUID())
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const generateTasks = async (allowDuplicate = false) => {
    if (!generatePreview || !generateVersionId) return
    if (readOnly) {
      toast.error('已归档的头脑风暴只读，请先恢复为进行中')
      return
    }
    setSaving(true)
    try {
      const result = await adapter.brainstorm.generateTasks({
        brainstormId: storm.id,
        expectedRevision,
        versionId: generateVersionId,
        parentTaskId: generateParentId,
        options: generationOptions,
        requestKey: generateRequestKey || undefined,
        allowDuplicate
      })
      await queryClient.invalidateQueries()
      setGeneratedRootTaskIds(result.rootTaskIds)
      setGeneratePreview(null)
      setGenerateRequestKey('')
      toast.success(result.reused ? '复用已有生成批次' : `已生成 ${result.createdTaskIds.length} 个任务`)
    } catch (error) {
      const details = (error as { details?: { code?: string } }).details
      if (!allowDuplicate && details?.code === 'BRAINSTORM_GENERATION_EXISTS') {
        if (window.confirm('该版本已有生成批次。点击“确定”仍然再生成一批，点击“取消”保留已有任务。')) {
          setSaving(false)
          await generateTasks(true)
          return
        }
      } else {
        toast.error(errorMessage(error))
      }
    } finally {
      setSaving(false)
    }
  }

  const vote = async (node: BrainstormNode, delta: 1 | -1) => {
    try {
      await adapter.brainstorm.vote({ brainstormId: storm.id, nodeId: node.id, delta, expectedRevision })
      await queryClient.invalidateQueries()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const startRound = async () => {
    try {
      await adapter.brainstorm.startRound({
        brainstormId: storm.id,
        expectedRevision,
        lens: roundLens,
        title: roundTitle.trim() || undefined
      })
      await queryClient.invalidateQueries()
      setRoundTitle('')
      toast.success('主持轮次已开始，可复制本轮提示词')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const closeRound = async (roundId: string) => {
    try {
      await adapter.brainstorm.closeRound({ brainstormId: storm.id, roundId, expectedRevision })
      await queryClient.invalidateQueries()
      toast.success('轮次已结束')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const openVersion = async (versionId: string) => {
    try {
      setVersionView(await adapter.brainstorm.version({ versionId }))
      setDiffData(null)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const compareVersions = async (fromId?: string) => {
    try {
      const diff = await adapter.brainstorm.versionDiff({
        brainstormId: storm.id,
        fromVersionId: (fromId ?? diffFromId) || versions.at(-1)?.id || null,
        toVersionId: diffToId === '__draft__' ? null : diffToId
      })
      setDiffData(diff)
      setVersionView(null)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const moveRelative = async (node: BrainstormNode, delta: -1 | 1) => {
    const siblings = detail.nodes.filter((n) => n.parentId === node.parentId)
    const index = siblings.findIndex((n) => n.id === node.id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= siblings.length) return
    try {
      await adapter.brainstorm.moveNode({
        brainstormId: storm.id,
        expectedRevision,
        nodeId: node.id,
        parentId: node.parentId,
        sortOrder: target
      })
      await queryClient.invalidateQueries()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const submitMove = async () => {
    if (!moveDialogNode) return
    try {
      await adapter.brainstorm.moveNode({
        brainstormId: storm.id,
        expectedRevision,
        nodeId: moveDialogNode.id,
        parentId: moveParentId === '__root__' ? null : moveParentId
      })
      await queryClient.invalidateQueries()
      setMoveDialogNode(null)
      toast.success('节点已移动')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const confirmDelete = async () => {
    if (!deleteDialogNode) return
    setBusyId(deleteDialogNode.id)
    try {
      await adapter.brainstorm.deleteNode({
        brainstormId: storm.id,
        nodeId: deleteDialogNode.id,
        expectedRevision
      })
      await queryClient.invalidateQueries()
      setDeleteDialogNode(null)
      toast.success('节点已软删除，可立即撤销')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyId(null)
    }
  }

  const undoLast = async () => {
    try {
      await adapter.brainstorm.undo({ brainstormId: storm.id, expectedRevision })
      await queryClient.invalidateQueries()
      toast.success('已撤销上一步操作')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const openMergeGroup = (group: string[]) => {
    const targetId = group[0] ?? ''
    setMergeGroup(group)
    setMergeTargetId(targetId)
    const nodes = group.map((id) => detail.nodes.find((n) => n.id === id)).filter(Boolean) as BrainstormNode[]
    setMergeContent(nodes.map((n) => n.content).join('\n\n'))
  }

  const submitMerge = async () => {
    if (!mergeGroup || !mergeTargetId) return
    try {
      await adapter.brainstorm.mergeNodes({
        brainstormId: storm.id,
        expectedRevision,
        targetNodeId: mergeTargetId,
        sourceNodeIds: mergeGroup.filter((id) => id !== mergeTargetId),
        content: mergeContent.trim() || undefined
      })
      await queryClient.invalidateQueries()
      setMergeGroup(null)
      toast.success('相似提议已合并')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const copyRoundPrompt = async (prompt: string) => {
    try {
      await navigator.clipboard.writeText(prompt)
      toast.success('本轮提示词已复制')
    } catch {
      toast.error('复制失败，请手动选择提示词文本')
    }
  }

  const acceptedNodes = detail.nodes.filter((node) => node.status === 'accepted')
  const activeFilterCount = [filterType, filterStatus, filterSource, filterRound].filter(
    (value) => value !== 'all'
  ).length
  const hasActiveFilter =
    Boolean(searchText) || filterType !== 'all' || filterStatus !== 'all' || filterSource !== 'all' || filterRound !== 'all'
  const resetFilters = () => {
    setFilterType('all')
    setFilterStatus('all')
    setFilterSource('all')
    setFilterRound('all')
  }
  const clearAllFilters = () => {
    setSearchText('')
    resetFilters()
  }
  const changeFilters = (patch: Partial<BrainstormFilters>) => {
    if (patch.type !== undefined) setFilterType(patch.type)
    if (patch.status !== undefined) setFilterStatus(patch.status)
    if (patch.source !== undefined) setFilterSource(patch.source)
    if (patch.round !== undefined) setFilterRound(patch.round)
  }
  const updateAsideCollapsed = (collapsed: boolean) => {
    setAsideCollapsed(collapsed)
    try {
      window.localStorage.setItem(ASIDE_PREFERENCE_KEY, String(collapsed))
    } catch {
      // 偏好写入失败不阻断本次收放。
    }
  }
  const collapsedParent =
    nodeDialog?.mode === 'edit' && nodeDialog.node?.parentId
      ? detail.nodes.find((node) => node.id === nodeDialog.node?.parentId)?.content
      : null

  return (
    <div className="ft-content ft-content--flush h-full">
      <div className="ft-stormpage">
        <div className="ft-stormhead">
          <div className="ft-stormhead-main">
            <button type="button" className="ft-backlink" onClick={onBack}>
              <ArrowLeft className="ts-icon" />
              返回头脑风暴
            </button>
            <div className="ft-stormhead-title">
              <h2>{storm.title}</h2>
              <CanvasBadge tone={storm.status === 'active' ? 'success' : 'neutral'}>
                {BRAINSTORM_STATUS_LABEL[storm.status]}
              </CanvasBadge>
            </div>
          </div>
          <div className="ft-btnrow">
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              data-testid="brainstorm-add-node"
              disabled={readOnly}
              onClick={() => {
                setNodeContent('')
                setNodeType('requirement')
                setNodeDialog({ mode: 'create', parentId: null })
              }}
            >
              <Plus className="ts-icon" />
              添加节点
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              data-testid="brainstorm-finalize"
              disabled={acceptedRequirementCount === 0 || !detail.readiness.canFinalize || readOnly}
              onClick={() => setFinalizeOpen(true)}
            >
              <CheckCircle2 className="ts-icon" />
              定稿
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--ghost ts-btn--sm"
              onClick={() => void toggleArchive()}
            >
              {storm.status === 'active' ? (
                <Archive className="ts-icon" />
              ) : (
                <RotateCcw className="ts-icon" />
              )}
              {storm.status === 'active' ? '归档' : '恢复'}
            </button>
            {onDeleteStorm ? (
              <button
                type="button"
                className="ts-btn ts-btn--danger ts-btn--sm"
                data-testid="brainstorm-delete"
                onClick={() => onDeleteStorm(storm)}
              >
                <Trash2 className="ts-icon" />
                删除
              </button>
            ) : null}
          </div>
        </div>

        <div className="ft-toolbar" aria-label="筛选头脑风暴节点">
          <div className="ft-toolbar-group">
            <span className="ft-searchbox">
              <Search className="ft-searchbox__icon" aria-hidden="true" />
              <Input
                aria-label="搜索节点内容"
                placeholder="搜索节点内容"
                className="ft-searchbox__input"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
              />
            </span>
            <BrainstormFilterPopover
              value={{ type: filterType, status: filterStatus, source: filterSource, round: filterRound }}
              rounds={detail.rounds}
              onChange={changeFilters}
              onReset={resetFilters}
            />
            <span className="ft-tiny ft-muted" data-testid="brainstorm-visible-count">
              显示 {visibleNodes.length} / {detail.nodes.length}
            </span>
            {hasActiveFilter ? (
              <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" onClick={clearAllFilters}>
                清除筛选
              </button>
            ) : null}
            {activeFilterCount > 0 ? (
              <span className="ft-tiny ft-muted" data-testid="brainstorm-active-filter-count">
                已启用 {activeFilterCount} 项筛选
              </span>
            ) : null}
          </div>
          <div className="ft-toolbar-group">
            {asideCollapsed ? (
              <BrainstormProgressPopover
                stage={storm.stage}
                drift={detail.drift}
                undo={detail.undo}
                readOnly={readOnly}
                nextVersionNo={(versions[0]?.versionNo ?? 0) + 1}
                onStageChange={(stage) => void updateStage(stage)}
                onUndo={() => void undoLast()}
              />
            ) : null}
            <BrainstormCanvasHelpPopover />
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              data-testid="brainstorm-aside-toggle"
              aria-expanded={!asideCollapsed}
              aria-controls="brainstorm-aside"
              onClick={() => updateAsideCollapsed(!asideCollapsed)}
            >
              {asideCollapsed ? (
                <PanelRightOpen className="ts-icon" aria-hidden="true" />
              ) : (
                <PanelRightClose className="ts-icon" aria-hidden="true" />
              )}
              {asideCollapsed ? '展开侧栏' : '收起侧栏'}
            </button>
          </div>
        </div>

        <div className={cn('ft-stormbody', asideCollapsed && 'ft-stormbody--aside-collapsed')}>
          <div className="ft-graphscroll">
            <div className="ft-graphwrap">
              <div ref={viewportRef} className="ft-mindmap" data-testid="brainstorm-canvas-viewport">
                <ReactFlow
                  key={brainstormId}
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  nodesDraggable={!readOnly}
                  nodesConnectable={false}
                  onNodeDragStop={(_event, node) => {
                    if (readOnly) return
                    void adapter.brainstorm
                      .updateNode({
                        brainstormId: storm.id,
                        expectedRevision: revisionRef.current,
                        nodeId: node.id,
                        positionX: node.position.x,
                        positionY: node.position.y
                      })
                      .then(() => {
                        revisionRef.current += 1
                        return queryClient.invalidateQueries({ queryKey: ['brainstorm', brainstormId] })
                      })
                      .catch((error: unknown) => toast.error(errorMessage(error)))
                  }}
                  onInit={setFlowInstance}
                  minZoom={0.16}
                  maxZoom={1.8}
                  proOptions={{ hideAttribution: true }}
                  defaultEdgeOptions={{ type: 'default' }}
                  style={FLOW_STYLE}
                >
                  <Background color="var(--ft-canvas-dot)" gap={24} size={1} />
                  <Controls />
                  <MiniMap
                    pannable
                    zoomable
                    nodeColor={(node) => {
                      const branch = (node.data as FlowNodeData | undefined)?.branch
                      return branch === null || branch === undefined
                        ? 'var(--ft-canvas-minimap-node)'
                        : `var(--ft-branch-${(branch % MINDMAP_BRANCH_COUNT) + 1})`
                    }}
                    maskColor="var(--ft-canvas-minimap-mask)"
                  />
                </ReactFlow>
              </div>
            </div>
          </div>

          <aside
            id="brainstorm-aside"
            className="ft-stormaside"
            hidden={asideCollapsed}
            aria-label="提议、大纲与版本"
          >
            {!asideCollapsed ? (
              <BrainstormProgressCard
                stage={storm.stage}
                drift={detail.drift}
                undo={detail.undo}
                readOnly={readOnly}
                nextVersionNo={(versions[0]?.versionNo ?? 0) + 1}
                onStageChange={(stage) => void updateStage(stage)}
                onUndo={() => void undoLast()}
              />
            ) : null}
            <div className="ts-tabs ft-asidetabs" role="tablist" aria-label="提议、大纲与版本">
              <button
                type="button"
                role="tab"
                id="brainstorm-tab-proposals"
                aria-selected={sidebarTab === 'proposals'}
                aria-controls="brainstorm-panel-proposals"
                className={cn('ts-tab', sidebarTab === 'proposals' && 'ts-tab--active')}
                onClick={() => setSidebarTab('proposals')}
              >
                提议箱{proposalNodes.length > 0 ? ` ${proposalNodes.length}` : ''}
              </button>
              <button
                type="button"
                role="tab"
                id="brainstorm-tab-outline"
                aria-selected={sidebarTab === 'outline'}
                aria-controls="brainstorm-panel-outline"
                className={cn('ts-tab', sidebarTab === 'outline' && 'ts-tab--active')}
                onClick={() => setSidebarTab('outline')}
              >
                大纲
              </button>
              <button
                type="button"
                role="tab"
                id="brainstorm-tab-versions"
                aria-selected={sidebarTab === 'versions'}
                aria-controls="brainstorm-panel-versions"
                className={cn('ts-tab', sidebarTab === 'versions' && 'ts-tab--active')}
                onClick={() => setSidebarTab('versions')}
              >
                版本
              </button>
              <button
                type="button"
                role="tab"
                id="brainstorm-tab-rounds"
                aria-selected={sidebarTab === 'rounds'}
                aria-controls="brainstorm-panel-rounds"
                className={cn('ts-tab', sidebarTab === 'rounds' && 'ts-tab--active')}
                onClick={() => setSidebarTab('rounds')}
              >
                轮次
              </button>
              <button
                type="button"
                role="tab"
                id="brainstorm-tab-trace"
                aria-selected={sidebarTab === 'trace'}
                aria-controls="brainstorm-panel-trace"
                className={cn('ts-tab', sidebarTab === 'trace' && 'ts-tab--active')}
                onClick={() => setSidebarTab('trace')}
              >
                追溯
              </button>
            </div>

            {sidebarTab === 'proposals' ? (
              <div
                className="ft-asidepanel"
                role="tabpanel"
                id="brainstorm-panel-proposals"
                aria-labelledby="brainstorm-tab-proposals"
              >
                <div className="ft-asideinner">
                  <div className="ft-asidnote">
                    <Info className="ts-icon" />
                    <span>外部 AI 通过 MCP / REST 提交的节点会出现在这里，等待你采纳或拒绝。</span>
                  </div>
                  {(similarQuery.data ?? []).length > 0 ? (
                    <div className="ft-asidnote" data-testid="similar-proposals">
                      <Info className="ts-icon" />
                      <div className="grid gap-2">
                        <span>发现 {(similarQuery.data ?? []).length} 组相似提议，仅作为合并提示，不会自动合并。</span>
                        {(similarQuery.data ?? []).map((group) => (
                          <button key={group.join('-')} type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => openMergeGroup(group)}>
                            合并相似组（{group.length} 项）
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {visibleProposalNodes.length === 0 ? (
                    <div className="ts-empty" style={{ padding: 'var(--ts-space-6) var(--ts-space-3)' }}>
                      <span className="ts-empty__icon">
                        <Check className="ts-icon" />
                      </span>
                      <div className="ts-empty__title">没有待处理提议</div>
                      <div className="ts-empty__desc">
                        {proposalNodes.length === 0 ? '外部 AI 提交的节点会出现在这里，等待你采纳或拒绝。' : '当前筛选条件下没有待处理提议。'}
                      </div>
                    </div>
                  ) : (
                    visibleProposalNodes.map((node) => {
                      const parent = node.parentId
                        ? detail.nodes.find((item) => item.id === node.parentId)
                        : null
                      const parentUnavailable = Boolean(node.parentId && parent?.status !== 'accepted')
                      const round = node.roundId ? detail.rounds.find((item) => item.id === node.roundId) : null
                      const hasProposedChildren = detail.nodes.some((item) => item.parentId === node.id && item.status === 'proposed')
                      return (
                        <div key={node.id} className="ft-proposal ft-proposal--proposed" data-testid={`proposal-card-${node.id}`}>
                          <div className="ft-proposal-top">
                            <CanvasBadge tone={NODE_TYPE_TONE[node.type]}>
                              {NODE_TYPE_LABEL[node.type]}
                            </CanvasBadge>
                            <CanvasBadge tone={NODE_STATUS_TONE[node.status]}>
                              {NODE_STATUS_LABEL[node.status]}
                            </CanvasBadge>
                            <span className="ft-proposal-meta">
                              {node.source === 'external' ? '外部 AI' : '用户'}
                            </span>
                          </div>
                          <p className="max-h-60 overflow-y-auto whitespace-pre-wrap">{node.content}</p>
                          <div className="ft-proposal-meta">
                            {round ? `第 ${round.roundNo} 轮 · ${round.title}` : '未分轮'}
                            {node.proposalBatchId ? ` · 批次 ${node.proposalBatchId.slice(0, 8)}` : ''}
                          </div>
                          <div className="ft-proposal-meta">
                            {parent
                              ? `父节点：${truncateText(parent.content, 40)}（${NODE_STATUS_LABEL[parent.status] ?? parent.status}）`
                              : '根节点'}{' '}
                            · {formatShortTime(node.updatedAt)}
                          </div>
                          {parentUnavailable ? (
                            <div
                              className="ft-proposal-meta"
                              style={{ color: 'var(--ts-color-status-warning)' }}
                            >
                              父节点尚未采纳或已被拒绝，暂时不能采纳。请先处理父节点。
                            </div>
                          ) : null}
                          <div className="ft-proposal-actions" aria-label="节点投票">
                            <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" disabled={readOnly} aria-label="减一票" onClick={() => void vote(node, -1)}>− 票</button>
                            <span className="ft-proposal-meta">票数 {node.voteCount}</span>
                            <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" disabled={readOnly} aria-label="加一票" onClick={() => void vote(node, 1)}>＋ 票</button>
                          </div>
                          <div className="ft-proposal-actions">
                            <button
                              type="button"
                              className="ts-btn ts-btn--ghost ts-btn--sm"
                              disabled={readOnly || busyId === node.id}
                              onClick={() => { setRejectReason(''); setRejectDialogNode(node) }}
                            >
                              <X className="ts-icon" />
                              拒绝
                            </button>
                            <button
                              type="button"
                              className="ts-btn ts-btn--secondary ts-btn--sm"
                              disabled={readOnly || busyId === node.id}
                              onClick={() => {
                                setAcceptEditNode(node)
                                setAcceptEditContent(node.content)
                                setAcceptEditType(node.type)
                              }}
                            >
                              编辑后采纳
                            </button>
                            {hasProposedChildren ? (
                              <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" disabled={readOnly || parentUnavailable || busyId === node.id} onClick={() => void acceptSubtree(node)}>
                                一键采纳子树
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="ts-btn ts-btn--primary ts-btn--sm"
                              data-testid={`proposal-accept-${node.id}`}
                              disabled={parentUnavailable || readOnly || busyId === node.id}
                              onClick={() => void acceptNode(node)}
                            >
                              <Check className="ts-icon" />
                              采纳
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                  <div className="ft-asidnote">
                    <Info className="ts-icon" />
                    <span>
                      外部只能提议。采纳、拒绝、定稿、Fork 与生成任务都必须由界面中的用户完成；拒绝提议会级联拒绝其提议后代。
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            {sidebarTab === 'outline' ? (
              <div
                className="ft-asidepanel"
                role="tabpanel"
                id="brainstorm-panel-outline"
                aria-labelledby="brainstorm-tab-outline"
              >
                <div className="ft-asideinner">
                  <div className="ft-proposal-top">
                    <CanvasBadge tone="success">已采纳需求 {acceptedRequirementCount}</CanvasBadge>
                    <span className="ft-proposal-meta">
                      {detail.nodes.length} 个节点 · 待处理 {proposalNodes.length}
                    </span>
                    <button
                      type="button"
                      className="ts-btn ts-btn--ghost ts-btn--sm"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => setCollapsedOutline(new Set())}
                    >
                      全部展开
                    </button>
                  </div>
                  <NodeOutline
                    nodes={visibleNodes}
                    collapsed={collapsedOutline}
                    readOnly={readOnly}
                    onToggle={(id) =>
                      setCollapsedOutline((current) => {
                        const next = new Set(current)
                        if (next.has(id)) next.delete(id)
                        else next.add(id)
                        return next
                      })
                    }
                    onEdit={openEditNode}
                    onMoveUp={(node) => void moveRelative(node, -1)}
                    onMoveDown={(node) => void moveRelative(node, 1)}
                    onMove={(node) => {
                      setMoveDialogNode(node)
                      setMoveParentId(node.parentId ?? '__root__')
                    }}
                    onDelete={(node) => setDeleteDialogNode(node)}
                  />
                </div>
              </div>
            ) : null}

            {sidebarTab === 'versions' ? (
              <div
                className="ft-asidepanel"
                role="tabpanel"
                id="brainstorm-panel-versions"
                aria-labelledby="brainstorm-tab-versions"
              >
                <div className="ft-asideinner">
                  {versions.length === 0 ? (
                    <div className="ts-empty" style={{ padding: 'var(--ts-space-6) var(--ts-space-3)' }}>
                      <span className="ts-empty__icon">
                        <GitFork className="ts-icon" />
                      </span>
                      <div className="ts-empty__title">还没有定稿版本</div>
                      <div className="ts-empty__desc">
                        至少采纳一个需求节点后点击“定稿”，会生成不可变快照。
                      </div>
                    </div>
                  ) : (
                    versions.map((version) => (
                      <div key={version.id} className="ft-version">
                        <div className="ft-version-top">
                          <CanvasBadge tone="info">v{version.versionNo}</CanvasBadge>
                          <strong>不可变快照</strong>
                        </div>
                        <p>
                          {formatDateTime(version.createdAt)} · {version.nodeCount} 个节点
                          {version.note ? ` · ${version.note}` : ''}
                        </p>
                        <div className="ft-version-actions">
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            onClick={() => void openVersion(version.id)}
                          >
                            查看快照
                          </button>
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            onClick={() => { setDiffFromId(version.id); setDiffToId('__draft__'); void compareVersions(version.id) }}
                          >
                            与当前草稿比较
                          </button>
                          <button
                            type="button"
                            className="ts-btn ts-btn--secondary ts-btn--sm"
                            onClick={() => void forkVersion(version.id)}
                          >
                            <GitFork className="ts-icon" />
                            Fork 新头脑风暴
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                  {versions.length > 0 ? (
                    <div className="ft-version">
                      <strong>版本对比</strong>
                      <div className="grid grid-cols-2 gap-2">
                        <select aria-label="对比源版本" className="ft-select" value={diffFromId || versions.at(-1)?.id || ''} onChange={(e) => setDiffFromId(e.target.value)}>
                          {versions.map((v) => <option key={v.id} value={v.id}>v{v.versionNo}</option>)}
                        </select>
                        <select aria-label="对比目标" className="ft-select" value={diffToId} onChange={(e) => setDiffToId(e.target.value)}>
                          <option value="__draft__">当前草稿</option>
                          {versions.map((v) => <option key={v.id} value={v.id}>v{v.versionNo}</option>)}
                        </select>
                      </div>
                      <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => void compareVersions()}>比较所选版本</button>
                    </div>
                  ) : null}
                  <div className="ft-version">
                    <strong>生成批次与任务血缘</strong>
                    {detail.generations.length === 0 ? <p className="ft-tiny ft-muted">还没有生成批次。</p> : null}
                    {[...detail.generations].reverse().map((generation) => (
                      <div key={generation.id} className="ft-proposal">
                        <div className="ft-proposal-top">
                          <CanvasBadge tone="info">v{generation.versionNo ?? '?'}</CanvasBadge>
                          <span className="ft-proposal-meta">{formatDateTime(generation.createdAt)} · 生成 {generation.createdTaskIds.length} 个任务</span>
                        </div>
                        <div className="ft-btnrow">
                          {generation.rootTaskIds.map((taskId, index) =>
                            onOpenTask ? (
                              <a
                                key={taskId}
                                href={`#/tasks/${taskId}`}
                                className="ts-btn ts-btn--ghost ts-btn--sm"
                                onClick={(event) => {
                                  event.preventDefault()
                                  onOpenTask(taskId)
                                }}
                              >
                                {generation.rootTaskIds.length > 1 ? `打开根任务 ${index + 1}` : '打开生成的任务'}
                              </a>
                            ) : (
                              <button
                                key={taskId}
                                type="button"
                                className="ts-btn ts-btn--ghost ts-btn--sm"
                                disabled
                              >
                                {generation.rootTaskIds.length > 1 ? `打开根任务 ${index + 1}` : '打开生成的任务'}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    ))}
                    {detail.links.filter((link) => !link.generationId).length > 0 ? (
                      <p className="ft-tiny ft-muted">另有 {detail.links.filter((link) => !link.generationId).length} 条升级前的历史生成链接已保留。</p>
                    ) : null}
                  </div>

                  <div className="ft-generate">
                    <strong>从版本生成任务</strong>
                    <p>
                      仅已采纳的需求节点生成任务（按需求父子关系嵌套）；需求节点下已采纳的验收节点成为验收标准；其他类型忽略。
                    </p>
                    <Label htmlFor="brainstorm-generate-version">定稿版本</Label>
                    <Select
                      value={generateVersionId}
                      onValueChange={(value) => {
                        setGenerateVersionId(value)
                        setGeneratePreview(null)
                        setGeneratedRootTaskIds([])
                      }}
                      disabled={versions.length === 0}
                    >
                      <SelectTrigger id="brainstorm-generate-version">
                        <SelectValue placeholder="选择版本" />
                      </SelectTrigger>
                      <SelectContent>
                        {versions.map((version) => (
                          <SelectItem key={version.id} value={version.id}>
                            v{version.versionNo} · {version.nodeCount} 个节点
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Label>挂载位置</Label>
                    <TaskSelect
                      tasks={tasksTree}
                      value={generateParentId}
                      onChange={(value) => {
                        setGenerateParentId(value)
                        setGeneratePreview(null)
                      }}
                      includeRoot
                      rootLabel="新建根任务（以风暴标题命名）"
                    />
                    <details>
                      <summary className="ft-small cursor-pointer">可选：逐需求调整标题、优先级、人工复核或跳过</summary>
                      <div className="grid gap-2 pt-2">
                        {acceptedNodesForAdjustments(detail.nodes).map((node) => {
                          const draft = adjustments[node.id] ?? defaultAdjustment()
                          return (
                            <div key={node.id} className="ft-proposal">
                              <label className="flex items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={draft.include}
                                  onChange={(event) => {
                                    setAdjustments({ ...adjustments, [node.id]: { ...draft, include: event.target.checked } })
                                    setGeneratePreview(null)
                                  }}
                                />
                                {truncateText(node.content, 60)}
                              </label>
                              <Input
                                aria-label={`任务标题 ${node.id}`}
                                placeholder="任务标题（默认取内容首行）"
                                value={draft.title}
                                onChange={(event) => {
                                  setAdjustments({ ...adjustments, [node.id]: { ...draft, title: event.target.value } })
                                  setGeneratePreview(null)
                                }}
                              />
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label={`优先级 ${node.id}`}
                                  className="ft-select"
                                  value={draft.priority}
                                  onChange={(event) => {
                                    setAdjustments({ ...adjustments, [node.id]: { ...draft, priority: event.target.value as GenerationAdjustmentDraft['priority'] } })
                                    setGeneratePreview(null)
                                  }}
                                >
                                  {PRIORITY_OPTIONS.map((value) => <option key={value} value={value}>{PRIORITY_TEXT[value]}</option>)}
                                </select>
                                <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                                  <input
                                    type="checkbox"
                                    checked={draft.requireManualReview}
                                    onChange={(event) => {
                                      setAdjustments({ ...adjustments, [node.id]: { ...draft, requireManualReview: event.target.checked } })
                                      setGeneratePreview(null)
                                    }}
                                  />
                                  人工复核
                                </label>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </details>
                    <div className="ft-btnrow">
                      <button
                        type="button"
                        className="ts-btn ts-btn--secondary ts-btn--sm"
                        data-testid="generate-preview"
                        onClick={() => void previewGeneration()}
                        disabled={!generateVersionId || readOnly}
                      >
                        预览生成
                      </button>
                    </div>
                    {generatePreview ? (
                      <div className="ft-version">
                        <div className="ft-version-top">
                          <strong>
                            {generatePreview.mode === 'new_root'
                              ? `将新建根任务「${generatePreview.rootTitle}」`
                              : '将挂到所选父任务下'}
                          </strong>
                          <span className="ft-proposal-meta">
                            忽略 {generatePreview.ignoredNodeCount} 个节点
                          </span>
                        </div>
                        <div className="max-h-64 overflow-y-auto">
                          <PreviewTree nodes={generatePreview.tasks} />
                        </div>
                        {(generatePreview.warnings ?? []).map((warning) => <p key={warning} className="ft-tiny" style={{ color: 'var(--ts-color-status-warning)' }}>{warning}</p>)}
                        <div className="ft-version-actions">
                          <button
                            type="button"
                            className="ts-btn ts-btn--primary ts-btn--sm"
                            data-testid="generate-tasks"
                            onClick={() => void generateTasks()}
                            disabled={saving || readOnly}
                          >
                            {saving ? '生成中…' : '确认生成任务'}
                          </button>
                        </div>
                      </div>
                    ) : null}
                    {generatedRootTaskIds.length > 0 ? (
                      onOpenTask ? (
                        <a
                          href={`#/tasks/${generatedRootTaskIds[0]}`}
                          className="ts-btn ts-btn--secondary ts-btn--sm"
                          onClick={(event) => {
                            event.preventDefault()
                            onOpenTask(generatedRootTaskIds[0]!)
                          }}
                        >
                          打开生成的任务
                        </a>
                      ) : (
                        <button
                          type="button"
                          className="ts-btn ts-btn--secondary ts-btn--sm"
                          disabled
                        >
                          打开生成的任务
                        </button>
                      )
                    ) : null}
                    <p>先预览将创建的任务子树，确认后再写入任务树。外部 AI 不能生成任务。</p>
                  </div>
                </div>
              </div>
            ) : null}
            {sidebarTab === 'rounds' ? (
              <div className="ft-asidepanel" role="tabpanel" id="brainstorm-panel-rounds" aria-labelledby="brainstorm-tab-rounds">
                <div className="ft-asideinner">
                  {detail.rounds.some((round) => !round.closedAt) ? (
                    detail.rounds.filter((round) => !round.closedAt).map((round) => (
                      <div key={round.id} className="ft-version">
                        <div className="ft-version-top">
                          <CanvasBadge tone="info">第 {round.roundNo} 轮</CanvasBadge>
                          <strong>{round.title}</strong>
                        </div>
                        <p className="ft-tiny ft-muted">{ROUND_LENSES.find((lens) => lens.value === round.lens)?.label ?? round.lens}</p>
                        <div className="max-h-56 overflow-y-auto rounded border p-2">
                          <pre className="whitespace-pre-wrap text-xs">{round.prompt}</pre>
                        </div>
                        <div className="ft-btnrow">
                          <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => void copyRoundPrompt(round.prompt)}>
                            <Copy className="ts-icon" />复制本轮提示词
                          </button>
                          <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" disabled={readOnly} onClick={() => void closeRound(round.id)}>结束本轮</button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="ft-version">
                      <strong>开始一轮主持</strong>
                      <p className="ft-tiny ft-muted">选择主持模板，复制提示词给 AI；AI 通过 MCP 用 roundId 提议，提案会归入本轮。</p>
                      <select aria-label="主持模板" className="ft-select" value={roundLens} onChange={(event) => setRoundLens(event.target.value as BrainstormRoundLens)}>
                        {ROUND_LENSES.map((lens) => <option key={lens.value} value={lens.value}>{lens.label}</option>)}
                      </select>
                      <Input aria-label="轮次标题" placeholder="轮次标题（可选）" value={roundTitle} onChange={(event) => setRoundTitle(event.target.value)} />
                      <button type="button" className="ts-btn ts-btn--primary ts-btn--sm" disabled={readOnly} onClick={() => void startRound()}>开始本轮</button>
                    </div>
                  )}
                  {detail.rounds.filter((round) => round.closedAt).length > 0 ? (
                    <div className="ft-version">
                      <strong>轮次复盘</strong>
                      {[...detail.rounds].filter((round) => round.closedAt).reverse().map((round) => {
                        const nodes = detail.nodes.filter((node) => node.roundId === round.id)
                        const count = (status: string) => nodes.filter((node) => node.status === status).length
                        const topVotes = [...nodes].sort((a, b) => b.voteCount - a.voteCount).slice(0, 3).filter((n) => n.voteCount > 0)
                        return (
                          <div key={round.id} className="ft-proposal">
                            <div className="ft-proposal-top"><strong>第 {round.roundNo} 轮 · {round.title}</strong><span className="ft-proposal-meta">{formatShortTime(round.closedAt!)}</span></div>
                            <span className="ft-proposal-meta">待处理 {count('proposed')} · 已采纳 {count('accepted')} · 已拒绝 {count('rejected')} · 已合并 {count('merged')}</span>
                            {topVotes.map((node) => <span key={node.id} className="ft-proposal-meta">票 {node.voteCount} · {truncateText(node.content, 50)}</span>)}
                          </div>
                        )
                      })}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
            {sidebarTab === 'trace' ? (
              <div className="ft-asidepanel" role="tabpanel" id="brainstorm-panel-trace" aria-labelledby="brainstorm-tab-trace">
                <div className="ft-asideinner">
                  {traceQuery.isLoading ? <div className="ts-empty">加载追溯…</div> : null}
                  {traceQuery.isError ? <div className="ts-empty">加载追溯失败：{errorMessage(traceQuery.error)}</div> : null}
                  {traceQuery.data ? (
                    <>
                      <div className="ft-asidnote">
                        需求 {traceQuery.data.totals.requirements} · 关联任务 {traceQuery.data.totals.tasks} · 已完成 {traceQuery.data.totals.completed}
                      </div>
                      {traceQuery.data.requirements.map((requirement) => (
                        <div key={requirement.nodeId} className="ft-proposal">
                          <div className="ft-proposal-top">
                            <strong>{truncateText(requirement.title, 60)}</strong>
                            <CanvasBadge tone={NODE_STATUS_TONE[requirement.nodeStatus]}>{NODE_STATUS_LABEL[requirement.nodeStatus]}</CanvasBadge>
                          </div>
                          {requirement.tasks.length === 0 ? <span className="ft-proposal-meta">尚未生成任务</span> : null}
                          {requirement.tasks.map((task) =>
                            onOpenTask ? (
                              <a
                                key={`${task.taskId}-${task.versionId}`}
                                href={`#/tasks/${task.taskId}`}
                                className="ft-proposal-meta text-left"
                                onClick={(event) => {
                                  event.preventDefault()
                                  onOpenTask(task.taskId)
                                }}
                              >
                                任务：{truncateText(task.title, 50)} · {task.status} · 验收 {task.criteriaPassed}/{task.criteriaTotal} · v{task.versionNo ?? '?'} · {task.latestAcceptancePassed === null ? '未验收' : task.latestAcceptancePassed ? '最近验收通过' : '最近验收未通过'}
                              </a>
                            ) : (
                              <button
                                key={`${task.taskId}-${task.versionId}`}
                                type="button"
                                className="ft-proposal-meta text-left"
                                disabled
                              >
                                任务：{truncateText(task.title, 50)} · {task.status} · 验收 {task.criteriaPassed}/{task.criteriaTotal} · v{task.versionNo ?? '?'} · {task.latestAcceptancePassed === null ? '未验收' : task.latestAcceptancePassed ? '最近验收通过' : '最近验收未通过'}
                              </button>
                            )
                          )}
                        </div>
                      ))}
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      </div>

      <Dialog
        open={Boolean(nodeDialog)}
        onOpenChange={(open) => {
          if (!open) setNodeDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{nodeDialog?.mode === 'edit' ? '编辑节点' : '添加节点'}</DialogTitle>
            <DialogDescription>
              {nodeDialog?.mode === 'edit'
                ? '修改节点类型或内容；旧定稿快照保持不变，草稿偏离会在顶部单独显示。'
                : '用户新建的节点默认为已采纳；新节点只能挂在根节点或已采纳节点下。'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>节点类型</Label>
                <Select value={nodeType} onValueChange={(value) => setNodeType(value as BrainstormNodeType)}>
                  <SelectTrigger data-testid="brainstorm-node-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(NODE_TYPE_LABEL) as BrainstormNodeType[]).map((type) => (
                      <SelectItem key={type} value={type}>
                        {NODE_TYPE_LABEL[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>父节点</Label>
                {nodeDialog?.mode === 'edit' ? (
                  <div className="flex h-9 items-center rounded-md border border-input bg-muted/30 px-3 text-xs text-muted-foreground">
                    {collapsedParent ? truncateText(collapsedParent, 30) : '根节点'}
                  </div>
                ) : (
                  <Select
                    value={nodeDialog?.parentId ?? '__root__'}
                    onValueChange={(value) =>
                      setNodeDialog((current) =>
                        current ? { ...current, parentId: value === '__root__' ? null : value } : current
                      )
                    }
                  >
                    <SelectTrigger data-testid="brainstorm-node-parent">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__root__">根节点</SelectItem>
                      {acceptedNodes.map((node) => (
                        <SelectItem key={node.id} value={node.id}>
                          {NODE_TYPE_LABEL[node.type]} · {truncateText(node.content, 40)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="brainstorm-node-content">内容</Label>
              <Textarea
                id="brainstorm-node-content"
                rows={6}
                placeholder="写下问题、回答、需求描述、验收要点、约束或风险。"
                value={nodeContent}
                onChange={(event) => setNodeContent(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              onClick={() => setNodeDialog(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              onClick={() => void saveNode()}
              disabled={saving}
            >
              {saving ? '保存中…' : nodeDialog?.mode === 'edit' ? '保存节点' : '创建节点'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={finalizeOpen} onOpenChange={setFinalizeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>定稿头脑风暴</DialogTitle>
            <DialogDescription>
              定稿会保存当前节点图的不可变版本 v{(versions[0]?.versionNo ?? 0) + 1}。至少需要一个已采纳的需求节点。
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/20 p-3 text-sm">
              <CanvasBadge tone={acceptedRequirementCount > 0 ? 'success' : 'danger'}>
                已采纳需求 {acceptedRequirementCount}
              </CanvasBadge>
              {acceptedRequirementCount === 0 ? (
                <span className="text-xs text-muted-foreground">尚不能定稿，请先采纳需求节点。</span>
              ) : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="finalize-note">版本备注（可选）</Label>
              <Input
                id="finalize-note"
                placeholder="例如：第一版范围确认"
                value={finalizeNote}
                onChange={(event) => setFinalizeNote(event.target.value)}
              />
            </div>
            {detail.readiness.blockers.length > 0 || detail.readiness.warnings.length > 0 ? (
              <div className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs" data-testid="brainstorm-readiness">
                <strong>定稿准备度</strong>
                {detail.readiness.blockers.map((issue) => <p key={`${issue.code}-${issue.nodeId ?? 'x'}`} style={{ color: 'var(--ts-color-status-danger)' }}>阻断：{issue.message}</p>)}
                {detail.readiness.warnings.map((issue) => <p key={`${issue.code}-${issue.nodeId ?? 'x'}-${issue.message}`} style={{ color: 'var(--ts-color-status-warning)' }}>提示：{issue.message}</p>)}
                {detail.readiness.warnings.length > 0 ? (
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={acknowledgeWarnings} onChange={(event) => setAcknowledgeWarnings(event.target.checked)} />
                    <span>我已阅读以上提示，仍然按当前草稿定稿。</span>
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              onClick={() => setFinalizeOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary ts-btn--sm"
              data-testid="brainstorm-finalize-confirm"
              onClick={() => void finalize()}
              disabled={
                saving ||
                acceptedRequirementCount === 0 ||
                !detail.readiness.canFinalize ||
                (detail.readiness.warnings.length > 0 && !acknowledgeWarnings)
              }
            >
              {saving ? '定稿中…' : '生成定稿版本'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(acceptEditNode)} onOpenChange={(open) => { if (!open) setAcceptEditNode(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>编辑后采纳</DialogTitle><DialogDescription>原提议内容与最终采纳内容都会保留在审计记录中。</DialogDescription></DialogHeader>
          <div className="grid gap-3">
            <Label>节点类型</Label>
            <select aria-label="采纳节点类型" className="ft-select" value={acceptEditType} onChange={(event) => setAcceptEditType(event.target.value as BrainstormNodeType)}>
              {(Object.keys(NODE_TYPE_LABEL) as BrainstormNodeType[]).map((type) => <option key={type} value={type}>{NODE_TYPE_LABEL[type]}</option>)}
            </select>
            <Label htmlFor="accept-edit-content">采纳内容</Label>
            <Textarea id="accept-edit-content" rows={8} value={acceptEditContent} onChange={(event) => setAcceptEditContent(event.target.value)} />
          </div>
          <DialogFooter>
            <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => setAcceptEditNode(null)}>取消</button>
            <button type="button" className="ts-btn ts-btn--primary ts-btn--sm" disabled={!acceptEditContent.trim() || busyId === acceptEditNode?.id} onClick={() => void acceptEdit()}>确认编辑并采纳</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(rejectDialogNode)} onOpenChange={(open) => { if (!open) setRejectDialogNode(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>拒绝提议</DialogTitle><DialogDescription>拒绝会级联拒绝其待处理后代。拒绝原因可选，会随节点保留。</DialogDescription></DialogHeader>
          <Textarea aria-label="拒绝原因" rows={4} placeholder="拒绝原因（可选）" value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} />
          <DialogFooter>
            <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => setRejectDialogNode(null)}>取消</button>
            <button type="button" className="ts-btn ts-btn--primary ts-btn--sm" disabled={busyId === rejectDialogNode?.id} onClick={() => void rejectWithReason()}>确认拒绝</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(versionView)} onOpenChange={(open) => { if (!open) setVersionView(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>版本 v{versionView?.versionNo} 不可变快照</DialogTitle>
            <DialogDescription>只读查看；快照保存于 {versionView ? formatDateTime(versionView.createdAt) : ''}。</DialogDescription>
          </DialogHeader>
          <div className="max-h-96 grid gap-2 overflow-y-auto">
            {versionView?.snapshot.nodes.map((node) => (
              <div key={node.id} className="ft-proposal">
                <div className="ft-proposal-top"><CanvasBadge tone={NODE_TYPE_TONE[node.type]}>{NODE_TYPE_LABEL[node.type]}</CanvasBadge><CanvasBadge tone={NODE_STATUS_TONE[node.status]}>{NODE_STATUS_LABEL[node.status]}</CanvasBadge></div>
                <p className="whitespace-pre-wrap text-xs">{node.content}</p>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(diffData)} onOpenChange={(open) => { if (!open) setDiffData(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>版本差异</DialogTitle><DialogDescription>对比只读，不改变任一快照与草稿。</DialogDescription></DialogHeader>
          {diffData ? (
            <div className="max-h-96 grid gap-2 overflow-y-auto text-xs">
              <strong>新增 {diffData.added.length} · 移除 {diffData.removed.length} · 修改 {diffData.modified.length}</strong>
              {diffData.added.map((node) => <div key={`add-${node.id}`} className="ft-proposal"><strong>新增 · {NODE_TYPE_LABEL[node.type]}</strong><p>{truncateText(node.content, 240)}</p></div>)}
              {diffData.removed.map((node) => <div key={`rm-${node.id}`} className="ft-proposal"><strong>移除 · {NODE_TYPE_LABEL[node.type]}</strong><p className="line-through">{truncateText(node.content, 240)}</p></div>)}
              {diffData.modified.map((change) => (
                <div key={`mod-${change.nodeId}`} className="ft-proposal">
                  <strong>修改 · {change.fields.join(' / ')}</strong>
                  <p>原：{truncateText(change.before.content, 160)}</p>
                  <p>新：{truncateText(change.after.content, 160)}</p>
                  <span className="ft-proposal-meta">{change.before.type} → {change.after.type} · {change.before.status} → {change.after.status}</span>
                </div>
              ))}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(moveDialogNode)} onOpenChange={(open) => { if (!open) setMoveDialogNode(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>移动节点</DialogTitle><DialogDescription>只能把已采纳节点移动到根节点或其他已采纳节点下；不能移动到自身或后代下。</DialogDescription></DialogHeader>
          <Label>目标父节点</Label>
          <select aria-label="移动目标父节点" className="ft-select" value={moveParentId} onChange={(event) => setMoveParentId(event.target.value)}>
            <option value="__root__">根节点</option>
            {acceptedNodes.filter((node) => node.id !== moveDialogNode?.id).map((node) => <option key={node.id} value={node.id}>{NODE_TYPE_LABEL[node.type]} · {truncateText(node.content, 40)}</option>)}
          </select>
          <DialogFooter>
            <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => setMoveDialogNode(null)}>取消</button>
            <button type="button" className="ts-btn ts-btn--primary ts-btn--sm" onClick={() => void submitMove()}>确认移动</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleteDialogNode)} onOpenChange={(open) => { if (!open) setDeleteDialogNode(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>软删除节点</DialogTitle><DialogDescription>会连同其存活后代一起从草稿隐藏；历史版本与任务溯源保留，可立即撤销。之后任何节点变更可能使撤销失效。</DialogDescription></DialogHeader>
          <p className="text-sm">{deleteDialogNode ? truncateText(deleteDialogNode.content, 160) : ''}</p>
          <DialogFooter>
            <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => setDeleteDialogNode(null)}>取消</button>
            <button type="button" className="ts-btn ts-btn--danger ts-btn--sm" disabled={busyId === deleteDialogNode?.id} onClick={() => void confirmDelete()}>确认删除</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(mergeGroup)} onOpenChange={(open) => { if (!open) setMergeGroup(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>合并相似提议</DialogTitle><DialogDescription>选择主提议；其他提议会标记为已合并并转挂待处理子节点。可先修正合并后的正文。</DialogDescription></DialogHeader>
          {mergeGroup ? (
            <div className="grid gap-3">
              <Label>主提议</Label>
              <select aria-label="合并主提议" className="ft-select" value={mergeTargetId} onChange={(event) => setMergeTargetId(event.target.value)}>
                {mergeGroup.map((id) => {
                  const node = detail.nodes.find((item) => item.id === id)
                  return node ? <option key={id} value={id}>{truncateText(node.content, 60)}</option> : null
                })}
              </select>
              <Label htmlFor="merge-content">合并后的正文</Label>
              <Textarea id="merge-content" rows={7} value={mergeContent} onChange={(event) => setMergeContent(event.target.value)} />
            </div>
          ) : null}
          <DialogFooter>
            <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => setMergeGroup(null)}>取消</button>
            <button type="button" className="ts-btn ts-btn--primary ts-btn--sm" disabled={!mergeGroup || mergeGroup.length < 2 || !mergeTargetId} onClick={() => void submitMerge()}>确认合并</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
