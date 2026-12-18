import { useEffect, useMemo, useState, type ReactNode } from 'react'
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
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  GitFork,
  Lightbulb,
  ListChecks,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  TriangleAlert,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  BrainstormNode,
  BrainstormNodeType,
  BrainstormStage,
  BrainstormGenerationPreview,
  TaskTreeNode
} from '@flowtask/contracts'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/EmptyState'
import {
  BrainstormStatusBadge,
  NodeStatusBadge,
  NodeTypeBadge,
  StageBadge
} from '@/components/common/Badges'
import { TaskSelect } from '@/components/common/TaskSelect'
import { errorMessage, formatDateTime, truncateText } from '@/lib/format'
import { NODE_STATUS_LABEL, NODE_TYPE_LABEL, STAGE_LABEL } from '@/lib/labels'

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
      <Handle type="target" position={Position.Top} className="!size-2 !border-0 !bg-primary" />
      <div className="p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon className="size-3.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold">{NODE_TYPE_LABEL[node.type]}</div>
              <div className="text-[10px] text-muted-foreground">{node.source === 'external' ? '外部来源' : '用户创建'}</div>
            </div>
          </div>
          <NodeStatusBadge status={node.status} />
        </div>
        <div className="mt-2 whitespace-pre-wrap text-sm leading-snug text-foreground">
          {truncateText(node.content, 220)}
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted-foreground">{formatDateTime(node.updatedAt)}</span>
          <div className="flex items-center gap-1">
            {node.status === 'proposed' ? (
              <>
                <button
                  type="button"
                  className="rounded-md p-1 text-emerald-600 hover:bg-emerald-500/10"
                  title="采纳"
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
                  className="rounded-md p-1 text-red-600 hover:bg-red-500/10"
                  title="拒绝"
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
              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              title="编辑节点"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                data.onEdit?.(node)
              }}
            >
              <Pencil className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
      <Handle type="source" position={Position.Bottom} className="!size-2 !border-0 !bg-primary" />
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
    .map((node) => ({
      id: `edge-${node.parentId}-${node.id}`,
      source: node.parentId as string,
      target: node.id,
      type: 'smoothstep',
      style: { stroke: '#64748b', strokeWidth: 1.4 },
      markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b', width: 16, height: 16 }
    }))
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
        <div
          className="flex items-start gap-1 rounded-md px-1 py-1 text-xs hover:bg-muted/60"
          style={{ paddingLeft: 4 + depth * 14 }}
        >
          <button
            type="button"
            className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
            onClick={() => onToggle(node.id)}
            disabled={kids.length === 0}
            aria-label={isCollapsed ? '展开' : '折叠'}
          >
            {kids.length > 0 ? (
              isCollapsed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />
            ) : (
              <span className="size-1 rounded-full bg-border" />
            )}
          </button>
          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onEdit(node)}>
            <span className="mr-1 inline-flex align-middle"><NodeTypeBadge type={node.type} /></span>
            <span className={node.status === 'rejected' ? 'text-muted-foreground line-through' : ''}>
              {truncateText(node.content, 80)}
            </span>
          </button>
        </div>
        {kids.length > 0 && !isCollapsed ? kids.map((child) => render(child, depth + 1)) : null}
      </div>
    )
  }
  const roots = children.get(null) ?? []
  if (roots.length === 0) return <p className="text-xs text-muted-foreground">还没有节点。</p>
  return <div>{roots.map((root) => render(root, 0))}</div>
}

function PreviewTree({ nodes, depth = 0 }: { nodes: BrainstormGenerationPreview['tasks']; depth?: number }) {
  return (
    <div className="grid gap-1.5">
      {nodes.map((node, index) => (
        <div key={`${depth}-${index}-${node.title}`} style={{ marginLeft: depth * 12 }}>
          <div className="rounded-md border border-border bg-card p-2">
            <div className="text-xs font-medium">{node.title}</div>
            {node.description ? (
              <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{node.description}</div>
            ) : null}
            {node.criteria.length > 0 ? (
              <ul className="mt-1.5 grid gap-0.5">
                {node.criteria.map((criterion: string, criterionIndex: number) => (
                  <li key={criterionIndex} className="flex items-start gap-1 text-[11px] text-muted-foreground">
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

  if (!brainstormId) return <div className="p-6"><EmptyState title="未选择头脑风暴" /></div>
  if (detailQuery.isLoading) return <LoadingState label="加载头脑风暴…" />
  if (detailQuery.isError || !detail) {
    return (
      <div className="p-6">
        <ErrorState
          message={detailQuery.error ? errorMessage(detailQuery.error) : '头脑风暴不存在'}
          onRetry={() => void detailQuery.refetch()}
        />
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
    <div className="flex h-full min-h-0 flex-col overflow-hidden p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link to="/brainstorms" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" />
            返回头脑风暴
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{storm.title}</h1>
            <StageBadge stage={storm.stage} />
            <BrainstormStatusBadge status={storm.status} />
          </div>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">{truncateText(storm.seedIdea, 240)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            data-testid="brainstorm-add-node"
            onClick={() => {
              setNodeContent('')
              setNodeType('requirement')
              setNodeDialog({ mode: 'create', parentId: null })
            }}
          >
            <Plus />
            添加节点
          </Button>
          <Button
            variant="outline"
            data-testid="brainstorm-finalize"
            disabled={acceptedRequirementCount === 0}
            onClick={() => setFinalizeOpen(true)}
          >
            <Sparkles />
            定稿
          </Button>
          <Button variant="outline" onClick={() => void toggleArchive()}>
            {storm.status === 'active' ? <Archive /> : <RotateCcw />}
            {storm.status === 'active' ? '归档' : '恢复'}
          </Button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1 rounded-xl border border-border bg-card p-1.5">
        {STAGES.map((stage, index) => {
          const active = storm.stage === stage
          const passed = STAGES.indexOf(storm.stage) >= index
          return (
            <div key={stage} className="flex items-center">
              <button
                type="button"
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : passed
                      ? 'text-primary hover:bg-primary/10'
                      : 'text-muted-foreground hover:bg-muted'
                }`}
                onClick={() => void updateStage(stage)}
              >
                {STAGE_LABEL[stage]}
              </button>
              {index < STAGES.length - 1 ? <ChevronRight className="size-3.5 text-muted-foreground" /> : null}
            </div>
          )
        })}
        <span className="ml-2 text-xs text-muted-foreground">
          阶段由人推进，提示而非强制门禁；定稿会生成不可变版本 v{(detail.versions[0]?.versionNo ?? 0) + 1}。
        </span>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        <div className="relative min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card/40">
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
          >
            <Background color="#94a3b8" gap={24} size={1} />
            <Controls />
            <MiniMap pannable zoomable nodeColor={() => '#3b82f6'} maskColor="rgba(15, 23, 42, 0.12)" />
          </ReactFlow>
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-full border border-border bg-background/80 px-3 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur">
            节点可拖拽，位置会自动保存；悬停节点可编辑、采纳或拒绝提议。
          </div>
        </div>

        <aside className="flex w-[360px] shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <Tabs value={sidebarTab} onValueChange={(value) => setSidebarTab(value as typeof sidebarTab)} className="flex min-h-0 flex-1 flex-col">
            <div className="border-b border-border p-2">
              <TabsList className="w-full">
                <TabsTrigger value="proposals" className="flex-1">
                  提议箱{proposalNodes.length > 0 ? ` (${proposalNodes.length})` : ''}
                </TabsTrigger>
                <TabsTrigger value="outline" className="flex-1">大纲</TabsTrigger>
                <TabsTrigger value="versions" className="flex-1">版本</TabsTrigger>
              </TabsList>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <TabsContent value="proposals" className="mt-0 grid gap-2">
                {proposalNodes.length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    title="没有待处理提议"
                    description="外部 AI 通过 MCP / REST 提交的节点会出现在这里，等待你采纳或拒绝。"
                    className="min-h-36"
                  />
                ) : (
                  proposalNodes.map((node) => {
                    const parent = node.parentId ? detail.nodes.find((item) => item.id === node.parentId) : null
                    const parentUnavailable = Boolean(node.parentId && parent?.status !== 'accepted')
                    return (
                      <Card key={node.id} className="border-amber-500/30 bg-amber-500/[0.03]">
                        <CardContent className="grid gap-2 p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <NodeTypeBadge type={node.type} />
                            <NodeStatusBadge status={node.status} />
                            <span className="text-[11px] text-muted-foreground">{node.source === 'external' ? '外部 AI 提议' : '用户提议'}</span>
                          </div>
                          <p className="whitespace-pre-wrap text-sm leading-relaxed">{truncateText(node.content, 400)}</p>
                          <div className="text-[11px] text-muted-foreground">
                            {parent ? `父节点：${truncateText(parent.content, 40)}（${NODE_STATUS_LABEL[parent.status] ?? parent.status}）` : '根节点'}
                          </div>
                          {parentUnavailable ? (
                            <div className="text-[11px] text-amber-700 dark:text-amber-300">
                              父节点尚未采纳或已被拒绝，暂时不能采纳。请先处理父节点。
                            </div>
                          ) : null}
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="outline" onClick={() => void rejectNode(node)}>
                              <X />
                              拒绝
                            </Button>
                            <Button
                              size="sm"
                              data-testid={`proposal-accept-${node.id}`}
                              disabled={parentUnavailable}
                              onClick={() => void acceptNode(node)}
                            >
                              <Check />
                              采纳
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    )
                  })
                )}
                <div className="mt-1 rounded-lg border border-dashed border-border p-3 text-[11px] leading-relaxed text-muted-foreground">
                  外部只能提议。采纳、拒绝、定稿、Fork 与生成任务都必须由界面中的用户完成；拒绝提议会级联拒绝其提议后代。
                </div>
              </TabsContent>

              <TabsContent value="outline" className="mt-0 grid gap-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{detail.nodes.length} 个节点</span>
                  <button
                    type="button"
                    className="text-primary hover:underline"
                    onClick={() => setCollapsedOutline(new Set())}
                  >
                    全部展开
                  </button>
                </div>
                <div className="rounded-lg border border-border p-1.5">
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
                <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                  <Badge variant="outline">已采纳需求 {acceptedRequirementCount}</Badge>
                  <Badge variant="outline">待处理 {proposalNodes.length}</Badge>
                  <Badge variant="outline">版本 {detail.versions.length}</Badge>
                </div>
              </TabsContent>

              <TabsContent value="versions" className="mt-0 grid gap-3">
                {detail.versions.length === 0 ? (
                  <EmptyState
                    icon={GitFork}
                    title="还没有定稿版本"
                    description="至少采纳一个需求节点后点击“定稿”，会生成不可变快照。"
                    className="min-h-32"
                  />
                ) : (
                  detail.versions.map((version) => (
                    <Card key={version.id}>
                      <CardContent className="grid gap-2 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge variant="default">v{version.versionNo}</Badge>
                            <span className="text-xs text-muted-foreground">{formatDateTime(version.createdAt)}</span>
                          </div>
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => void forkVersion(version.id)}>
                              <GitFork />
                              Fork
                            </Button>
                          </div>
                        </div>
                        <div className="text-xs text-muted-foreground">{version.snapshot.nodes.length} 个节点 · {version.note || '无备注'}</div>
                      </CardContent>
                    </Card>
                  ))
                )}

                <div className="rounded-xl border border-border bg-muted/20 p-3">
                  <div className="text-sm font-semibold">从版本生成任务</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    仅已采纳的需求节点生成任务（按需求父子关系嵌套）；需求节点下已采纳的验收节点成为验收标准；其他类型忽略。
                  </p>
                  <div className="mt-3 grid gap-2">
                    <Label>定稿版本</Label>
                    <Select
                      value={generateVersionId}
                      onValueChange={(value) => {
                        setGenerateVersionId(value)
                        setGeneratePreview(null)
                        setGeneratedRootTaskIds([])
                      }}
                      disabled={detail.versions.length === 0}
                    >
                      <SelectTrigger>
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
                    <Button variant="outline" data-testid="generate-preview" onClick={() => void previewGeneration()} disabled={!generateVersionId}>
                      预览生成
                    </Button>
                    {generatePreview ? (
                      <div className="grid gap-2 rounded-lg border border-border bg-card p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium">
                            {generatePreview.mode === 'new_root'
                              ? `将新建根任务「${generatePreview.rootTitle}」`
                              : '将挂到所选父任务下'}
                          </span>
                          <span className="text-muted-foreground">忽略 {generatePreview.ignoredNodeCount} 个节点</span>
                        </div>
                        <div className="max-h-64 overflow-y-auto">
                          <PreviewTree nodes={generatePreview.tasks} />
                        </div>
                        <Button data-testid="generate-tasks" onClick={() => void generateTasks()} disabled={saving}>
                          {saving ? '生成中…' : '确认生成任务'}
                        </Button>
                      </div>
                    ) : null}
                    {generatedRootTaskIds.length > 0 ? (
                      <Button asChild variant="outline">
                        <Link to={`/tasks/${generatedRootTaskIds[0]}`}>打开生成的任务</Link>
                      </Button>
                    ) : null}
                  </div>
                </div>
              </TabsContent>
            </div>
          </Tabs>
        </aside>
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
            <Button variant="outline" onClick={() => setNodeDialog(null)}>
              取消
            </Button>
            <Button onClick={() => void saveNode()} disabled={saving}>
              {saving ? '保存中…' : nodeDialog?.mode === 'edit' ? '保存节点' : '创建节点'}
            </Button>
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
              <Badge variant={acceptedRequirementCount > 0 ? 'success' : 'danger'}>已采纳需求 {acceptedRequirementCount}</Badge>
              {acceptedRequirementCount === 0 ? <span className="text-xs text-muted-foreground">尚不能定稿，请先采纳需求节点。</span> : null}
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
            <Button variant="outline" onClick={() => setFinalizeOpen(false)}>
              取消
            </Button>
            <Button onClick={() => void finalize()} disabled={saving || acceptedRequirementCount === 0}>
              {saving ? '定稿中…' : '生成定稿版本'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
