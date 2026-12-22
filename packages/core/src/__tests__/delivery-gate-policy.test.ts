import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { DELIVERY_BASE_CHECKS } from '@flowtask/contracts'
import { createCore, DeliveryGateService } from '..'
import { createTestCore, errorCode, fcvm, mcp, ui } from './helpers'
import { createReadyRoot, makeTempDir } from './delivery-gate-helpers'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function tempPrefix(prefix: string): string {
  const dir = makeTempDir(prefix)
  cleanups.push(dir.cleanup)
  return dir.path
}

describe('交付门禁策略与迁移', () => {
  it('development 策略归一化、版本递增、强制启用与人工审核标志', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspaceRoot = tempPrefix('flowtask-gate-policy-')
    const root = test.core.tasks.create({ title: '策略根任务' }, ui())
    expect(test.core.deliveryGate).toBeInstanceOf(DeliveryGateService)

    const first = test.core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'development',
        enforced: true,
        requiredChecks: [...DELIVERY_BASE_CHECKS],
        optionalChecks: [],
        workspaceRoot,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    // 创建根任务时 Core 已自动安装 v1 默认策略；第一次桌面保存升级到 v2。
    expect(first.policy?.version).toBe(2)
    expect(first.policyOrigin).toBe('user')
    expect(first.required).toBe(true)
    expect(first.policy?.requiredChecks).toEqual([...DELIVERY_BASE_CHECKS])
    expect(first.policy?.requireTaskAcceptance).toBe(true)
    expect(first.policy?.requireIssueClosure).toBe(true)
    expect(first.policy?.requireEvidenceCoverage).toBe(true)
    expect(first.policy?.requireCodeReview).toBe(true)
    expect(first.policy?.allowUnverifiedChecks).toBe(false)

    const second = test.core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'development',
        requiredChecks: [...DELIVERY_BASE_CHECKS],
        optionalChecks: [],
        requireManualReview: true,
        workspaceRoot,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    expect(second.policy?.version).toBe(3)
    expect(second.policy?.requiredChecks).toContain('manual_review')
    expect(second.policy?.requireManualReview).toBe(true)
    expect(second.currentRun).toBeNull()
  })

  it('拒绝开发/修复 profile 关闭强制、缺基础项或 bugfix 缺回归检查', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspaceRoot = tempPrefix('flowtask-gate-policy-invalid-')
    const root = test.core.tasks.create({ title: '无策略根任务' }, ui())
    const base = {
      rootTaskId: root.id,
      profile: 'development' as const,
      requiredChecks: [...DELIVERY_BASE_CHECKS],
      optionalChecks: [],
      workspaceRoot,
      snapshotIncludePaths: [],
      snapshotExcludePaths: [],
      commands: []
    }

    expect(errorCode(() => test.core.deliveryGate.savePolicy({ ...base, enforced: false }, ui()))).toBe(
      'VALIDATION_FAILED'
    )
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy({ ...base, requiredChecks: [...DELIVERY_BASE_CHECKS].slice(1) }, ui())
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy(
          {
            ...base,
            profile: 'bugfix',
            requiredChecks: [...DELIVERY_BASE_CHECKS]
          },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy(
          { ...base, requiredChecks: [...DELIVERY_BASE_CHECKS, 'task_tree'] },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy(
          { ...base, optionalChecks: ['unit_test', 'unit_test'] },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy({ ...base, optionalChecks: ['task_tree'] }, ui())
      )
    ).toBe('VALIDATION_FAILED')

    // 非根任务与外部 AI 来源均不能写策略
    const child = test.core.tasks.create({ title: '子任务', parentId: root.id }, ui())
    const childId = child.id
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy(
          { ...base, rootTaskId: childId },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(errorCode(() => test.core.deliveryGate.savePolicy(base, mcp()))).toBe(
      'DELIVERY_GATE_FORBIDDEN'
    )
    expect(errorCode(() => test.core.deliveryGate.removePolicy(root.id, mcp()))).toBe(
      'DELIVERY_GATE_FORBIDDEN'
    )
  })

  it('校验命令可执行文件、cwd 与快照路径，非法配置不入库', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspaceRoot = tempPrefix('flowtask-gate-command-')
    const root = test.core.tasks.create({ title: '命令策略根任务' }, ui())
    const requiredChecks = [...DELIVERY_BASE_CHECKS, 'typecheck' as const]
    const base = {
      rootTaskId: root.id,
      profile: 'development' as const,
      requiredChecks,
      optionalChecks: [],
      workspaceRoot,
      snapshotIncludePaths: [],
      snapshotExcludePaths: [],
      commands: []
    }
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy(
          {
            ...base,
            commands: [
              {
                checkKey: 'typecheck',
                executable: 'node.exe',
                args: ['--version'],
                cwd: '.',
                timeoutMs: 5000,
                maxOutputBytes: 4096
              }
            ]
          },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy(
          {
            ...base,
            snapshotExcludePaths: ['../outside'],
            commands: []
          },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        test.core.deliveryGate.savePolicy(
          {
            ...base,
            commands: [
              {
                checkKey: 'typecheck',
                executable: process.execPath,
                args: ['--version'],
                cwd: '../outside',
                timeoutMs: 5000,
                maxOutputBytes: 4096
              }
            ]
          },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    if (process.platform === 'win32') {
      const cmd = path.join(workspaceRoot, 'evil.cmd')
      fs.writeFileSync(cmd, '@echo off\r\necho should-not-run\r\n', 'utf8')
      expect(
        errorCode(() =>
          test.core.deliveryGate.savePolicy(
            {
              ...base,
              commands: [
                {
                  checkKey: 'typecheck',
                  executable: cmd,
                  args: [],
                  cwd: '.',
                  timeoutMs: 5000,
                  maxOutputBytes: 4096
                }
              ]
            },
            ui()
          )
        )
      ).toBe('VALIDATION_FAILED')
    }
    const automatic = test.core.deliveryGate.getPolicy(root.id)
    expect(automatic?.workspaceRoot).toBeNull()
    expect(automatic?.commands).toEqual([])
  })

  it('必检工程检查缺命令时创建 blocked/configuration_missing，不能跳过放行', async () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const workspaceRoot = tempPrefix('flowtask-gate-missing-command-')
    const { rootId } = createReadyRoot(test.core)
    expect(() =>
      test.core.deliveryGate.savePolicy(
        {
          rootTaskId: rootId,
          profile: 'custom',
          enforced: true,
          requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'typecheck'],
          optionalChecks: ['optional_not_configured' as never],
          workspaceRoot,
          snapshotIncludePaths: [],
          snapshotExcludePaths: [],
          commands: []
        } as never,
        ui()
      )
    ).toThrow()
    // 上面故意用非法选检键确认 schema 拒绝后，重新保存合法策略。
    const automatic = test.core.deliveryGate.getPolicy(rootId)
    expect(automatic?.workspaceRoot).toBeNull()
    expect(automatic?.commands).toEqual([])
    test.core.deliveryGate.savePolicy(
      {
        rootTaskId: rootId,
        profile: 'custom',
        enforced: true,
        requiredChecks: ['task_tree', 'acceptance_coverage', 'issue_closure', 'typecheck'],
        optionalChecks: [],
        workspaceRoot,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      ui()
    )
    const run = test.core.deliveryGate.getOverview(rootId).currentRun!
    expect(run.status).toBe('requested')
    const typecheck = run.checks.find((check) => check.checkKey === 'typecheck')!
    expect(typecheck.required).toBe(true)
    expect(typecheck.status).toBe('blocked')
    expect(typecheck.details?.code).toBe('configuration_missing')
    const active = await test.core.deliveryGate.startValidation(run.id, mcp())
    expect(active.status).toBe('blocked')
    expect(active.outcome).toBe('blocked')
    expect(active.checks.find((check) => check.checkKey === 'typecheck')?.status).toBe('blocked')
  })

  it('0004 迁移自动备份旧库并保留既有数据、索引与防御触发器', () => {
    const dir = tempPrefix('flowtask-gate-migration-')
    const paths = path.join(dir, 'flowtask-v2.db')
    const old = createCore({ dataDir: dir })
    const oldRoot = old.tasks.create(
      { title: '迁移前任务', acceptanceCriteria: [{ content: '迁移前验收标准' }] },
      ui()
    )
    const taskId = oldRoot.id
    const criterionId = old.tasks.detail(taskId).criteria[0]!.id
    old.tasks.update({ taskId, status: 'in_progress' }, ui())
    old.evidence.add(
      { taskId, criterionId, kind: 'note', title: '迁移前证据', content: '旧库证据内容保持不变' },
      ui()
    )
    old.acceptance.submit(
      {
        taskId,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId, result: 'passed', evidence: '旧库验收通过' }]
      },
      ui()
    )
    old.issues.create({ taskId, title: '迁移前问题', severity: 'normal' }, ui())
    const legacySession = old.cognitive.createSession({ rootTaskId: taskId }, fcvm())
    old.cognitive.start(legacySession.session.id, 'migration-baseline', fcvm())
    const legacyTables = [
      'tasks',
      'acceptance_criteria',
      'acceptance_submissions',
      'issues',
      'evidence',
      'cognitive_sessions',
      'cognitive_cycles',
      'cognitive_decisions'
    ]
    const legacyBefore = Object.fromEntries(
      legacyTables.map((table) => [
        table,
        old.sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Array<Record<string, unknown>>
      ])
    )
    expect(legacyBefore.tasks).toHaveLength(1)
    expect(legacyBefore.acceptance_criteria).toHaveLength(1)
    expect(legacyBefore.acceptance_submissions).toHaveLength(1)
    expect(legacyBefore.issues).toHaveLength(1)
    expect(legacyBefore.evidence).toHaveLength(1)
    expect(legacyBefore.cognitive_sessions).toHaveLength(1)
    old.close()

    const raw = new Database(paths)
    raw.pragma('foreign_keys = OFF')
    for (const table of [
      'delivery_gate_repairs',
      'delivery_gate_evidence',
      'delivery_gate_runner_executions',
      'delivery_gate_checks',
      'delivery_gate_configs',
      'delivery_gate_runs'
    ]) {
      raw.exec(`DROP TABLE IF EXISTS ${table}`)
    }
    raw.exec('DROP TRIGGER IF EXISTS cognitive_sessions_delivery_gate_guard')
    raw.prepare(
      "DELETE FROM __flowtask_migrations WHERE id IN ('0004_delivery_gate', '0005_delivery_gate_auto_enforcement')"
    ).run()
    raw.close()

    const upgraded = createCore({ dataDir: dir })
    cleanups.push(() => upgraded.close())
    expect(upgraded.migrationBackupPath).toBeTruthy()
    expect(fs.existsSync(upgraded.migrationBackupPath!)).toBe(true)
    expect(upgraded.tasks.detail(taskId).task.title).toBe('迁移前任务')
    const legacyAfter = Object.fromEntries(
      legacyTables.map((table) => [
        table,
        upgraded.sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Array<Record<string, unknown>>
      ])
    )
    expect(legacyAfter).toEqual(legacyBefore)
    expect(upgraded.tasks.detail(taskId).issues[0]?.title).toBe('迁移前问题')
    expect(upgraded.tasks.detail(taskId).evidence[0]?.content).toBe('旧库证据内容保持不变')
    const tables = upgraded.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'delivery_gate_%' ORDER BY name")
      .all() as Array<{ name: string }>
    expect(tables.map((row) => row.name)).toEqual([
      'delivery_gate_checks',
      'delivery_gate_configs',
      'delivery_gate_evidence',
      'delivery_gate_repairs',
      'delivery_gate_runner_executions',
      'delivery_gate_runs'
    ])
    const trigger = upgraded.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='cognitive_sessions_delivery_gate_guard'")
      .get()
    expect(trigger).toBeTruthy()
    const configColumns = upgraded.sqlite
      .prepare('PRAGMA table_info(delivery_gate_configs)')
      .all() as Array<{ name: string }>
    expect(configColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['policy_origin', 'workspace_source'])
    )
    const integrity = upgraded.sqlite.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
    expect(integrity.integrity_check).toBe('ok')
    const indexes = upgraded.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'delivery_gate_%unique' ORDER BY name")
      .all() as Array<{ name: string }>
    expect(indexes.some((row) => row.name === 'delivery_gate_runs_root_open_unique')).toBe(true)
  })
})
