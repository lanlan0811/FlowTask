import type { IncomingMessage, ServerResponse } from 'node:http'
import { SessionModel } from './model'
import {
  ArtifactStore,
  DEFAULT_MAX_PAGE_SIZE,
  DEFAULT_PREVIEW_HTML_MAX_BYTES,
  DEFAULT_PREVIEW_IMAGE_MAX_BYTES,
  DEFAULT_PREVIEW_MEDIA_MAX_BYTES,
  DEFAULT_PREVIEW_PDF_MAX_BYTES,
  DEFAULT_PREVIEW_TEXT_MAX_BYTES
} from './artifact/artifact-store'
import { ArtifactApi } from './artifact/artifact-api'
import { ArtifactIndexer } from './artifact/engine'
import { GitAdapter } from './artifact/git'
import {
  ArtifactPreviewService,
  type ArtifactReadContext
} from './artifact/preview'
import type { ArtifactCapabilities, ArtifactNotification } from './artifact/types'
import type {
  AgentLike,
  AssistantStreamFrameLike,
  ExecutionNode,
  SessionCatalog,
  SessionDelta,
  SessionEventLike,
  SessionHeaderLike,
  SessionQueryLike,
  SessionSnapshot,
  SessionStreamMessage,
  SessionSummary,
  SubagentRunInfoLike
} from './protocol'
import { isRecord, sessionSummaryFromHeader } from './protocol'
import type { VisualizerStore } from './store'

const STREAM_BUFFER_LIMIT = 500
const CATALOG_TTL_MS = 1_500
const HEARTBEAT_MS = 15_000
const STREAM_FLUSH_MS = 80
const SESSION_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,200}$/

export interface AgentRegistryLike {
  list(): AgentLike[]
  get?(id: string): AgentLike | undefined
}

export interface VisualizerServiceOptions {
  sessionQuery: SessionQueryLike
  agents?: AgentRegistryLike
  store?: VisualizerStore | null
  now?: () => number
  pluginVersion?: string
  artifactSnapshots?: boolean
  artifactSnapshotMaxFileBytes?: number
  artifactSnapshotMaxSessionBytes?: number
}

interface Subscriber {
  response: ServerResponse
  ready: boolean
  queue: SessionDelta[]
  heartbeat: NodeJS.Timeout
}

interface CatalogEntry {
  summary: SessionSummary
  formatStatus?: 'current' | 'migration-required'
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed) return
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.end(JSON.stringify(body))
}

function sendStreamMessage(response: ServerResponse, message: SessionStreamMessage): void {
  if (response.destroyed || response.writableEnded) return
  response.write(`${JSON.stringify(message)}\n`)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '读取失败'
}

function summaryFromHeader(header: SessionHeaderLike, live: boolean): SessionSummary {
  return sessionSummaryFromHeader(header, live)
}

function sameSummary(left: SessionSummary, right: SessionSummary): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export class VisualizerService {
  private readonly sessionQuery: SessionQueryLike
  private readonly agents?: AgentRegistryLike
  private readonly store: VisualizerStore | null
  private readonly now: () => number
  private readonly pluginVersion: string
  private readonly artifactStore: ArtifactStore | null
  private readonly artifactIndexer: ArtifactIndexer | null
  private readonly artifactPreview: ArtifactPreviewService | null
  private readonly artifactApi: ArtifactApi | null
  private readonly artifactUnavailableReason: string | undefined
  private readonly models = new Map<string, SessionModel>()
  private readonly loading = new Map<string, Promise<SessionModel>>()
  private readonly bufferedEvents = new Map<string, SessionEventLike[]>()
  private readonly subscribers = new Map<string, Set<Subscriber>>()
  private readonly rings = new Map<string, SessionDelta[]>()
  private readonly flushTimers = new Map<string, NodeJS.Timeout>()
  private readonly liveAgents = new Set<string>()
  private readonly catalog = new Map<string, CatalogEntry>()
  private readonly removedSessions = new Set<string>()
  private catalogRevision = 0
  private catalogSource: 'native' | 'cache' | 'mixed' = 'native'
  private catalogStale = false
  private catalogError: string | undefined
  private lastCatalogRefresh = 0
  private disposed = false
  private started = false

  constructor(options: VisualizerServiceOptions) {
    this.sessionQuery = options.sessionQuery
    this.agents = options.agents
    this.store = options.store ?? null
    this.now = options.now ?? Date.now
    this.pluginVersion = options.pluginVersion ?? 'dev'
    let artifactStore: ArtifactStore | null = null
    let artifactUnavailableReason: string | undefined
    if (this.store) {
      const opened = ArtifactStore.tryOpen(this.store.database, {
        snapshotsEnabled: options.artifactSnapshots === true,
        ...(options.artifactSnapshotMaxFileBytes !== undefined
          ? { snapshotMaxFileBytes: options.artifactSnapshotMaxFileBytes }
          : {}),
        ...(options.artifactSnapshotMaxSessionBytes !== undefined
          ? { snapshotMaxSessionBytes: options.artifactSnapshotMaxSessionBytes }
          : {}),
        now: this.now
      })
      artifactStore = opened.store ?? null
      artifactUnavailableReason = opened.error
      if (artifactStore) {
        this.store.setPruneHook((maxBytes) => artifactStore?.evictSnapshotsToFit(maxBytes))
      }
    }
    this.artifactStore = artifactStore
    this.artifactUnavailableReason = artifactUnavailableReason
    this.artifactIndexer = artifactStore
      ? new ArtifactIndexer({
          store: artifactStore,
          now: this.now,
          onChange: (notification) => this.publishArtifactNotification(notification)
        })
      : null
    this.artifactPreview = artifactStore
      ? new ArtifactPreviewService({
          store: artifactStore,
          getContext: (sessionId) => this.artifactContext(sessionId)
        })
      : null
    this.artifactApi = artifactStore && this.artifactIndexer && this.artifactPreview
      ? new ArtifactApi({
          store: artifactStore,
          indexer: this.artifactIndexer,
          preview: this.artifactPreview,
          git: new GitAdapter(this.artifactIndexer),
          ensureSession: async (sessionId) => {
            await this.ensureLoaded(sessionId)
            await this.artifactIndexer?.drain(sessionId)
          },
          getContext: (sessionId) => this.artifactContext(sessionId)
        })
      : null
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    try {
      for (const agent of this.agents?.list() ?? []) {
        const id = agent.session?.id ?? agent.session?.header?.id
        if (id) this.liveAgents.add(id)
      }
    } catch {
      // 运行时服务不可用时，仍以原生 Session 列表为准。
    }
    await this.refreshCatalog(true)
  }

  getArtifactCapabilities(): ArtifactCapabilities {
    if (this.artifactStore) {
      return this.artifactStore.getCapabilities(this.artifactUnavailableReason)
    }
    return {
      enabled: false,
      snapshotsEnabled: false,
      snapshotMaxFileBytes: 1024 * 1024,
      snapshotMaxSessionBytes: 20 * 1024 * 1024,
      previewTextMaxBytes: DEFAULT_PREVIEW_TEXT_MAX_BYTES,
      previewHtmlMaxBytes: DEFAULT_PREVIEW_HTML_MAX_BYTES,
      previewMediaMaxBytes: DEFAULT_PREVIEW_MEDIA_MAX_BYTES,
      previewImageMaxBytes: DEFAULT_PREVIEW_IMAGE_MAX_BYTES,
      previewPdfMaxBytes: DEFAULT_PREVIEW_PDF_MAX_BYTES,
      maxPageSize: DEFAULT_MAX_PAGE_SIZE,
      ...(this.artifactUnavailableReason
        ? { unavailableReason: this.artifactUnavailableReason }
        : { unavailableReason: 'Artifact 存储不可用' })
    }
  }

  private async artifactContext(sessionId: string): Promise<ArtifactReadContext> {
    const model = await this.ensureLoaded(sessionId)
    const snapshot = model.snapshot()
    const native = snapshot.source === 'native'
    return {
      native,
      ...(native && snapshot.session.cwd ? { cwd: snapshot.session.cwd } : {}),
      ...(snapshot.session.parentSessionId ? { parentSessionId: snapshot.session.parentSessionId } : {})
    }
  }

  private publishArtifactNotification(notification: ArtifactNotification): void {
    const subscribers = this.subscribers.get(notification.sessionId)
    if (!subscribers) return
    for (const subscriber of subscribers) {
      if (!subscriber.ready) continue
      sendStreamMessage(subscriber.response, { type: 'artifact', notification })
    }
  }

  dispose(): void {
    this.disposed = true
    for (const timer of this.flushTimers.values()) clearTimeout(timer)
    this.flushTimers.clear()
    for (const subscribers of this.subscribers.values()) {
      for (const subscriber of subscribers) {
        clearInterval(subscriber.heartbeat)
        if (!subscriber.response.destroyed) subscriber.response.end()
      }
    }
    this.subscribers.clear()
    this.store?.close()
  }

  private isSessionId(value: string): boolean {
    return SESSION_ID_PATTERN.test(value)
  }

  private liveFor(sessionId: string, fallback = false): boolean {
    return fallback || this.liveAgents.has(sessionId)
  }

  async refreshCatalog(force = false): Promise<void> {
    if (this.disposed) return
    const current = this.now()
    if (!force && current - this.lastCatalogRefresh < CATALOG_TTL_MS) return
    this.lastCatalogRefresh = current
    try {
      const records = await this.sessionQuery.listSessions()
      const nativeIds = new Set<string>()
      for (const record of records) {
        const header = record.header
        if (this.removedSessions.has(header.id)) continue
        nativeIds.add(header.id)
        const existing = this.catalog.get(header.id)?.summary
        const cached = this.store?.listCachedSessions().find((item) => item.id === header.id)
        const base = existing ?? cached ?? summaryFromHeader(header, false)
        const summary: SessionSummary = {
          ...base,
          id: header.id,
          createdAt: header.createdAt,
          cwd: header.cwd,
          parentSessionId: header.parentSession,
          origin: header.origin,
          delegationDepth: header.delegationDepth,
          agentPreset: header.agentPreset,
          live: this.liveFor(header.id, record.live),
          formatStatus: record.formatStatus
        }
        const previous = this.catalog.get(header.id)
        if (!previous || !sameSummary(previous.summary, summary)) {
          this.catalog.set(header.id, { summary, formatStatus: record.formatStatus })
        }
      }
      for (const id of [...this.catalog.keys()]) {
        if (nativeIds.has(id)) continue
        this.catalog.delete(id)
        this.store?.deleteSession(id)
        this.models.delete(id)
        this.rings.delete(id)
        this.bufferedEvents.delete(id)
      }
      this.catalogSource = 'native'
      this.catalogStale = false
      this.catalogError = undefined
      this.catalogRevision += 1
      void this.hydrateTitles([...nativeIds].filter((id) => !this.catalog.get(id)?.summary.title))
    } catch (error) {
      const cached = this.store?.listCachedSessions() ?? []
      for (const summary of cached) {
        const previous = this.catalog.get(summary.id)
        if (!previous) this.catalog.set(summary.id, { summary: { ...summary, live: false } })
      }
      this.catalogSource = 'cache'
      this.catalogStale = true
      this.catalogError = errorMessage(error)
      this.catalogRevision += 1
    }
  }

  private async hydrateTitles(ids: readonly string[]): Promise<void> {
    if (!this.sessionQuery.readTitleSnapshots || ids.length === 0) return
    try {
      const results = await this.sessionQuery.readTitleSnapshots(ids.slice(0, 80))
      for (const result of results) {
        if (result.status !== 'fulfilled') continue
        const title = result.value.title?.title
        if (!title) continue
        const entry = this.catalog.get(result.sessionId)
        if (!entry || entry.summary.title === title) continue
        entry.summary = { ...entry.summary, title }
        this.catalog.set(result.sessionId, entry)
        this.models.get(result.sessionId)?.setTitle(title)
        this.catalogRevision += 1
      }
    } catch {
      // 标题只是列表辅助信息，失败不阻塞执行数据读取。
    }
  }

  async getCatalog(): Promise<SessionCatalog> {
    await this.refreshCatalog()
    const sessions = [...this.catalog.values()].map((entry) => entry.summary)
    sessions.sort((left, right) =>
      Number(right.live) - Number(left.live) ||
      right.updatedAt - left.updatedAt ||
      right.createdAt - left.createdAt
    )
    return {
      revision: this.catalogRevision,
      generatedAt: this.now(),
      source: this.catalogSource,
      stale: this.catalogStale,
      ...(this.catalogError ? { error: this.catalogError } : {}),
      sessions
    }
  }

  private updateCatalogFromModel(model: SessionModel): void {
    const snapshot = model.snapshot()
    const previous = this.catalog.get(model.id)?.summary
    this.catalog.set(model.id, {
      summary: {
        ...(previous ?? snapshot.session),
        ...snapshot.session,
        title: previous?.title ?? snapshot.session.title,
        live: snapshot.live
      },
      formatStatus: previous?.formatStatus
    })
    this.catalogRevision += 1
  }

  private bufferEvent(sessionId: string, event: SessionEventLike): void {
    const list = this.bufferedEvents.get(sessionId) ?? []
    list.push(event)
    if (list.length > 10_000) list.splice(0, list.length - 10_000)
    this.bufferedEvents.set(sessionId, list)
  }

  async onSessionEvent(session: { id?: string; header?: { id?: string } }, event: SessionEventLike): Promise<void> {
    const sessionId = session.id ?? session.header?.id
    if (!sessionId || !this.isSessionId(sessionId)) return
    this.removedSessions.delete(sessionId)
    const model = this.models.get(sessionId)
    if (!model) {
      this.bufferEvent(sessionId, event)
      void this.ensureLoaded(sessionId).catch(() => undefined)
      return
    }
    const delta = model.applySessionEvent(event)
    if (delta) this.publishDelta(sessionId, delta)
    this.updateCatalogFromModel(model)
    this.scheduleSave(sessionId, delta)
    if (this.artifactIndexer) {
      const summary = model.snapshot().session
      void this.artifactIndexer.live(sessionId, event, {
        cwd: summary.cwd,
        parentSessionId: summary.parentSessionId
      })
    }
  }

  async ensureLoaded(sessionId: string): Promise<SessionModel> {
    if (!this.isSessionId(sessionId)) throw new Error('Session ID 不合法')
    if (this.removedSessions.has(sessionId)) throw new Error('Session 已删除')
    const existing = this.models.get(sessionId)
    if (existing) return existing
    const pending = this.loading.get(sessionId)
    if (pending) return pending
    const load = this.loadSession(sessionId)
    this.loading.set(sessionId, load)
    try {
      return await load
    } finally {
      this.loading.delete(sessionId)
    }
  }

  private async loadSession(sessionId: string): Promise<SessionModel> {
    try {
      const log = await this.sessionQuery.readSession(sessionId)
      const live = this.liveFor(sessionId)
      const model = new SessionModel(sessionId, log.session, live)
      const inherited = log.inheritedEventCount ?? 0
      model.load(log.session, inherited, log.events, live)
      const buffered = this.bufferedEvents.get(sessionId) ?? []
      this.bufferedEvents.delete(sessionId)
      for (const event of buffered) {
        const delta = model.applySessionEvent(event)
        if (delta) this.publishDelta(sessionId, delta)
      }
      this.models.set(sessionId, model)
      this.updateCatalogFromModel(model)
      this.store?.saveSnapshot(this.decorateSnapshot(model.snapshot('native', false), sessionId))
      if (this.artifactIndexer) {
        const summary = model.snapshot().session
        void this.artifactIndexer.backfill(
          sessionId,
          [...log.events, ...buffered],
          {
            cwd: summary.cwd,
            parentSessionId: summary.parentSessionId,
            allowCurrentObservation: true
          }
        )
      }
      return model
    } catch (error) {
      const cached = this.store?.loadSnapshot(sessionId)
      if (!cached) throw error
      const model = new SessionModel(sessionId, {
        id: sessionId,
        createdAt: cached.session.createdAt
      })
      model.restoreSnapshot(cached)
      model.markCache('cache', true)
      this.models.set(sessionId, model)
      return model
    }
  }

  async getSnapshot(sessionId: string): Promise<SessionSnapshot> {
    const model = await this.ensureLoaded(sessionId)
    return this.decorateSnapshot(model.snapshot(), sessionId)
  }

  private decorateSnapshot(snapshot: SessionSnapshot, sessionId: string): SessionSnapshot {
    const nodes = snapshot.nodes.map((node) => ({ ...node }))
    const edges = snapshot.edges.map((edge) => ({ ...edge }))
    const related = [...this.catalog.values()]
      .map((entry) => entry.summary)
      .filter(
        (item) => item.id === snapshot.session.parentSessionId || item.parentSessionId === sessionId
      )
    const live = snapshot.live && snapshot.source === 'native'
    const filtered = live && snapshot.source === 'native'
      ? nodes
      : nodes.filter((node) => node.provenance !== 'runtime-only')
    const byFilteredId = new Map(filtered.map((node) => [node.id, node]))
    const sessionNode = byFilteredId.get(`s:${sessionId}`)
    for (const child of related) {
      if (child.parentSessionId !== sessionId) continue
      const id = `k:${sessionId}:subagent:${child.id}`
      if (byFilteredId.has(id)) continue
      const node: ExecutionNode = {
        id,
        sessionId,
        parentId: sessionNode?.id ?? null,
        kind: 'subagent',
        label: `子 Agent · ${child.title ?? child.id.slice(0, 8)}`,
        status: child.status,
        provenance: 'session',
        replayable: true,
        childSessionId: child.id,
        startedAt: child.createdAt,
        endedAt: child.updatedAt,
        meta: { relationship: true, origin: child.origin ?? null }
      }
      filtered.push(node)
      byFilteredId.set(id, node)
      if (sessionNode) {
        const edgeId = `d:${sessionNode.id}->${id}`
        if (!edges.some((edge) => edge.id === edgeId)) {
          edges.push({
            id: edgeId,
            sessionId,
            from: sessionNode.id,
            to: id,
            kind: 'delegates'
          })
        }
      }
    }
    return {
      ...snapshot,
      session: {
        ...snapshot.session,
        title: this.catalog.get(sessionId)?.summary.title ?? snapshot.session.title,
        live
      },
      nodes: filtered,
      edges,
      live,
      source: snapshot.source,
      stale: snapshot.stale || snapshot.source === 'cache',
      relatedSessions: related
    }
  }

  private publishDelta(sessionId: string, delta: SessionDelta): void {
    if (this.disposed) return
    const ring = this.rings.get(sessionId) ?? []
    ring.push(delta)
    if (ring.length > STREAM_BUFFER_LIMIT) ring.splice(0, ring.length - STREAM_BUFFER_LIMIT)
    this.rings.set(sessionId, ring)
    const subscribers = this.subscribers.get(sessionId)
    if (!subscribers) return
    for (const subscriber of subscribers) {
      if (subscriber.ready) sendStreamMessage(subscriber.response, { type: 'delta', delta })
      else subscriber.queue.push(delta)
    }
  }

  private scheduleFlush(sessionId: string): void {
    if (this.flushTimers.has(sessionId) || this.disposed) return
    const timer = setTimeout(() => {
      this.flushTimers.delete(sessionId)
      const model = this.models.get(sessionId)
      if (!model) return
      const delta = model.flush()
      if (delta) this.publishDelta(sessionId, delta)
    }, STREAM_FLUSH_MS)
    this.flushTimers.set(sessionId, timer)
  }

  private scheduleSave(sessionId: string, delta: SessionDelta | null): void {
    if (!delta || !this.store) return
    const model = this.models.get(sessionId)
    if (!model) return
    try {
      this.store.saveDelta(this.decorateDelta(model, delta))
    } catch {
      // 缓存写入失败不阻断实时观察；下一次完整快照会尝试修复。
    }
  }

  private decorateDelta(model: SessionModel, delta: SessionDelta): SessionDelta {
    const snapshot = model.snapshot()
    const visible = this.decorateSnapshot(snapshot, model.id)
    const visibleIds = new Set(visible.nodes.map((node) => node.id))
    return {
      ...delta,
      upsertNodes: delta.upsertNodes.filter((node) => visibleIds.has(node.id)),
      removeNodeIds: delta.removeNodeIds,
      edges: delta.edges ? visible.edges : undefined,
      session: { ...delta.session, live: visible.live }
    }
  }

  async onAssistantStream(payload: unknown): Promise<void> {
    if (!isRecord(payload)) return
    const agent = isRecord(payload.agent) ? payload.agent : undefined
    const sessionId = agent?.session && isRecord(agent.session)
      ? typeof agent.session.id === 'string' ? agent.session.id : undefined
      : undefined
    const frame = payload.frame as AssistantStreamFrameLike | undefined
    if (!sessionId || !frame || typeof frame.type !== 'string') return
    const model = await this.ensureLoaded(sessionId)
    this.liveAgents.add(sessionId)
    const liveDelta = model.setLive(true)
    if (liveDelta) {
      this.publishDelta(sessionId, liveDelta)
      this.scheduleSave(sessionId, liveDelta)
    }
    const delta = model.applyAssistantStream(frame, this.now())
    if (delta) {
      this.publishDelta(sessionId, delta)
      this.scheduleSave(sessionId, delta)
    } else {
      this.scheduleFlush(sessionId)
    }
  }

  onAgentStatus(payload: unknown): void {
    if (!isRecord(payload)) return
    const agent = isRecord(payload.agent) ? payload.agent : undefined
    const sessionId = agent?.session && isRecord(agent.session)
      ? typeof agent.session.id === 'string' ? agent.session.id : undefined
      : undefined
    if (!sessionId) return
    if (payload.status === 'running') {
      this.liveAgents.add(sessionId)
    } else if (payload.status === 'idle') {
      this.liveAgents.add(sessionId)
    }
    const model = this.models.get(sessionId)
    if (!model) return
    const delta = model.setLive(true)
    if (delta) {
      this.publishDelta(sessionId, delta)
      this.scheduleSave(sessionId, delta)
    }
  }

  onAgentCreated(payload: unknown): void {
    if (!isRecord(payload)) return
    const agent = isRecord(payload.agent) ? payload.agent : undefined
    const sessionId = agent?.session && isRecord(agent.session)
      ? typeof agent.session.id === 'string' ? agent.session.id : undefined
      : undefined
    if (!sessionId) return
    this.liveAgents.add(sessionId)
    const model = this.models.get(sessionId)
    if (!model) return
    const delta = model.setLive(true)
    if (delta) {
      this.publishDelta(sessionId, delta)
      this.scheduleSave(sessionId, delta)
    }
  }

  onAgentDisposed(payload: unknown): void {
    if (!isRecord(payload)) return
    const agent = isRecord(payload.agent) ? payload.agent : undefined
    const sessionId = agent?.session && isRecord(agent.session)
      ? typeof agent.session.id === 'string' ? agent.session.id : undefined
      : undefined
    if (!sessionId) return
    this.liveAgents.delete(sessionId)
    const model = this.models.get(sessionId)
    if (!model) return
    const delta = model.setLive(false)
    if (delta) {
      this.publishDelta(sessionId, delta)
      this.scheduleSave(sessionId, delta)
    }
  }

  onSessionCreated(session: { id?: string; header?: SessionHeaderLike }): void {
    const id = session.id ?? session.header?.id
    if (!id) return
    const header = session.header ?? (session as unknown as SessionHeaderLike)
    if (!header.createdAt) return
    this.removedSessions.delete(id)
    this.catalog.set(id, {
      summary: summaryFromHeader({ ...header, id }, this.liveFor(id))
    })
    this.catalogRevision += 1
  }

  onSessionsDeleted(request: unknown): void {
    if (!isRecord(request) || !Array.isArray(request.sessionIds)) return
    for (const value of request.sessionIds) {
      if (typeof value !== 'string') continue
      this.removeSession(value)
    }
  }

  private removeSession(sessionId: string): void {
    this.removedSessions.add(sessionId)
    this.models.delete(sessionId)
    this.rings.delete(sessionId)
    this.bufferedEvents.delete(sessionId)
    this.catalog.delete(sessionId)
    this.artifactIndexer?.onSessionDeleted(sessionId)
    this.store?.deleteSession(sessionId)
    const subscribers = this.subscribers.get(sessionId)
    if (subscribers) {
      for (const subscriber of subscribers) {
        sendStreamMessage(subscriber.response, { type: 'resync', reason: 'Session 已删除' })
        subscriber.response.end()
      }
      this.subscribers.delete(sessionId)
    }
    this.catalogRevision += 1
  }

  onSubagent(phase: 'start' | 'end', info: SubagentRunInfoLike): void {
    const model = this.models.get(info.parentSessionId)
    if (!model) return
    const delta = model.applyRuntimeSubagent(info, phase, this.now())
    if (delta) {
      this.publishDelta(info.parentSessionId, delta)
      this.scheduleSave(info.parentSessionId, delta)
    }
  }

  onPersistenceFlush(): void {
    void this.refreshCatalog(true)
  }

  async subscribe(
    sessionId: string,
    response: ServerResponse,
    afterRevision?: number
  ): Promise<void> {
    let model: SessionModel
    try {
      model = await this.ensureLoaded(sessionId)
    } catch (error) {
      sendJson(response, 404, { ok: false, error: errorMessage(error) })
      return
    }
    response.statusCode = 200
    response.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store, no-transform')
    response.setHeader('X-Accel-Buffering', 'no')
    response.setHeader('Connection', 'keep-alive')
    response.flushHeaders()

    const subscriber: Subscriber = {
      response,
      ready: false,
      queue: [],
      heartbeat: setInterval(() => {
        sendStreamMessage(response, { type: 'heartbeat', at: this.now() })
      }, HEARTBEAT_MS)
    }
    const subscribers = this.subscribers.get(sessionId) ?? new Set<Subscriber>()
    subscribers.add(subscriber)
    this.subscribers.set(sessionId, subscribers)

    response.on('close', () => {
      clearInterval(subscriber.heartbeat)
      const current = this.subscribers.get(sessionId)
      current?.delete(subscriber)
      if (current && current.size === 0) this.subscribers.delete(sessionId)
    })

    const resume = afterRevision !== undefined && Number.isInteger(afterRevision) && afterRevision >= 0
    if (resume) {
      const ring = this.rings.get(sessionId) ?? []
      const covered = ring.length === 0
        ? afterRevision === model.currentRevision
        : ring[0]!.revision <= afterRevision + 1
      if (covered) {
        for (const delta of ring) {
          if (delta.revision > afterRevision) {
            sendStreamMessage(response, { type: 'delta', delta })
          }
        }
        subscriber.ready = true
        return
      }
      sendStreamMessage(response, { type: 'resync', reason: '增量缓冲已过期，需要重新同步' })
    }

    const snapshot = this.decorateSnapshot(model.snapshot(), sessionId)
    sendStreamMessage(response, { type: 'snapshot', snapshot })
    for (const delta of subscriber.queue) {
      if (delta.revision > snapshot.revision) {
        sendStreamMessage(response, { type: 'delta', delta })
      }
    }
    subscriber.queue = []
    subscriber.ready = true
  }

  async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method !== 'GET') {
        sendJson(response, 405, { ok: false, error: '只读接口只支持 GET' })
        return
      }
      const relative = url.pathname.replace(/^\/flowtask-visualizer\/api/, '')
      if (relative === '/health') {
        sendJson(response, 200, { ok: true, version: this.pluginVersion })
        return
      }
      if (relative === '/catalog') {
        sendJson(response, 200, await this.getCatalog())
        return
      }
      if (relative.startsWith('/artifacts')) {
        if (!this.artifactApi) {
          sendJson(response, 503, {
            ok: false,
            code: 'artifacts_unavailable',
            error: this.artifactUnavailableReason ?? 'Artifact Center 存储不可用'
          })
          return
        }
        await this.artifactApi.handle(relative, url, request, response)
        return
      }
      const sessionMatch = /^\/sessions\/([^/]+)(\/stream)?$/.exec(relative)
      if (!sessionMatch) {
        sendJson(response, 404, { ok: false, error: '未找到接口' })
        return
      }
      const sessionId = decodeURIComponent(sessionMatch[1] ?? '')
      if (!this.isSessionId(sessionId)) {
        sendJson(response, 400, { ok: false, error: 'Session ID 不合法' })
        return
      }
      if (sessionMatch[2]) {
        const after = url.searchParams.get('afterRevision')
        const parsed = after === null ? undefined : Number(after)
        await this.subscribe(sessionId, response, parsed)
        return
      }
      sendJson(response, 200, await this.getSnapshot(sessionId))
    } catch (error) {
      sendJson(response, 404, { ok: false, error: errorMessage(error) })
    }
  }
}
