import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { createCore, resolveCognitivePolicy } from '..'
import { MIGRATIONS } from '../db/migrations'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function oldDatabase(): { dir: string; ids: Record<string, string> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-cognitive-v2-migration-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(path.join(dir, 'flowtask-v2.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec('CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)')
  for (const migration of MIGRATIONS) {
    if (migration.id === '0006_cognitive_automation_v2') break
    for (const statement of migration.statements) sqlite.exec(statement)
    sqlite
      .prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
      .run(migration.id, '2026-01-01T00:00:00.000Z')
  }
  const ids = {
    manualRunning: '10000000-0000-4000-8000-000000000001',
    autoRunning: '10000000-0000-4000-8000-000000000002',
    autoPaused: '10000000-0000-4000-8000-000000000003',
    manualCompleted: '10000000-0000-4000-8000-000000000004',
    autoCreated: '10000000-0000-4000-8000-000000000005',
    noSession: '10000000-0000-4000-8000-000000000006'
  }
  const insertTask = sqlite.prepare(
    "INSERT INTO tasks (id, parent_id, title, description, status, priority, block_deep, position, tags, created_at, updated_at) VALUES (?, NULL, ?, '', ?, 'medium', 0, 0, '[]', ?, ?)"
  )
  for (const [key, id] of Object.entries(ids)) {
    insertTask.run(id, `迁移根 ${key}`, key === 'manualCompleted' ? 'completed' : 'pending', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  }
  const policy = JSON.stringify(resolveCognitivePolicy({}))
  const insertSession = sqlite.prepare(
    `INSERT INTO cognitive_sessions
      (id, root_task_id, status, policy, objective, revision, created_at, updated_at, started_at, ended_at, last_cycle_at, origin, trigger_tool, trigger_client, triggered_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
  )
  let sessionCounter = 0
  const add = (
    root: string,
    status: string,
    origin: 'manual' | 'mcp-auto',
    ended = false
  ) => {
    const at = '2026-01-01T00:00:00.000Z'
    sessionCounter += 1
    insertSession.run(
      `20000000-0000-4000-8000-0000000000${String(sessionCounter).padStart(2, '0')}`,
      root,
      status,
      policy,
      JSON.stringify({
        schemaVersion: 1,
        rootTaskId: root,
        title: '旧目标',
        description: '',
        capturedAt: at,
        successCondition: { allTasksCompleted: true, noUnresolvedIssues: true }
      }),
      at,
      at,
      origin === 'mcp-auto' ? at : null,
      ended ? at : null,
      origin,
      origin === 'mcp-auto' ? 'manage_tasks' : null,
      origin === 'mcp-auto' ? 'old-client' : null,
      origin === 'mcp-auto' ? at : null
    )
  }
  add(ids.manualRunning, 'running', 'manual')
  add(ids.autoRunning, 'running', 'mcp-auto')
  add(ids.autoPaused, 'paused', 'mcp-auto')
  add(ids.manualCompleted, 'completed', 'manual', true)
  add(ids.autoCreated, 'created', 'mcp-auto')
  sqlite.close()
  return { dir, ids }
}

describe('0006_cognitive_automation_v2 升级', () => {
  it('自动备份并保留旧会话；回填 controller/goalEpoch；旧隐式跳过根显式映射 manual', () => {
    const { dir, ids } = oldDatabase()
    const core = createCore({ dataDir: dir })
    cleanups.push(() => core.close())
    expect(core.migrationBackupPath).not.toBeNull()
    expect(fs.existsSync(core.migrationBackupPath!)).toBe(true)
    const migrations = core.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.at(-1)?.id).toBe('0013_delivery_gate_terminal_latch')

    const sessions = core.sqlite
      .prepare('SELECT id, root_task_id, status, origin, controller, goal_epoch FROM cognitive_sessions ORDER BY created_at, id')
      .all() as Array<{ id: string; root_task_id: string; status: string; origin: string; controller: string; goal_epoch: number }>
    expect(sessions).toHaveLength(5)
    expect(sessions.find((s) => s.root_task_id === ids.manualRunning)).toMatchObject({ controller: 'user', status: 'running' })
    expect(sessions.find((s) => s.root_task_id === ids.autoRunning)).toMatchObject({ controller: 'auto', status: 'running' })
    expect(sessions.find((s) => s.root_task_id === ids.autoCreated)).toMatchObject({ controller: 'auto', status: 'created' })
    expect(sessions.every((s) => s.goal_epoch === 1)).toBe(true)

    const controls = core.sqlite
      .prepare('SELECT root_task_id, mode, goal_epoch FROM cognitive_root_controls')
      .all() as Array<{ root_task_id: string; mode: string; goal_epoch: number }>
    expect(controls.find((c) => c.root_task_id === ids.autoRunning)?.mode).toBe('auto')
    expect(controls.find((c) => c.root_task_id === ids.autoCreated)?.mode).toBe('auto')
    expect(controls.find((c) => c.root_task_id === ids.manualRunning)?.mode).toBe('manual')
    expect(controls.find((c) => c.root_task_id === ids.manualCompleted)?.mode).toBe('manual')
    expect(controls.find((c) => c.root_task_id === ids.autoPaused)?.mode).toBe('manual')
    expect(controls.some((c) => c.root_task_id === ids.noSession)).toBe(false)

    expect(core.cognitive.rootControl(ids.noSession)).toMatchObject({ mode: 'auto', goalEpoch: 1 })
    // 已归档旧会话仍可读，不被删除或改写 origin。
    const detail = core.cognitive.getSession('20000000-0000-4000-8000-000000000001')
    expect(detail.session.origin).toBe('manual')
    expect(detail.session.controller).toBe('user')
    expect(core.tasks.list().items).toHaveLength(6)
  })

  it('再次打开已升级库不重复迁移或备份', () => {
    const { dir, ids } = oldDatabase()
    const first = createCore({ dataDir: dir })
    first.cognitive.rootControl(ids.noSession)
    first.close()
    const second = createCore({ dataDir: dir })
    cleanups.push(() => second.close())
    expect(second.migrationBackupPath).toBeNull()
    const count = second.sqlite
      .prepare("SELECT count(*) AS count FROM __flowtask_migrations WHERE id = '0006_cognitive_automation_v2'")
      .get() as { count: number }
    expect(count.count).toBe(1)
    expect(second.cognitive.listSessions().items).toHaveLength(5)
  })
})
