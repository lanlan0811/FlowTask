import path from 'node:path'
import type { JsonValue, SessionEventLike } from '../protocol'
import type { ArtifactStore } from './artifact-store'
import { ARTIFACT_INDEX_VERSION } from './artifact-store'
import {
  extractToolCandidates,
  pendingCallFromEvent,
  resultCallId,
  type ArtifactCandidate,
  type PendingToolCall
} from './adapters'
import { classifyArtifactType, inferTypeHint, isTextualMime, sniffMime } from './mime'
import {
  readCurrentFileState,
  resolveAuthorizedPath,
  ResourceAccessError,
  type FileObservation,
  type ResolvedResource
} from './resource'
import { redactValue, safeExcerpt, sha256Hex } from './security'
import type {
  ArtifactChangeType,
  ArtifactConfidence,
  ArtifactNotification,
  ArtifactRecord,
  ArtifactSourceType,
  ArtifactVersionRecord
} from './types'

const MAX_HASH_BYTES = 16 * 1024 * 1024

export interface ArtifactSessionContext {
  cwd?: string
  parentSessionId?: string
  allowCurrentObservation?: boolean
}

export interface ArtifactIndexerOptions {
  store: ArtifactStore
  now?: () => number
  onChange?: (notification: ArtifactNotification) => void
  maxHashBytes?: number
}

export interface ExternalObservationOptions {
  sourceType: ArtifactSourceType
  confidence: ArtifactConfidence
  toolName: string
  evidence?: Record<string, unknown>
}

interface ProcessedCandidate {
  artifactId: string
  rawPath?: string
}

interface IndexError {
  sessionId: string
  message: string
  at: number
}

function artifactIdFor(sessionId: string, identityKey: string): string {
  return `art:${sha256Hex(`${sessionId}|${identityKey}`).slice(0, 32)}`
}

function versionIdFor(artifactId: string, dedupeKey: string): string {
  return `ver:${sha256Hex(`${artifactId}|${dedupeKey}`).slice(0, 32)}`
}

function provenanceIdFor(input: {
  artifactId: string
  versionId?: string
  eventSeq?: number
  callId?: string
  sourceType: ArtifactSourceType
  confidence: ArtifactConfidence
}): string {
  return `prov:${sha256Hex([
    input.artifactId,
    input.versionId ?? '',
    input.eventSeq ?? 'observed',
    input.callId ?? '',
    input.sourceType,
    input.confidence
  ].join('|')).slice(0, 32)}`
}

function relationIdFor(source: string, target: string, relationType: string): string {
  return `rel:${sha256Hex(`${source}|${target}|${relationType}`).slice(0, 32)}`
}

function extensionOf(relativePath: string): string {
  return path.posix.extname(relativePath).slice(1).toLowerCase()
}

function safeMetadata(
  existing: Record<string, JsonValue>,
  additions: Record<string, unknown>
): Record<string, JsonValue> {
  const merged = { ...existing, ...additions }
  return (redactValue(merged) as Record<string, JsonValue> | null) ?? {}
}

function errorCode(error: unknown): string {
  return error instanceof ResourceAccessError ? error.code : 'read-failed'
}

export class ArtifactIndexer {
  private readonly store: ArtifactStore
  private readonly now: () => number
  private readonly onChange?: (notification: ArtifactNotification) => void
  private readonly maxHashBytes: number
  private readonly contexts = new Map<string, ArtifactSessionContext>()
  private readonly pending = new Map<string, Map<string, PendingToolCall>>()
  private readonly chains = new Map<string, Promise<void>>()
  private readonly deleted = new Set<string>()
  private readonly errors = new Map<string, IndexError>()

  constructor(options: ArtifactIndexerOptions) {
    this.store = options.store
    this.now = options.now ?? Date.now
    this.onChange = options.onChange
    this.maxHashBytes = Math.max(1024, options.maxHashBytes ?? MAX_HASH_BYTES)
  }

  backfill(sessionId: string, events: readonly SessionEventLike[], context: ArtifactSessionContext): Promise<void> {
    this.deleted.delete(sessionId)
    this.contexts.set(sessionId, context)
    return this.enqueue(sessionId, () => this.runBackfill(sessionId, events, context))
  }

  live(sessionId: string, event: SessionEventLike, context: ArtifactSessionContext): Promise<void> {
    this.deleted.delete(sessionId)
    this.contexts.set(sessionId, context)
    return this.enqueue(sessionId, () => this.runLive(sessionId, event, context))
  }

  revalidate(sessionId: string, artifactId: string, context: ArtifactSessionContext): Promise<void> {
    this.deleted.delete(sessionId)
    this.contexts.set(sessionId, context)
    return this.enqueue(sessionId, () => this.observeCurrent(sessionId, artifactId, context))
  }

  recordExternalFile(
    sessionId: string,
    rawPath: string,
    context: ArtifactSessionContext,
    options: ExternalObservationOptions
  ): Promise<void> {
    this.deleted.delete(sessionId)
    this.contexts.set(sessionId, context)
    return this.enqueue(sessionId, async () => {
      const candidate: ArtifactCandidate = {
        sessionId,
        rawPath,
        operation: 'changed',
        name: path.posix.basename(rawPath.replace(/\\/g, '/')) || 'artifact',
        sourceEventSeq: -1,
        callSeq: -1,
        toolCallId: `${options.toolName}:observation`,
        toolName: options.toolName,
        confidence: options.confidence,
        evidence: options.evidence ?? {},
        metadata: { externalObservation: true, sourceTool: options.toolName },
        external: true
      }
      let identity: {
        identityKey: string
        relativePath?: string
        resource?: ResolvedResource
        resourceRef?: string
      }
      try {
        identity = await this.artifactIdentity(candidate, context)
      } catch (error) {
        this.recordUnverified(sessionId, candidate, errorCode(error), context)
        return
      }
      if (!identity.resource) return
      let state: { resource: ResolvedResource; observation: FileObservation }
      try {
        state = await readCurrentFileState(context.cwd, rawPath, this.readOptions())
      } catch (error) {
        this.recordUnavailable(sessionId, candidate, identity, errorCode(error), context)
        return
      }
      if (!state.observation.exists) {
        this.recordExternalDeletion(sessionId, candidate, identity, context, options)
        return
      }
      this.recordObservedFile(
        sessionId,
        candidate,
        identity,
        state.observation,
        options.sourceType,
        undefined,
        options.confidence,
        context,
        {
          external: true,
          ...(options.evidence ?? {})
        }
      )
    })
  }

  onSessionDeleted(sessionId: string): void {
    this.deleted.add(sessionId)
    this.pending.delete(sessionId)
    this.contexts.delete(sessionId)
    this.errors.delete(sessionId)
    void this.enqueue(sessionId, () => {
      this.store.resetSessionArtifacts(sessionId)
    })
  }

  async drain(sessionId?: string): Promise<void> {
    if (sessionId) {
      await (this.chains.get(sessionId) ?? Promise.resolve())
      return
    }
    for (let round = 0; round < 20; round += 1) {
      const active = [...this.chains.values()]
      if (active.length === 0) return
      await Promise.all(active)
      if (this.chains.size === 0) return
    }
  }

  private enqueue(sessionId: string, task: () => Promise<void> | void): Promise<void> {
    const previous = this.chains.get(sessionId) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(task)
      .catch((error: unknown) => {
        this.recordError(sessionId, error)
      })
    this.chains.set(sessionId, next)
    void next.finally(() => {
      if (this.chains.get(sessionId) === next) this.chains.delete(sessionId)
    })
    return next
  }

  private recordError(sessionId: string, error: unknown): void {
    this.errors.set(sessionId, {
      sessionId,
      message: safeExcerpt(error instanceof Error ? error.message : String(error), 500),
      at: this.now()
    })
  }

  private saveState(sessionId: string, lastIndexedSeq: number): void {
    const error = this.errors.get(sessionId)
    this.store.setSessionState({
      sessionId,
      lastIndexedSeq,
      indexVersion: ARTIFACT_INDEX_VERSION,
      ...(error ? { lastError: error.message } : {}),
      updatedAt: this.now()
    })
  }

  private async runBackfill(
    sessionId: string,
    events: readonly SessionEventLike[],
    context: ArtifactSessionContext
  ): Promise<void> {
    if (this.deleted.has(sessionId)) return
    const sorted = [...events].sort((left, right) => left.seq - right.seq)
    const state = this.store.getSessionState(sessionId)
    let lastIndexedSeq = state && state.indexVersion === ARTIFACT_INDEX_VERSION
      ? state.lastIndexedSeq
      : -1
    if (state && state.indexVersion !== ARTIFACT_INDEX_VERSION) {
      this.store.resetSessionArtifacts(sessionId)
      lastIndexedSeq = -1
    }
    const pending = new Map<string, PendingToolCall>()
    for (const event of sorted) {
      if (event.seq > lastIndexedSeq) break
      const call = pendingCallFromEvent(event)
      if (call) {
        pending.set(call.callId, call)
        continue
      }
      const callId = resultCallId(event)
      if (callId) pending.delete(callId)
    }
    this.pending.set(sessionId, pending)
    const touched = new Set<string>()
    let processedSeq = lastIndexedSeq
    for (const event of sorted) {
      if (event.seq <= lastIndexedSeq) continue
      await this.processEvent(sessionId, event, context, 'historical', touched)
      processedSeq = Math.max(processedSeq, event.seq)
    }
    if (context.allowCurrentObservation !== false && context.cwd) {
      for (const artifactId of touched) await this.observeCurrent(sessionId, artifactId, context)
    }
    this.saveState(sessionId, processedSeq)
  }

  private async runLive(
    sessionId: string,
    event: SessionEventLike,
    context: ArtifactSessionContext
  ): Promise<void> {
    if (this.deleted.has(sessionId)) return
    const state = this.store.getSessionState(sessionId)
    const lastIndexedSeq = state?.lastIndexedSeq ?? -1
    if (event.seq <= lastIndexedSeq) return
    if (state && state.indexVersion !== ARTIFACT_INDEX_VERSION) {
      this.store.resetSessionArtifacts(sessionId)
      this.pending.set(sessionId, new Map())
    }
    const touched = new Set<string>()
    await this.processEvent(sessionId, event, context, 'live', touched)
    this.saveState(sessionId, event.seq)
  }

  private async processEvent(
    sessionId: string,
    event: SessionEventLike,
    context: ArtifactSessionContext,
    mode: 'live' | 'historical',
    touched: Set<string>
  ): Promise<void> {
    const pending = this.pending.get(sessionId) ?? new Map<string, PendingToolCall>()
    this.pending.set(sessionId, pending)
    const call = pendingCallFromEvent(event)
    if (call) {
      pending.set(call.callId, call)
      return
    }
    const callId = resultCallId(event)
    if (!callId) return
    const pendingCall = pending.get(callId)
    if (!pendingCall) return
    pending.delete(callId)
    const candidates = extractToolCandidates(sessionId, pendingCall, event)
    const processed: ProcessedCandidate[] = []
    for (const candidate of candidates) {
      try {
        const item = mode === 'live'
          ? await this.processLiveCandidate(sessionId, candidate, context)
          : await this.processHistoricalCandidate(sessionId, candidate, context)
        processed.push(item)
        touched.add(item.artifactId)
      } catch (error) {
        this.recordError(sessionId, error)
        const fallback = this.recordUnverified(sessionId, candidate, errorCode(error), context)
        processed.push(fallback)
        touched.add(fallback.artifactId)
      }
    }
    for (const candidate of candidates) {
      if (!candidate.moveFrom || !candidate.moveTo) continue
      const target = processed.find((item) => item.rawPath === candidate.moveTo)
      const source = processed.find((item) => item.rawPath === candidate.moveFrom)
      if (!target || !source) continue
      this.store.insertRelation({
        id: relationIdFor(target.artifactId, source.artifactId, 'supersedes'),
        sourceArtifactId: target.artifactId,
        targetArtifactId: source.artifactId,
        relationType: 'supersedes',
        evidence: {
          toolName: candidate.toolName,
          toolCallId: candidate.toolCallId,
          sourceEventSeq: candidate.sourceEventSeq,
          kind: 'explicit-move'
        },
        createdAt: this.now()
      })
    }
  }

  private async artifactIdentity(
    candidate: ArtifactCandidate,
    context: ArtifactSessionContext
  ): Promise<{
    identityKey: string
    relativePath?: string
    resource?: ResolvedResource
    resourceRef?: string
  }> {
    if (candidate.virtualResourceId) {
      return {
        identityKey: `virtual:${candidate.virtualResourceId}`,
        resourceRef: candidate.virtualResourceId
      }
    }
    if (!candidate.rawPath) throw new ResourceAccessError('invalid-path', '缺少产物路径')
    const resource = await resolveAuthorizedPath(context.cwd, candidate.rawPath)
    return {
      identityKey: `file:${resource.relativePath}`,
      relativePath: resource.relativePath,
      resource,
      resourceRef: resource.relativePath
    }
  }

  private baseArtifact(
    sessionId: string,
    candidate: ArtifactCandidate,
    context: ArtifactSessionContext,
    identityKey: string,
    resourceRef: string | undefined
  ): ArtifactRecord {
    const existing = this.store.getArtifactByIdentity(sessionId, identityKey)
    const now = this.now()
    const id = artifactIdFor(sessionId, identityKey)
    return {
      id,
      sessionId,
      identityKey,
      type: candidate.typeHint ?? existing?.type ?? 'other',
      status: existing?.status ?? 'detected',
      name: existing?.name ?? candidate.name,
      ...(existing?.displayName ? { displayName: existing.displayName } : {}),
      ...(existing?.mimeType ? { mimeType: existing.mimeType } : {}),
      ...(existing?.extension ? { extension: existing.extension } : {}),
      ...(resourceRef ? { resourceRef } : {}),
      ...(existing?.relativePath ? { relativePath: existing.relativePath } : {}),
      ...(existing?.sizeBytes !== undefined ? { sizeBytes: existing.sizeBytes } : {}),
      ...(existing?.contentHash ? { contentHash: existing.contentHash } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ...(existing?.firstEventSeq !== undefined || candidate.sourceEventSeq >= 0
        ? { firstEventSeq: existing?.firstEventSeq ?? candidate.sourceEventSeq }
        : {}),
      ...(existing?.latestEventSeq !== undefined || candidate.sourceEventSeq >= 0
        ? {
            latestEventSeq: Math.max(
              existing?.latestEventSeq ?? -1,
              candidate.sourceEventSeq >= 0 ? candidate.sourceEventSeq : -1
            )
          }
        : {}),
      ...(existing?.sourceAgentId
        ? { sourceAgentId: existing.sourceAgentId }
        : candidate.external
          ? {}
          : { sourceAgentId: sessionId }),
      ...(context.parentSessionId ? { parentAgentId: context.parentSessionId } : {}),
      sourceToolCallId: candidate.toolCallId,
      ...(existing?.latestVersionId ? { latestVersionId: existing.latestVersionId } : {}),
      latestConfidence: candidate.confidence,
      versionCount: existing?.versionCount ?? 0,
      metadata: safeMetadata(existing?.metadata ?? {}, candidate.metadata)
    }
  }

  private versionRecord(input: {
    artifact: ArtifactRecord
    candidate: ArtifactCandidate
    version: number
    changeType: ArtifactChangeType
    sourceType: ArtifactSourceType
    sourceEventSeq?: number
    observedAt?: number
    contentHash?: string
    sizeBytes?: number
    dedupeKey: string
    metadata?: Record<string, unknown>
  }): ArtifactVersionRecord {
    return {
      id: versionIdFor(input.artifact.id, input.dedupeKey),
      artifactId: input.artifact.id,
      sessionId: input.artifact.sessionId,
      version: input.version,
      ...(input.contentHash ? { contentHash: input.contentHash } : {}),
      ...(input.sizeBytes !== undefined ? { sizeBytes: input.sizeBytes } : {}),
      ...(input.sourceEventSeq !== undefined ? { sourceEventSeq: input.sourceEventSeq } : {}),
      sourceToolCallId: input.candidate.toolCallId,
      sourceType: input.sourceType,
      changeType: input.changeType,
      ...(input.observedAt !== undefined ? { observedAt: input.observedAt } : {}),
      createdAt: this.now(),
      dedupeKey: input.dedupeKey,
      metadata: safeMetadata({}, input.metadata ?? {})
    }
  }

  private addProvenance(input: {
    artifact: ArtifactRecord
    versionId?: string
    candidate: ArtifactCandidate
    eventSeq?: number
    sourceType: ArtifactSourceType
    confidence: ArtifactConfidence
    evidence: Record<string, unknown>
  }): void {
    this.store.insertProvenance({
      id: provenanceIdFor({
        artifactId: input.artifact.id,
        ...(input.versionId ? { versionId: input.versionId } : {}),
        ...(input.eventSeq !== undefined ? { eventSeq: input.eventSeq } : {}),
        callId: input.candidate.toolCallId,
        sourceType: input.sourceType,
        confidence: input.confidence
      }),
      artifactId: input.artifact.id,
      ...(input.versionId ? { artifactVersionId: input.versionId } : {}),
      sessionId: input.artifact.sessionId,
      ...(input.candidate.external ? {} : { agentId: input.candidate.sessionId }),
      ...(input.artifact.parentAgentId ? { parentAgentId: input.artifact.parentAgentId } : {}),
      ...(input.candidate.turn !== undefined ? { turnId: String(input.candidate.turn) } : {}),
      ...(input.eventSeq !== undefined ? { eventSeq: input.eventSeq } : {}),
      toolCallId: input.candidate.toolCallId,
      sourceType: input.sourceType,
      sourceRef: input.artifact.resourceRef,
      confidence: input.confidence,
      evidence: safeMetadata({}, input.evidence),
      createdAt: this.now()
    })
  }

  private notify(notification: ArtifactNotification): void {
    this.onChange?.(notification)
  }

  private recordUnverified(
    sessionId: string,
    candidate: ArtifactCandidate,
    code: string,
    context: ArtifactSessionContext
  ): ProcessedCandidate {
    const identityKey = candidate.rawPath
      ? `external:${sha256Hex(candidate.rawPath).slice(0, 16)}`
      : `virtual:${candidate.virtualResourceId ?? sha256Hex(candidate.name).slice(0, 16)}`
    const artifact = this.baseArtifact(sessionId, candidate, context, identityKey, undefined)
    artifact.status = 'unverified'
    artifact.type = candidate.typeHint ?? artifact.type
    artifact.metadata = safeMetadata(artifact.metadata, { accessError: code, contentObserved: false })
    this.store.upsertArtifact(artifact)
    this.addProvenance({
      artifact,
      candidate,
      eventSeq: candidate.sourceEventSeq,
      sourceType: 'tool-result',
      confidence: 'unverified',
      evidence: { accessError: code, contentObserved: false }
    })
    this.notify({
      type: 'artifact.updated',
      artifactId: artifact.id,
      sessionId,
      status: artifact.status
    })
    return { artifactId: artifact.id, ...(candidate.rawPath ? { rawPath: candidate.rawPath } : {}) }
  }

  private async processHistoricalCandidate(
    sessionId: string,
    candidate: ArtifactCandidate,
    context: ArtifactSessionContext
  ): Promise<ProcessedCandidate> {
    let identity: Awaited<ReturnType<ArtifactIndexer['artifactIdentity']>>
    try {
      identity = await this.artifactIdentity(candidate, context)
    } catch (error) {
      return this.recordUnverified(sessionId, candidate, errorCode(error), context)
    }
    return this.recordHistoricalCandidate(sessionId, candidate, identity, context)
  }

  private recordHistoricalCandidate(
    sessionId: string,
    candidate: ArtifactCandidate,
    identity: {
      identityKey: string
      relativePath?: string
      resource?: ResolvedResource
      resourceRef?: string
    },
    context: ArtifactSessionContext
  ): ProcessedCandidate {
    const artifact = this.baseArtifact(
      sessionId,
      candidate,
      context,
      identity.identityKey,
      identity.resourceRef
    )
    if (identity.relativePath) artifact.relativePath = identity.relativePath
    const isDeleted = candidate.operation === 'deleted'
    const changeType: ArtifactChangeType = isDeleted ? 'deleted' : 'unknown'
    artifact.status = isDeleted ? 'deleted' : (artifact.versionCount > 0 ? artifact.status : 'detected')
    const dedupeKey = `seq:${candidate.sourceEventSeq}:${candidate.toolCallId}:${changeType}:${isDeleted ? 'none' : 'metadata'}`
    const version = this.versionRecord({
      artifact,
      candidate,
      version: this.store.nextVersionNumber(artifact.id),
      changeType,
      sourceType: 'tool-result',
      sourceEventSeq: candidate.sourceEventSeq,
      dedupeKey,
      metadata: {
        contentObserved: false,
        intendedChange: candidate.metadata.declaredOperation ?? candidate.operation
      }
    })
    this.store.upsertArtifact(artifact)
    const inserted = this.store.insertVersion(version)
    if (inserted) {
      artifact.versionCount += 1
      artifact.latestVersionId = version.id
    }
    this.store.upsertArtifact(artifact)
    this.addProvenance({
      artifact,
      ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
      candidate,
      eventSeq: candidate.sourceEventSeq,
      sourceType: 'tool-result',
      confidence: candidate.confidence,
      evidence: {
        contentObserved: false,
        declaredOperation: candidate.operation,
        intendedChange: candidate.metadata.declaredOperation ?? candidate.operation
      }
    })
    return {
      artifactId: artifact.id,
      ...(candidate.rawPath ? { rawPath: candidate.rawPath } : {})
    }
  }

  private async processLiveCandidate(
    sessionId: string,
    candidate: ArtifactCandidate,
    context: ArtifactSessionContext
  ): Promise<ProcessedCandidate> {
    let identity: {
      identityKey: string
      relativePath?: string
      resource?: ResolvedResource
      resourceRef?: string
    }
    try {
      identity = await this.artifactIdentity(candidate, context)
    } catch (error) {
      return this.recordUnverified(sessionId, candidate, errorCode(error), context)
    }
    if (!identity.resource) {
      return this.recordVirtualCandidate(sessionId, candidate, identity, context)
    }
    if (candidate.operation === 'deleted') {
      return this.recordDeletion(sessionId, candidate, identity, context)
    }
    let state: { resource: ResolvedResource; observation: FileObservation }
    try {
      state = await readCurrentFileState(context.cwd, candidate.rawPath!, this.readOptions())
    } catch (error) {
      return this.recordUnavailable(sessionId, candidate, identity, errorCode(error), context)
    }
    if (!state.observation.exists) {
      return this.recordUnavailable(sessionId, candidate, identity, 'file-missing', context)
    }
    return this.recordObservedFile(
      sessionId,
      candidate,
      identity,
      state.observation,
      'tool-result',
      candidate.sourceEventSeq,
      'verified',
      context
    )
  }

  private readOptions(): { maxHashBytes: number; maxSnapshotBytes: number; snapshotsEnabled: boolean } {
    return {
      maxHashBytes: this.maxHashBytes,
      maxSnapshotBytes: this.store.snapshotFileLimit,
      snapshotsEnabled: this.store.snapshotCaptureEnabled
    }
  }

  private recordVirtualCandidate(
    sessionId: string,
    candidate: ArtifactCandidate,
    identity: { identityKey: string; resourceRef?: string },
    context: ArtifactSessionContext
  ): ProcessedCandidate {
    const artifact = this.baseArtifact(sessionId, candidate, context, identity.identityKey, identity.resourceRef)
    artifact.type = candidate.typeHint ?? 'other'
    artifact.status = 'available'
    const dedupeKey = `seq:${candidate.sourceEventSeq}:${candidate.toolCallId}:created:virtual`
    const version = this.versionRecord({
      artifact,
      candidate,
      version: this.store.nextVersionNumber(artifact.id),
      changeType: 'created',
      sourceType: 'tool-result',
      sourceEventSeq: candidate.sourceEventSeq,
      dedupeKey,
      metadata: { virtual: true, contentObserved: false }
    })
    this.store.upsertArtifact(artifact)
    const inserted = this.store.insertVersion(version)
    if (inserted) {
      artifact.versionCount += 1
      artifact.latestVersionId = version.id
    }
    this.store.upsertArtifact(artifact)
    this.addProvenance({
      artifact,
      ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
      candidate,
      eventSeq: candidate.sourceEventSeq,
      sourceType: 'tool-result',
      confidence: candidate.confidence,
      evidence: { virtual: true }
    })
    this.notify({
      type: 'artifact.updated',
      artifactId: artifact.id,
      sessionId,
      status: artifact.status
    })
    return { artifactId: artifact.id }
  }

  private recordDeletion(
    sessionId: string,
    candidate: ArtifactCandidate,
    identity: { identityKey: string; relativePath?: string; resourceRef?: string },
    context: ArtifactSessionContext
  ): ProcessedCandidate {
    const artifact = this.baseArtifact(sessionId, candidate, context, identity.identityKey, identity.resourceRef)
    if (identity.relativePath) artifact.relativePath = identity.relativePath
    artifact.status = 'deleted'
    const dedupeKey = `seq:${candidate.sourceEventSeq}:${candidate.toolCallId}:deleted:none`
    const version = this.versionRecord({
      artifact,
      candidate,
      version: this.store.nextVersionNumber(artifact.id),
      changeType: 'deleted',
      sourceType: 'tool-result',
      sourceEventSeq: candidate.sourceEventSeq,
      dedupeKey,
      metadata: { contentObserved: false }
    })
    this.store.upsertArtifact(artifact)
    const inserted = this.store.insertVersion(version)
    if (inserted) {
      artifact.versionCount += 1
      artifact.latestVersionId = version.id
    }
    this.store.upsertArtifact(artifact)
    this.addProvenance({
      artifact,
      ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
      candidate,
      eventSeq: candidate.sourceEventSeq,
      sourceType: 'tool-result',
      confidence: candidate.confidence,
      evidence: { deleted: true }
    })
    this.notify({
      type: 'artifact.unavailable',
      artifactId: artifact.id,
      sessionId,
      status: artifact.status
    })
    return {
      artifactId: artifact.id,
      ...(candidate.rawPath ? { rawPath: candidate.rawPath } : {})
    }
  }

  private recordUnavailable(
    sessionId: string,
    candidate: ArtifactCandidate,
    identity: { identityKey: string; relativePath?: string; resourceRef?: string },
    code: string,
    context: ArtifactSessionContext
  ): ProcessedCandidate {
    const artifact = this.baseArtifact(sessionId, candidate, context, identity.identityKey, identity.resourceRef)
    if (identity.relativePath) artifact.relativePath = identity.relativePath
    artifact.status = 'unavailable'
    artifact.metadata = safeMetadata(artifact.metadata, { unavailableReason: code, contentObserved: false })
    const dedupeKey = `seq:${candidate.sourceEventSeq}:${candidate.toolCallId}:unknown:unavailable:${code}`
    const version = this.versionRecord({
      artifact,
      candidate,
      version: this.store.nextVersionNumber(artifact.id),
      changeType: 'unknown',
      sourceType: 'tool-result',
      sourceEventSeq: candidate.sourceEventSeq,
      dedupeKey,
      metadata: { contentObserved: false, unavailableReason: code }
    })
    this.store.upsertArtifact(artifact)
    const inserted = this.store.insertVersion(version)
    if (inserted) {
      artifact.versionCount += 1
      artifact.latestVersionId = version.id
    }
    this.store.upsertArtifact(artifact)
    this.addProvenance({
      artifact,
      ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
      candidate,
      eventSeq: candidate.sourceEventSeq,
      sourceType: 'tool-result',
      confidence: 'correlated',
      evidence: { contentObserved: false, unavailableReason: code }
    })
    this.notify({
      type: 'artifact.unavailable',
      artifactId: artifact.id,
      sessionId,
      status: artifact.status
    })
    return {
      artifactId: artifact.id,
      ...(candidate.rawPath ? { rawPath: candidate.rawPath } : {})
    }
  }

  private recordObservedFile(
    sessionId: string,
    candidate: ArtifactCandidate,
    identity: { identityKey: string; relativePath?: string; resourceRef?: string },
    observation: FileObservation,
    sourceType: ArtifactSourceType,
    sourceEventSeq?: number,
    confidence: ArtifactConfidence = 'verified',
    context: ArtifactSessionContext = {},
    extraEvidence: Record<string, unknown> = {}
  ): ProcessedCandidate {
    const relativePath = identity.relativePath ?? candidate.rawPath ?? candidate.name
    const extension = extensionOf(relativePath)
    const mimeType = sniffMime(observation.head ?? Buffer.alloc(0), relativePath)
    const type = classifyArtifactType(
      mimeType,
      extension,
      candidate.typeHint ?? inferTypeHint(relativePath)
    )
    const artifact = this.baseArtifact(sessionId, candidate, context, identity.identityKey, identity.resourceRef)
    if (identity.relativePath) artifact.relativePath = identity.relativePath
    artifact.mimeType = mimeType
    artifact.extension = extension || undefined
    artifact.type = type
    artifact.sizeBytes = observation.sizeBytes
    if (observation.contentHash) artifact.contentHash = observation.contentHash
    artifact.latestConfidence = confidence
    const latest = artifact.latestVersionId ? this.store.getVersion(artifact.latestVersionId) : undefined
    const sameContent = observation.contentHash !== undefined && latest?.contentHash === observation.contentHash
    if (sameContent && artifact.status !== 'deleted') {
      artifact.status = artifact.status === 'detected' || artifact.status === 'unverified'
        ? 'available'
        : artifact.status
      this.store.upsertArtifact(artifact)
      this.addProvenance({
        artifact,
        ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
        candidate,
        ...(sourceEventSeq !== undefined ? { eventSeq: sourceEventSeq } : {}),
        sourceType,
        confidence,
        evidence: {
          contentObserved: true,
          contentHash: observation.contentHash,
          sizeBytes: observation.sizeBytes,
          unchanged: true
        }
      })
      return { artifactId: artifact.id, ...(candidate.rawPath ? { rawPath: candidate.rawPath } : {}) }
    }
    const changeType: ArtifactChangeType = artifact.versionCount === 0
      ? 'created'
      : artifact.status === 'deleted'
        ? 'restored'
        : sourceEventSeq === undefined
          ? 'unknown'
          : 'modified'
    const dedupeKey = sourceEventSeq === undefined
      ? `current:${observation.contentHash ?? `nohash:${observation.sizeBytes ?? 0}`}:${changeType}`
      : `seq:${sourceEventSeq}:${candidate.toolCallId}:${changeType}:${observation.contentHash ?? `nohash:${observation.sizeBytes ?? 0}`}`
    const version = this.versionRecord({
      artifact,
      candidate,
      version: this.store.nextVersionNumber(artifact.id),
      changeType,
      sourceType,
      ...(sourceEventSeq !== undefined ? { sourceEventSeq } : {}),
      ...(sourceEventSeq === undefined ? { observedAt: this.now() } : {}),
      ...(observation.contentHash ? { contentHash: observation.contentHash } : {}),
      ...(observation.sizeBytes !== undefined ? { sizeBytes: observation.sizeBytes } : {}),
      dedupeKey,
      metadata: {
        contentObserved: true,
        contentHashSkipped: observation.contentHash === undefined,
        sourceEventSeqKnown: sourceEventSeq !== undefined
      }
    })
    this.store.upsertArtifact(artifact)
    const inserted = this.store.insertVersion(version)
    let snapshotStored = false
    if (inserted) {
      artifact.versionCount += 1
      artifact.latestVersionId = version.id
      if (observation.text !== undefined && isTextualMime(mimeType)) {
        snapshotStored = this.store.putSnapshot(version.id, observation.text)
      }
    }
    artifact.status = changeType === 'modified' && sourceEventSeq !== undefined ? 'updated' : 'available'
    this.store.upsertArtifact(artifact)
    this.addProvenance({
      artifact,
      ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
      candidate,
      ...(sourceEventSeq !== undefined ? { eventSeq: sourceEventSeq } : {}),
      sourceType,
      confidence,
      evidence: {
        contentObserved: true,
        ...(observation.contentHash ? { contentHash: observation.contentHash } : {}),
        sizeBytes: observation.sizeBytes,
        mimeType,
        snapshotStored,
        ...(sourceEventSeq === undefined ? { currentObservation: true } : {}),
        ...extraEvidence
      }
    })
    if (inserted) {
      this.notify({
        type: 'artifact.version.created',
        artifactId: artifact.id,
        sessionId,
        versionId: version.id
      })
    }
    this.notify({
      type: artifact.versionCount === 1 ? 'artifact.created' : 'artifact.updated',
      artifactId: artifact.id,
      sessionId,
      status: artifact.status
    })
    return { artifactId: artifact.id, ...(candidate.rawPath ? { rawPath: candidate.rawPath } : {}) }
  }

  private recordExternalDeletion(
    sessionId: string,
    candidate: ArtifactCandidate,
    identity: { identityKey: string; relativePath?: string; resourceRef?: string },
    context: ArtifactSessionContext,
    options: ExternalObservationOptions
  ): void {
    const artifact = this.baseArtifact(sessionId, candidate, context, identity.identityKey, identity.resourceRef)
    if (identity.relativePath) artifact.relativePath = identity.relativePath
    artifact.status = 'deleted'
    const dedupeKey = `external:${options.toolName}:deleted`
    const version = this.versionRecord({
      artifact,
      candidate,
      version: this.store.nextVersionNumber(artifact.id),
      changeType: 'deleted',
      sourceType: options.sourceType,
      observedAt: this.now(),
      dedupeKey,
      metadata: { contentObserved: false, external: true }
    })
    this.store.upsertArtifact(artifact)
    const inserted = this.store.insertVersion(version)
    if (inserted) {
      artifact.versionCount += 1
      artifact.latestVersionId = version.id
    }
    artifact.updatedAt = this.now()
    this.store.upsertArtifact(artifact)
    this.addProvenance({
      artifact,
      ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
      candidate,
      sourceType: options.sourceType,
      confidence: options.confidence,
      evidence: {
        external: true,
        deleted: true,
        ...(options.evidence ?? {})
      }
    })
    this.notify({
      type: 'artifact.unavailable',
      artifactId: artifact.id,
      sessionId,
      status: artifact.status
    })
  }

  private async observeCurrent(
    sessionId: string,
    artifactId: string,
    context: ArtifactSessionContext
  ): Promise<void> {
    const artifact = this.store.getArtifact(artifactId)
    if (!artifact || !artifact.relativePath || !context.cwd) return
    let state: { resource: ResolvedResource; observation: FileObservation }
    try {
      state = await readCurrentFileState(context.cwd, artifact.relativePath, this.readOptions())
    } catch (error) {
      artifact.status = 'unavailable'
      artifact.metadata = safeMetadata(artifact.metadata, {
        currentObservationError: errorCode(error)
      })
      artifact.updatedAt = this.now()
      this.store.upsertArtifact(artifact)
      return
    }
    if (!state.observation.exists) {
      if (artifact.status === 'deleted') return
      const candidate: ArtifactCandidate = {
        sessionId,
        rawPath: artifact.relativePath,
        operation: 'deleted',
        name: artifact.name,
        sourceEventSeq: -1,
        callSeq: -1,
        toolCallId: 'filesystem-observation',
        toolName: 'filesystem',
        confidence: 'correlated',
        evidence: {},
        metadata: { currentObservation: true }
      }
      artifact.status = 'deleted'
      const dedupeKey = `current:missing:deleted`
      const version = this.versionRecord({
        artifact,
        candidate,
        version: this.store.nextVersionNumber(artifact.id),
        changeType: 'deleted',
        sourceType: 'filesystem',
        dedupeKey,
        metadata: { contentObserved: false, currentObservation: true }
      })
      const inserted = this.store.insertVersion(version)
      if (inserted) {
        artifact.versionCount += 1
        artifact.latestVersionId = version.id
      }
      artifact.updatedAt = this.now()
      this.store.upsertArtifact(artifact)
      this.addProvenance({
        artifact,
        ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
        candidate,
        sourceType: 'filesystem',
        confidence: 'correlated',
        evidence: { currentObservation: true, missing: true }
      })
      return
    }
    const latest = artifact.latestVersionId ? this.store.getVersion(artifact.latestVersionId) : undefined
    if (artifact.status !== 'deleted' && latest?.contentHash && latest.contentHash === state.observation.contentHash) {
      return
    }
    const candidate: ArtifactCandidate = {
      sessionId,
      rawPath: artifact.relativePath,
      operation: 'changed',
      name: artifact.name,
      sourceEventSeq: -1,
      callSeq: -1,
      toolCallId: 'filesystem-observation',
      toolName: 'filesystem',
      confidence: 'correlated',
      evidence: {},
      metadata: { currentObservation: true }
    }
    this.recordObservedFile(
      sessionId,
      candidate,
      {
        identityKey: artifact.identityKey,
        relativePath: artifact.relativePath,
        ...(artifact.resourceRef ? { resourceRef: artifact.resourceRef } : {})
      },
      state.observation,
      'filesystem',
      undefined,
      'correlated',
      context
    )
  }
}
