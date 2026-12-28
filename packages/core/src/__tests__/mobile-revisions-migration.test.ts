import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { createCore } from '..'
import { MIGRATIONS } from '../db/migrations'
import { ui } from './helpers'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

const TASK_ID = '10000000-0000-4000-8000-000000000701'
const ISSUE_ID = '20000000-0000-4000-8000-000000000701'
const AT = '2026-01-01T00:00:00.000Z'

function oldDatabase(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-revisions-migration-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(path.join(dir, 'flowtask-v2.db'))
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(
    'CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)'
  )
  for (const migration of MIGRATIONS) {
    if (migration.id === '0015_task_issue_revisions') break
    for (const statement of migration.statements) sqlite.exec(statement)
    sqlite
      .prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
      .run(migration.id, AT)
  }
  sqlite
    .prepare(
      'INSERT INTO tasks (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(TASK_ID, '升级前的任务', AT, AT)
  sqlite
    .prepare(
      'INSERT INTO issues (id, task_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(ISSUE_ID, TASK_ID, '升级前的问题', AT, AT)
  const taskColumns = sqlite.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>
  const issueColumns = sqlite.prepare('PRAGMA table_info(issues)').all() as Array<{ name: string }>
  expect(taskColumns.some((column) => column.name === 'revision')).toBe(false)
  expect(issueColumns.some((column) => column.name === 'revision')).toBe(false)
  sqlite.close()
  return dir
}

describe('0015_task_issue_revisions 升级', () => {
  it('旧库自动备份并回填任务/问题修订号 1，数据库约束拒绝非法修订号，重复升级幂等', () => {
    const dir = oldDatabase()
    const core = createCore({ dataDir: dir })
    cleanups.push(() => core.close())
    expect(core.migrationBackupPath).not.toBeNull()
    expect(fs.existsSync(core.migrationBackupPath!)).toBe(true)

    for (const table of ['tasks', 'issues']) {
      const columns = core.sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
        name: string
        notnull: number
        dflt_value: string | null
      }>
      const revision = columns.find((column) => column.name === 'revision')
      expect(revision, table).toMatchObject({ notnull: 1, dflt_value: '1' })
    }
    expect(core.sqlite.prepare('SELECT revision FROM tasks WHERE id = ?').get(TASK_ID)).toEqual({
      revision: 1
    })
    expect(core.sqlite.prepare('SELECT revision FROM issues WHERE id = ?').get(ISSUE_ID)).toEqual({
      revision: 1
    })
    expect(core.tasks.detail(TASK_ID).task.revision).toBe(1)
    expect(core.issues.get(ISSUE_ID).revision).toBe(1)

    expect(() =>
      core.sqlite.prepare('UPDATE tasks SET revision = 0 WHERE id = ?').run(TASK_ID)
    ).toThrow(/CHECK constraint failed/i)
    expect(() =>
      core.sqlite.prepare('UPDATE issues SET revision = 0 WHERE id = ?').run(ISSUE_ID)
    ).toThrow(/CHECK constraint failed/i)

    const migrations = core.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.at(-1)?.id).toBe('0015_task_issue_revisions')

    const updated = core.tasks.update({ taskId: TASK_ID, title: '迁移后的任务' }, ui())
    expect(updated.revision).toBe(2)
    const issue = core.issues.update({ issueId: ISSUE_ID, title: '迁移后的问题' }, ui())
    expect(issue.revision).toBe(2)
    core.close()

    const reopened = createCore({ dataDir: dir })
    cleanups.push(() => reopened.close())
    expect(reopened.migrationBackupPath).toBeNull()
    expect(reopened.tasks.detail(TASK_ID).task.revision).toBe(2)
    expect(reopened.issues.get(ISSUE_ID).revision).toBe(2)
    expect(
      reopened.sqlite
        .prepare('SELECT COUNT(*) AS count FROM __flowtask_migrations WHERE id = ?')
        .get('0015_task_issue_revisions')
    ).toEqual({ count: 1 })
  })
})
