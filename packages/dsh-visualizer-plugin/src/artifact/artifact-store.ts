import fs from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { JsonValue } from '../protocol'
import { redactText, redactValue, sha256Hex, safeExcerpt } from './security'
import type {
  ArtifactCapabilities,
  ArtifactDetailResponse,
  ArtifactListItem,
  ArtifactListResponse,
  ArtifactProvenanceRecord,
  ArtifactRecord,
  ArtifactRelationRecord,
  ArtifactSessionState,
  ArtifactSnapshotRecord,
  ArtifactStateAtCursor,
  ArtifactVersionRecord
} from './types'

export const ARTIFACT_SCHEMA_VERSION = 2
export const ARTIFACT_INDEX_VERSION = 1
export const DEFAULT_SNAPSHOT_MAX_FILE_BYTES = 1024 * 1024
export const DEFAULT_SNAPSHOT_MAX_SESSION_BYTES = 20 * 1024 * 1024
export const DEFAULT_PREVIEW_TEXT_MAX_BYTES = 256 * 1024
export const DEFAULT_PREVIEW_HTML_MAX_BYTES = 1024 * 1024
export const DEFAULT_PREVIEW_MEDIA_MAX_BYTES = 200 * 1024 * 1024
export const DEFAULT_PREVIEW_IMAGE_MAX_BYTES = 10 * 1024 * 1024
export const DEFAULT_PREVIEW_PDF_MAX_BYTES = 10 * 1024 * 1024
export const DEFAULT_MAX_PAGE_SIZE = 100

const ARTIFACT_SCHEMA = `
CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  identity_key TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  name TEXT NOT NULL,
  display_name TEXT,
  mime_type TEXT,
  extension TEXT,
  resource_ref TEXT,
  relative_path TEXT,
  size_bytes INTEGER,
  content_hash TEXT,
  first_event_seq INTEGER,
  latest_event_seq INTEGER,
  source_agent_id TEXT,
  parent_agent_id TEXT,
  source_tool_call_id TEXT,
  latest_version_id TEXT,
  latest_confidence TEXT,
  version_count INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(session_id, identity_key),
  FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_artifacts_session_updated
  ON artifacts(session_id, updated_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_artifacts_session_type
  ON artifacts(session_id, type);
CREATE INDEX IF NOT EXISTS idx_artifacts_session_hash
  ON artifacts(session_id, content_hash);
CREATE TABLE IF NOT EXISTS artifact_versions (
  id TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  content_hash TEXT,
  size_bytes INTEGER,
  source_event_seq INTEGER,
  source_tool_call_id TEXT,
  source_type TEXT,
  change_type TEXT NOT NULL,
  snapshot_ref TEXT,
  observed_at INTEGER,
  created_at INTEGER NOT NULL,
  dedupe_key TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  UNIQUE(artifact_id, version),
  UNIQUE(artifact_id, dedupe_key),
  FOREIGN KEY(artifact_id) REFERENCES artifacts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_artifact_versions_event
  ON artifact_versions(session_id, source_event_seq);
CREATE INDEX IF NOT EXISTS idx_artifact_versions_artifact
  ON artifact_versions(artifact_id, version DESC);
CREATE TABLE IF NOT EXISTS artifact_provenance (
  id TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL,
  artifact_version_id TEXT,
  session_id TEXT NOT NULL,
  agent_id TEXT,
  parent_agent_id TEXT,
  turn_id TEXT,
  event_seq INTEGER,
  tool_call_id TEXT,
  source_type TEXT NOT NULL,
  source_ref TEXT,
  confidence TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(artifact_id) REFERENCES artifacts(id) ON DELETE CASCADE,
  FOREIGN KEY(artifact_version_id) REFERENCES artifact_versions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_artifact_provenance_artifact
  ON artifact_provenance(artifact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifact_provenance_event
  ON artifact_provenance(session_id, event_seq);
CREATE TABLE IF NOT EXISTS artifact_relations (
  id TEXT PRIMARY KEY,
  source_artifact_id TEXT NOT NULL,
  target_artifact_id TEXT NOT NULL,
  relation_type TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(source_artifact_id, target_artifact_id, relation_type),
  FOREIGN KEY(source_artifact_id) REFERENCES artifacts(id) ON DELETE CASCADE,
  FOREIGN KEY(target_artifact_id) REFERENCES artifacts(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS artifact_snapshots (
  version_id TEXT PRIMARY KEY,
  content_text TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  snapshot_hash TEXT NOT NULL,
  redacted INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(version_id) REFERENCES artifact_versions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_artifact_snapshots_created
  ON artifact_snapshots(created_at);
CREATE TABLE IF NOT EXISTS artifact_session_state (
  session_id TEXT PRIMARY KEY,
  last_indexed_seq INTEGER NOT NULL,
  index_version INTEGER NOT NULL,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);
`

export interface ArtifactStoreOptions {
  snapshotsEnabled?: boolean
  snapshotMaxFileBytes?: number
  snapshotMaxSessionBytes?: number
  now?: () => number
}

interface ArtifactRow {
  id: string
  session_id: string
  identity_key: string
  type: ArtifactRecord['type']
  status: ArtifactRecord['status']
  name: string
  display_name: string | null
  mime_type: string | null
  extension: string | null
  resource_ref: string | null
  relative_path: string | null
  size_bytes: number | null
  content_hash: string | null
  first_event_seq: number | null
  latest_event_seq: number | null
  source_agent_id: string | null
  parent_agent_id: string | null
  source_tool_call_id: string | null
  latest_version_id: string | null
  latest_confidence: ArtifactRecord['latestConfidence'] | null
  version_count: number
  metadata_json: string
  created_at: number
  updated_at: number
}

interface VersionRow {
  id: string
  artifact_id: string
  session_id: string
  version: number
  content_hash: string | null
  size_bytes: number | null
  source_event_seq: number | null
  source_tool_call_id: string | null
  source_type: ArtifactVersionRecord['sourceType'] | null
  change_type: ArtifactVersionRecord['changeType']
  snapshot_ref: string | null
  observed_at: number | null
  created_at: number
  dedupe_key: string
  metadata_json: string
}

interface ProvenanceRow {
  id: string
  artifact_id: string
  artifact_version_id: string | null
  session_id: string
  agent_id: string | null
  parent_agent_id: string | null
  turn_id: string | null
  event_seq: number | null
  tool_call_id: string | null
  source_type: ArtifactProvenanceRecord['sourceType']
  source_ref: string | null
  confidence: ArtifactProvenanceRecord['confidence']
  evidence_json: string
  created_at: number
}

interface RelationRow {
  id: string
  source_artifact_id: string
  target_artifact_id: string
  relation_type: ArtifactRelationRecord['relationType']
  evidence_json: string
  created_at: number
}

interface SnapshotRow {
  version_id: string
  content_text: string
  byte_size: number
  snapshot_hash: string
  redacted: number
  created_at: number
}

interface StateRow {
  session_id: string
  last_indexed_seq: number
  index_version: number
  last_error: string | null
  updated_at: number
}

interface VersionStateRow {
  id: string
  version: number
  change_type: ArtifactVersionRecord['changeType']
  source_event_seq: number | null
}

export interface ArtifactListQuery {
  sessionId: string
  type?: string
  status?: string
  agentId?: string
  confidence?: string
  keyword?: string
  from?: number
  to?: number
  limit?: number
  cursor?: string
  atSeq?: number
}

function clampLimit(value: number | undefined): number {
  if (!Number.isFinite(value)) return 50
  return Math.max(1, Math.min(DEFAULT_MAX_PAGE_SIZE, Math.floor(value as number)))
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

function metadataJson(value: Record<string, JsonValue> | undefined): string {
  return JSON.stringify(redactValue(value ?? {}) ?? {})
}

function cursorOffset(cursor: string | undefined): number {
  if (!cursor) return 0
  try {
    const parsed = Number(Buffer.from(cursor, 'base64url').toString('utf8'))
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0
  } catch {
    return 0
  }
}

function offsetCursor(offset: number): string | undefined {
  return offset > 0 ? Buffer.from(String(offset), 'utf8').toString('base64url') : undefined
}

function artifactFromRow(row: ArtifactRow): ArtifactRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    identityKey: row.identity_key,
    type: row.type,
    status: row.status,
    name: row.name,
    ...(row.display_name ? { displayName: row.display_name } : {}),
    ...(row.mime_type ? { mimeType: row.mime_type } : {}),
    ...(row.extension ? { extension: row.extension } : {}),
    ...(row.resource_ref ? { resourceRef: row.resource_ref } : {}),
    ...(row.relative_path ? { relativePath: row.relative_path } : {}),
    ...(row.size_bytes !== null ? { sizeBytes: row.size_bytes } : {}),
    ...(row.content_hash ? { contentHash: row.content_hash } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.first_event_seq !== null ? { firstEventSeq: row.first_event_seq } : {}),
    ...(row.latest_event_seq !== null ? { latestEventSeq: row.latest_event_seq } : {}),
    ...(row.source_agent_id ? { sourceAgentId: row.source_agent_id } : {}),
    ...(row.parent_agent_id ? { parentAgentId: row.parent_agent_id } : {}),
    ...(row.source_tool_call_id ? { sourceToolCallId: row.source_tool_call_id } : {}),
    ...(row.latest_version_id ? { latestVersionId: row.latest_version_id } : {}),
    ...(row.latest_confidence ? { latestConfidence: row.latest_confidence } : {}),
    versionCount: row.version_count,
    metadata: parseJson<Record<string, JsonValue>>(row.metadata_json, {})
  }
}

function versionFromRow(row: VersionRow): ArtifactVersionRecord {
  return {
    id: row.id,
    artifactId: row.artifact_id,
    sessionId: row.session_id,
    version: row.version,
    ...(row.content_hash ? { contentHash: row.content_hash } : {}),
    ...(row.size_bytes !== null ? { sizeBytes: row.size_bytes } : {}),
    ...(row.source_event_seq !== null ? { sourceEventSeq: row.source_event_seq } : {}),
    ...(row.source_tool_call_id ? { sourceToolCallId: row.source_tool_call_id } : {}),
    ...(row.source_type ? { sourceType: row.source_type } : {}),
    changeType: row.change_type,
    ...(row.snapshot_ref ? { snapshotRef: row.snapshot_ref } : {}),
    ...(row.observed_at !== null ? { observedAt: row.observed_at } : {}),
    createdAt: row.created_at,
    dedupeKey: row.dedupe_key,
    metadata: parseJson<Record<string, JsonValue>>(row.metadata_json, {})
  }
}

function provenanceFromRow(row: ProvenanceRow): ArtifactProvenanceRecord {
  return {
    id: row.id,
    artifactId: row.artifact_id,
    ...(row.artifact_version_id ? { artifactVersionId: row.artifact_version_id } : {}),
    sessionId: row.session_id,
    ...(row.agent_id ? { agentId: row.agent_id } : {}),
    ...(row.parent_agent_id ? { parentAgentId: row.parent_agent_id } : {}),
    ...(row.turn_id ? { turnId: row.turn_id } : {}),
    ...(row.event_seq !== null ? { eventSeq: row.event_seq } : {}),
    ...(row.tool_call_id ? { toolCallId: row.tool_call_id } : {}),
    sourceType: row.source_type,
    ...(row.source_ref ? { sourceRef: row.source_ref } : {}),
    confidence: row.confidence,
    evidence: parseJson<Record<string, JsonValue>>(row.evidence_json, {}),
    createdAt: row.created_at
  }
}

function relationFromRow(row: RelationRow): ArtifactRelationRecord {
  return {
    id: row.id,
    sourceArtifactId: row.source_artifact_id,
    targetArtifactId: row.target_artifact_id,
    relationType: row.relation_type,
    evidence: parseJson<Record<string, JsonValue>>(row.evidence_json, {}),
    createdAt: row.created_at
  }
}

function snapshotFromRow(row: SnapshotRow): ArtifactSnapshotRecord {
  return {
    versionId: row.version_id,
    content: row.content_text,
    byteSize: row.byte_size,
    snapshotHash: row.snapshot_hash,
    redacted: true,
    createdAt: row.created_at
  }
}

export function ensureArtifactSchema(db: DatabaseSync, now: () => number = Date.now): void {
  const applied = db.prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(ARTIFACT_SCHEMA_VERSION) as { version?: number } | undefined
  if (applied?.version === ARTIFACT_SCHEMA_VERSION) return
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(ARTIFACT_SCHEMA)
    db.prepare(
      'INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)'
    ).run(ARTIFACT_SCHEMA_VERSION, now())
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // 保留原始迁移错误。
    }
    throw error
  }
}

export class ArtifactStore {
  private readonly db: DatabaseSync
  private readonly now: () => number
  private readonly snapshotsEnabled: boolean
  private readonly snapshotMaxFileBytes: number
  private readonly snapshotMaxSessionBytes: number

  constructor(db: DatabaseSync, options: ArtifactStoreOptions = {}) {
    this.db = db
    this.now = options.now ?? Date.now
    this.snapshotsEnabled = options.snapshotsEnabled === true
    this.snapshotMaxFileBytes = Math.max(
      1024,
      Math.min(DEFAULT_SNAPSHOT_MAX_FILE_BYTES, options.snapshotMaxFileBytes ?? DEFAULT_SNAPSHOT_MAX_FILE_BYTES)
    )
    this.snapshotMaxSessionBytes = Math.max(
      this.snapshotMaxFileBytes,
      Math.min(
        DEFAULT_SNAPSHOT_MAX_SESSION_BYTES,
        options.snapshotMaxSessionBytes ?? DEFAULT_SNAPSHOT_MAX_SESSION_BYTES
      )
    )
    ensureArtifactSchema(db, this.now)
  }

  static tryOpen(
    db: DatabaseSync,
    options: ArtifactStoreOptions = {}
  ): { store?: ArtifactStore; error?: string } {
    try {
      return { store: new ArtifactStore(db, options) }
    } catch (error) {
      return {
        error: safeExcerpt(error instanceof Error ? error.message : 'Artifact 存储不可用', 500)
      }
    }
  }

  getCapabilities(unavailableReason?: string): ArtifactCapabilities {
    return {
      enabled: !unavailableReason,
      snapshotsEnabled: this.snapshotsEnabled,
      snapshotMaxFileBytes: this.snapshotMaxFileBytes,
      snapshotMaxSessionBytes: this.snapshotMaxSessionBytes,
      previewTextMaxBytes: DEFAULT_PREVIEW_TEXT_MAX_BYTES,
      previewHtmlMaxBytes: DEFAULT_PREVIEW_HTML_MAX_BYTES,
      previewMediaMaxBytes: DEFAULT_PREVIEW_MEDIA_MAX_BYTES,
      previewImageMaxBytes: DEFAULT_PREVIEW_IMAGE_MAX_BYTES,
      previewPdfMaxBytes: DEFAULT_PREVIEW_PDF_MAX_BYTES,
      maxPageSize: DEFAULT_MAX_PAGE_SIZE,
      ...(unavailableReason ? { unavailableReason } : {})
    }
  }

  get snapshotCaptureEnabled(): boolean {
    return this.snapshotsEnabled
  }

  get snapshotFileLimit(): number {
    return this.snapshotMaxFileBytes
  }

  private transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // 保留原始错误。
      }
      throw error
    }
  }

  private ensureSession(sessionId: string): void {
    const existing = this.db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId)
    if (existing) return
    const now = this.now()
    const summary = {
      id: sessionId,
      createdAt: now,
      live: false,
      lastSeq: -1,
      turnCount: 0,
      stepCount: 0,
      status: 'info',
      updatedAt: now
    }
    this.db.prepare(
      `INSERT OR IGNORE INTO sessions(id, summary_json, live, last_seq, revision, source, stale, updated_at)
       VALUES (?, ?, 0, -1, 0, 'cache', 0, ?)`
    ).run(sessionId, JSON.stringify(summary), now)
  }

  upsertArtifact(record: ArtifactRecord): void {
    this.transaction(() => {
      this.ensureSession(record.sessionId)
      this.db.prepare(
        `INSERT INTO artifacts(
          id, session_id, identity_key, type, status, name, display_name, mime_type, extension,
          resource_ref, relative_path, size_bytes, content_hash, first_event_seq, latest_event_seq,
          source_agent_id, parent_agent_id, source_tool_call_id, latest_version_id, latest_confidence,
          version_count, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          type = excluded.type,
          status = excluded.status,
          name = excluded.name,
          display_name = excluded.display_name,
          mime_type = excluded.mime_type,
          extension = excluded.extension,
          resource_ref = excluded.resource_ref,
          relative_path = excluded.relative_path,
          size_bytes = excluded.size_bytes,
          content_hash = excluded.content_hash,
          first_event_seq = excluded.first_event_seq,
          latest_event_seq = excluded.latest_event_seq,
          source_agent_id = excluded.source_agent_id,
          parent_agent_id = excluded.parent_agent_id,
          source_tool_call_id = excluded.source_tool_call_id,
          latest_version_id = excluded.latest_version_id,
          latest_confidence = excluded.latest_confidence,
          version_count = excluded.version_count,
          metadata_json = excluded.metadata_json,
          updated_at = excluded.updated_at`
      ).run(
        record.id,
        record.sessionId,
        record.identityKey,
        record.type,
        record.status,
        record.name,
        record.displayName ?? null,
        record.mimeType ?? null,
        record.extension ?? null,
        record.resourceRef ?? null,
        record.relativePath ?? null,
        record.sizeBytes ?? null,
        record.contentHash ?? null,
        record.firstEventSeq ?? null,
        record.latestEventSeq ?? null,
        record.sourceAgentId ?? null,
        record.parentAgentId ?? null,
        record.sourceToolCallId ?? null,
        record.latestVersionId ?? null,
        record.latestConfidence ?? null,
        record.versionCount,
        metadataJson(record.metadata),
        record.createdAt,
        record.updatedAt
      )
    })
  }

  getArtifact(id: string): ArtifactRecord | undefined {
    const row = this.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as ArtifactRow | undefined
    return row ? artifactFromRow(row) : undefined
  }

  getArtifactByIdentity(sessionId: string, identityKey: string): ArtifactRecord | undefined {
    const row = this.db.prepare(
      'SELECT * FROM artifacts WHERE session_id = ? AND identity_key = ?'
    ).get(sessionId, identityKey) as ArtifactRow | undefined
    return row ? artifactFromRow(row) : undefined
  }

  listArtifacts(query: ArtifactListQuery): ArtifactListResponse {
    const limit = clampLimit(query.limit)
    const offset = cursorOffset(query.cursor)
    const clauses = ['session_id = ?']
    const params: (string | number)[] = [query.sessionId]
    if (query.type) {
      clauses.push('type = ?')
      params.push(query.type)
    }
    if (query.agentId) {
      clauses.push('(source_agent_id = ? OR parent_agent_id = ?)')
      params.push(query.agentId, query.agentId)
    }
    if (query.keyword) {
      const keyword = `%${query.keyword.replace(/[\\%_]/g, '\\$&')}%`
      clauses.push("(name LIKE ? ESCAPE '\\' OR COALESCE(display_name, '') LIKE ? ESCAPE '\\' OR COALESCE(relative_path, '') LIKE ? ESCAPE '\\')")
      params.push(keyword, keyword, keyword)
    }
    if (query.from !== undefined) {
      clauses.push('updated_at >= ?')
      params.push(query.from)
    }
    if (query.to !== undefined) {
      clauses.push('updated_at <= ?')
      params.push(query.to)
    }
    if (query.status && query.atSeq === undefined) {
      clauses.push('status = ?')
      params.push(query.status)
    }
    if (query.confidence && query.atSeq === undefined) {
      clauses.push('latest_confidence = ?')
      params.push(query.confidence)
    }
    const rows = this.db.prepare(
      `SELECT * FROM artifacts WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id ASC`
    ).all(...params) as unknown as ArtifactRow[]
    let items = rows.map((row) => this.listItemFromRecord(artifactFromRow(row), query.atSeq))
    if (query.atSeq !== undefined) {
      items = items.filter((item) => item.stateAtCursor?.visible)
      if (query.status) items = items.filter((item) => item.stateAtCursor?.status === query.status)
    }
    const total = items.length
    const page = items.slice(offset, offset + limit)
    const nextOffset = offset + page.length
    return {
      artifacts: page,
      ...(nextOffset < total ? { nextCursor: offsetCursor(nextOffset) } : {}),
      total,
      ...(query.atSeq !== undefined ? { asOfSeq: query.atSeq } : {})
    }
  }

  private listItemFromRecord(record: ArtifactRecord, atSeq?: number): ArtifactListItem {
    const latestProvenance = this.getLatestProvenance(record.id)
    const stateAtCursor = atSeq === undefined ? undefined : this.getStateAtCursor(record.id, atSeq)
    return {
      ...record,
      currentStatus: record.status,
      ...(latestProvenance ? { latestProvenance } : {}),
      ...(stateAtCursor ? { stateAtCursor } : {})
    }
  }

  getLatestProvenance(artifactId: string): ArtifactProvenanceRecord | undefined {
    const row = this.db.prepare(
      'SELECT * FROM artifact_provenance WHERE artifact_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
    ).get(artifactId) as ProvenanceRow | undefined
    return row ? provenanceFromRow(row) : undefined
  }

  getStateAtCursor(artifactId: string, cursorSeq: number): ArtifactStateAtCursor {
    const rows = this.db.prepare(
      `SELECT id, version, change_type, source_event_seq
       FROM artifact_versions
       WHERE artifact_id = ? AND source_event_seq IS NOT NULL AND source_event_seq <= ?
       ORDER BY source_event_seq DESC, version DESC LIMIT 1`
    ).all(artifactId, cursorSeq) as unknown as VersionStateRow[]
    const row = rows[0]
    if (!row) return { visible: false, status: 'detected' }
    const status = row.change_type === 'deleted'
      ? 'deleted'
      : row.change_type === 'modified'
        ? 'updated'
        : row.change_type === 'unknown'
          ? 'unverified'
          : 'available'
    return {
      visible: true,
      status,
      versionId: row.id,
      version: row.version,
      ...(row.source_event_seq !== null ? { sourceEventSeq: row.source_event_seq } : {})
    }
  }

  nextVersionNumber(artifactId: string): number {
    const row = this.db.prepare(
      'SELECT COALESCE(MAX(version), 0) AS version FROM artifact_versions WHERE artifact_id = ?'
    ).get(artifactId) as { version: number }
    return Number(row.version) + 1
  }

  insertVersion(version: ArtifactVersionRecord): boolean {
    const result = this.db.prepare(
      `INSERT OR IGNORE INTO artifact_versions(
        id, artifact_id, session_id, version, content_hash, size_bytes, source_event_seq,
        source_tool_call_id, source_type, change_type, snapshot_ref, observed_at, created_at,
        dedupe_key, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      version.id,
      version.artifactId,
      version.sessionId,
      version.version,
      version.contentHash ?? null,
      version.sizeBytes ?? null,
      version.sourceEventSeq ?? null,
      version.sourceToolCallId ?? null,
      version.sourceType ?? null,
      version.changeType,
      version.snapshotRef ?? null,
      version.observedAt ?? null,
      version.createdAt,
      version.dedupeKey,
      metadataJson(version.metadata)
    )
    return Number(result.changes) > 0
  }

  listVersions(artifactId: string): ArtifactVersionRecord[] {
    const rows = this.db.prepare(
      'SELECT * FROM artifact_versions WHERE artifact_id = ? ORDER BY version DESC'
    ).all(artifactId) as unknown as VersionRow[]
    return rows.map(versionFromRow)
  }

  getVersion(versionId: string): ArtifactVersionRecord | undefined {
    const row = this.db.prepare('SELECT * FROM artifact_versions WHERE id = ?').get(versionId) as VersionRow | undefined
    return row ? versionFromRow(row) : undefined
  }

  insertProvenance(provenance: ArtifactProvenanceRecord): void {
    this.db.prepare(
      `INSERT OR IGNORE INTO artifact_provenance(
        id, artifact_id, artifact_version_id, session_id, agent_id, parent_agent_id, turn_id,
        event_seq, tool_call_id, source_type, source_ref, confidence, evidence_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      provenance.id,
      provenance.artifactId,
      provenance.artifactVersionId ?? null,
      provenance.sessionId,
      provenance.agentId ?? null,
      provenance.parentAgentId ?? null,
      provenance.turnId ?? null,
      provenance.eventSeq ?? null,
      provenance.toolCallId ?? null,
      provenance.sourceType,
      provenance.sourceRef ?? null,
      provenance.confidence,
      JSON.stringify(redactValue(provenance.evidence) ?? {}),
      provenance.createdAt
    )
  }

  listProvenance(artifactId: string): ArtifactProvenanceRecord[] {
    const rows = this.db.prepare(
      'SELECT * FROM artifact_provenance WHERE artifact_id = ? ORDER BY created_at DESC, rowid DESC'
    ).all(artifactId) as unknown as ProvenanceRow[]
    return rows.map(provenanceFromRow)
  }

  insertRelation(relation: ArtifactRelationRecord): void {
    this.db.prepare(
      `INSERT OR IGNORE INTO artifact_relations(
        id, source_artifact_id, target_artifact_id, relation_type, evidence_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      relation.id,
      relation.sourceArtifactId,
      relation.targetArtifactId,
      relation.relationType,
      JSON.stringify(redactValue(relation.evidence) ?? {}),
      relation.createdAt
    )
  }

  listRelations(artifactId: string): ArtifactRelationRecord[] {
    const rows = this.db.prepare(
      `SELECT * FROM artifact_relations
       WHERE source_artifact_id = ? OR target_artifact_id = ?
       ORDER BY created_at DESC, id ASC`
    ).all(artifactId, artifactId) as unknown as RelationRow[]
    return rows.map(relationFromRow)
  }

  getDetail(artifactId: string, atSeq?: number): ArtifactDetailResponse | undefined {
    const record = this.getArtifact(artifactId)
    if (!record) return undefined
    const item = this.listItemFromRecord(record, atSeq)
    const versions = this.listVersions(artifactId)
    const snapshotAvailable = versions.some((version) => this.getSnapshot(version.id) !== undefined)
    return {
      artifact: item,
      versions,
      provenance: this.listProvenance(artifactId),
      relations: this.listRelations(artifactId),
      snapshotAvailable
    }
  }

  putSnapshot(versionId: string, content: string): boolean {
    if (!this.snapshotsEnabled) return false
    const version = this.getVersion(versionId)
    if (!version) return false
    const redacted = redactText(content)
    const byteSize = Buffer.byteLength(redacted, 'utf8')
    if (byteSize > this.snapshotMaxFileBytes) return false
    return this.transaction(() => {
      const existing = this.getSnapshot(versionId)
      if (existing) return true
      const usage = this.db.prepare(
        `SELECT COALESCE(SUM(s.byte_size), 0) AS total
         FROM artifact_snapshots s
         JOIN artifact_versions v ON v.id = s.version_id
         WHERE v.session_id = ?`
      ).get(version.sessionId) as { total: number }
      let total = Number(usage.total)
      if (total + byteSize > this.snapshotMaxSessionBytes) {
        const rows = this.db.prepare(
          `SELECT s.version_id, s.byte_size
           FROM artifact_snapshots s
           JOIN artifact_versions v ON v.id = s.version_id
           WHERE v.session_id = ? AND s.version_id <> ?
           ORDER BY s.created_at ASC, s.rowid ASC`
        ).all(version.sessionId, versionId) as unknown as { version_id: string; byte_size: number }[]
        for (const row of rows) {
          if (total + byteSize <= this.snapshotMaxSessionBytes) break
          this.db.prepare('DELETE FROM artifact_snapshots WHERE version_id = ?').run(row.version_id)
          total -= Number(row.byte_size)
        }
      }
      if (total + byteSize > this.snapshotMaxSessionBytes) return false
      const snapshotHash = sha256Hex(redacted)
      this.db.prepare(
        `INSERT INTO artifact_snapshots(version_id, content_text, byte_size, snapshot_hash, redacted, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`
      ).run(versionId, redacted, byteSize, snapshotHash, this.now())
      this.db.prepare('UPDATE artifact_versions SET snapshot_ref = ? WHERE id = ?')
        .run(snapshotHash, versionId)
      return true
    })
  }

  getSnapshot(versionId: string): ArtifactSnapshotRecord | undefined {
    const row = this.db.prepare(
      'SELECT * FROM artifact_snapshots WHERE version_id = ?'
    ).get(versionId) as SnapshotRow | undefined
    return row ? snapshotFromRow(row) : undefined
  }

  deleteSnapshot(versionId: string): void {
    this.db.prepare('DELETE FROM artifact_snapshots WHERE version_id = ?').run(versionId)
  }

  getSessionState(sessionId: string): ArtifactSessionState | undefined {
    const row = this.db.prepare(
      'SELECT * FROM artifact_session_state WHERE session_id = ?'
    ).get(sessionId) as StateRow | undefined
    if (!row) return undefined
    return {
      sessionId: row.session_id,
      lastIndexedSeq: row.last_indexed_seq,
      indexVersion: row.index_version,
      ...(row.last_error ? { lastError: row.last_error } : {}),
      updatedAt: row.updated_at
    }
  }

  setSessionState(state: ArtifactSessionState): void {
    this.db.prepare(
      `INSERT INTO artifact_session_state(session_id, last_indexed_seq, index_version, last_error, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         last_indexed_seq = excluded.last_indexed_seq,
         index_version = excluded.index_version,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    ).run(
      state.sessionId,
      state.lastIndexedSeq,
      state.indexVersion,
      state.lastError ? safeExcerpt(state.lastError, 1000) : null,
      state.updatedAt
    )
  }

  resetSessionArtifacts(sessionId: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM artifacts WHERE session_id = ?').run(sessionId)
      this.db.prepare('DELETE FROM artifact_session_state WHERE session_id = ?').run(sessionId)
    })
  }

  private databaseFilePath(): string | undefined {
    const rows = this.db.prepare('PRAGMA database_list').all() as unknown as { name: string; file: string }[]
    const main = rows.find((row) => row.name === 'main')
    return main?.file || undefined
  }

  private dbFootprint(): number {
    const file = this.databaseFilePath()
    if (!file || file === ':memory:') return 0
    try {
      return fs.statSync(file).size + (fs.existsSync(`${file}-wal`) ? fs.statSync(`${file}-wal`).size : 0)
    } catch {
      return 0
    }
  }

  evictSnapshotsToFit(maxBytes: number): void {
    if (maxBytes <= 0) return
    const size = this.dbFootprint()
    if (size <= maxBytes) return
    const rows = this.db.prepare(
      'SELECT version_id, byte_size FROM artifact_snapshots ORDER BY created_at ASC, rowid ASC'
    ).all() as unknown as { version_id: string; byte_size: number }[]
    if (rows.length === 0) return
    let expected = size
    for (const row of rows) {
      if (expected <= maxBytes) break
      this.db.prepare('DELETE FROM artifact_snapshots WHERE version_id = ?').run(row.version_id)
      expected -= Number(row.byte_size) * 2
    }
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      this.db.exec('VACUUM')
    } catch {
      // 回收失败不阻断原有缓存清理；下一次清理继续尝试。
    }
  }

  countSnapshots(sessionId?: string): { count: number; bytes: number } {
    const row = sessionId
      ? this.db.prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(s.byte_size), 0) AS bytes
         FROM artifact_snapshots s JOIN artifact_versions v ON v.id = s.version_id
         WHERE v.session_id = ?`
      ).get(sessionId)
      : this.db.prepare(
        'SELECT COUNT(*) AS count, COALESCE(SUM(byte_size), 0) AS bytes FROM artifact_snapshots'
      ).get()
    const result = row as { count: number; bytes: number }
    return { count: Number(result.count), bytes: Number(result.bytes) }
  }
}
