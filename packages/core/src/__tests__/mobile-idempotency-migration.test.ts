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

function oldDatabase(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-idempotency-migration-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(path.join(dir, 'flowtask-v2.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(
    'CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)'
  )
  for (const migration of MIGRATIONS) {
    if (migration.id === '0016_mobile_idempotency') break
    for (const statement of migration.statements) sqlite.exec(statement)
    sqlite
      .prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
      .run(migration.id, '2026-01-01T00:00:00.000Z')
  }
  expect(
    sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mobile_idempotency'")
      .get()
  ).toBeUndefined()
  sqlite.close()
  return dir
}

describe('0016_mobile_idempotency 升级', () => {
  it('旧库自动备份并创建独立幂等结果表与过期索引，重复升级幂等', () => {
    const dir = oldDatabase()
    const core = createCore({ dataDir: dir })
    cleanups.push(() => core.close())
    expect(core.migrationBackupPath).not.toBeNull()
    expect(fs.existsSync(core.migrationBackupPath!)).toBe(true)

    const columns = core.sqlite.prepare('PRAGMA table_info(mobile_idempotency)').all() as Array<{
      name: string
      notnull: number
      pk: number
    }>
    expect(columns.map((column) => column.name)).toEqual([
      'device_id',
      'method',
      'path',
      'idempotency_key',
      'request_hash',
      'status_code',
      'response_json',
      'created_at',
      'expires_at'
    ])
    expect(columns.every((column) => column.notnull === 1)).toBe(true)
    expect(columns.filter((column) => column.pk > 0).map((column) => column.name)).toEqual([
      'device_id',
      'method',
      'path',
      'idempotency_key'
    ])
    expect(
      core.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'mobile_idempotency_expires_idx'"
        )
        .get()
    ).toBeTruthy()

    const migrations = core.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.at(-1)?.id).toBe('0016_mobile_idempotency')
    core.close()

    const reopened = createCore({ dataDir: dir })
    cleanups.push(() => reopened.close())
    expect(reopened.migrationBackupPath).toBeNull()
    expect(
      reopened.sqlite
        .prepare('SELECT COUNT(*) AS count FROM __flowtask_migrations WHERE id = ?')
        .get('0016_mobile_idempotency')
    ).toEqual({ count: 1 })
  })
})
