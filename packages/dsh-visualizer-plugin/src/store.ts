import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type {
  ExecutionEdge,
  ExecutionNode,
  RuntimeOnlyObservation,
  SessionDelta,
  SessionSnapshot,
  SessionSummary
} from './protocol'

export interface VisualizerStoreOptions {
  runtimeTtlMs?: number
  maxBytes?: number
  now?: () => number
}

interface SessionRow {
  summary_json: string
}

interface NodeRow {
  payload_json: string
}

interface EdgeRow {
  payload_json: string
}

interface RuntimeRow {
  payload_json: string
}

interface CheckpointRow {
  as_of_seq: number
  revision: number
  source: 'native' | 'cache'
  stale: number
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  summary_json TEXT NOT NULL,
  live INTEGER NOT NULL,
  last_seq INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  source TEXT NOT NULL,
  stale INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS session_checkpoints (
  session_id TEXT PRIMARY KEY,
  as_of_seq INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  source TEXT NOT NULL,
  stale INTEGER NOT NULL,
  saved_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS execution_nodes (
  session_id TEXT NOT NULL,
  id TEXT NOT NULL,
  anchor_seq INTEGER,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, id)
);
CREATE INDEX IF NOT EXISTS idx_execution_nodes_seq ON execution_nodes(session_id, anchor_seq);
CREATE TABLE IF NOT EXISTS execution_edges (
  session_id TEXT NOT NULL,
  id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);
CREATE TABLE IF NOT EXISTS runtime_observations (
  session_id TEXT NOT NULL,
  id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, id)
);
CREATE TABLE IF NOT EXISTS subagent_runs (
  run_id TEXT PRIMARY KEY,
  parent_session_id TEXT NOT NULL,
  child_session_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  local INTEGER NOT NULL,
  stop_reason TEXT,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
`

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T
}

export class VisualizerStore {
  private readonly db: DatabaseSync
  private readonly runtimeTtlMs: number
  private readonly maxBytes: number
  private readonly now: () => number
  private readonly filePath: string
  private pruneHook?: (maxBytes: number) => void

  private constructor(
    db: DatabaseSync,
    filePath: string,
    options: VisualizerStoreOptions
  ) {
    this.db = db
    this.filePath = filePath
    this.runtimeTtlMs = options.runtimeTtlMs ?? 24 * 60 * 60 * 1000
    this.maxBytes = options.maxBytes ?? 256 * 1024 * 1024
    this.now = options.now ?? Date.now
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA synchronous = NORMAL')
    this.db.exec('PRAGMA foreign_keys = ON')
    this.db.exec('PRAGMA busy_timeout = 3000')
    this.db.exec(SCHEMA)
    this.db.prepare(
      'INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)'
    ).run(1, this.now())
  }

  get database(): DatabaseSync {
    return this.db
  }

  setPruneHook(hook: ((maxBytes: number) => void) | undefined): void {
    this.pruneHook = hook
  }

  static async open(
    filePath: string,
    options: VisualizerStoreOptions = {}
  ): Promise<VisualizerStore | null> {
    let sqlite: typeof import('node:sqlite')
    try {
      sqlite = await import('node:sqlite')
    } catch {
      return null
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    return new VisualizerStore(new sqlite.DatabaseSync(filePath), filePath, options)
  }

  close(): void {
    this.db.close()
  }

  private runTransaction(action: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      action()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private writeSummary(
    summary: SessionSummary,
    revision: number,
    source: 'native' | 'cache',
    stale: boolean,
    asOfSeq: number
  ): void {
    const timestamp = this.now()
    this.db.prepare(
      `INSERT INTO sessions(id, summary_json, live, last_seq, revision, source, stale, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         summary_json = excluded.summary_json,
         live = excluded.live,
         last_seq = excluded.last_seq,
         revision = excluded.revision,
         source = excluded.source,
         stale = excluded.stale,
         updated_at = excluded.updated_at`
    ).run(
      summary.id,
      JSON.stringify(summary),
      summary.live ? 1 : 0,
      summary.lastSeq,
      revision,
      source,
      stale ? 1 : 0,
      timestamp
    )
    this.db.prepare(
      `INSERT INTO session_checkpoints(session_id, as_of_seq, revision, source, stale, saved_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         as_of_seq = excluded.as_of_seq,
         revision = excluded.revision,
         source = excluded.source,
         stale = excluded.stale,
         saved_at = excluded.saved_at`
    ).run(summary.id, asOfSeq, revision, source, stale ? 1 : 0, timestamp)
  }

  private writeNode(node: ExecutionNode): void {
    this.db.prepare(
      `INSERT INTO execution_nodes(session_id, id, anchor_seq, kind, payload_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, id) DO UPDATE SET
         anchor_seq = excluded.anchor_seq,
         kind = excluded.kind,
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`
    ).run(
      node.sessionId,
      node.id,
      node.anchorSeq ?? null,
      node.kind,
      JSON.stringify(node),
      this.now()
    )
  }

  private writeRuntime(items: readonly RuntimeOnlyObservation[]): void {
    if (items.length === 0) return
    const expiresAt = this.now() + this.runtimeTtlMs
    const statement = this.db.prepare(
      `INSERT INTO runtime_observations(session_id, id, payload_json, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(session_id, id) DO UPDATE SET
         payload_json = excluded.payload_json,
         expires_at = excluded.expires_at`
    )
    for (const item of items) {
      statement.run(item.sessionId, item.id, JSON.stringify(item), expiresAt)
    }
  }

  saveDelta(delta: SessionDelta): void {
    this.runTransaction(() => {
      this.writeSummary(delta.session, delta.revision, delta.source, delta.stale, delta.asOfSeq)
      for (const node of delta.upsertNodes) this.writeNode(node)
      const removeNode = this.db.prepare(
        'DELETE FROM execution_nodes WHERE session_id = ? AND id = ?'
      )
      for (const id of delta.removeNodeIds) removeNode.run(delta.sessionId, id)
      if (delta.edges) {
        this.db.prepare('DELETE FROM execution_edges WHERE session_id = ?').run(delta.sessionId)
        const insertEdge = this.db.prepare(
          `INSERT INTO execution_edges(session_id, id, from_id, to_id, payload_json)
           VALUES (?, ?, ?, ?, ?)`
        )
        for (const edge of delta.edges) {
          insertEdge.run(edge.sessionId, edge.id, edge.from, edge.to, JSON.stringify(edge))
        }
      }
      if (delta.runtimeOnly) {
        this.db.prepare('DELETE FROM runtime_observations WHERE session_id = ?').run(delta.sessionId)
        this.writeRuntime(delta.runtimeOnly)
      }
    })
    this.prune()
  }

  saveSnapshot(snapshot: SessionSnapshot): void {
    this.runTransaction(() => {
      this.writeSummary(
        snapshot.session,
        snapshot.revision,
        snapshot.source,
        snapshot.stale,
        snapshot.asOfSeq
      )
      this.db.prepare('DELETE FROM execution_nodes WHERE session_id = ?').run(snapshot.session.id)
      for (const node of snapshot.nodes) this.writeNode(node)
      this.db.prepare('DELETE FROM execution_edges WHERE session_id = ?').run(snapshot.session.id)
      const insertEdge = this.db.prepare(
        `INSERT INTO execution_edges(session_id, id, from_id, to_id, payload_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      for (const edge of snapshot.edges) {
        insertEdge.run(edge.sessionId, edge.id, edge.from, edge.to, JSON.stringify(edge))
      }
      this.db.prepare('DELETE FROM runtime_observations WHERE session_id = ?').run(snapshot.session.id)
      this.writeRuntime(snapshot.runtimeOnly)
    })
    this.prune()
  }

  loadSnapshot(sessionId: string): SessionSnapshot | null {
    const row = this.db.prepare('SELECT summary_json FROM sessions WHERE id = ?').get(sessionId) as
      | SessionRow
      | undefined
    if (!row) return null
    const checkpoint = this.db.prepare(
      'SELECT as_of_seq, revision, source, stale FROM session_checkpoints WHERE session_id = ?'
    ).get(sessionId) as CheckpointRow | undefined
    const nodes = this.db.prepare(
      'SELECT payload_json FROM execution_nodes WHERE session_id = ? ORDER BY COALESCE(anchor_seq, 9223372036854775807), id'
    ).all(sessionId) as unknown as NodeRow[]
    const edges = this.db.prepare(
      'SELECT payload_json FROM execution_edges WHERE session_id = ? ORDER BY id'
    ).all(sessionId) as unknown as EdgeRow[]
    const runtime = this.db.prepare(
      'SELECT payload_json FROM runtime_observations WHERE session_id = ? AND expires_at > ? ORDER BY id'
    ).all(sessionId, this.now()) as unknown as RuntimeRow[]
    const summary = parseJson<SessionSummary>(row.summary_json)
    return {
      session: { ...summary, live: false },
      nodes: nodes.map((item) => parseJson<ExecutionNode>(item.payload_json)),
      edges: edges.map((item) => parseJson<ExecutionEdge>(item.payload_json)),
      revision: checkpoint?.revision ?? 0,
      asOfSeq: checkpoint?.as_of_seq ?? -1,
      source: 'cache',
      stale: true,
      live: false,
      inheritedEventCount: summary.inheritedEventCount ?? 0,
      runtimeOnly: runtime.map((item) => parseJson<RuntimeOnlyObservation>(item.payload_json))
    }
  }

  listCachedSessions(): SessionSummary[] {
    const rows = this.db.prepare(
      'SELECT summary_json FROM sessions ORDER BY updated_at DESC'
    ).all() as unknown as SessionRow[]
    return rows.map((row) => ({ ...parseJson<SessionSummary>(row.summary_json), live: false }))
  }

  deleteSession(sessionId: string): void {
    this.runTransaction(() => {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId)
      this.db.prepare('DELETE FROM session_checkpoints WHERE session_id = ?').run(sessionId)
      this.db.prepare('DELETE FROM execution_nodes WHERE session_id = ?').run(sessionId)
      this.db.prepare('DELETE FROM execution_edges WHERE session_id = ?').run(sessionId)
      this.db.prepare('DELETE FROM runtime_observations WHERE session_id = ?').run(sessionId)
      this.db.prepare('DELETE FROM subagent_runs WHERE parent_session_id = ? OR child_session_id = ?')
        .run(sessionId, sessionId)
    })
  }

  private prune(): void {
    if (this.maxBytes <= 0) return
    this.pruneHook?.(this.maxBytes)
    let size: number
    try {
      size = fs.statSync(this.filePath).size
    } catch {
      return
    }
    if (size <= this.maxBytes) return
    const rows = this.db.prepare(
      'SELECT id FROM sessions ORDER BY updated_at ASC'
    ).all() as unknown as { id: string }[]
    for (const row of rows) {
      if (size <= this.maxBytes) break
      if (rows.length <= 1) break
      this.deleteSession(row.id)
      try {
        size = fs.statSync(this.filePath).size
      } catch {
        break
      }
    }
  }
}
