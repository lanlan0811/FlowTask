import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { openDatabase } from '../db/connection'
import { MIGRATIONS } from '../db/migrations'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

const T1 = '2026-01-01T00:00:00.000Z'
const passedRoot = '10000000-0000-4000-8000-000000000301'
const cancelledRoot = '10000000-0000-4000-8000-000000000302'
const passedRun = '30000000-0000-4000-8000-000000000301'
const cancelledRun = '30000000-0000-4000-8000-000000000302'
const cancelledCheck = '40000000-0000-4000-8000-000000000301'

function oldDatabase(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-gate-latch-migration-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sqlite = new Database(path.join(dir, 'flowtask-v2.db'))
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec('CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)')
  for (const migration of MIGRATIONS) {
    if (migration.id === '0013_delivery_gate_terminal_latch') break
    for (const statement of migration.statements) sqlite.exec(statement)
    sqlite
      .prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
      .run(migration.id, T1)
  }
  const insertTask = sqlite.prepare(
    "INSERT INTO tasks (id, parent_id, title, description, status, priority, block_deep, position, tags, created_at, updated_at) VALUES (?, NULL, ?, '', 'paused', 'medium', 0, 0, '[]', ?, ?)"
  )
  insertTask.run(passedRoot, '旧已通过门禁', T1, T1)
  insertTask.run(cancelledRoot, '旧已取消门禁', T1, T1)
  const insertConfig = sqlite.prepare(
    "INSERT INTO delivery_gate_configs (root_task_id, profile, enforced, policy_origin, workspace_source, policy_version, policy_json, created_at, updated_at) VALUES (?, 'development', 1, 'automatic', 'user', 1, '{}', ?, ?)"
  )
  insertConfig.run(passedRoot, T1, T1)
  insertConfig.run(cancelledRoot, T1, T1)
  const insertRun = sqlite.prepare(
    "INSERT INTO delivery_gate_runs (id, root_task_id, profile, snapshot_hash, snapshot_json, policy_version, policy_json, policy_hash, attempt, revision, created_at, started_at, completed_at, status, outcome) VALUES (?, ?, 'development', ?, '{}', 1, '{}', ?, 1, 0, ?, ?, ?, ?, ?)"
  )
  insertRun.run(passedRun, passedRoot, 'a'.repeat(64), 'b'.repeat(64), T1, T1, T1, 'passed', 'passed')
  insertRun.run(
    cancelledRun,
    cancelledRoot,
    'c'.repeat(64),
    'd'.repeat(64),
    T1,
    T1,
    T1,
    'blocked',
    'blocked'
  )
  sqlite
    .prepare(
      "INSERT INTO delivery_gate_checks (id, run_id, check_key, title, required, kind, status, summary, details, position, revision) VALUES (?, ?, 'code_review', 'AI 交付审查', 1, 'ai_review', 'blocked', '验证被用户取消', '{\"code\":\"cancelled\"}', 0, 1)"
    )
    .run(cancelledCheck, cancelledRun)

  const insertSession = sqlite.prepare(
    "INSERT INTO cognitive_sessions (id, root_task_id, status, policy, objective, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', ?, ?)"
  )
  const legacy = JSON.stringify({
    schemaVersion: 1,
    maxRetriesPerTask: 3,
    retryBaseDelayMs: 60000,
    stallThresholdMs: 900000,
    maxCyclesPerSession: 1000
  })
  const custom = JSON.stringify({
    schemaVersion: 1,
    maxRetriesPerTask: 3,
    retryBaseDelayMs: 30000,
    stallThresholdMs: 900000,
    maxCyclesPerSession: 1000
  })
  insertSession.run('50000000-0000-4000-8000-000000000301', passedRoot, 'paused', legacy, T1, T1)
  insertSession.run('50000000-0000-4000-8000-000000000302', passedRoot, 'escalated', legacy, T1, T1)
  insertSession.run('50000000-0000-4000-8000-000000000303', passedRoot, 'completed', legacy, T1, T1)
  insertSession.run('50000000-0000-4000-8000-000000000304', passedRoot, 'paused', custom, T1, T1)
  sqlite.close()
  return dir
}

describe('0013_delivery_gate_terminal_latch 升级', () => {
  it('只回填旧终态锁、保留取消证据，并一次性把非终态旧默认重试预算升至 5', () => {
    const dir = oldDatabase()
    const opened = openDatabase(dir, { now: new Date('2026-12-27T00:00:00.000Z') })
    cleanups.push(() => opened.sqlite.close())
    expect(opened.backupPath).toBeTruthy()
    expect(opened.migrated).toBe(true)

    const configs = opened.sqlite
      .prepare(
        'SELECT root_task_id, terminal_latch_epoch, terminal_latch_run_id, terminal_latch_reason FROM delivery_gate_configs ORDER BY root_task_id'
      )
      .all() as Array<{
      root_task_id: string
      terminal_latch_epoch: number
      terminal_latch_run_id: string
      terminal_latch_reason: string
    }>
    expect(configs).toEqual([
      {
        root_task_id: passedRoot,
        terminal_latch_epoch: 0,
        terminal_latch_run_id: passedRun,
        terminal_latch_reason: 'passed'
      },
      {
        root_task_id: cancelledRoot,
        terminal_latch_epoch: 0,
        terminal_latch_run_id: cancelledRun,
        terminal_latch_reason: 'cancelled'
      }
    ])
    expect(
      opened.sqlite
        .prepare('SELECT cancelled_at FROM delivery_gate_runs WHERE id = ?')
        .get(cancelledRun)
    ).toMatchObject({ cancelled_at: T1 })
    expect(
      opened.sqlite.prepare('SELECT cancelled_at FROM delivery_gate_runs WHERE id = ?').get(passedRun)
    ).toEqual({ cancelled_at: null })

    const sessions = opened.sqlite
      .prepare('SELECT id, status, policy FROM cognitive_sessions ORDER BY id')
      .all() as Array<{ id: string; status: string; policy: string }>
    const byId = new Map(sessions.map((row) => [row.id, { status: row.status, policy: JSON.parse(row.policy) }]))
    expect(byId.get('50000000-0000-4000-8000-000000000301')).toMatchObject({
      status: 'paused',
      policy: { maxRetriesPerTask: 5, retryBaseDelayMs: 60000 }
    })
    expect(byId.get('50000000-0000-4000-8000-000000000302')).toMatchObject({
      status: 'escalated',
      policy: { maxRetriesPerTask: 5 }
    })
    expect(byId.get('50000000-0000-4000-8000-000000000303')).toMatchObject({
      status: 'completed',
      policy: { maxRetriesPerTask: 3 }
    })
    expect(byId.get('50000000-0000-4000-8000-000000000304')).toMatchObject({
      status: 'paused',
      policy: { maxRetriesPerTask: 3, retryBaseDelayMs: 30000 }
    })
  }, 60_000)
})
