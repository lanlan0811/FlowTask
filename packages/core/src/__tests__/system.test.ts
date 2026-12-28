import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { CognitiveSessionSchema } from '@flowtask/contracts'
import { createCore, createBackup, listBackups } from '..'
import {
  COGNITIVE_MIGRATION_SQL,
  INITIAL_MIGRATION_SQL,
  TASK_PROGRESS_MIGRATION_SQL
} from '../db/migrations'
import { createTestCore, errorCode, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('任务树移动、依赖与级联删除', () => {
  it('拒绝自依赖、成环与不存在的依赖；删除任务会清理依赖', () => {
    const { core } = setup()
    const a = core.tasks.create({ title: 'A' }, ui())
    const b = core.tasks.create({ title: 'B' }, ui())
    expect(errorCode(() => core.tasks.setDependencies({ taskId: a.id, dependsOnTaskIds: [a.id] }, ui()))).toBe(
      'DEPENDENCY_INVALID'
    )
    expect(
      errorCode(() =>
        core.tasks.setDependencies(
          { taskId: a.id, dependsOnTaskIds: ['00000000-0000-4000-8000-000000000000'] },
          ui()
        )
      )
    ).toBe('DEPENDENCY_INVALID')
    core.tasks.setDependencies({ taskId: a.id, dependsOnTaskIds: [b.id] }, ui())
    expect(errorCode(() => core.tasks.setDependencies({ taskId: b.id, dependsOnTaskIds: [a.id] }, ui()))).toBe(
      'DEPENDENCY_CYCLE'
    )
    core.tasks.deleteTask({ taskId: b.id }, ui())
    expect(core.tasks.detail(a.id).dependsOn).toHaveLength(0)
  })

  it('不能移动到自身子树；移动和删除后同级 position 保持稠密', () => {
    const { core } = setup()
    const root = core.tasks.create({ title: 'root' }, ui())
    const a = core.tasks.create({ title: 'a', parentId: root.id }, ui())
    const b = core.tasks.create({ title: 'b', parentId: root.id }, ui())
    const a1 = core.tasks.create({ title: 'a1', parentId: a.id }, ui())
    expect(errorCode(() => core.tasks.move({ taskId: a.id, parentId: a1.id }, ui()))).toBe('STATE_CONFLICT')
    expect(errorCode(() => core.tasks.move({ taskId: a.id, parentId: a.id }, ui()))).toBe('STATE_CONFLICT')

    core.tasks.move({ taskId: b.id, parentId: root.id, position: 0 }, ui())
    const children = core.tasks.tree({ rootTaskId: root.id })[0]!.children
    expect(children.map((task) => task.title)).toEqual(['b', 'a'])
    expect(children.map((task) => task.position)).toEqual([0, 1])
    core.tasks.deleteTask({ taskId: b.id }, ui())
    expect(core.tasks.tree({ rootTaskId: root.id })[0]!.children.map((task) => task.position)).toEqual([0])
  })

  it('存在子任务时默认拒绝删除，级联删除时才移除整棵子树', () => {
    const { core } = setup()
    const root = core.tasks.create({ title: 'root' }, ui())
    core.tasks.create({ title: 'child', parentId: root.id }, ui())
    expect(errorCode(() => core.tasks.deleteTask({ taskId: root.id }, ui()))).toBe('STATE_CONFLICT')
    const result = core.tasks.deleteTask({ taskId: root.id, cascade: true }, ui())
    expect(result.deletedTaskIds).toHaveLength(2)
    expect(core.tasks.list().items).toHaveLength(0)
  })
})

describe('到期提醒与通知去重', () => {
  it('每个 (task_id, due_at) 只通知一次，完成/取消/未来任务不通知', () => {
    const { core } = setup()
    const now = new Date('2026-01-01T12:00:00.000Z')
    const dueAt = '2026-01-01T11:00:00.000Z'
    const task = core.tasks.create({ title: '到期任务', dueAt }, ui())
    core.tasks.create({ title: '未来任务', dueAt: '2026-01-02T11:00:00.000Z' }, ui())
    const completed = core.tasks.create({ title: '已完成', dueAt }, ui())
    core.tasks.update({ taskId: completed.id, status: 'completed' }, ui())
    const cancelled = core.tasks.create({ title: '已取消', dueAt }, ui())
    core.tasks.update({ taskId: cancelled.id, status: 'cancelled' }, ui())

    expect(core.notifications.fireDueNotifications(now)).toHaveLength(1)
    expect(core.notifications.fireDueNotifications(now)).toHaveLength(0)
    expect(core.logs.notifications({ limit: 10 }).items).toHaveLength(1)
    expect(core.logs.notifications({ taskId: task.id }).items[0]!.dueAt).toBe(dueAt)

    const earlier = '2026-01-01T10:00:00.000Z'
    core.tasks.update({ taskId: task.id, dueAt: earlier }, ui())
    expect(core.notifications.fireDueNotifications(now)).toHaveLength(1)
    expect(core.tasks.dueCount(now.toISOString())).toBe(1)
    core.tasks.update({ taskId: task.id, status: 'completed' }, ui())
    expect(core.tasks.dueCount(now.toISOString())).toBe(0)
  })
})

describe('迁移、备份与配置', () => {
  it('新库迁移幂等、数据与令牌跨重启保留、数据文件独立命名', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'flowtask-migration-'))
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const first = createCore({ dataDir: dir })
    const token = first.configStore.get().apiToken
    expect(token.length).toBeGreaterThanOrEqual(32)
    first.tasks.create({ title: '持久化任务' }, ui())
    first.close()
    expect(fs.existsSync(path.join(dir, 'flowtask-v2.db'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'config.json'))).toBe(true)

    const second = createCore({ dataDir: dir })
    cleanups.push(() => second.close())
    expect(second.configStore.get().apiToken).toBe(token)
    expect(second.tasks.list().items.map((task) => task.title)).toContain('持久化任务')
    const migrations = second.sqlite
      .prepare('SELECT id FROM __flowtask_migrations')
      .all() as Array<{ id: string }>
    expect(migrations.map((migration) => migration.id).sort()).toEqual([
      '0000_init',
      '0001_cognitive',
      '0002_task_progress',
      '0003_cognitive_auto_trigger',
      '0004_delivery_gate',
      '0005_delivery_gate_auto_enforcement',
      '0006_cognitive_automation_v2',
      '0007_brainstorm_foundations',
      '0008_brainstorm_collaboration',
      '0009_brainstorm_traceability',
      '0010_dsh_brainstorm_bridge',
      '0011_brainstorm_soft_delete',
      '0012_notification_history',
      '0013_delivery_gate_terminal_latch',
      '0014_mobile_audit_device_id',
      '0015_task_issue_revisions',
      '0016_mobile_idempotency'
    ])
    expect(second.migrationBackupPath).toBeNull()
  })

  it('从 0000_init 旧库升级：自动备份、应用后续迁移且保留旧数据', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'flowtask-upgrade-'))
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const legacy = new Database(path.join(dir, 'flowtask-v2.db'))
    legacy.pragma('journal_mode = WAL')
    legacy.pragma('foreign_keys = ON')
    legacy.exec(
      'CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)'
    )
    for (const statement of INITIAL_MIGRATION_SQL) legacy.exec(statement)
    legacy
      .prepare('INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)')
      .run('0000_init', '2026-01-01T00:00:00.000Z')
    legacy
      .prepare(
        `INSERT INTO tasks (id, parent_id, title, description, status, priority, block_deep, position, tags, created_at, updated_at)
         VALUES (?, NULL, ?, ?, 'pending', 'medium', 0, 0, '[]', ?, ?)`
      )
      .run('legacy-task', '旧任务', '升级前数据', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    legacy.close()

    const migrated = createCore({
      dataDir: dir,
      now: () => new Date('2026-01-02T00:00:00.000Z')
    })
    cleanups.push(() => migrated.close())
    expect(migrated.migrationBackupPath).not.toBeNull()
    expect(migrated.migrationBackupPath).toContain('backups')
    expect(fs.existsSync(migrated.migrationBackupPath!)).toBe(true)
    expect(migrated.tasks.list().items.map((task) => task.title)).toContain('旧任务')
    const tables = migrated.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'cognitive_%'")
      .all() as Array<{ name: string }>
    expect(tables).toHaveLength(9)
    const migrations = migrated.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.map((migration) => migration.id)).toEqual([
      '0000_init',
      '0001_cognitive',
      '0002_task_progress',
      '0003_cognitive_auto_trigger',
      '0004_delivery_gate',
      '0005_delivery_gate_auto_enforcement',
      '0006_cognitive_automation_v2',
      '0007_brainstorm_foundations',
      '0008_brainstorm_collaboration',
      '0009_brainstorm_traceability',
      '0010_dsh_brainstorm_bridge',
      '0011_brainstorm_soft_delete',
      '0012_notification_history',
      '0013_delivery_gate_terminal_latch',
      '0014_mobile_audit_device_id',
      '0015_task_issue_revisions',
      '0016_mobile_idempotency'
    ])
    expect(migrated.tasks.list().items.find((task) => task.title === '旧任务')).toMatchObject({
      progressPercent: null,
      progressNote: null,
      progressUpdatedAt: null
    })
    migrated.close()

    const reopened = createCore({
      dataDir: dir,
      now: () => new Date('2026-01-03T00:00:00.000Z')
    })
    cleanups.push(() => reopened.close())
    expect(reopened.migrationBackupPath).toBeNull()
  })

  it('旧版 config.json 缺少更新偏好时补齐默认值，并可更新持久化', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'flowtask-config-upgrade-'))
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    fs.writeFileSync(
      path.join(dir, 'config.json'),
      JSON.stringify({
        apiToken: 'legacy-token-legacy-token-legacy-01',
        port: 3456,
        preferences: {
          theme: 'dark',
          notificationsEnabled: false,
          closeToTray: true
        }
      })
    )
    const core = createCore({ dataDir: dir })
    cleanups.push(() => core.close())
    expect(core.configStore.get().preferences).toEqual({
      theme: 'dark',
      notificationsEnabled: false,
      closeToTray: true,
      autoCheckUpdates: true,
      updateSource: 'auto',
      fcvmAutoTriggerOnMcp: true,
      colorPalette: 'ocean',
      glassEnabled: true,
      glassBlurPx: 16,
      wallpaper: { source: 'bundled', id: null },
      wallpaperFit: 'contain',
      wallpaperRotation: {
        mode: 'off',
        order: 'sequential',
        intervalMinutes: 60,
        dailyTimes: ['09:00']
      },
      memoryAutoOptimize: true
    })
    const view = core.settings.updatePreferences(
      { updateSource: 'gitcode', autoCheckUpdates: false, fcvmAutoTriggerOnMcp: false },
      ui()
    )
    expect(view.preferences.updateSource).toBe('gitcode')
    expect(view.preferences.autoCheckUpdates).toBe(false)
    expect(view.preferences.fcvmAutoTriggerOnMcp).toBe(false)
    expect(view.preferences.glassEnabled).toBe(true)
    expect(view.preferences.glassBlurPx).toBe(16)
    expect(view.preferences.colorPalette).toBe('ocean')
    expect(view.preferences.wallpaper).toEqual({ source: 'bundled', id: null })
    const appearanceView = core.settings.updatePreferences(
      {
        colorPalette: 'jade',
        glassEnabled: false,
        glassBlurPx: 24,
        wallpaper: { source: 'imported', id: 'i_1234567890' }
      },
      ui()
    )
    expect(appearanceView.preferences).toMatchObject({
      colorPalette: 'jade',
      glassEnabled: false,
      glassBlurPx: 24,
      wallpaper: { source: 'imported', id: 'i_1234567890' }
    })
    const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) as {
      preferences: Record<string, unknown>
    }
    expect(persisted.preferences).toMatchObject({
      theme: 'dark',
      updateSource: 'gitcode',
      autoCheckUpdates: false,
      fcvmAutoTriggerOnMcp: false,
      colorPalette: 'jade',
      glassEnabled: false,
      glassBlurPx: 24,
      wallpaper: { source: 'imported', id: 'i_1234567890' }
    })
    core.close()
    const restarted = createCore({ dataDir: dir })
    cleanups.push(() => restarted.close())
    expect(restarted.configStore.get().preferences.fcvmAutoTriggerOnMcp).toBe(false)
    expect(restarted.configStore.get().preferences.colorPalette).toBe('jade')
    expect(restarted.configStore.get().preferences.glassBlurPx).toBe(24)
    expect(restarted.configStore.get().preferences.wallpaper).toEqual({
      source: 'imported',
      id: 'i_1234567890'
    })
  })

  it('从 0001_cognitive 旧库升级：备份并应用 0002_task_progress，旧任务进度为空', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'flowtask-progress-upgrade-'))
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const legacy = new Database(path.join(dir, 'flowtask-v2.db'))
    legacy.pragma('journal_mode = WAL')
    legacy.pragma('foreign_keys = ON')
    legacy.exec(
      'CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)'
    )
    for (const statement of INITIAL_MIGRATION_SQL) legacy.exec(statement)
    for (const statement of COGNITIVE_MIGRATION_SQL) legacy.exec(statement)
    const insertMigration = legacy.prepare(
      'INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)'
    )
    insertMigration.run('0000_init', '2026-01-01T00:00:00.000Z')
    insertMigration.run('0001_cognitive', '2026-01-01T00:00:00.000Z')
    legacy
      .prepare(
        `INSERT INTO tasks (id, parent_id, title, description, status, priority, block_deep, position, tags, created_at, updated_at)
         VALUES (?, NULL, ?, ?, 'in_progress', 'medium', 0, 0, '[]', ?, ?)`
      )
      .run(
        'legacy-progress-task',
        '旧进度任务',
        '升级前正在执行',
        '2026-01-01T00:00:00.000Z',
        '2026-01-01T00:00:00.000Z'
      )
    legacy.close()

    const migrated = createCore({
      dataDir: dir,
      now: () => new Date('2026-01-02T00:00:00.000Z')
    })
    cleanups.push(() => migrated.close())
    expect(migrated.migrationBackupPath).not.toBeNull()
    expect(fs.existsSync(migrated.migrationBackupPath!)).toBe(true)
    const columns = migrated.sqlite
      .prepare('PRAGMA table_info(tasks)')
      .all() as Array<{ name: string }>
    expect(columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['progress_percent', 'progress_note', 'progress_updated_at'])
    )
    expect(migrated.tasks.detail('legacy-progress-task').task).toMatchObject({
      status: 'in_progress',
      progressPercent: null,
      progressNote: null,
      progressUpdatedAt: null
    })
    const migrations = migrated.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.map((migration) => migration.id)).toEqual([
      '0000_init',
      '0001_cognitive',
      '0002_task_progress',
      '0003_cognitive_auto_trigger',
      '0004_delivery_gate',
      '0005_delivery_gate_auto_enforcement',
      '0006_cognitive_automation_v2',
      '0007_brainstorm_foundations',
      '0008_brainstorm_collaboration',
      '0009_brainstorm_traceability',
      '0010_dsh_brainstorm_bridge',
      '0011_brainstorm_soft_delete',
      '0012_notification_history',
      '0013_delivery_gate_terminal_latch',
      '0014_mobile_audit_device_id',
      '0015_task_issue_revisions',
      '0016_mobile_idempotency'
    ])
    migrated.close()

    const reopened = createCore({
      dataDir: dir,
      now: () => new Date('2026-01-03T00:00:00.000Z')
    })
    cleanups.push(() => reopened.close())
    expect(reopened.migrationBackupPath).toBeNull()
  })

  it('从 0002_task_progress 旧库升级：回填认知会话来源 manual、保留历史数据并启用活跃自动会话唯一约束', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'flowtask-cognitive-source-upgrade-'))
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const legacy = new Database(path.join(dir, 'flowtask-v2.db'))
    legacy.pragma('journal_mode = WAL')
    legacy.pragma('foreign_keys = ON')
    legacy.exec(
      'CREATE TABLE __flowtask_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)'
    )
    for (const statement of INITIAL_MIGRATION_SQL) legacy.exec(statement)
    for (const statement of COGNITIVE_MIGRATION_SQL) legacy.exec(statement)
    for (const statement of TASK_PROGRESS_MIGRATION_SQL) legacy.exec(statement)
    const insertMigration = legacy.prepare(
      'INSERT INTO __flowtask_migrations (id, applied_at) VALUES (?, ?)'
    )
    insertMigration.run('0000_init', '2026-01-01T00:00:00.000Z')
    insertMigration.run('0001_cognitive', '2026-01-01T00:00:00.000Z')
    insertMigration.run('0002_task_progress', '2026-01-01T00:00:00.000Z')
    const createdAt = '2026-01-01T00:00:00.000Z'
    const legacyRootId = '00000000-0000-4000-8000-000000000001'
    const legacySessionId = '00000000-0000-4000-8000-000000000002'
    const policy = JSON.stringify({
      schemaVersion: 1,
      maxRetriesPerTask: 2,
      retryBaseDelayMs: 1000,
      stallThresholdMs: 60000,
      maxCyclesPerSession: 100
    })
    const objective = JSON.stringify({
      schemaVersion: 1,
      rootTaskId: legacyRootId,
      title: '旧根目标',
      description: '',
      capturedAt: createdAt,
      successCondition: { allTasksCompleted: true, noUnresolvedIssues: true }
    })
    legacy
      .prepare(
        `INSERT INTO cognitive_sessions
           (id, root_task_id, status, policy, objective, revision, created_at, updated_at, started_at, ended_at, last_cycle_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
      )
      .run(
        legacySessionId,
        legacyRootId,
        'completed',
        policy,
        objective,
        createdAt,
        createdAt,
        createdAt,
        createdAt,
        createdAt
      )
    legacy.close()

    const migrated = createCore({
      dataDir: dir,
      now: () => new Date('2026-01-02T00:00:00.000Z')
    })
    cleanups.push(() => migrated.close())
    expect(migrated.migrationBackupPath).not.toBeNull()
    expect(fs.existsSync(migrated.migrationBackupPath!)).toBe(true)
    const columns = migrated.sqlite
      .prepare('PRAGMA table_info(cognitive_sessions)')
      .all() as Array<{ name: string }>
    expect(columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['origin', 'trigger_tool', 'trigger_client', 'triggered_at'])
    )
    const session = migrated.cognitive.listSessions().items[0]!
    expect(CognitiveSessionSchema.parse(session)).toMatchObject({
      id: legacySessionId,
      rootTaskId: legacyRootId,
      status: 'completed',
      origin: 'manual',
      triggerTool: null,
      triggerClient: null,
      triggeredAt: null
    })
    expect(migrated.cognitive.listSessions({ origin: 'manual' }).items).toHaveLength(1)
    expect(migrated.cognitive.listSessions({ origin: 'mcp-auto' }).items).toHaveLength(0)

    const insertSession = migrated.sqlite.prepare(
      `INSERT INTO cognitive_sessions
         (id, root_task_id, status, origin, policy, objective, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    const insertAuto = (id: string, status: string) =>
      insertSession.run(id, legacyRootId, status, 'mcp-auto', policy, objective, createdAt, createdAt)
    insertAuto('00000000-0000-4000-8000-000000000003', 'running')
    expect(() => insertAuto('00000000-0000-4000-8000-000000000004', 'created')).toThrow()
    insertAuto('00000000-0000-4000-8000-000000000005', 'paused')
    expect(() => insertAuto('00000000-0000-4000-8000-000000000006', 'waiting')).toThrow()
    insertSession.run(
      '00000000-0000-4000-8000-000000000007',
      legacyRootId,
      'running',
      'manual',
      policy,
      objective,
      createdAt,
      createdAt
    )
    expect(migrated.cognitive.listSessions().items).toHaveLength(4)
    const migrations = migrated.sqlite
      .prepare('SELECT id FROM __flowtask_migrations ORDER BY id')
      .all() as Array<{ id: string }>
    expect(migrations.map((migration) => migration.id)).toEqual([
      '0000_init',
      '0001_cognitive',
      '0002_task_progress',
      '0003_cognitive_auto_trigger',
      '0004_delivery_gate',
      '0005_delivery_gate_auto_enforcement',
      '0006_cognitive_automation_v2',
      '0007_brainstorm_foundations',
      '0008_brainstorm_collaboration',
      '0009_brainstorm_traceability',
      '0010_dsh_brainstorm_bridge',
      '0011_brainstorm_soft_delete',
      '0012_notification_history',
      '0013_delivery_gate_terminal_latch',
      '0014_mobile_audit_device_id',
      '0015_task_issue_revisions',
      '0016_mobile_idempotency'
    ])
    migrated.close()

    const reopened = createCore({
      dataDir: dir,
      now: () => new Date('2026-01-03T00:00:00.000Z')
    })
    cleanups.push(() => reopened.close())
    expect(reopened.migrationBackupPath).toBeNull()
    expect(reopened.cognitive.getSession(legacySessionId).session).toMatchObject({
      origin: 'manual',
      triggerTool: null,
      triggerClient: null,
      triggeredAt: null
    })
  })

  it('VACUUM INTO 备份保留最近 10 份', () => {
    const { core, dir } = setup()
    const backupsDir = path.join(dir, 'backups')
    const start = Date.parse('2026-01-01T00:00:00.000Z')
    const paths: string[] = []
    for (let index = 0; index < 12; index += 1) {
      const result = createBackup(core.sqlite, backupsDir, {
        now: new Date(start + index * 1000)
      })
      paths.push(result.path)
      expect(fs.existsSync(result.path)).toBe(true)
    }
    const backups = listBackups(backupsDir)
    expect(backups).toHaveLength(10)
    expect(backups[0]!.name).toBe(path.basename(paths[11]!))
    expect(fs.existsSync(paths[0]!)).toBe(false)
    expect(fs.existsSync(paths[1]!)).toBe(false)
    expect(fs.existsSync(paths[2]!)).toBe(true)
  })
})
