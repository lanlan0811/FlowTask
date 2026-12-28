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

const OLD_LOG_ID = '40000000-0000-4000-8000-000000000501'
const DEVICE_ID = '90000000-0000-4000-8000-000000000501'

function oldDatabase(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-audit-migration-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(path.join(dir, 'flowtask-v2.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(
    'CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)'
  )
  for (const migration of MIGRATIONS) {
    if (migration.id === '0014_mobile_audit_device_id') break
    for (const statement of migration.statements) sqlite.exec(statement)
    sqlite
      .prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
      .run(migration.id, '2026-01-01T00:00:00.000Z')
  }
  sqlite
    .prepare(
      "INSERT INTO audit_logs (id, entity_type, entity_id, action, source, actor, before, after, summary, created_at) VALUES (?, 'task', '10000000-0000-4000-8000-000000000501', 'task.create', 'ui', '旧用户', ?, ?, '旧版审计记录', '2026-01-01T00:00:00.000Z')"
    )
    .run(OLD_LOG_ID, JSON.stringify({ tasks: [] }), JSON.stringify({ tasks: [] }))
  const columnsBefore = sqlite.prepare('PRAGMA table_info(audit_logs)').all() as Array<{
    name: string
  }>
  expect(columnsBefore.some((column) => column.name === 'device_id')).toBe(false)
  sqlite.close()
  return dir
}

describe('0014_mobile_audit_device_id 升级', () => {
  it('旧库自动备份并新增可空 device_id，旧行保持 NULL，新移动审计可持久化', () => {
    const dir = oldDatabase()
    const core = createCore({ dataDir: dir })
    cleanups.push(() => core.close())
    expect(core.migrationBackupPath).not.toBeNull()
    expect(fs.existsSync(core.migrationBackupPath!)).toBe(true)

    const columns = core.sqlite.prepare('PRAGMA table_info(audit_logs)').all() as Array<{
      name: string
      notnull: number
    }>
    expect(columns.find((column) => column.name === 'device_id')?.notnull).toBe(0)
    expect(
      core.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'audit_logs_device_idx'")
        .get()
    ).toBeTruthy()

    const oldRow = core.sqlite
      .prepare('SELECT source, actor, device_id, before, after FROM audit_logs WHERE id = ?')
      .get(OLD_LOG_ID) as {
      source: string
      actor: string
      device_id: string | null
      before: string
      after: string
    }
    expect(oldRow).toMatchObject({ source: 'ui', actor: '旧用户', device_id: null })
    expect(JSON.parse(oldRow.before)).toEqual({ tasks: [] })
    expect(core.logs.auditDetail(OLD_LOG_ID)).toMatchObject({
      source: 'ui',
      actor: '旧用户',
      deviceId: null
    })

    const recorded = core.mobile.recordAudit({
      actor: { deviceId: DEVICE_ID, deviceName: 'Vivo Y37' },
      action: 'device.revoke',
      entityType: 'device',
      entityId: DEVICE_ID,
      summary: '设备主动撤销访问'
    })
    expect(recorded).toMatchObject({ source: 'mobile', actor: 'Vivo Y37', deviceId: DEVICE_ID })
    const rows = core.logs.audit({ source: 'mobile' }).items
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual(recorded)

    const migrations = core.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.at(-1)?.id).toBe('0014_mobile_audit_device_id')
  })
})
