import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VisualizerStore } from '../store'
import { ArtifactStore, ensureArtifactSchema } from './artifact-store'
import type { ArtifactRecord, ArtifactVersionRecord } from './types'

let directory: string | null = null
let base: VisualizerStore | null = null

afterEach(() => {
  base?.close()
  base = null
  if (directory) fs.rmSync(directory, { recursive: true, force: true })
  directory = null
})

async function openBase(): Promise<VisualizerStore> {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-artifact-store-'))
  base = await VisualizerStore.open(path.join(directory, 'visualizer.sqlite'), { now: () => 1_000 })
  expect(base).not.toBeNull()
  return base!
}

function artifact(overrides: Partial<ArtifactRecord> = {}): ArtifactRecord {
  return {
    id: 'artifact-1',
    sessionId: 'session-1',
    identityKey: 'file:notes/plan.md',
    type: 'code',
    status: 'available',
    name: 'plan.md',
    relativePath: 'notes/plan.md',
    resourceRef: 'notes/plan.md',
    sizeBytes: 12,
    contentHash: 'hash-1',
    createdAt: 1_000,
    updatedAt: 1_000,
    firstEventSeq: 10,
    latestEventSeq: 11,
    sourceToolCallId: 'call-1',
    latestConfidence: 'verified',
    versionCount: 1,
    metadata: {},
    ...overrides
  }
}

function version(overrides: Partial<ArtifactVersionRecord> = {}): ArtifactVersionRecord {
  return {
    id: 'version-1',
    artifactId: 'artifact-1',
    sessionId: 'session-1',
    version: 1,
    contentHash: 'hash-1',
    sizeBytes: 12,
    sourceEventSeq: 11,
    sourceToolCallId: 'call-1',
    sourceType: 'tool-result',
    changeType: 'created',
    createdAt: 1_000,
    dedupeKey: 'seq:11:call-1:created:hash-1',
    metadata: {},
    ...overrides
  }
}

describe('ArtifactStore', () => {
  it('从旧库迁移到版本 2，保留旧 Session 并可重复打开', async () => {
    const current = await openBase()
    current.database.prepare(
      `INSERT INTO sessions(id, summary_json, live, last_seq, revision, source, stale, updated_at)
       VALUES (?, ?, 0, 4, 1, 'cache', 0, 1000)`
    ).run('old-session', JSON.stringify({
      id: 'old-session',
      createdAt: 1,
      live: false,
      lastSeq: 4,
      turnCount: 1,
      stepCount: 1,
      status: 'completed',
      updatedAt: 1
    }))
    const opened = new ArtifactStore(current.database)
    expect(opened.getCapabilities().enabled).toBe(true)
    expect(current.listCachedSessions()).toHaveLength(1)
    const migrations = current.database.prepare(
      'SELECT version FROM schema_migrations ORDER BY version'
    ).all() as unknown as { version: number }[]
    expect(migrations.map((row) => row.version)).toContain(2)
    ensureArtifactSchema(current.database, () => 2_000)
    const count = current.database.prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'artifacts'"
    ).get() as { count: number }
    expect(count.count).toBe(1)
  })

  it('迁移失败时回滚 Artifact 表且不影响原有 Store', async () => {
    const current = await openBase()
    current.database.exec('CREATE TABLE artifact_snapshots (bad_column TEXT)')
    const result = ArtifactStore.tryOpen(current.database)
    expect(result.store).toBeUndefined()
    expect(result.error).toContain('created_at')
    const migrations = current.database.prepare(
      'SELECT version FROM schema_migrations WHERE version = 2'
    ).all()
    expect(migrations).toHaveLength(0)
    const artifacts = current.database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'artifacts'"
    ).all()
    expect(artifacts).toHaveLength(0)
    expect(current.listCachedSessions()).toEqual([])
  })

  it('保存脱敏快照并按 Session 预算淘汰最旧快照', async () => {
    const current = await openBase()
    const store = new ArtifactStore(current.database, {
      snapshotsEnabled: true,
      snapshotMaxFileBytes: 1024,
      snapshotMaxSessionBytes: 2048,
      now: () => 5_000
    })
    store.upsertArtifact(artifact())
    const secret = 'Authorization: Bearer top-secret-token'
    const content = `${secret}\n${'a'.repeat(700)}`
    for (let index = 1; index <= 3; index += 1) {
      const id = `version-${index}`
      expect(store.insertVersion(version({
        id,
        version: index,
        sourceEventSeq: 10 + index,
        dedupeKey: `seq:${10 + index}:call-1:created:hash-${index}`,
        createdAt: index * 100,
        contentHash: `hash-${index}`
      }))).toBe(true)
      expect(store.putSnapshot(id, `${content}${index}`)).toBe(true)
    }
    expect(store.countSnapshots('session-1').bytes).toBeLessThanOrEqual(2048)
    expect(store.getSnapshot('version-1')).toBeUndefined()
    const newest = store.getSnapshot('version-3')
    expect(newest?.content).not.toContain('top-secret-token')
    expect(newest?.content).toContain('[REDACTED]')
    expect(newest?.redacted).toBe(true)
  })

  it('过滤、版本幂等、来源证据脱敏与回放状态正确', async () => {
    const current = await openBase()
    const store = new ArtifactStore(current.database)
    store.upsertArtifact(artifact({
      metadata: { authorization: 'Bearer leaked', note: 'safe' }
    }))
    expect(store.insertVersion(version())).toBe(true)
    expect(store.insertVersion(version())).toBe(false)
    store.insertVersion(version({
      id: 'version-2',
      version: 2,
      changeType: 'deleted',
      sourceEventSeq: 20,
      contentHash: undefined,
      dedupeKey: 'seq:20:call-2:deleted:none',
      createdAt: 2_000
    }))
    store.insertProvenance({
      id: 'provenance-1',
      artifactId: 'artifact-1',
      sessionId: 'session-1',
      sourceType: 'tool-result',
      confidence: 'verified',
      eventSeq: 11,
      toolCallId: 'call-1',
      evidence: { header: 'Authorization: Bearer secret-value', summary: 'Wrote file' },
      createdAt: 1_000
    })
    const listed = store.listArtifacts({ sessionId: 'session-1', keyword: 'plan', type: 'code' })
    expect(listed.total).toBe(1)
    expect(listed.artifacts[0]?.latestProvenance?.evidence.header).toBe('Authorization: [REDACTED]')
    const stored = current.database.prepare('SELECT metadata_json FROM artifacts WHERE id = ?')
      .get('artifact-1') as { metadata_json: string }
    expect(stored.metadata_json).not.toContain('leaked')
    expect(store.getStateAtCursor('artifact-1', 10)).toEqual({ visible: false, status: 'detected' })
    expect(store.getStateAtCursor('artifact-1', 11)).toMatchObject({
      visible: true,
      status: 'available',
      versionId: 'version-1'
    })
    expect(store.getStateAtCursor('artifact-1', 19)).toMatchObject({
      visible: true,
      status: 'available',
      versionId: 'version-1'
    })
    expect(store.getStateAtCursor('artifact-1', 20)).toMatchObject({
      visible: true,
      status: 'deleted',
      versionId: 'version-2'
    })
    const historical = store.listArtifacts({ sessionId: 'session-1', atSeq: 10 })
    expect(historical.artifacts).toHaveLength(0)
    expect(store.listArtifacts({ sessionId: 'session-1', atSeq: 11 }).artifacts).toHaveLength(1)
  })

  it('Session 删除级联清理 Artifact，快照回收不删除元数据', async () => {
    const current = await openBase()
    const store = new ArtifactStore(current.database, {
      snapshotsEnabled: true,
      snapshotMaxFileBytes: 1024,
      snapshotMaxSessionBytes: 2048
    })
    store.upsertArtifact(artifact())
    store.insertVersion(version())
    store.putSnapshot('version-1', 'x'.repeat(600))
    expect(store.countSnapshots('session-1').count).toBe(1)
    store.evictSnapshotsToFit(1)
    expect(store.countSnapshots('session-1').count).toBe(0)
    expect(store.getArtifact('artifact-1')).toBeDefined()
    current.deleteSession('session-1')
    expect(store.getArtifact('artifact-1')).toBeUndefined()
    expect(store.listVersions('artifact-1')).toEqual([])
  })
})
