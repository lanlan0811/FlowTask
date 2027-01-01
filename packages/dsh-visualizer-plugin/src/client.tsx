import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties
} from 'react'
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes
} from '@xyflow/react'
import dagre from 'dagre'
import flowCss from '@xyflow/react/dist/style.css'
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock3,
  Database,
  GitBranch,
  History,
  ListTree,
  LoaderCircle,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Square,
  User,
  Workflow,
  Wrench,
  X
} from 'lucide-react'
import {
  applyDelta,
  childMap,
  filterNodes,
  latestTurn,
  replayCursorSeqs,
  turnsOf,
  visibleNodes
} from './client-model'
import type {
  ExecutionEdge,
  ExecutionNode,
  NodeKind,
  NodeStatus,
  SessionCatalog,
  SessionSnapshot,
  SessionStreamMessage,
  SessionSummary
} from './protocol'
import { STYLES } from './styles'

const API_ROOT = '/flowtask-visualizer/api'
const NODE_TYPES: NodeTypes = {
  execution: ExecutionFlowNode as unknown as NodeTypes['execution']
}

interface FlowNodeData {
  [key: string]: unknown
  node: ExecutionNode
}

type FlowNode = Node<FlowNodeData, 'execution'>

type ViewMode = 'flow' | 'timeline' | 'tree'
type ConnectionState = 'connecting' | 'live' | 'offline'
type CatalogFilter = 'all' | 'live' | 'history'

function cls(...values: (string | false | null | undefined)[]): string {
  return values.filter(Boolean).join(' ')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_ROOT}${path}`, {
    signal,
    headers: { accept: 'application/json' }
  })
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    try {
      const body = await response.json() as { error?: string }
      if (body.error) message = body.error
    } catch {
      // 保留 HTTP 状态信息。
    }
    throw new Error(message)
  }
  return await response.json() as T
}

function formatTime(value: number | undefined): string {
  if (value === undefined) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value))
}

function formatDuration(start: number | undefined, end: number | undefined): string {
  if (start === undefined || end === undefined || end < start) return '—'
  const ms = end - start
  if (ms < 1_000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)} s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1_000)}s`
}

function statusLabel(status: NodeStatus): string {
  switch (status) {
    case 'running': return '运行中'
    case 'completed': return '完成'
    case 'error': return '错误'
    case 'aborted': return '中止'
    case 'waiting': return '等待'
    case 'pending': return '待确认'
    default: return '信息'
  }
}

function kindLabel(kind: NodeKind): string {
  switch (kind) {
    case 'session': return 'Session'
    case 'turn': return 'Turn'
    case 'step': return 'Step'
    case 'user': return '用户'
    case 'assistant': return 'Assistant'
    case 'attempt': return '模型尝试'
    case 'tool': return '工具'
    case 'request': return '模型请求'
    case 'subagent': return '子 Agent'
    case 'inherited': return '继承'
    case 'error': return '错误'
    case 'unknown': return '未知事件'
    default: return '事件'
  }
}

function nodeIcon(node: ExecutionNode) {
  if (node.kind === 'user') return User
  if (node.kind === 'assistant' || node.kind === 'attempt') return Bot
  if (node.kind === 'tool') return Wrench
  if (node.kind === 'subagent') return GitBranch
  if (node.kind === 'request') return Activity
  if (node.kind === 'error') return CircleAlert
  return Clock3
}

function ExecutionFlowNode({ data, selected }: NodeProps<FlowNode>) {
  const node = data.node
  const Icon = nodeIcon(node)
  return (
    <div className={cls(
      'ftv-flow-node',
      `ftv-flow-node--${node.kind}`,
      `ftv-flow-node--${node.status}`,
      selected && 'is-selected'
    )}>
      <Handle type="target" position={Position.Left} className="ftv-handle" />
      <div className="ftv-flow-node__top">
        <span className="ftv-flow-node__icon"><Icon size={14} /></span>
        <span className="ftv-flow-node__kind">{kindLabel(node.kind)}</span>
        <span className={cls('ftv-status-dot', `ftv-status-dot--${node.status}`)} />
      </div>
      <div className="ftv-flow-node__label">{node.label}</div>
      <div className="ftv-flow-node__meta">
        {node.toolName ?? node.callId ?? (node.anchorSeq !== undefined ? `seq ${node.anchorSeq}` : statusLabel(node.status))}
      </div>
      <Handle type="source" position={Position.Right} className="ftv-handle" />
    </div>
  )
}

function flowLayout(
  nodes: readonly ExecutionNode[],
  edges: readonly ExecutionEdge[],
  selectedId: string | null
): { nodes: FlowNode[]; edges: Edge[] } {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 64, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))
  const width = 224
  const height = 76
  for (const node of nodes) graph.setNode(node.id, { width, height })
  const visibleEdges = edges.filter((edge) => {
    if (edge.kind === 'hierarchy') return false
    return nodes.some((node) => node.id === edge.from) && nodes.some((node) => node.id === edge.to)
  })
  for (const edge of visibleEdges) graph.setEdge(edge.from, edge.to)
  dagre.layout(graph)
  const flowNodes: FlowNode[] = nodes.map((node) => {
    const position = graph.node(node.id) as { x: number; y: number } | undefined
    return {
      id: node.id,
      type: 'execution',
      position: {
        x: (position?.x ?? 0) - width / 2,
        y: (position?.y ?? 0) - height / 2
      },
      data: { node },
      selected: node.id === selectedId
    }
  })
  const flowEdges: Edge[] = visibleEdges.map((edge) => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
    type: 'smoothstep',
    animated: nodes.find((node) => node.id === edge.to)?.status === 'running',
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    style: {
      stroke: edge.kind === 'delegates'
        ? 'var(--ftv-warning)'
        : 'color-mix(in srgb, var(--ftv-muted) 52%, transparent)',
      strokeDasharray: edge.kind === 'delegates' ? '5 4' : undefined,
      strokeWidth: 1.4
    }
  }))
  return { nodes: flowNodes, edges: flowEdges }
}

function TreeRow({
  node,
  children,
  selectedId,
  onSelect,
  depth
}: {
  node: ExecutionNode
  children: Map<string, ExecutionNode[]>
  selectedId: string | null
  onSelect: (id: string) => void
  depth: number
}) {
  const [open, setOpen] = useState(true)
  const Icon = nodeIcon(node)
  const kids = children.get(node.id) ?? []
  return (
    <li className="ftv-tree-item">
      <div
        className={cls('ftv-tree-row', selectedId === node.id && 'is-selected')}
        style={{ paddingLeft: 10 + depth * 16 }}
      >
        <button
          type="button"
          className="ftv-tree-toggle"
          aria-label={open ? '折叠' : '展开'}
          onClick={() => setOpen((value) => !value)}
          disabled={kids.length === 0}
        >
          {kids.length === 0
            ? <span className="ftv-tree-bullet" />
            : open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <button
          type="button"
          className="ftv-tree-main"
          onClick={() => onSelect(node.id)}
        >
          <span className={cls('ftv-kind-mark', `ftv-kind-mark--${node.kind}`)}><Icon size={13} /></span>
          <span className="ftv-tree-label">{node.label}</span>
          <span className={cls('ftv-status-pill', `ftv-status-pill--${node.status}`)}>
            {statusLabel(node.status)}
          </span>
        </button>
      </div>
      {open && kids.length > 0 ? (
        <ul className="ftv-tree-list">
          {kids.map((child) => (
            <TreeRow
              key={child.id}
              node={child}
              children={children}
              selectedId={selectedId}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

function SessionItem({
  session,
  selected,
  child,
  onSelect
}: {
  session: SessionSummary
  selected: boolean
  child: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      className={cls('ftv-session', selected && 'is-selected', child && 'is-child')}
      onClick={onSelect}
    >
      <span className={cls('ftv-session__rail', session.live && 'is-live')} />
      <span className="ftv-session__body">
        <span className="ftv-session__title">
          {session.title ?? `Session ${session.id.slice(0, 8)}`}
        </span>
        <span className="ftv-session__meta">
          <span className={cls('ftv-mini-dot', session.live && 'is-live')} />
          {session.live ? '实时' : '历史'}
          <span>·</span>
          <span>{formatTime(session.updatedAt)}</span>
          {session.parentSessionId ? <span>· 子 Agent</span> : null}
        </span>
      </span>
    </button>
  )
}

function SessionNavigator({
  catalog,
  selectedId,
  filter,
  query,
  loading,
  error,
  onFilter,
  onQuery,
  onSelect,
  onRefresh
}: {
  catalog: SessionCatalog | null
  selectedId: string | null
  filter: CatalogFilter
  query: string
  loading: boolean
  error: string | null
  onFilter: (filter: CatalogFilter) => void
  onQuery: (value: string) => void
  onSelect: (id: string) => void
  onRefresh: () => void
}) {
  const sessions = catalog?.sessions ?? []
  const needle = query.trim().toLowerCase()
  const filtered = sessions.filter((session) => {
    if (filter === 'live' && !session.live) return false
    if (filter === 'history' && session.live) return false
    if (!needle) return true
    return [session.title, session.id, session.cwd]
      .some((value) => value?.toLowerCase().includes(needle))
  })
  return (
    <aside className="ftv-nav">
      <div className="ftv-nav__head">
        <div>
          <p className="ftv-eyebrow">SESSIONS</p>
          <h2>执行会话</h2>
        </div>
        <button type="button" className="ftv-icon-btn" onClick={onRefresh} aria-label="刷新会话">
          <RefreshCw size={15} className={loading ? 'ftv-spin' : undefined} />
        </button>
      </div>
      <div className="ftv-search">
        <Search size={14} />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="搜索标题、Session 或目录"
          aria-label="搜索会话"
        />
      </div>
      <div className="ftv-segmented ftv-segmented--nav" role="tablist" aria-label="会话筛选">
        {([
          ['all', '全部'],
          ['live', '实时'],
          ['history', '历史']
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            className={cls(filter === value && 'is-active')}
            onClick={() => onFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {catalog?.stale ? (
        <div className="ftv-inline-warning">
          <Database size={13} />
          本地快照，可能不是最新
        </div>
      ) : null}
      {error ? <p className="ftv-inline-error" role="alert">{error}</p> : null}
      <div className="ftv-session-list">
        {loading && sessions.length === 0 ? (
          <div className="ftv-skeleton-list">
            <span /><span /><span />
          </div>
        ) : filtered.length === 0 ? (
          <div className="ftv-empty ftv-empty--nav">
            <History size={18} />
            <p>没有符合条件的 Session</p>
          </div>
        ) : filtered.map((session) => (
          <SessionItem
            key={session.id}
            session={session}
            selected={selectedId === session.id}
            child={session.origin === 'subagent'}
            onSelect={() => onSelect(session.id)}
          />
        ))}
      </div>
    </aside>
  )
}

function Inspector({
  node,
  onClose
}: {
  node: ExecutionNode | null
  onClose: () => void
}) {
  if (!node) {
    return (
      <aside className="ftv-inspector">
        <div className="ftv-inspector__head">
          <div>
            <p className="ftv-eyebrow">INSPECTOR</p>
            <h2>节点详情</h2>
          </div>
        </div>
        <div className="ftv-empty ftv-empty--inspector">
          <Workflow size={22} />
          <p>选择执行树、时间轴或流程图中的节点</p>
          <span>这里会显示该节点的 Session 证据、状态与内容。</span>
        </div>
      </aside>
    )
  }
  return (
    <aside className="ftv-inspector">
      <div className="ftv-inspector__head">
        <div>
          <p className="ftv-eyebrow">INSPECTOR</p>
          <h2>{node.label}</h2>
        </div>
        <button type="button" className="ftv-icon-btn" onClick={onClose} aria-label="关闭节点详情">
          <X size={15} />
        </button>
      </div>
      <div className="ftv-inspector__scroll">
        <div className="ftv-badge-row">
          <span className={cls('ftv-status-pill', `ftv-status-pill--${node.status}`)}>
            {statusLabel(node.status)}
          </span>
          <span className="ftv-chip">{kindLabel(node.kind)}</span>
          <span className="ftv-chip">
            {node.provenance === 'session'
              ? 'Session 事实'
              : node.provenance === 'runtime-only'
                ? '仅实时'
                : node.provenance === 'cache'
                  ? '缓存'
                  : '实时补充'}
          </span>
          {!node.replayable ? <span className="ftv-chip ftv-chip--warn">不可回放</span> : null}
        </div>
        <dl className="ftv-facts">
          <div><dt>Session</dt><dd>{node.sessionId}</dd></div>
          {node.turn !== undefined ? <div><dt>Turn / Step</dt><dd>{node.turn} / {node.step ?? '—'}</dd></div> : null}
          {node.anchorSeq !== undefined ? <div><dt>Session seq</dt><dd>{node.seqs?.join(', ') ?? node.anchorSeq}</dd></div> : null}
          {node.callId ? <div><dt>callId</dt><dd>{node.callId}</dd></div> : null}
          {node.childSessionId ? <div><dt>子 Session</dt><dd>{node.childSessionId}</dd></div> : null}
          <div><dt>开始</dt><dd>{formatTime(node.startedAt)}</dd></div>
          <div><dt>结束</dt><dd>{formatTime(node.endedAt)}</dd></div>
          <div><dt>耗时</dt><dd>{formatDuration(node.startedAt, node.endedAt)}</dd></div>
        </dl>
        {node.error ? (
          <section className="ftv-detail-block ftv-detail-block--error">
            <h3>错误</h3>
            <p>{node.error}</p>
          </section>
        ) : null}
        {node.text ? (
          <section className="ftv-detail-block">
            <h3>{node.kind === 'tool' ? '输入 / 结果' : '内容'}</h3>
            <pre>{node.text}</pre>
          </section>
        ) : null}
        {node.reasoning ? (
          <section className="ftv-detail-block">
            <h3>推理内容</h3>
            <pre>{node.reasoning}</pre>
          </section>
        ) : null}
        {node.payload !== undefined ? (
          <details className="ftv-detail-block">
            <summary>原始证据</summary>
            <pre>{JSON.stringify(node.payload, null, 2)}</pre>
          </details>
        ) : null}
      </div>
    </aside>
  )
}

function TimelineView({
  nodes,
  selectedId,
  cursorSeq,
  onSelect
}: {
  nodes: readonly ExecutionNode[]
  selectedId: string | null
  cursorSeq: number | null
  onSelect: (id: string) => void
}) {
  const timelineNodes = useMemo(
    () => nodes
      .filter((node) => !['session', 'turn', 'step', 'inherited'].includes(node.kind))
      .sort((left, right) =>
        (left.turn ?? 0) - (right.turn ?? 0) ||
        (left.step ?? 0) - (right.step ?? 0) ||
        (left.anchorSeq ?? Number.MAX_SAFE_INTEGER) - (right.anchorSeq ?? Number.MAX_SAFE_INTEGER) ||
        (left.startedAt ?? 0) - (right.startedAt ?? 0)
      ),
    [nodes]
  )
  if (timelineNodes.length === 0) {
    return (
      <div className="ftv-empty">
        <Clock3 size={22} />
        <p>当前游标下没有时间轴事件</p>
      </div>
    )
  }
  const timed = timelineNodes.filter((node) => node.startedAt !== undefined)
  const min = timed.length > 0 ? Math.min(...timed.map((node) => node.startedAt as number)) : 0
  const rawMax = timed.length > 0
    ? Math.max(...timed.map((node) => node.endedAt ?? node.startedAt as number))
    : timelineNodes.length
  const max = Math.max(rawMax, min + 1)
  const cursorTime = cursorSeq === null
    ? null
    : timelineNodes
      .filter((node) => node.anchorSeq !== undefined && node.anchorSeq <= cursorSeq)
      .reduce<number | null>((value, node) =>
        node.startedAt !== undefined && (value === null || node.startedAt > value)
          ? node.startedAt
          : value, null)
  let lastTurn: number | undefined
  return (
    <div className="ftv-timeline" role="list" aria-label="执行时间轴">
      {timelineNodes.map((node) => {
        const start = node.startedAt ?? min
        const end = node.endedAt ?? Math.max(start + (max - min) * 0.02, start + 1)
        const left = Math.max(0, Math.min(98, ((start - min) / (max - min)) * 100))
        const width = Math.max(1.2, Math.min(100 - left, ((end - start) / (max - min)) * 100))
        const showTurn = node.turn !== lastTurn
        lastTurn = node.turn
        return (
          <div key={node.id}>
            {showTurn ? (
              <div className="ftv-timeline__turn">
                <span>Turn {node.turn ?? '—'}</span>
                <i />
              </div>
            ) : null}
            <button
              type="button"
              role="listitem"
              className={cls('ftv-timeline-row', selectedId === node.id && 'is-selected')}
              onClick={() => onSelect(node.id)}
            >
              <span className="ftv-timeline-row__label">
                <span className={cls('ftv-kind-mark', `ftv-kind-mark--${node.kind}`)}>
                  {node.kind === 'user' ? <User size={12} /> : node.kind === 'tool' ? <Wrench size={12} /> : <Bot size={12} />}
                </span>
                <span>{node.label}</span>
              </span>
              <span className="ftv-timeline-row__track">
                <span
                  className={cls('ftv-timeline-bar', `ftv-timeline-bar--${node.status}`)}
                  style={{ left: `${left}%`, width: `${width}%` }}
                />
                {cursorTime !== null ? (
                  <span
                    className="ftv-cursor-line"
                    style={{ left: `${Math.max(0, Math.min(100, ((cursorTime - min) / (max - min)) * 100))}%` }}
                  />
                ) : null}
              </span>
              <span className="ftv-timeline-row__time">{formatDuration(node.startedAt, node.endedAt)}</span>
            </button>
          </div>
        )
      })}
    </div>
  )
}

function TreeView({
  nodes,
  selectedId,
  onSelect
}: {
  nodes: readonly ExecutionNode[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const children = useMemo(() => childMap(nodes), [nodes])
  const ids = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes])
  const roots = nodes.filter((node) => !node.parentId || !ids.has(node.parentId))
  if (nodes.length === 0) {
    return (
      <div className="ftv-empty">
        <ListTree size={22} />
        <p>当前筛选下没有执行节点</p>
      </div>
    )
  }
  return (
    <ul className="ftv-tree-list ftv-tree-list--root">
      {roots.map((node) => (
        <TreeRow
          key={node.id}
          node={node}
          children={children}
          selectedId={selectedId}
          onSelect={onSelect}
          depth={0}
        />
      ))}
    </ul>
  )
}

function FlowView({
  nodes,
  edges,
  selectedId,
  onSelect
}: {
  nodes: readonly ExecutionNode[]
  edges: readonly ExecutionEdge[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const flowNodesSource = nodes.filter(
    (node) => !['session', 'turn', 'step', 'inherited'].includes(node.kind)
  )
  const layout = useMemo(
    () => flowLayout(flowNodesSource, edges, selectedId),
    [flowNodesSource, edges, selectedId]
  )
  if (flowNodesSource.length === 0) {
    return (
      <div className="ftv-empty">
        <Workflow size={22} />
        <p>当前游标下没有流程图节点</p>
      </div>
    )
  }
  return (
    <div className="ftv-flow">
      <ReactFlow
        nodes={layout.nodes}
        edges={layout.edges}
        nodeTypes={NODE_TYPES}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        fitView
        minZoom={0.18}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_event, node) => onSelect(node.id)}
        style={{
          '--xy-background-color': 'transparent',
          '--xy-edge-stroke-default': 'var(--ftv-muted)',
          '--xy-edge-stroke-selected-default': 'var(--ftv-brand)',
          '--xy-connectionline-stroke-default': 'var(--ftv-brand)',
          '--xy-controls-button-background-color': 'var(--ftv-panel)',
          '--xy-controls-button-color': 'var(--ftv-text)',
          '--xy-controls-button-border-color': 'var(--ftv-border)',
          '--xy-minimap-background-color': 'var(--ftv-panel)'
        } as CSSProperties}
      >
        <Background color="color-mix(in srgb, var(--ftv-border) 70%, transparent)" gap={22} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}

function App() {
  const [catalog, setCatalog] = useState<SessionCatalog | null>(null)
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all')
  const [catalogQuery, setCatalogQuery] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [session, setSession] = useState<SessionSnapshot | null>(null)
  const [sessionLoading, setSessionLoading] = useState(false)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [connection, setConnection] = useState<ConnectionState>('connecting')
  const [view, setView] = useState<ViewMode>('flow')
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [cursorSeq, setCursorSeq] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [turnFilter, setTurnFilter] = useState<'all' | number>('all')
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const sessionRef = useRef<SessionSnapshot | null>(null)

  useEffect(() => {
    let stopped = false
    const load = async () => {
      try {
        const next = await fetchJson<SessionCatalog>('/catalog')
        if (stopped) return
        setCatalog(next)
        setCatalogError(null)
        setSelectedId((current) => {
          if (current && next.sessions.some((item) => item.id === current)) return current
          return next.sessions[0]?.id ?? null
        })
      } catch (error) {
        if (stopped) return
        setCatalogError(error instanceof Error ? error.message : '读取 Session 列表失败')
      } finally {
        if (!stopped) setCatalogLoading(false)
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 4_000)
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => {
      stopped = true
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [refreshTick])

  useEffect(() => {
    if (!selectedId) {
      sessionRef.current = null
      setSession(null)
      return
    }
    let stopped = false
    const abort = new AbortController()
    sessionRef.current = null
    setSession(null)
    setSessionLoading(true)
    setSessionError(null)
    setConnection('connecting')
    setCursorSeq(null)
    setPlaying(false)
    setSelectedNodeId(null)
    setTurnFilter('all')
    setQuery('')
    setKindFilter('all')

    const update = (next: SessionSnapshot) => {
      sessionRef.current = next
      setSession(next)
    }

    const run = async () => {
      try {
        const initial = await fetchJson<SessionSnapshot>(
          `/sessions/${encodeURIComponent(selectedId)}`,
          abort.signal
        )
        if (stopped) return
        update(initial)
        setSessionLoading(false)
        setConnection('live')
      } catch (error) {
        if (stopped) return
        setSessionLoading(false)
        setConnection('offline')
        setSessionError(error instanceof Error ? error.message : '读取 Session 失败')
        return
      }

      while (!stopped) {
        try {
          const after = sessionRef.current?.revision ?? 0
          const response = await fetch(
            `${API_ROOT}/sessions/${encodeURIComponent(selectedId)}/stream?afterRevision=${after}`,
            {
              signal: abort.signal,
              headers: { accept: 'application/x-ndjson' }
            }
          )
          if (!response.ok || !response.body) {
            throw new Error(`实时连接失败（${response.status}）`)
          }
          setConnection('live')
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          while (!stopped) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            let newline = buffer.indexOf('\n')
            while (newline >= 0) {
              const line = buffer.slice(0, newline).trim()
              buffer = buffer.slice(newline + 1)
              newline = buffer.indexOf('\n')
              if (!line) continue
              const message = JSON.parse(line) as SessionStreamMessage
              if (message.type === 'snapshot') {
                update(message.snapshot)
                setSessionLoading(false)
              } else if (message.type === 'delta') {
                const current = sessionRef.current
                if (!current) continue
                const result = applyDelta(current, message.delta)
                if (result.ignored) continue
                update(result.snapshot)
                if (result.gap) {
                  await reader.cancel().catch(() => undefined)
                  break
                }
              } else if (message.type === 'resync') {
                const next = await fetchJson<SessionSnapshot>(
                  `/sessions/${encodeURIComponent(selectedId)}`,
                  abort.signal
                )
                update(next)
                await reader.cancel().catch(() => undefined)
                break
              }
            }
          }
        } catch {
          if (stopped) return
          setConnection('offline')
          await sleep(1_200)
        }
      }
    }
    void run()
    return () => {
      stopped = true
      abort.abort()
    }
  }, [selectedId])

  const allNodes = session?.nodes ?? []
  const displayNodes = useMemo(
    () => filterNodes(visibleNodes(session ?? {
      session: {
        id: '',
        createdAt: 0,
        live: false,
        lastSeq: -1,
        turnCount: 0,
        stepCount: 0,
        status: 'info',
        updatedAt: 0
      },
      nodes: [],
      edges: [],
      revision: 0,
      asOfSeq: -1,
      source: 'native',
      stale: false,
      live: false,
      inheritedEventCount: 0,
      runtimeOnly: []
    }, cursorSeq), query, kindFilter),
    [session, cursorSeq, query, kindFilter]
  )
  const selectedNode = displayNodes.find((node) => node.id === selectedNodeId) ?? null
  const turns = useMemo(() => turnsOf(allNodes), [allNodes])
  const turnNodes = useMemo(
    () => turnFilter === 'all'
      ? displayNodes
      : displayNodes.filter((node) => node.turn === turnFilter || ['session', 'inherited'].includes(node.kind)),
    [displayNodes, turnFilter]
  )
  const flowTurnNodes = useMemo(() => {
    if (turnFilter !== 'all') return turnNodes
    const latest = latestTurn(displayNodes)
    if (latest === null || displayNodes.length < 90) return displayNodes
    return displayNodes.filter((node) => node.turn === latest || node.anchorSeq === undefined)
  }, [displayNodes, turnFilter, turnNodes])
  const replaySeqs = useMemo(() => session ? replayCursorSeqs(session) : [], [session])

  useEffect(() => {
    if (selectedNodeId && !displayNodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null)
    }
  }, [displayNodes, selectedNodeId])

  useEffect(() => {
    if (!playing || !session) return
    const timer = window.setInterval(() => {
      setCursorSeq((current) => {
        const next = replaySeqs.find((seq) => seq > (current ?? -1))
        if (next === undefined) {
          setPlaying(false)
          return current
        }
        return next
      })
    }, Math.max(180, 900 / speed))
    return () => window.clearInterval(timer)
  }, [playing, session, replaySeqs, speed])

  useEffect(() => {
    if (playing && replaySeqs.length === 0) setPlaying(false)
  }, [playing, replaySeqs])

  const startPlayback = () => {
    if (replaySeqs.length === 0) return
    if (cursorSeq === null) setCursorSeq(replaySeqs[0]!)
    else if (!replaySeqs.some((seq) => seq > cursorSeq)) setCursorSeq(replaySeqs[0]!)
    setPlaying(true)
  }

  const selectNode = (id: string) => {
    setSelectedNodeId(id)
    setInspectorOpen(true)
  }

  const step = (direction: -1 | 1) => {
    if (replaySeqs.length === 0) return
    setPlaying(false)
    const current = cursorSeq ?? (direction > 0 ? -1 : replaySeqs[replaySeqs.length - 1]!)
    if (direction > 0) {
      const next = replaySeqs.find((seq) => seq > current)
      if (next !== undefined) setCursorSeq(next)
    } else {
      const previous = [...replaySeqs].reverse().find((seq) => seq < current)
      if (previous !== undefined) setCursorSeq(previous)
    }
  }

  const modeLabel = session
    ? session.source === 'cache'
      ? '缓存'
      : session.live
        ? '实时'
        : '历史'
    : '历史'

  return (
    <div className="ftv-root">
      <style>{`${flowCss}\n${STYLES}`}</style>
      <header className="ftv-header">
        <div className="ftv-brand">
          <span className="ftv-brand__mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="28" height="28" fill="none">
              <rect x="3" y="4" width="10" height="10" rx="3" fill="var(--ftv-brand)" />
              <rect x="19" y="18" width="10" height="10" rx="3" fill="var(--ftv-success)" />
              <path d="M13 9h6a4 4 0 0 1 4 4v5" stroke="var(--ftv-text)" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <div>
            <p className="ftv-eyebrow">DEEPSEEK HARNESS</p>
            <h1>DSH Visualizer</h1>
          </div>
        </div>
        <div className="ftv-header__meta">
          <span className={cls('ftv-mode-badge', session?.live && 'is-live', session?.source === 'cache' && 'is-cache')}>
            {session?.live ? <Radio size={13} /> : <History size={13} />}
            {modeLabel}
          </span>
          <span className={cls('ftv-connection', connection === 'live' && 'is-live', connection === 'offline' && 'is-offline')}>
            <i />
            {connection === 'live' ? '通道已连接' : connection === 'offline' ? '连接中断，正在重试' : '正在连接'}
          </span>
          <button
            type="button"
            className="ftv-icon-btn"
            onClick={() => setInspectorOpen((value) => !value)}
            aria-label={inspectorOpen ? '收起节点详情' : '展开节点详情'}
          >
            <ListTree size={15} />
          </button>
        </div>
      </header>

      <div className="ftv-body">
        <SessionNavigator
          catalog={catalog}
          selectedId={selectedId}
          filter={catalogFilter}
          query={catalogQuery}
          loading={catalogLoading}
          error={catalogError}
          onFilter={setCatalogFilter}
          onQuery={setCatalogQuery}
          onSelect={setSelectedId}
          onRefresh={() => setRefreshTick((value) => value + 1)}
        />

        <main className="ftv-main">
          {!selectedId ? (
            <div className="ftv-empty ftv-empty--main">
              <Workflow size={28} />
              <h2>选择一个 Session</h2>
              <p>左侧列出当前 DSH 环境中的实时与历史执行记录。</p>
            </div>
          ) : sessionLoading && !session ? (
            <div className="ftv-empty ftv-empty--main">
              <LoaderCircle size={26} className="ftv-spin" />
              <p>正在读取 Session 执行过程…</p>
            </div>
          ) : sessionError && !session ? (
            <div className="ftv-empty ftv-empty--main">
              <CircleAlert size={28} />
              <h2>Session 读取失败</h2>
              <p>{sessionError}</p>
            </div>
          ) : session ? (
            <>
              <div className="ftv-session-head">
                <div className="ftv-session-head__title">
                  <p className="ftv-eyebrow">{session.session.live ? 'LIVE RUNTIME' : 'SESSION HISTORY'}</p>
                  <h2>{session.session.title ?? `Session ${session.session.id.slice(0, 12)}`}</h2>
                  <div className="ftv-session-head__meta">
                    <span>{session.session.id}</span>
                    <span>·</span>
                    <span>{session.session.turnCount} Turn</span>
                    <span>·</span>
                    <span>{session.session.stepCount} Step</span>
                    <span>·</span>
                    <span>seq {session.asOfSeq}</span>
                  </div>
                </div>
                <div className="ftv-session-head__actions">
                  {session.live && cursorSeq !== null ? (
                    <button type="button" className="ftv-btn ftv-btn--primary" onClick={() => { setCursorSeq(null); setPlaying(false) }}>
                      <Radio size={13} />
                      回到实时
                    </button>
                  ) : null}
                  <span className="ftv-chip">rev {session.revision}</span>
                </div>
              </div>

              {session.stale ? (
                <div className="ftv-banner ftv-banner--warn" role="status">
                  <Database size={15} />
                  <div>
                    <strong>本地缓存快照</strong>
                    <span>原生 Session 暂时不可读，当前显示截至 seq {session.asOfSeq} 的派生缓存，可能不是最新。</span>
                  </div>
                </div>
              ) : null}
              {sessionError ? (
                <div className="ftv-banner ftv-banner--error" role="alert">
                  <CircleAlert size={15} />
                  <div><strong>连接异常</strong><span>{sessionError}</span></div>
                </div>
              ) : null}

              <div className="ftv-toolbar">
                <div className="ftv-segmented" role="tablist" aria-label="视图">
                  {([
                    ['flow', '流程图', Workflow],
                    ['timeline', '时间轴', Clock3],
                    ['tree', '执行树', ListTree]
                  ] as const).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      aria-selected={view === value}
                      className={cls(view === value && 'is-active')}
                      onClick={() => setView(value)}
                    >
                      <Icon size={13} />
                      {label}
                    </button>
                  ))}
                </div>
                <div className="ftv-toolbar__filters">
                  <label className="ftv-select">
                    <span className="ftv-sr">节点类型</span>
                    <select value={kindFilter} onChange={(event) => setKindFilter(event.target.value)}>
                      <option value="all">全部类型</option>
                      <option value="user">用户消息</option>
                      <option value="assistant">Assistant</option>
                      <option value="attempt">模型尝试</option>
                      <option value="tool">工具</option>
                      <option value="subagent">子 Agent</option>
                      <option value="error">错误</option>
                      <option value="unknown">未知事件</option>
                    </select>
                  </label>
                  <label className="ftv-select">
                    <span className="ftv-sr">Turn</span>
                    <select
                      value={turnFilter === 'all' ? 'all' : String(turnFilter)}
                      onChange={(event) => setTurnFilter(event.target.value === 'all' ? 'all' : Number(event.target.value))}
                    >
                      <option value="all">全部 Turn</option>
                      {turns.map((turn) => <option key={turn} value={turn}>Turn {turn}</option>)}
                    </select>
                  </label>
                  <div className="ftv-search ftv-search--compact">
                    <Search size={13} />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="筛选节点"
                      aria-label="筛选节点"
                    />
                  </div>
                </div>
              </div>

              <div className="ftv-view-wrap">
                {view === 'tree' ? (
                  <TreeView nodes={turnNodes} selectedId={selectedNodeId} onSelect={selectNode} />
                ) : null}
                {view === 'timeline' ? (
                  <TimelineView
                    nodes={turnNodes}
                    selectedId={selectedNodeId}
                    cursorSeq={cursorSeq}
                    onSelect={selectNode}
                  />
                ) : null}
                {view === 'flow' ? (
                  <FlowView
                    nodes={flowTurnNodes}
                    edges={session.edges}
                    selectedId={selectedNodeId}
                    onSelect={selectNode}
                  />
                ) : null}
              </div>

              <div className="ftv-playback">
                <div className="ftv-playback__controls">
                  <button type="button" className="ftv-icon-btn" onClick={() => step(-1)} aria-label="上一步">
                    <SkipBack size={15} />
                  </button>
                  <button
                    type="button"
                    className="ftv-play-btn"
                    onClick={() => playing ? setPlaying(false) : startPlayback()}
                    aria-label={playing ? '暂停回放' : '播放回放'}
                  >
                    {playing ? <Pause size={16} /> : <Play size={16} />}
                  </button>
                  <button type="button" className="ftv-icon-btn" onClick={() => step(1)} aria-label="下一步">
                    <SkipForward size={15} />
                  </button>
                  <button
                    type="button"
                    className="ftv-icon-btn"
                    onClick={() => { setPlaying(false); setCursorSeq(null) }}
                    aria-label="回到最新"
                  >
                    <Square size={13} />
                  </button>
                </div>
                <div className="ftv-playback__scrub">
                  <input
                    type="range"
                    min={replaySeqs[0] ?? 0}
                    max={replaySeqs[replaySeqs.length - 1] ?? 0}
                    value={cursorSeq ?? replaySeqs[replaySeqs.length - 1] ?? 0}
                    disabled={replaySeqs.length === 0}
                    onChange={(event) => {
                      setPlaying(false)
                      setCursorSeq(Number(event.target.value))
                    }}
                    aria-label="回放位置"
                  />
                  <div className="ftv-playback__labels">
                    <span>{cursorSeq === null ? '最新' : `seq ${cursorSeq}`}</span>
                    <span>{session.live && cursorSeq === null ? '跟随实时' : '历史回放'}</span>
                  </div>
                </div>
                <label className="ftv-select ftv-select--speed">
                  <span className="ftv-sr">回放速度</span>
                  <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
                    <option value={0.5}>0.5×</option>
                    <option value={1}>1×</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                  </select>
                </label>
              </div>
            </>
          ) : null}
        </main>

        {inspectorOpen ? <Inspector node={selectedNode} onClose={() => setInspectorOpen(false)} /> : null}
      </div>
    </div>
  )
}

export const inject = ['slots']

export function apply(ctx: {
  slots: {
    inject(key: string, callback: () => () => void): void
    register(meta: Record<string, unknown>, component: unknown): () => void
  }
  effect(callback: () => () => void): void
}): void {
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'flowtask-visualizer',
        order: 21,
        label: 'DSH Visualizer'
      },
      VisualizerIcon
    )
  )
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: 'flowtask-visualizer'
      },
      App
    )
  )
}

function VisualizerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <rect x="2.5" y="3.5" width="7" height="7" rx="2" fill="currentColor" opacity="0.92" />
      <rect x="14.5" y="13.5" width="7" height="7" rx="2" fill="currentColor" opacity="0.62" />
      <path d="M9.5 7h3.5a3 3 0 0 1 3 3v3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
