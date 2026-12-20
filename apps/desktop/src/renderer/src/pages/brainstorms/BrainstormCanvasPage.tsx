import { Fragment, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dagre from 'dagre'
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes
} from '@xyflow/react'
import {
  Archive,
  ArrowLeft,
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
  Pencil,
  Plus,
  RotateCcw,
  TriangleAlert,
  User,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  BrainstormGenerationPreview,
  BrainstormNode,
  BrainstormNodeType,
  BrainstormStage,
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
import { errorMessage, formatDateTime, formatShortTime, truncateText } from '@/lib/format'
import { BRAINSTORM_STATUS_LABEL, NODE_STATUS_LABEL, NODE_TYPE_LABEL, STAGE_LABEL } from '@/lib/labels'
import { cn } from '@/lib/utils'

const NODE_ICON: Record<BrainstormNodeType, typeof Lightbulb> = {
  idea: Lightbulb,
  question: CircleHelp,
  answer: MessageSquare,
  requirement: ListChecks,
  acceptance: CheckSquare,
  constraint: Lock,
  risk: TriangleAlert
}

const STAGES: BrainstormStage[] = ['idea', 'clarify', 'structure', 'finalized']

const STAGE_TONE: Record<BrainstormStage, CanvasTone> = {
  idea: 'neutral',
  clarify: 'warning',
  structure: 'info',
  finalized: 'success'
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
  rejected: 'danger'
}

const FLOW_STYLE = {
  '--xy-background-color': 'var(--ts-color-bg-canvas)',
  '--xy-background-pattern-color': 'var(--ts-color-border-default)',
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
  '--xy-minimap-background-color': 'var(--ts-color-bg-surface)',
  '--xy-minimap-mask-background-color': 'var(--ts-color-overlay-scrim)',
  '--xy-minimap-node-background-color': 'var(--ts-color-border-strong)',
  '--xy-edge-stroke': 'var(--ts-color-border-strong)',
  '--xy-handle-background-color': 'var(--ts-color-action-primary)',
  '--xy-handle-border-color': 'var(--ts-color-bg-surface)',
  '--xy-selection-background-color': 'var(--ts-color-status-info-bg)',
  '--xy-selection-border': '1px dotted var(--ts-color-border-focus)'
} as unknown as CSSProperties

interface FlowNodeData {
  [key: string]: unknown
  node: BrainstormNode
  onAccept?: (node: BrainstormNode) => void
  onReject?: (node: BrainstormNode) => void
  onEdit?: (node: BrainstormNode) => void
}

type FlowNode = Node<FlowNodeData, 'brainstorm'>

function BrainstormNodeCard({ data, selected }: NodeProps<FlowNode>) {
  const node = data.node
  const Icon = NODE_ICON[node.type] ?? Lightbulb
  return (
    <div className="flow-node" data-status={node.status} data-selected={selected ? 'true' : 'false'}>
      <Handle type="target" position={Position.Top} className="!size-2 !border-0" />
      <div className="p-3">
        <div className="ft-node-top">
          <CanvasBadge tone={NODE_TYPE_TONE[node.type]}>
            <Icon className="size-3" />
            {NODE_TYPE_LABEL[node.type]}
          </CanvasBadge>
          <CanvasBadge tone={NODE_STATUS_TONE[node.status]}>{NODE_STATUS_LABEL[node.status]}</CanvasBadge>
        </div>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-snug text-foreground">
          {truncateText(node.content, 220)}
        </p>
        <div className="ft-node-foot mt-2 flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1">
            {node.source === 'external' ? <MessageCircle className="ts-icon" /> : <User className="ts-icon" />}
            <span className="truncate">
              {node.source === 'external' ? '外部 AI 提议' : '用户'} · {formatShortTime(node.updatedAt)}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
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
      <Handle type="source" position={Position.Bottom} className="!size-2 !border-0" />
    </div>
  )
}

const nodeTypes: NodeTypes = { brainstorm: BrainstormNodeCard as unknown as NodeTypes['brainstorm'] }

function layoutPositions(nodes: BrainstormNode[]): Map<string, { x: number; y: number }> {
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({ rankdir: 'TB', nodesep: 48, ranksep: 84, marginx: 32, marginy: 32 })
  const nodeIds = new Set(nodes.map((node) => node.id))
  for (const node of nodes) {
    graph.setNode(node.id, { width: 300, height: 170 })
  }
  for (const node of nodes) {
    if (node.parentId && nodeIds.has(node.parentId)) graph.setEdge(node.parentId, node.id)
  }
  dagre.layout(graph)
  const positions = new Map<string, { x: number; y: number }>()
  for (const node of nodes) {
    const laidOut = graph.node(node.id) as { x?: number; y?: number } | undefined
    positions.set(node.id, {
      x: (laidOut?.x ?? 0) - 150,
      y: (laidOut?.y ?? 0) - 85
    })
  }
  return positions
}

function buildEdges(nodes: BrainstormNode[]): Edge[] {
  const ids = new Set(nodes.map((node) => node.id))
  return nodes
    .filter((node) => node.parentId && ids.has(node.parentId))
    .map((node) => {
      const proposed = node.status === 'proposed'
      const color = proposed ? 'var(--ts-color-status-warning)' : 'var(--ts-color-border-strong)'
      return {
        id: `edge-${node.parentId}-${node.id}`,
        source: node.parentId as string,
        target: node.id,
        type: 'smoothstep',
        style: {
          stroke: color,
          strokeWidth: 1.5,
          ...(proposed ? { strokeDasharray: '4 4' } : {})
        },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 }
      }
    })
}

function buildNodes(
  nodes: BrainstormNode[],
  callbacks: Pick<FlowNodeData, 'onAccept' | 'onReject' | 'onEdit'>
): FlowNode[] {
  const autoPositions = layoutPositions(nodes)
  return nodes.map((node) => {
    const auto = autoPositions.get(node.id) ?? { x: 0, y: 0 }
    const position =
      node.positionX !== null && node.positionY !== null
        ? { x: node.positionX, y: node.positionY }
        : auto
    return {
      id: node.id,
      type: 'brainstorm',
      position,
      data: { node, ...callbacks },
      draggable: true,
      selectable: true
    }
  })
}

function NodeOutline({
  nodes,
  collapsed,
  onToggle,
  onEdit
}: {
  nodes: BrainstormNode[]
  collapsed: Set<string>
  onToggle: (id: string) => void
  onEdit: (node: BrainstormNode) => void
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

export function BrainstormCanvasPage() {
  const { brainstormId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [sidebarTab, setSidebarTab] = useState<'proposals' | 'outline' | 'versions'>('proposals')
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

  const detailQuery = useQuery({
    queryKey: ['brainstorm', brainstormId],
    queryFn: () => window.flowtask.brainstorm.get({ brainstormId: brainstormId as string }),
    enabled: Boolean(brainstormId)
  })
  const treeQuery = useQuery({
    queryKey: ['tasks', 'tree'],
    queryFn: () => window.flowtask.tasks.tree({ maxDepth: 100 })
  })
  const detail = detailQuery.data
  const tasksTree: TaskTreeNode[] = treeQuery.data ?? []

  const acceptNode = async (node: BrainstormNode) => {
    if (!brainstormId) return
    try {
      await window.flowtask.brainstorm.acceptNode({ brainstormId, nodeId: node.id })
      await queryClient.invalidateQueries()
      toast.success('提议已采纳')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const rejectNode = async (node: BrainstormNode) => {
    if (!brainstormId) return
    try {
      await window.flowtask.brainstorm.rejectNode({ brainstormId, nodeId: node.id })
      await queryClient.invalidateQueries()
      toast.success('提议已拒绝')
    } catch (error) {
      toast.error(errorMessage(error))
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
    setNodes(buildNodes(detail.nodes, callbacks))
    setEdges(buildEdges(detail.nodes))
  }, [detail])

  useEffect(() => {
    if (!detail) return
    if (detail.versions.length === 0) {
      setGenerateVersionId('')
      return
    }
    if (!detail.versions.some((version) => version.id === generateVersionId)) {
      setGenerateVersionId(detail.versions[0]?.id ?? '')
    }
  }, [detail, generateVersionId])

  const proposalNodes = useMemo(
    () => (detail?.nodes ?? []).filter((node) => node.status === 'proposed'),
    [detail]
  )
  const acceptedRequirementCount = useMemo(
    () => (detail?.nodes ?? []).filter((node) => node.status === 'accepted' && node.type === 'requirement').length,
    [detail]
  )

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
            <Link to="/brainstorms" className="ts-btn ts-btn--secondary ts-btn--sm">
              <ArrowLeft className="ts-icon" />
              返回头脑风暴
            </Link>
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
    return (
      <div className="ft-content h-full">
        <div className="ft-card">
          <div className="ts-empty">
            <span className="ts-empty__icon">
              <TriangleAlert className="ts-icon" />
            </span>
            <div className="ts-empty__title">加载失败</div>
            <div className="ts-empty__desc">
              {detailQuery.error ? errorMessage(detailQuery.error) : '头脑风暴不存在'}
            </div>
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
    )
  }
  const storm = detail.brainstorm

  const updateStage = async (stage: BrainstormStage) => {
    if (stage === 'finalized') {
      setFinalizeOpen(true)
      return
    }
    if (storm.stage === stage) return
    try {
      await window.flowtask.brainstorm.update({ brainstormId: storm.id, stage })
      await queryClient.invalidateQueries()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const toggleArchive = async () => {
    try {
      await window.flowtask.brainstorm.update({
        brainstormId: storm.id,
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
    if (!nodeContent.trim()) {
      toast.error('请输入节点内容')
      return
    }
    setSaving(true)
    try {
      if (nodeDialog.mode === 'create') {
        await window.flowtask.brainstorm.createNode({
          brainstormId: storm.id,
          parentId: nodeDialog.parentId,
          type: nodeType,
          content: nodeContent
        })
        toast.success('节点已创建')
      } else if (nodeDialog.node) {
        await window.flowtask.brainstorm.updateNode({
          brainstormId: storm.id,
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
      const version = await window.flowtask.brainstorm.finalize({
        brainstormId: storm.id,
        note: finalizeNote.trim() || undefined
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
      const forked = await window.flowtask.brainstorm.fork({ versionId })
      await queryClient.invalidateQueries()
      toast.success('已从版本 fork 新头脑风暴')
      navigate(`/brainstorms/${forked.brainstorm.id}`)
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
      const preview = await window.flowtask.brainstorm.generatePreview({
        brainstormId: storm.id,
        versionId: generateVersionId,
        parentTaskId: generateParentId
      })
      setGeneratePreview(preview)
      setGeneratedRootTaskIds([])
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const generateTasks = async () => {
    if (!generatePreview || !generateVersionId) return
    setSaving(true)
    try {
      const result = await window.flowtask.brainstorm.generateTasks({
        brainstormId: storm.id,
        versionId: generateVersionId,
        parentTaskId: generateParentId
      })
      await queryClient.invalidateQueries()
      setGeneratedRootTaskIds(result.rootTaskIds)
      setGeneratePreview(null)
      toast.success(`已生成 ${result.createdTaskIds.length} 个任务`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const acceptedNodes = detail.nodes.filter((node) => node.status === 'accepted')
  const collapsedParent =
    nodeDialog?.mode === 'edit' && nodeDialog.node?.parentId
      ? detail.nodes.find((node) => node.id === nodeDialog.node?.parentId)?.content
      : null

  return (
    <div className="ft-content ft-content--flush h-full">
      <div className="ft-stormpage">
        <div className="ft-stormhead">
          <div>
            <Link to="/brainstorms" className="ft-backlink">
              <ArrowLeft className="ts-icon" />
              返回头脑风暴
            </Link>
            <div className="ft-stormhead-title">
              <h2>{storm.title}</h2>
              <CanvasBadge tone={STAGE_TONE[storm.stage]}>{STAGE_LABEL[storm.stage]}</CanvasBadge>
              <CanvasBadge tone={storm.status === 'active' ? 'success' : 'neutral'}>
                {BRAINSTORM_STATUS_LABEL[storm.status]}
              </CanvasBadge>
            </div>
            <p className="ft-stormhead-desc">
              {truncateText(storm.seedIdea, 240)} 外部 AI 只能提议，以下正式内容均由用户采纳。
            </p>
          </div>
          <div className="ft-btnrow">
            <button
              type="button"
              className="ts-btn ts-btn--secondary ts-btn--sm"
              data-testid="brainstorm-add-node"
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
              disabled={acceptedRequirementCount === 0}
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
          </div>
        </div>

        <div className="ft-stages2" aria-label="阶段：想法 → 澄清 → 结构化 → 定稿">
          {STAGES.map((stage, index) => {
            const active = storm.stage === stage
            const passed = STAGES.indexOf(storm.stage) >= index
            return (
              <Fragment key={stage}>
                <button
                  type="button"
                  className={cn(
                    'ft-stagepill',
                    active ? 'ft-stagepill--active' : passed ? 'ft-stagepill--done' : undefined
                  )}
                  aria-current={active ? 'step' : undefined}
                  onClick={() => void updateStage(stage)}
                >
                  {STAGE_LABEL[stage]}
                </button>
                {index < STAGES.length - 1 ? <ChevronRight className="ts-icon" /> : null}
              </Fragment>
            )
          })}
          <span className="ft-stage-note">
            阶段由人推进，提示而非强制门禁；定稿会生成不可变版本 v
            {(detail.versions[0]?.versionNo ?? 0) + 1}。
          </span>
        </div>

        {/* 画布设计在窄窗口会隐藏侧栏；这里保留 320px 侧栏，确保提议、大纲与版本操作始终可达。 */}
        <div className="ft-stormbody" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px' }}>
          <div className="ft-graphscroll">
            <div className="ft-graphwrap">
              <div className="relative min-h-0 min-w-0 flex-1">
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onNodeDragStop={(_event, node) => {
                    void window.flowtask.brainstorm
                      .updateNode({
                        brainstormId: storm.id,
                        nodeId: node.id,
                        positionX: node.position.x,
                        positionY: node.position.y
                      })
                      .catch((error: unknown) => toast.error(errorMessage(error)))
                  }}
                  fitView
                  fitViewOptions={{ padding: 0.25 }}
                  minZoom={0.2}
                  maxZoom={1.8}
                  proOptions={{ hideAttribution: true }}
                  defaultEdgeOptions={{ type: 'smoothstep' }}
                  style={FLOW_STYLE}
                >
                  <Background color="var(--ts-color-border-default)" gap={24} size={1} />
                  <Controls />
                  <MiniMap
                    pannable
                    zoomable
                    nodeColor={() => 'var(--ts-color-border-strong)'}
                    maskColor="var(--ts-color-overlay-scrim)"
                  />
                </ReactFlow>
              </div>
            </div>
            <div className="ft-graphfoot">
              <Info className="ts-icon" />
              <span>
                虚线节点来自外部 AI 提议；采纳后才进入正式内容，拒绝会级联拒绝其提议后代。节点可拖拽，位置会自动保存。
              </span>
            </div>
          </div>

          <aside className="ft-stormaside" style={{ display: 'flex' }} aria-label="提议、大纲与版本">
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
                  {proposalNodes.length === 0 ? (
                    <div className="ts-empty" style={{ padding: 'var(--ts-space-6) var(--ts-space-3)' }}>
                      <span className="ts-empty__icon">
                        <Check className="ts-icon" />
                      </span>
                      <div className="ts-empty__title">没有待处理提议</div>
                      <div className="ts-empty__desc">
                        外部 AI 提交的节点会出现在这里，等待你采纳或拒绝。
                      </div>
                    </div>
                  ) : (
                    proposalNodes.map((node) => {
                      const parent = node.parentId
                        ? detail.nodes.find((item) => item.id === node.parentId)
                        : null
                      const parentUnavailable = Boolean(node.parentId && parent?.status !== 'accepted')
                      return (
                        <div key={node.id} className="ft-proposal ft-proposal--proposed">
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
                          <p>{truncateText(node.content, 400)}</p>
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
                          <div className="ft-proposal-actions">
                            <button
                              type="button"
                              className="ts-btn ts-btn--ghost ts-btn--sm"
                              onClick={() => void rejectNode(node)}
                            >
                              <X className="ts-icon" />
                              拒绝
                            </button>
                            <button
                              type="button"
                              className="ts-btn ts-btn--primary ts-btn--sm"
                              data-testid={`proposal-accept-${node.id}`}
                              disabled={parentUnavailable}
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
                    nodes={detail.nodes}
                    collapsed={collapsedOutline}
                    onToggle={(id) =>
                      setCollapsedOutline((current) => {
                        const next = new Set(current)
                        if (next.has(id)) next.delete(id)
                        else next.add(id)
                        return next
                      })
                    }
                    onEdit={openEditNode}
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
                  {detail.versions.length === 0 ? (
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
                    detail.versions.map((version) => (
                      <div key={version.id} className="ft-version">
                        <div className="ft-version-top">
                          <CanvasBadge tone="info">v{version.versionNo}</CanvasBadge>
                          <strong>不可变快照</strong>
                        </div>
                        <p>
                          {formatDateTime(version.createdAt)} · {version.snapshot.nodes.length} 个节点
                          {version.note ? ` · ${version.note}` : ''}
                        </p>
                        <div className="ft-version-actions">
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
                      disabled={detail.versions.length === 0}
                    >
                      <SelectTrigger id="brainstorm-generate-version">
                        <SelectValue placeholder="选择版本" />
                      </SelectTrigger>
                      <SelectContent>
                        {detail.versions.map((version) => (
                          <SelectItem key={version.id} value={version.id}>
                            v{version.versionNo} · {version.snapshot.nodes.length} 个节点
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
                    <div className="ft-btnrow">
                      <button
                        type="button"
                        className="ts-btn ts-btn--secondary ts-btn--sm"
                        data-testid="generate-preview"
                        onClick={() => void previewGeneration()}
                        disabled={!generateVersionId}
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
                        <div className="ft-version-actions">
                          <button
                            type="button"
                            className="ts-btn ts-btn--primary ts-btn--sm"
                            data-testid="generate-tasks"
                            onClick={() => void generateTasks()}
                            disabled={saving}
                          >
                            {saving ? '生成中…' : '确认生成任务'}
                          </button>
                        </div>
                      </div>
                    ) : null}
                    {generatedRootTaskIds.length > 0 ? (
                      <Link
                        to={`/tasks/${generatedRootTaskIds[0]}`}
                        className="ts-btn ts-btn--secondary ts-btn--sm"
                      >
                        打开生成的任务
                      </Link>
                    ) : null}
                    <p>先预览将创建的任务子树，确认后再写入任务树。外部 AI 不能生成任务。</p>
                  </div>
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
                ? '修改节点类型或内容；已定稿风暴的正式内容变更会把阶段提示回结构化。'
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
              定稿会保存当前节点图的不可变版本 v{(detail.versions[0]?.versionNo ?? 0) + 1}。至少需要一个已采纳的需求节点。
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
              onClick={() => void finalize()}
              disabled={saving || acceptedRequirementCount === 0}
            >
              {saving ? '定稿中…' : '生成定稿版本'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
