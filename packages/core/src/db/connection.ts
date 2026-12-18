import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'
import type { CoreDb } from '../context'
import { MIGRATIONS } from './migrations'

export interface OpenedDatabase {
  sqlite: Database.Database
  db: CoreDb
  dbPath: string
  migrated: boolean
  backupPath: string | null
}

const MAX_BACKUPS = 10
const MIGRATIONS_TABLE = '__flowtask_migrations'

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
}

function safeTimestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

export function createBackup(
  sqlite: Database.Database,
  backupsDir: string,
  options: { now?: Date; prefix?: string } = {}
): { path: string; size: number } {
  ensureDir(backupsDir)
  const now = options.now ?? new Date()
  const prefix = options.prefix ?? 'flowtask-v2'
  let target = path.join(backupsDir, `${prefix}-${safeTimestamp(now)}.db`)
  let counter = 1
  while (fs.existsSync(target)) {
    target = path.join(backupsDir, `${prefix}-${safeTimestamp(now)}-${counter}.db`)
    counter += 1
  }
  sqlite.prepare('VACUUM INTO ?').run(target)
  pruneBackups(backupsDir)
  return { path: target, size: fs.statSync(target).size }
}

export function pruneBackups(backupsDir: string, keep = MAX_BACKUPS): void {
  if (!fs.existsSync(backupsDir)) return
  const files = fs
    .readdirSync(backupsDir)
    .filter((name) => name.startsWith('flowtask-v2-') && name.endsWith('.db'))
    .map((name) => ({ name, fullPath: path.join(backupsDir, name), mtime: fs.statSync(path.join(backupsDir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name))
  for (const file of files.slice(keep)) {
    fs.rmSync(file.fullPath, { force: true })
  }
}

export function listBackups(backupsDir: string): Array<{ name: string; size: number; createdAt: string }> {
  if (!fs.existsSync(backupsDir)) return []
  return fs
    .readdirSync(backupsDir)
    .filter((name) => name.startsWith('flowtask-v2-') && name.endsWith('.db'))
    .map((name) => {
      const stat = fs.statSync(path.join(backupsDir, name))
      return { name, size: stat.size, createdAt: stat.mtime.toISOString() }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name))
}

function appliedMigrations(sqlite: Database.Database): Set<string> {
  const exists = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(MIGRATIONS_TABLE)
  if (!exists) return new Set()
  const rows = sqlite.prepare(`SELECT id FROM ${MIGRATIONS_TABLE}`).all() as Array<{ id: string }>
  return new Set(rows.map((row) => row.id))
}

export function openDatabase(
  dataDir: string,
  options: { filename?: string; now?: Date } = {}
): OpenedDatabase {
  ensureDir(dataDir)
  const dbPath = path.join(dataDir, options.filename ?? 'flowtask-v2.db')
  const existedWithData = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0
  const sqlite = new Database(dbPath)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  sqlite.pragma('synchronous = NORMAL')

  const applied = appliedMigrations(sqlite)
  const pending = MIGRATIONS.filter((migration) => !applied.has(migration.id))
  let backupPath: string | null = null
  let migrated = false
  if (pending.length > 0) {
    if (existedWithData) {
      backupPath = createBackup(sqlite, path.join(dataDir, 'backups'), { now: options.now }).path
    }
    const migrate = sqlite.transaction(() => {
      sqlite
        .prepare(
          `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)`
        )
        .run()
      const insert = sqlite.prepare(`INSERT INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, ?)`)
      for (const migration of pending) {
        for (const statement of migration.statements) sqlite.exec(statement)
        insert.run(migration.id, (options.now ?? new Date()).toISOString())
      }
    })
    migrate()
    migrated = true
  }
  const db = drizzle(sqlite, { schema })
  return { sqlite, db, dbPath, migrated, backupPath }
}

export function closeDatabase(sqlite: Database.Database): void {
  try {
    sqlite.pragma('wal_checkpoint(TRUNCATE)')
  } catch {
    // 忽略检查点失败，继续关闭连接
  }
  if (sqlite.open) sqlite.close()
}
