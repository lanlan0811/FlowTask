import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { createCore } from '..'
import { MIGRATIONS } from '../db/migrations'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function legacyDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-brainstorm-v25-migration-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(path.join(dir, 'flowtask-v2.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec('CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)')
  for (const migration of MIGRATIONS) {
    if (migration.id === '0007_brainstorm_foundations') break
    for (const statement of migration.statements) sqlite.exec(statement)
    sqlite.prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)').run(migration.id, '2026-01-01T00:00:00.000Z')
  }
  const at = '2026-01-01T00:00:00.000Z'
  const taskId = '30000000-0000-4000-8000-000000000001'
  sqlite.prepare("INSERT INTO tasks (id,parent_id,title,description,status,priority,block_deep,position,tags,created_at,updated_at) VALUES (?,NULL,'旧任务','','pending','medium',0,0,'[]',?,?)").run(taskId, at, at)
  const stormId = '40000000-0000-4000-8000-000000000001'
  sqlite.prepare("INSERT INTO brainstorms (id,title,seed_idea,stage,status,forked_from_version_id,created_at,updated_at) VALUES (?,?,?,'idea','active',NULL,?,?)").run(stormId, '旧风暴', '旧种子', at, at)
  const n0 = '50000000-0000-4000-8000-000000000001'
  const n1 = '50000000-0000-4000-8000-000000000002'
  const insertNode = sqlite.prepare("INSERT INTO brainstorm_nodes (id,brainstorm_id,parent_id,type,content,status,source,position_x,position_y,created_at,updated_at) VALUES (?,?,?,?,?,?,?,NULL,NULL,?,?)")
  insertNode.run(n0, stormId, null, 'idea', '旧种子', 'accepted', 'user', at, at)
  insertNode.run(n1, stormId, n0, 'requirement', '旧需求', 'accepted', 'user', '2026-01-01T00:00:01.000Z', '2026-01-01T00:00:01.000Z')
  const versionId = '60000000-0000-4000-8000-000000000001'
  const oldSnapshot = {
    brainstorm: { id: stormId, title: '旧风暴', seedIdea: '旧种子' },
    nodes: [
      { id: n0, brainstormId: stormId, parentId: null, type: 'idea', content: '旧种子', status: 'accepted', source: 'user', positionX: null, positionY: null, createdAt: at, updatedAt: at },
      { id: n1, brainstormId: stormId, parentId: n0, type: 'requirement', content: '旧需求', status: 'accepted', source: 'user', positionX: null, positionY: null, createdAt: at, updatedAt: at }
    ],
    capturedAt: at
  }
  sqlite.prepare("INSERT INTO brainstorm_versions (id,brainstorm_id,version_no,snapshot,note,created_at) VALUES (?,?,1,?,NULL,?)").run(versionId, stormId, JSON.stringify(oldSnapshot), at)
  sqlite.prepare("INSERT INTO brainstorm_task_links (id,brainstorm_id,version_id,node_id,task_id,created_at) VALUES (?,?,?,?,?,?)").run('70000000-0000-4000-8000-000000000001', stormId, versionId, n1, taskId, at)
  sqlite.close()
  return { dir, stormId, versionId, nodeIds: [n0, n1], taskId }
}

describe('头脑风暴 0007–0010 迁移', () => {
  it('从 0006 升级备份并回填 sortOrder/默认字段，旧快照与旧链接可读', () => {
    const { dir, stormId, versionId } = legacyDatabase()
    const core = createCore({ dataDir: dir })
    cleanups.push(() => core.close())
    expect(core.migrationBackupPath).not.toBeNull()
    expect(fs.existsSync(core.migrationBackupPath!)).toBe(true)
    const migrations = core.sqlite.prepare('SELECT id FROM __flowtask_migrations ORDER BY id').all() as Array<{ id: string }>
    expect(migrations.at(-1)?.id).toBe('0013_delivery_gate_terminal_latch')
    const rows = core.sqlite.prepare('SELECT id, sort_order, vote_count, round_id, deleted_at, merged_into_id FROM brainstorm_nodes ORDER BY created_at,id').all() as Array<Record<string, unknown>>
    expect(rows.map((r) => r.sort_order)).toEqual([0, 0])
    expect(rows.every((r) => r.vote_count === 0 && r.round_id === null && r.deleted_at === null && r.merged_into_id === null)).toBe(true)
    const detail = core.brainstorms.get(stormId)
    expect(detail.nodes).toHaveLength(2)
    expect(detail.versions[0]!.snapshot.nodes.every((n) => typeof n.sortOrder === 'number')).toBe(true)
    expect(detail.links[0]!.generationId).toBeNull()
    expect(detail.drift?.state).toBe('clean')
    expect(detail.brainstorm.revision).toBe(0)
    expect(
      (
        core.sqlite.prepare('SELECT deleted_at FROM brainstorms WHERE id = ?').get(stormId) as {
          deleted_at: string | null
        }
      ).deleted_at
    ).toBeNull()
    expect(core.brainstorms.version(versionId).snapshot.nodes[1]?.sortOrder).toBe(0)
    const table = core.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('brainstorm_rounds','brainstorm_generations','brainstorm_generation_tasks','brainstorm_undo','dsh_bridge_clients') ORDER BY name").all() as Array<{ name: string }>
    expect(new Set(table.map((r) => r.name))).toEqual(
      new Set(['brainstorm_generations', 'brainstorm_generation_tasks', 'brainstorm_rounds', 'brainstorm_undo', 'dsh_bridge_clients'])
    )
  })

  it('再次打开不重复迁移或备份，旧库可继续写与生成', () => {
    const { dir, stormId, versionId } = legacyDatabase()
    const first = createCore({ dataDir: dir })
    first.close()
    const second = createCore({ dataDir: dir })
    cleanups.push(() => second.close())
    expect(second.migrationBackupPath).toBeNull()
    expect(second.brainstorms.get(stormId).links).toHaveLength(1)
    expect(second.brainstorms.generatePreview({ brainstormId: stormId, versionId }).tasks).toHaveLength(1)
    const duplicate = (() => {
      try {
        second.brainstorms.generateTasks(
          { brainstormId: stormId, versionId, expectedRevision: second.brainstorms.get(stormId).brainstorm.revision },
          { source: 'ui', actor: 'u' }
        )
        return null
      } catch (error) {
        return (error as { code?: string }).code ?? 'UNKNOWN'
      }
    })()
    expect(duplicate).toBe('STATE_CONFLICT')
  })
})
