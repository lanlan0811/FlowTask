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

function oldDatabase(): { dir: string; taskId: string; keptLogId: string; deletedLogId: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-notification-history-migration-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(path.join(dir, 'flowtask-v2.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec('CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)')
  for (const migration of MIGRATIONS) {
    if (migration.id === '0012_notification_history') break
    for (const statement of migration.statements) sqlite.exec(statement)
    sqlite
      .prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
      .run(migration.id, '2026-01-01T00:00:00.000Z')
  }
  const taskId = '10000000-0000-4000-8000-000000000201'
  sqlite
    .prepare(
      "INSERT INTO tasks (id, parent_id, title, description, status, priority, block_deep, position, tags, created_at, updated_at) VALUES (?, NULL, ?, '', 'pending', 'medium', 0, 0, '[]', ?, ?)"
    )
    .run(taskId, '旧任务标题', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  const keptLogId = '40000000-0000-4000-8000-000000000201'
  const deletedLogId = '40000000-0000-4000-8000-000000000202'
  const insertLog = sqlite.prepare(
    "INSERT INTO notification_logs (id, task_id, kind, due_at, fired_at) VALUES (?, ?, 'due', ?, ?)"
  )
  insertLog.run(keptLogId, taskId, '2026-01-01T11:00:00.000Z', '2026-01-01T12:00:00.000Z')
  insertLog.run(
    deletedLogId,
    '10000000-0000-4000-8000-000000000299',
    '2026-01-01T10:00:00.000Z',
    '2026-01-01T11:00:00.000Z'
  )
  sqlite.close()
  return { dir, taskId, keptLogId, deletedLogId }
}

describe('0012_notification_history 升级', () => {
  it('保留旧 due 日志并回填标题/正文，同时开放新的通知类型与事件去重键', () => {
    const { dir, taskId, keptLogId, deletedLogId } = oldDatabase()
    const core = createCore({ dataDir: dir })
    cleanups.push(() => core.close())
    expect(core.migrationBackupPath).not.toBeNull()

    const rows = core.sqlite
      .prepare(
        'SELECT id, task_id, session_id, kind, title, body, due_at, fired_at, source_event_id FROM notification_logs ORDER BY id'
      )
      .all() as Array<{
      id: string
      task_id: string
      session_id: string | null
      kind: string
      title: string
      body: string
      due_at: string | null
      fired_at: string
      source_event_id: string | null
    }>
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.id === keptLogId)).toMatchObject({
      task_id: taskId,
      kind: 'due',
      title: '简程 FlowTask',
      body: '任务到期：旧任务标题',
      due_at: '2026-01-01T11:00:00.000Z',
      session_id: null,
      source_event_id: null
    })
    expect(rows.find((row) => row.id === deletedLogId)).toMatchObject({
      body: '任务到期：已删除任务',
      kind: 'due'
    })

    const columns = core.sqlite.prepare('PRAGMA table_info(notification_logs)').all() as Array<{
      name: string
      notnull: number
    }>
    expect(columns.find((column) => column.name === 'due_at')?.notnull).toBe(0)
    expect(columns.find((column) => column.name === 'title')?.notnull).toBe(1)

    const recorded = core.notifications.recordCognitiveEscalation({
      eventId: '30000000-0000-4000-8000-000000000201',
      sessionId: '20000000-0000-4000-8000-000000000201',
      taskId,
      title: 'FCVM 需要人工介入',
      body: '等待人工确认'
    })
    expect(recorded.recorded).toBe(true)
    expect(core.logs.notifications({ kind: 'cognitive_escalation' }).items).toHaveLength(1)
    expect(core.logs.notifications({ kind: 'due' }).items).toHaveLength(2)
    const migrations = core.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.at(-1)?.id).toBe('0013_delivery_gate_terminal_latch')
  })
})
