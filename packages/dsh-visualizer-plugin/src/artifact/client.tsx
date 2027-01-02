import {
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import {
  Bot,
  Braces,
  ChevronRight,
  CircleAlert,
  Clock3,
  Code2,
  Database,
  Eye,
  File,
  FileText,
  Film,
  FlaskConical,
  GitCompare,
  Globe,
  History,
  Image as ImageIcon,
  LayoutGrid,
  List,
  ListFilter,
  LoaderCircle,
  Music,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench
} from 'lucide-react'
import type { DiffResult } from './diff'
import type { PreviewManifest } from './preview'
import type {
  ArtifactCapabilities,
  ArtifactDetailResponse,
  ArtifactListItem,
  ArtifactListResponse,
  ArtifactProvenanceRecord,
  ArtifactStatus,
  ArtifactType
} from './types'

const API_ROOT = '/flowtask-visualizer/api'

interface ListApiResponse extends ArtifactListResponse {
  ok: boolean
}

interface DetailApiResponse extends ArtifactDetailResponse {
  ok: boolean
}

interface PreviewApiResponse {
  ok: boolean
  preview: PreviewManifest
}

interface DiffApiResponse {
  ok: boolean
  diff: DiffResult
  redacted: boolean
}

type DetailTab = 'overview' | 'preview' | 'versions' | 'provenance'

interface ArtifactFilters {
  type: string
  status: string
  confidence: string
  agentId: string
  keyword: string
  fromDate: string
  toDate: string
}

const EMPTY_FILTERS: ArtifactFilters = {
  type: '',
  status: '',
  confidence: '',
  agentId: '',
  keyword: '',
  fromDate: '',
  toDate: ''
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
      // 保留 HTTP 状态。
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
    minute: '2-digit'
  }).format(new Date(value))
}

function formatBytes(value: number | undefined): string {
  if (value === undefined) return '—'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function typeLabel(type: ArtifactType): string {
  switch (type) {
    case 'file': return '文件'
    case 'code': return '代码'
    case 'image': return '图片'
    case 'video': return '视频'
    case 'audio': return '音频'
    case 'document': return '文档'
    case 'web-page': return '网页'
    case 'report': return '报告'
    case 'test-result': return '测试结果'
    case 'dataset': return '数据集'
    case 'diagram': return '图表'
    default: return '其他'
  }
}

function statusLabel(status: ArtifactStatus): string {
  switch (status) {
    case 'available': return '可用'
    case 'updated': return '已更新'
    case 'deleted': return '已删除'
    case 'unavailable': return '不可用'
    case 'unverified': return '未验证'
    case 'detected': return '已发现'
    default: return status
  }
}

function confidenceLabel(confidence: string | undefined): string {
  switch (confidence) {
    case 'verified': return '已验证'
    case 'correlated': return '可关联'
    case 'unverified': return '未验证'
    default: return '未确定'
  }
}

function changeTypeLabel(value: string): string {
  switch (value) {
    case 'created': return '创建'
    case 'modified': return '修改'
    case 'deleted': return '删除'
    case 'restored': return '恢复'
    default: return '未知变化'
  }
}

function sourceTypeLabel(value: string): string {
  switch (value) {
    case 'tool-result': return '工具结果'
    case 'session-event': return 'Session 事件'
    case 'filesystem': return '文件系统观察'
    case 'git': return 'Git'
    case 'external-resource': return '外部资源'
    default: return value
  }
}

function relationLabel(value: string): string {
  switch (value) {
    case 'derived-from': return '派生自'
    case 'references': return '引用'
    case 'supersedes': return '替代'
    case 'contains': return '包含'
    default: return '相关'
  }
}

function artifactIcon(type: ArtifactType): ReactNode {
  switch (type) {
    case 'code': return <Code2 size={16} />
    case 'image': return <ImageIcon size={16} />
    case 'video': return <Film size={16} />
    case 'audio': return <Music size={16} />
    case 'document': return <FileText size={16} />
    case 'web-page': return <Globe size={16} />
    case 'report': return <FileText size={16} />
    case 'test-result': return <FlaskConical size={16} />
    case 'dataset': return <Database size={16} />
    case 'diagram': return <Sparkles size={16} />
    default: return <File size={16} />
  }
}

function MarkdownPreview({ text }: { text: string }) {
  const lines = text.split(/\r?\n/)
  const blocks: ReactNode[] = []
  let codeLines: string[] = []
  let inCode = false
  let listItems: string[] = []
  let key = 0
  const flushList = () => {
    if (listItems.length === 0) return
    blocks.push(
      <ul key={`list-${key++}`}>
        {listItems.map((item, index) => <li key={index}>{item}</li>)}
      </ul>
    )
    listItems = []
  }
  const flushCode = () => {
    if (!inCode) return
    blocks.push(<pre key={`code-${key++}`}><code>{codeLines.join('\n')}</code></pre>)
    codeLines = []
    inCode = false
  }
  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      flushList()
      if (inCode) flushCode()
      else {
        inCode = true
        codeLines = []
      }
      continue
    }
    if (inCode) {
      codeLines.push(line)
      continue
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line)
    if (heading) {
      flushList()
      const level = heading[1]!.length
      const content = heading[2]!
      if (level === 1) blocks.push(<h1 key={`h-${key++}`}>{content}</h1>)
      else if (level === 2) blocks.push(<h2 key={`h-${key++}`}>{content}</h2>)
      else if (level === 3) blocks.push(<h3 key={`h-${key++}`}>{content}</h3>)
      else blocks.push(<h4 key={`h-${key++}`}>{content}</h4>)
      continue
    }
    const item = /^\s*[-*+]\s+(.+)$/.exec(line)
    if (item) {
      listItems.push(item[1]!)
      continue
    }
    flushList()
    if (line.trim()) blocks.push(<p key={`p-${key++}`}>{line}</p>)
  }
  flushList()
  flushCode()
  return <div className="ftv-artifact-markdown">{blocks}</div>
}

function TestResultSummary({ text }: { text: string }) {
  try {
    const data = JSON.parse(text) as Record<string, unknown>
    const tests = Array.isArray(data.tests) ? data.tests : []
    const total = typeof data.numTotalTests === 'number'
      ? data.numTotalTests
      : typeof data.total === 'number'
        ? data.total
        : tests.length
    const passed = typeof data.numPassedTests === 'number'
      ? data.numPassedTests
      : typeof data.passed === 'number'
        ? data.passed
        : tests.filter((test) => typeof test === 'object' && test !== null &&
            (test as { status?: unknown }).status === 'passed').length
    const failed = typeof data.numFailedTests === 'number'
      ? data.numFailedTests
      : typeof data.failed === 'number'
        ? data.failed
        : tests.filter((test) => typeof test === 'object' && test !== null &&
            (test as { status?: unknown }).status === 'failed').length
    if (!total && !passed && !failed) return null
    return (
      <div className="ftv-test-summary">
        <span><strong>{total}</strong><small>总数</small></span>
        <span className="is-passed"><strong>{passed}</strong><small>通过</small></span>
        <span className="is-failed"><strong>{failed}</strong><small>失败</small></span>
      </div>
    )
  } catch {
    return null
  }
}

function PreviewBody({ preview, artifactType }: { preview: PreviewManifest; artifactType: ArtifactType }) {
  if (preview.kind === 'html' && preview.html) {
    return (
      <iframe
        className="ftv-artifact-html-frame"
        title="HTML 安全预览"
        sandbox=""
        srcDoc={preview.html}
        referrerPolicy="no-referrer"
      />
    )
  }
  if (preview.kind === 'svg' && preview.svg) {
    return (
      <img
        className="ftv-artifact-image"
        alt={preview.name}
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg)}`}
      />
    )
  }
  if (preview.kind === 'image' && preview.contentUrl) {
    return <img className="ftv-artifact-image" alt={preview.name} src={preview.contentUrl} loading="lazy" />
  }
  if (preview.kind === 'pdf' && preview.contentUrl) {
    return (
      <iframe
        className="ftv-artifact-pdf-frame"
        title="PDF 预览"
        sandbox=""
        src={preview.contentUrl}
      />
    )
  }
  if (preview.kind === 'audio' && preview.contentUrl) {
    return <audio className="ftv-artifact-audio" controls preload="none" src={preview.contentUrl} />
  }
  if (preview.kind === 'video' && preview.contentUrl) {
    return <video className="ftv-artifact-video" controls preload="metadata" src={preview.contentUrl} />
  }
  if (preview.kind === 'markdown' && preview.text !== undefined) {
    return <MarkdownPreview text={preview.text} />
  }
  if (artifactType === 'test-result' && preview.kind === 'json' && preview.text !== undefined) {
    return (
      <>
        <TestResultSummary text={preview.text} />
        <pre className="ftv-artifact-pre">{preview.text}</pre>
      </>
    )
  }
  if (preview.text !== undefined) {
    return <pre className="ftv-artifact-pre">{preview.text}</pre>
  }
  return <p className="ftv-artifact-note">{preview.message ?? '该类型仅显示元数据'}</p>
}

function ArtifactTimeline({
  items,
  selectedId,
  cursorSeq,
  onSelect
}: {
  items: ArtifactListItem[]
  selectedId: string | null
  cursorSeq: number | null
  onSelect: (id: string) => void
}) {
  const ordered = [...items].sort((left, right) => (left.latestEventSeq ?? -1) - (right.latestEventSeq ?? -1))
  if (ordered.length === 0) return null
  return (
    <section className="ftv-artifact-timeline" aria-label="产物时间线">
      <div className="ftv-artifact-timeline__head">
        <span className="ftv-eyebrow">ARTIFACT TIMELINE</span>
        <span>{cursorSeq === null ? '当前最新' : `回放到 seq ${cursorSeq}`}</span>
      </div>
      <div className="ftv-artifact-timeline__track">
        {ordered.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === selectedId ? 'is-selected' : undefined}
            onClick={() => onSelect(item.id)}
            title={item.name}
          >
            <i aria-hidden="true" />
            <span>{item.name}</span>
            <small>{item.latestEventSeq !== undefined ? `seq ${item.latestEventSeq}` : '当前观察'}</small>
          </button>
        ))}
      </div>
    </section>
  )
}

function DiffViewer({ diff }: { diff: DiffResult }) {
  return (
    <div className="ftv-diff" role="table" aria-label="版本差异">
      <div className="ftv-diff__stats">
        <span className="is-added">+{diff.added}</span>
        <span className="is-removed">-{diff.removed}</span>
        {diff.truncated ? <span>差异已截断</span> : null}
      </div>
      <div className="ftv-diff__body">
        {diff.changes.map((change, index) => (
          <div key={index} className={`ftv-diff__line is-${change.type}`}>
            <span className="ftv-diff__gutter">{change.oldLine ?? ''}</span>
            <span className="ftv-diff__gutter">{change.newLine ?? ''}</span>
            <code>{change.type === 'add' ? '+' : change.type === 'remove' ? '-' : ' '}{change.line}</code>
          </div>
        ))}
      </div>
    </div>
  )
}

function ProvenanceList({
  provenance,
  relations,
  onJumpToEvent
}: {
  provenance: ArtifactProvenanceRecord[]
  relations: ArtifactDetailResponse['relations']
  onJumpToEvent: (seq: number | undefined, toolCallId?: string) => void
}) {
  return (
    <div className="ftv-artifact-provenance">
      {provenance.length === 0 ? <p className="ftv-artifact-note">尚无来源记录。</p> : null}
      {provenance.map((record) => (
        <article key={record.id} className="ftv-artifact-provenance__item">
          <div className="ftv-artifact-provenance__head">
            <span className="ftv-chip">{sourceTypeLabel(record.sourceType)}</span>
            <span className={`ftv-chip ftv-confidence--${record.confidence}`}>{confidenceLabel(record.confidence)}</span>
            {record.eventSeq !== undefined ? <span className="ftv-chip">seq {record.eventSeq}</span> : <span className="ftv-chip">当前观察</span>}
          </div>
          <dl className="ftv-facts">
            {record.agentId ? <div><dt>Agent</dt><dd>{record.agentId}</dd></div> : null}
            {record.parentAgentId ? <div><dt>父 Agent</dt><dd>{record.parentAgentId}</dd></div> : null}
            {record.turnId ? <div><dt>Turn</dt><dd>{record.turnId}</dd></div> : null}
            {record.toolCallId ? <div><dt>Tool Call</dt><dd>{record.toolCallId}</dd></div> : null}
            <div><dt>时间</dt><dd>{formatTime(record.createdAt)}</dd></div>
          </dl>
          {record.eventSeq !== undefined ? (
            <button
              type="button"
              className="ftv-btn ftv-btn--ghost"
              onClick={() => onJumpToEvent(record.eventSeq, record.toolCallId)}
            >
              <ChevronRight size={12} />
              查看来源执行
            </button>
          ) : null}
        </article>
      ))}
      {relations.length > 0 ? (
        <section className="ftv-artifact-relations">
          <div className="ftv-section-label"><span>产物关系</span><span>RELATIONS</span></div>
          {relations.map((relation) => (
            <div key={relation.id} className="ftv-artifact-relation">
              <span className="ftv-chip">{relationLabel(relation.relationType)}</span>
              <span>{relation.sourceArtifactId.slice(-8)} → {relation.targetArtifactId.slice(-8)}</span>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  )
}

export function ArtifactCenter({
  sessionId,
  cursorSeq,
  selectedArtifactId,
  artifactTick,
  onSelectArtifact,
  onJumpToEvent
}: {
  sessionId: string
  cursorSeq: number | null
  selectedArtifactId: string | null
  artifactTick: number
  onSelectArtifact: (id: string | null) => void
  onJumpToEvent: (seq: number | undefined, toolCallId?: string) => void
}) {
  const [capabilities, setCapabilities] = useState<ArtifactCapabilities | null>(null)
  const [filters, setFilters] = useState<ArtifactFilters>(EMPTY_FILTERS)
  const [layout, setLayout] = useState<'list' | 'grid'>('list')
  const [items, setItems] = useState<ArtifactListItem[]>([])
  const [total, setTotal] = useState(0)
  const [nextCursor, setNextCursor] = useState<string | undefined>()
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [detail, setDetail] = useState<ArtifactDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<DetailTab>('overview')
  const [preview, setPreview] = useState<PreviewManifest | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewVersionId, setPreviewVersionId] = useState<string | null>(null)
  const [diffFrom, setDiffFrom] = useState('')
  const [diffTo, setDiffTo] = useState('')
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [diffError, setDiffError] = useState<string | null>(null)
  const [revalidating, setRevalidating] = useState(false)
  const [gitRefreshing, setGitRefreshing] = useState(false)
  const [gitMessage, setGitMessage] = useState<string | null>(null)
  const [localTick, setLocalTick] = useState(0)

  useEffect(() => {
    const abort = new AbortController()
    fetchJson<{ capabilities: ArtifactCapabilities }>('/artifacts/capabilities', abort.signal)
      .then((result) => setCapabilities(result.capabilities))
      .catch(() => undefined)
    return () => abort.abort()
  }, [localTick])

  useEffect(() => {
    setFilters(EMPTY_FILTERS)
    setDetail(null)
    setPreview(null)
    setDiff(null)
    setDetailTab('overview')
    setPreviewVersionId(null)
  }, [sessionId])

  const query = useMemo(() => {
    const params = new URLSearchParams()
    params.set('sessionId', sessionId)
    params.set('limit', '50')
    if (cursorSeq !== null) params.set('atSeq', String(cursorSeq))
    if (filters.type) params.set('type', filters.type)
    if (filters.status) params.set('status', filters.status)
    if (filters.confidence) params.set('confidence', filters.confidence)
    if (filters.agentId) params.set('agentId', filters.agentId)
    if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim())
    if (filters.fromDate) {
      const from = new Date(`${filters.fromDate}T00:00:00`).getTime()
      if (Number.isFinite(from)) params.set('from', String(from))
    }
    if (filters.toDate) {
      const to = new Date(`${filters.toDate}T23:59:59.999`).getTime()
      if (Number.isFinite(to)) params.set('to', String(to))
    }
    return params
  }, [sessionId, cursorSeq, filters])

  useEffect(() => {
    const abort = new AbortController()
    setLoading(true)
    setError(null)
    fetchJson<ListApiResponse>(`/artifacts?${query.toString()}`, abort.signal)
      .then((result) => {
        setItems(result.artifacts)
        setTotal(result.total)
        setNextCursor(result.nextCursor)
      })
      .catch((reason: unknown) => {
        if (abort.signal.aborted) return
        setError(reason instanceof Error ? reason.message : '读取产物失败')
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false)
      })
    return () => abort.abort()
  }, [query, artifactTick, localTick])

  useEffect(() => {
    if (!selectedArtifactId && items.length > 0) onSelectArtifact(items[0]!.id)
  }, [items, selectedArtifactId, onSelectArtifact])

  useEffect(() => {
    if (!selectedArtifactId) {
      setDetail(null)
      setDetailError(null)
      return
    }
    const abort = new AbortController()
    setDetailLoading(true)
    setDetailError(null)
    const params = new URLSearchParams()
    if (cursorSeq !== null) params.set('atSeq', String(cursorSeq))
    fetchJson<DetailApiResponse>(
      `/artifacts/${encodeURIComponent(selectedArtifactId)}${params.size ? `?${params.toString()}` : ''}`,
      abort.signal
    )
      .then((result) => {
        setDetail(result)
        setPreviewVersionId(null)
        setDiff(null)
        setDiffError(null)
      })
      .catch((reason: unknown) => {
        if (abort.signal.aborted) return
        setDetailError(reason instanceof Error ? reason.message : '读取产物详情失败')
      })
      .finally(() => {
        if (!abort.signal.aborted) setDetailLoading(false)
      })
    return () => abort.abort()
  }, [selectedArtifactId, cursorSeq, artifactTick, localTick])

  useEffect(() => {
    if (!detail) return
    const ids = new Set(detail.versions.map((version) => version.id))
    if (detail.versions.length >= 2) {
      if (!ids.has(diffFrom)) setDiffFrom(detail.versions[1]!.id)
      if (!ids.has(diffTo)) setDiffTo(detail.versions[0]!.id)
    } else if (detail.versions.length === 1) {
      setDiffFrom(detail.versions[0]!.id)
      setDiffTo(detail.versions[0]!.id)
    } else {
      setDiffFrom('')
      setDiffTo('')
    }
  }, [detail, diffFrom, diffTo])

  useEffect(() => {
    if (!selectedArtifactId || detailTab !== 'preview') return
    const abort = new AbortController()
    setPreviewLoading(true)
    setPreviewError(null)
    const params = new URLSearchParams()
    if (previewVersionId) params.set('versionId', previewVersionId)
    else if (cursorSeq !== null) params.set('atSeq', String(cursorSeq))
    fetchJson<PreviewApiResponse>(
      `/artifacts/${encodeURIComponent(selectedArtifactId)}/preview${params.size ? `?${params.toString()}` : ''}`,
      abort.signal
    )
      .then((result) => setPreview(result.preview))
      .catch((reason: unknown) => {
        if (abort.signal.aborted) return
        setPreview(null)
        setPreviewError(reason instanceof Error ? reason.message : '预览失败')
      })
      .finally(() => {
        if (!abort.signal.aborted) setPreviewLoading(false)
      })
    return () => abort.abort()
  }, [selectedArtifactId, detailTab, previewVersionId, cursorSeq, artifactTick, localTick])

  const agents = useMemo(
    () => [...new Set(items.map((item) => item.sourceAgentId).filter((value): value is string => Boolean(value)))],
    [items]
  )

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return
    const params = new URLSearchParams(query)
    params.set('cursor', nextCursor)
    setLoadingMore(true)
    try {
      const result = await fetchJson<ListApiResponse>(`/artifacts?${params.toString()}`)
      setItems((current) => {
        const known = new Set(current.map((item) => item.id))
        return [...current, ...result.artifacts.filter((item) => !known.has(item.id))]
      })
      setNextCursor(result.nextCursor)
      setTotal(result.total)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '加载更多失败')
    } finally {
      setLoadingMore(false)
    }
  }

  const runDiff = async () => {
    if (!selectedArtifactId || !diffFrom || !diffTo) return
    setDiffLoading(true)
    setDiffError(null)
    try {
      const result = await fetchJson<DiffApiResponse>(
        `/artifacts/${encodeURIComponent(selectedArtifactId)}/diff?from=${encodeURIComponent(diffFrom)}&to=${encodeURIComponent(diffTo)}`
      )
      setDiff(result.diff)
    } catch (reason) {
      setDiff(null)
      setDiffError(reason instanceof Error ? reason.message : '差异比较失败')
    } finally {
      setDiffLoading(false)
    }
  }

  const revalidate = async () => {
    if (!selectedArtifactId || revalidating) return
    setRevalidating(true)
    try {
      const result = await fetchJson<DetailApiResponse>(`/artifacts/${encodeURIComponent(selectedArtifactId)}/revalidate`)
      setDetail(result)
      setLocalTick((value) => value + 1)
    } catch (reason) {
      setDetailError(reason instanceof Error ? reason.message : '重新验证失败')
    } finally {
      setRevalidating(false)
    }
  }

  const refreshGit = async () => {
    if (gitRefreshing) return
    setGitRefreshing(true)
    setGitMessage(null)
    try {
      const result = await fetchJson<{ changed: number; recorded: number; skipped: number }>(
        `/artifacts/git/refresh?sessionId=${encodeURIComponent(sessionId)}`
      )
      setGitMessage(`Git 只读观察完成：发现 ${result.changed} 项，记录 ${result.recorded} 项，跳过 ${result.skipped} 项。`)
      setLocalTick((value) => value + 1)
    } catch (reason) {
      setGitMessage(reason instanceof Error ? reason.message : 'Git 只读观察失败')
    } finally {
      setGitRefreshing(false)
    }
  }

  const updateFilter = (key: keyof ArtifactFilters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }))
  }

  const current = detail?.artifact ?? null
  const latestEvent = detail?.provenance.find((record) => record.eventSeq !== undefined)

  return (
    <section className="ftv-artifact-center" aria-label="Artifact Center">
      <div className="ftv-artifact-center__head">
        <div>
          <p className="ftv-eyebrow">ARTIFACT CENTER</p>
          <h3>执行产物</h3>
          <p className="ftv-artifact-center__hint">
            发现、预览并追溯 Agent 产生的真实成果；所有预览均经过授权与脱敏。
          </p>
        </div>
        <div className="ftv-artifact-center__meta">
          <button
            type="button"
            className="ftv-btn ftv-btn--ghost"
            onClick={() => void refreshGit()}
            disabled={gitRefreshing}
            title="只读执行 Git status，不暂存、不提交、不归因给 Agent"
          >
            {gitRefreshing ? <LoaderCircle size={12} className="ftv-spin" /> : <GitCompare size={12} />}
            刷新 Git 变更
          </button>
          <span className="ftv-chip"><Database size={11} />{total} 项</span>
          <div className="ftv-segmented ftv-segmented--layout" role="group" aria-label="产物布局">
            <button type="button" aria-pressed={layout === 'list'} className={layout === 'list' ? 'is-active' : undefined} onClick={() => setLayout('list')}>
              <List size={13} />列表
            </button>
            <button type="button" aria-pressed={layout === 'grid'} className={layout === 'grid' ? 'is-active' : undefined} onClick={() => setLayout('grid')}>
              <LayoutGrid size={13} />网格
            </button>
          </div>
        </div>
      </div>

      {capabilities && !capabilities.snapshotsEnabled ? (
        <div className="ftv-banner ftv-banner--info" role="status">
          <ShieldCheck size={15} />
          <div>
            <strong>历史快照未开启</strong>
            <span>版本元数据与当前预览可用；历史版本差异需要先在 DSH 插件配置中显式开启脱敏文本快照。</span>
          </div>
        </div>
      ) : null}
      {gitMessage ? (
        <div className="ftv-banner ftv-banner--info" role="status">
          <GitCompare size={15} />
          <div>
            <strong>Git 只读观察</strong>
            <span>{gitMessage} 变更来源标记为可关联，不自动归因给 Agent。</span>
          </div>
        </div>
      ) : null}

      <div className="ftv-artifact-filters">
        <label className="ftv-select">
          <span className="ftv-sr">产物类型</span>
          <ListFilter size={12} />
          <select value={filters.type} onChange={(event) => updateFilter('type', event.target.value)}>
            <option value="">全部类型</option>
            {(['file', 'code', 'image', 'video', 'audio', 'document', 'web-page', 'report', 'test-result', 'dataset', 'diagram', 'other'] as const).map((type) => (
              <option key={type} value={type}>{typeLabel(type)}</option>
            ))}
          </select>
        </label>
        <label className="ftv-select">
          <span className="ftv-sr">产物状态</span>
          <select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}>
            <option value="">全部状态</option>
            {(['available', 'updated', 'deleted', 'unavailable', 'unverified', 'detected'] as const).map((status) => (
              <option key={status} value={status}>{statusLabel(status)}</option>
            ))}
          </select>
        </label>
        <label className="ftv-select">
          <span className="ftv-sr">来源可信度</span>
          <ShieldCheck size={12} />
          <select value={filters.confidence} onChange={(event) => updateFilter('confidence', event.target.value)}>
            <option value="">全部可信度</option>
            <option value="verified">已验证</option>
            <option value="correlated">可关联</option>
            <option value="unverified">未验证</option>
          </select>
        </label>
        <label className="ftv-select">
          <span className="ftv-sr">来源 Agent</span>
          <Bot size={12} />
          <select value={filters.agentId} onChange={(event) => updateFilter('agentId', event.target.value)}>
            <option value="">全部 Agent</option>
            {agents.map((agent) => <option key={agent} value={agent}>{agent.slice(0, 18)}</option>)}
          </select>
        </label>
        <label className="ftv-artifact-date">
          <span className="ftv-sr">起始日期</span>
          <input type="date" value={filters.fromDate} onChange={(event) => updateFilter('fromDate', event.target.value)} aria-label="起始日期" />
        </label>
        <label className="ftv-artifact-date">
          <span className="ftv-sr">结束日期</span>
          <input type="date" value={filters.toDate} onChange={(event) => updateFilter('toDate', event.target.value)} aria-label="结束日期" />
        </label>
        <div className="ftv-search ftv-search--compact ftv-artifact-search">
          <Search size={13} />
          <input
            value={filters.keyword}
            onChange={(event) => updateFilter('keyword', event.target.value)}
            placeholder="搜索名称或路径"
            aria-label="搜索产物"
          />
        </div>
      </div>

      <ArtifactTimeline
        items={items}
        selectedId={selectedArtifactId}
        cursorSeq={cursorSeq}
        onSelect={(id) => onSelectArtifact(id)}
      />

      <div className="ftv-artifact-workspace">
        <div className={`ftv-artifact-browser is-${layout}`}>
          {loading ? (
            <div className="ftv-artifact-state" aria-busy="true">
              <LoaderCircle size={20} className="ftv-spin" />
              <span>正在读取产物索引…</span>
            </div>
          ) : error ? (
            <div className="ftv-artifact-state is-error" role="alert">
              <CircleAlert size={20} />
              <span>{error}</span>
            </div>
          ) : items.length === 0 ? (
            <div className="ftv-artifact-state">
              <BoxesIcon />
              <strong>还没有可显示的产物</strong>
              <span>当前游标或筛选条件下没有真实来源证据。未知工具不会被猜测为产物。</span>
            </div>
          ) : (
            <>
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`ftv-artifact-card${item.id === selectedArtifactId ? ' is-selected' : ''}`}
                  onClick={() => onSelectArtifact(item.id)}
                  aria-pressed={item.id === selectedArtifactId}
                >
                  <span className={`ftv-artifact-card__icon is-${item.type}`}>{artifactIcon(item.type)}</span>
                  <span className="ftv-artifact-card__body">
                    <span className="ftv-artifact-card__title">
                      <strong>{item.name}</strong>
                      <span className={`ftv-artifact-status is-${item.stateAtCursor?.status ?? item.currentStatus}`}>
                        {statusLabel(item.stateAtCursor?.status ?? item.currentStatus)}
                      </span>
                    </span>
                    <span className="ftv-artifact-card__meta">
                      <span>{typeLabel(item.type)}</span>
                      <span>{formatBytes(item.sizeBytes)}</span>
                      <span>v{item.versionCount}</span>
                      <span>{confidenceLabel(item.latestConfidence)}</span>
                    </span>
                    <span className="ftv-artifact-card__meta">
                      <span><Bot size={11} />{item.sourceAgentId?.slice(0, 14) ?? 'Agent 未确定'}</span>
                      {item.sourceToolCallId ? <span><Wrench size={11} />{item.sourceToolCallId.slice(0, 18)}</span> : null}
                      <span><Clock3 size={11} />{formatTime(item.updatedAt)}</span>
                    </span>
                  </span>
                </button>
              ))}
              {nextCursor ? (
                <button type="button" className="ftv-btn ftv-artifact-more" onClick={() => void loadMore()} disabled={loadingMore}>
                  {loadingMore ? <LoaderCircle size={13} className="ftv-spin" /> : <ChevronRight size={13} />}
                  加载更多
                </button>
              ) : null}
            </>
          )}
        </div>

        <aside className="ftv-artifact-detail" aria-label="产物详情">
          {!selectedArtifactId ? (
            <div className="ftv-artifact-state">
              <Eye size={22} />
              <strong>选择一个产物</strong>
              <span>查看当前状态、安全预览、版本变化与真实来源链。</span>
            </div>
          ) : detailLoading && !detail ? (
            <div className="ftv-artifact-state" aria-busy="true">
              <LoaderCircle size={20} className="ftv-spin" />
              <span>正在读取产物详情…</span>
            </div>
          ) : detailError ? (
            <div className="ftv-artifact-state is-error" role="alert">
              <CircleAlert size={20} />
              <span>{detailError}</span>
            </div>
          ) : detail && current ? (
            <>
              <div className="ftv-artifact-detail__head">
                <div className="ftv-artifact-detail__title">
                  <span className={`ftv-artifact-card__icon is-${current.type}`}>{artifactIcon(current.type)}</span>
                  <div>
                    <p className="ftv-eyebrow">ARTIFACT INSPECTOR</p>
                    <h4>{current.name}</h4>
                    <p className="ftv-artifact-detail__path">{current.relativePath ?? current.resourceRef ?? '受控资源'}</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="ftv-btn ftv-btn--ghost"
                  onClick={() => void revalidate()}
                  disabled={revalidating || !current.relativePath}
                  title="重新读取当前文件并记录当前观察，不修改原文件"
                >
                  {revalidating ? <LoaderCircle size={12} className="ftv-spin" /> : <RefreshCw size={12} />}
                  重新验证
                </button>
              </div>

              {current.stateAtCursor && current.stateAtCursor.visible && current.stateAtCursor.status !== current.currentStatus ? (
                <div className="ftv-banner ftv-banner--info" role="status">
                  <History size={14} />
                  <div>
                    <strong>历史回放状态</strong>
                    <span>该产物在游标处为“{statusLabel(current.stateAtCursor.status)}”，当前文件状态为“{statusLabel(current.currentStatus)}”。</span>
                  </div>
                </div>
              ) : null}

              <div className="ftv-segmented ftv-artifact-tabs" role="tablist" aria-label="产物详情分区">
                {([
                  ['overview', '概览'],
                  ['preview', '预览'],
                  ['versions', '版本'],
                  ['provenance', '来源']
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={detailTab === value}
                    className={detailTab === value ? 'is-active' : undefined}
                    onClick={() => setDetailTab(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {detailTab === 'overview' ? (
                <div className="ftv-artifact-panel">
                  <dl className="ftv-facts">
                    <div><dt>类型</dt><dd>{typeLabel(current.type)} · {current.mimeType ?? '未知 MIME'}</dd></div>
                    <div><dt>状态</dt><dd>{statusLabel(current.currentStatus)}</dd></div>
                    <div><dt>大小</dt><dd>{formatBytes(current.sizeBytes)}</dd></div>
                    <div><dt>版本数</dt><dd>{current.versionCount}</dd></div>
                    <div><dt>来源 Agent</dt><dd>{current.sourceAgentId ?? '未确定'}</dd></div>
                    <div><dt>父 Agent</dt><dd>{current.parentAgentId ?? '—'}</dd></div>
                    <div><dt>来源工具</dt><dd>{current.sourceToolCallId ?? '—'}</dd></div>
                    <div><dt>首次事件</dt><dd>{current.firstEventSeq ?? '—'}</dd></div>
                    <div><dt>最新事件</dt><dd>{current.latestEventSeq ?? '—'}</dd></div>
                    <div><dt>创建时间</dt><dd>{formatTime(current.createdAt)}</dd></div>
                    <div><dt>更新时间</dt><dd>{formatTime(current.updatedAt)}</dd></div>
                    <div><dt>内容 Hash</dt><dd>{current.contentHash ? current.contentHash.slice(0, 16) : '未计算'}</dd></div>
                  </dl>
                  {current.metadata && Object.keys(current.metadata).length > 0 ? (
                    <details className="ftv-detail-block ftv-detail-block--raw">
                      <summary className="ftv-detail-block__head">
                        <Braces size={12} /><span>安全元数据</span><ChevronRight size={12} />
                      </summary>
                      <pre>{JSON.stringify(current.metadata, null, 2)}</pre>
                    </details>
                  ) : null}
                  {latestEvent ? (
                    <button
                      type="button"
                      className="ftv-btn ftv-btn--primary"
                      onClick={() => onJumpToEvent(latestEvent.eventSeq, latestEvent.toolCallId)}
                    >
                      <ChevronRight size={13} />
                      定位来源执行
                    </button>
                  ) : (
                    <p className="ftv-artifact-note">该版本来自当前文件观察，没有可直接跳转的 Session 事件。</p>
                  )}
                </div>
              ) : null}

              {detailTab === 'preview' ? (
                <div className="ftv-artifact-panel">
                  <div className="ftv-artifact-preview__bar">
                    <span className="ftv-chip">{preview ? preview.kind : '预览'}</span>
                    {preview ? <span className="ftv-chip">{preview.source === 'snapshot' ? '脱敏快照' : '当前文件'}</span> : null}
                    {preview?.historical ? <span className="ftv-chip ftv-chip--warn">历史版本</span> : null}
                    {preview?.truncated ? <span className="ftv-chip ftv-chip--warn">已截断</span> : null}
                  </div>
                  {previewLoading ? (
                    <div className="ftv-artifact-state" aria-busy="true">
                      <LoaderCircle size={18} className="ftv-spin" /><span>正在生成安全预览…</span>
                    </div>
                  ) : previewError ? (
                    <div className="ftv-artifact-state is-error" role="alert">
                      <CircleAlert size={18} /><span>{previewError}</span>
                    </div>
                  ) : preview ? (
                    <>
                      <PreviewBody preview={preview} artifactType={current.type} />
                      {preview.message ? <p className="ftv-artifact-note">{preview.message}</p> : null}
                    </>
                  ) : (
                    <p className="ftv-artifact-note">暂无预览。</p>
                  )}
                </div>
              ) : null}

              {detailTab === 'versions' ? (
                <div className="ftv-artifact-panel">
                  {detail.versions.length === 0 ? <p className="ftv-artifact-note">尚未生成版本。</p> : null}
                  <div className="ftv-artifact-versions">
                    {detail.versions.map((version) => (
                      <article key={version.id} className="ftv-artifact-version">
                        <div className="ftv-artifact-version__head">
                          <strong>v{version.version}</strong>
                          <span className="ftv-chip">{changeTypeLabel(version.changeType)}</span>
                          {version.snapshotRef ? <span className="ftv-chip">有快照</span> : <span className="ftv-chip">仅元数据</span>}
                          {version.sourceEventSeq !== undefined ? <span className="ftv-chip">seq {version.sourceEventSeq}</span> : <span className="ftv-chip">当前观察</span>}
                        </div>
                        <p>{version.changeType === 'deleted' ? '删除记录' : version.contentHash ? `Hash ${version.contentHash.slice(0, 12)}` : '内容未恢复'}</p>
                        <div className="ftv-artifact-version__actions">
                          <button type="button" className="ftv-btn ftv-btn--ghost" onClick={() => { setPreviewVersionId(version.id); setDetailTab('preview') }}>
                            <Eye size={12} />预览
                          </button>
                          <button type="button" className="ftv-btn ftv-btn--ghost" onClick={() => setDiffFrom(version.id)}>设为起点</button>
                          <button type="button" className="ftv-btn ftv-btn--ghost" onClick={() => setDiffTo(version.id)}>设为终点</button>
                        </div>
                      </article>
                    ))}
                  </div>
                  {detail.versions.length >= 2 ? (
                    <div className="ftv-artifact-diff-tools">
                      <label className="ftv-select">
                        <span className="ftv-sr">差异起点</span>
                        <GitCompare size={12} />
                        <select value={diffFrom} onChange={(event) => setDiffFrom(event.target.value)}>
                          {detail.versions.map((version) => <option key={version.id} value={version.id}>v{version.version} · {changeTypeLabel(version.changeType)}</option>)}
                        </select>
                      </label>
                      <label className="ftv-select">
                        <span className="ftv-sr">差异终点</span>
                        <select value={diffTo} onChange={(event) => setDiffTo(event.target.value)}>
                          {detail.versions.map((version) => <option key={version.id} value={version.id}>v{version.version} · {changeTypeLabel(version.changeType)}</option>)}
                        </select>
                      </label>
                      <button type="button" className="ftv-btn ftv-btn--primary" onClick={() => void runDiff()} disabled={diffLoading}>
                        {diffLoading ? <LoaderCircle size={12} className="ftv-spin" /> : <GitCompare size={12} />}
                        比较
                      </button>
                    </div>
                  ) : null}
                  {diffError ? <div className="ftv-banner ftv-banner--warn" role="status"><CircleAlert size={14} /><div><strong>无法比较</strong><span>{diffError}</span></div></div> : null}
                  {diff ? <DiffViewer diff={diff} /> : null}
                </div>
              ) : null}

              {detailTab === 'provenance' ? (
                <div className="ftv-artifact-panel">
                  <ProvenanceList provenance={detail.provenance} relations={detail.relations} onJumpToEvent={onJumpToEvent} />
                </div>
              ) : null}
            </>
          ) : null}
        </aside>
      </div>
    </section>
  )
}

function BoxesIcon() {
  return <LayoutGrid size={22} />
}

export function RelatedArtifacts({
  sessionId,
  callId,
  seqs,
  cursorSeq,
  onOpenArtifact
}: {
  sessionId: string
  callId?: string
  seqs?: number[]
  cursorSeq: number | null
  onOpenArtifact: (id: string) => void
}) {
  const [items, setItems] = useState<ArtifactListItem[]>([])
  useEffect(() => {
    if (!callId && (!seqs || seqs.length === 0)) {
      setItems([])
      return
    }
    const abort = new AbortController()
    const params = new URLSearchParams({ sessionId, limit: '100' })
    if (cursorSeq !== null) params.set('atSeq', String(cursorSeq))
    fetchJson<ListApiResponse>(`/artifacts?${params.toString()}`, abort.signal)
      .then((result) => {
        setItems(result.artifacts.filter((item) =>
          (callId && item.sourceToolCallId === callId) ||
          (seqs && item.latestEventSeq !== undefined && seqs.includes(item.latestEventSeq))
        ))
      })
      .catch(() => setItems([]))
    return () => abort.abort()
  }, [sessionId, callId, cursorSeq, seqs])
  if (items.length === 0) return null
  return (
    <section className="ftv-related-artifacts">
      <div className="ftv-section-label"><span>关联产物</span><span>ARTIFACTS</span></div>
      {items.map((item) => (
        <button key={item.id} type="button" className="ftv-related-artifact" onClick={() => onOpenArtifact(item.id)}>
          <span className={`ftv-artifact-card__icon is-${item.type}`}>{artifactIcon(item.type)}</span>
          <span><strong>{item.name}</strong><small>{typeLabel(item.type)} · {statusLabel(item.stateAtCursor?.status ?? item.currentStatus)}</small></span>
          <ChevronRight size={13} />
        </button>
      ))}
    </section>
  )
}
