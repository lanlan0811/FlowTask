// 构建 v2.6.3 的 0012 旧库夹具：只执行历史迁移 0000–0012，再注入旧通过/取消门禁与
// 旧默认/自定义/终态认知会话，供打包后的 v2.6.4 程序做真实备份与迁移演练。
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { MIGRATIONS } from '../../packages/core/src/db/migrations.ts'

const root = process.cwd()
const out = path.join(root, '.dsh', 'evidence', 'v2.6.4', 'migration')
const fixtureDir = path.join(out, 'fixture-v263-data')
const T1 = '2026-01-01T00:00:00.000Z'
const passedRoot = '10000000-0000-4000-8000-000000000301'
const cancelledRoot = '10000000-0000-4000-8000-000000000302'
const passedRun = '30000000-0000-4000-8000-000000000301'
const cancelledRun = '30000000-0000-4000-8000-000000000302'
const cancelledCheck = '40000000-0000-4000-8000-000000000301'

function fail(message) {
  throw new Error(message)
}

fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(fixtureDir, { recursive: true })
const dbPath = path.join(fixtureDir, 'flowtask-v2.db')
const sqlite = new Database(dbPath)
try {
  sqlite.pragma('foreign_keys = ON')
  const historical = MIGRATIONS.filter((migration) => migration.id !== '0013_delivery_gate_terminal_latch')
  if (historical.at(-1)?.id !== '0012_notification_history') {
    fail(`旧库迁移基线不是 0012：${historical.at(-1)?.id}`)
  }
  sqlite.exec('CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)')
  const insertMigration = sqlite.prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
  for (const migration of historical) {
    for (const statement of migration.statements) sqlite.exec(statement)
    insertMigration.run(migration.id, T1)
  }

  const insertTask = sqlite.prepare(
    "INSERT INTO tasks (id, parent_id, title, description, status, priority, block_deep, position, tags, created_at, updated_at) VALUES (?, NULL, ?, '', 'completed', 'medium', 0, 0, '[]', ?, ?)"
  )
  insertTask.run(passedRoot, '旧已通过门禁（v2.6.3 结构升级演练）', T1, T1)
  insertTask.run(cancelledRoot, '旧已取消门禁（v2.6.3 结构升级演练）', T1, T1)
  const insertSubmission = sqlite.prepare(
    "INSERT INTO acceptance_submissions (id, task_id, passed, mode, notes, criteria_results, source, created_at) VALUES (?, ?, 1, 'ai_self', '升级夹具', '[]', 'ui', ?)"
  )
  insertSubmission.run('60000000-0000-4000-8000-000000000301', passedRoot, T1)
  insertSubmission.run('60000000-0000-4000-8000-000000000302', cancelledRoot, T1)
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

  const report = {
    capturedAt: new Date().toISOString(),
    source: 'packages/core/src/db/migrations.ts 的历史 0000–0012 语句与 v2.6.3 结构行夹具',
    fixture: {
      directory: path.relative(root, fixtureDir).replaceAll('\\', '/'),
      migrations: historical.map((migration) => migration.id),
      runCount: sqlite.prepare('SELECT COUNT(*) AS count FROM delivery_gate_runs').get().count,
      sessionCount: sqlite.prepare('SELECT COUNT(*) AS count FROM cognitive_sessions').get().count,
      passedRun,
      cancelledRun,
      roots: [passedRoot, cancelledRoot]
    }
  }
  sqlite.pragma('wal_checkpoint(TRUNCATE)')
  fs.writeFileSync(path.join(out, 'fixture-report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
} finally {
  sqlite.close()
}
