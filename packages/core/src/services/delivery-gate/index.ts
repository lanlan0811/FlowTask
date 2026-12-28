import fs from 'node:fs'
import path from 'node:path'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import {
  BindDeliveryWorkspaceInputSchema,
  DeliveryGateBugfixReportSchema,
  DeliveryGateReviewReportSchema,
  SaveDeliveryPolicyInputSchema,
  SubmitDeliveryCheckResultInputSchema,
  SubmitDeliveryManualReviewInputSchema,
  SubmitDeliveryReviewInputSchema,
  getDeliveryCheckDefinition,
  type CognitiveDeliveryGateSummary,
  type BindDeliveryWorkspaceInput,
  type DeliveryCheckStatus,
  type DeliveryGateCheck,
  type DeliveryGateEvaluation,
  type DeliveryGateEvidence,
  type DeliveryGateExecutionLog,
  type DeliveryGateHistory,
  type DeliveryGateOverview,
  type DeliveryGateRepair,
  type DeliveryGateRequest,
  type DeliveryGateRun,
  type DeliveryGateRunDetail,
  type DeliveryGateRunnerExecution,
  type DeliveryEvidenceType,
  type DeliveryPolicy,
  type DeliveryRunnerCommand,
  type DeliverySnapshot,
  type DomainEvent,
  type SaveDeliveryPolicyInput,
  type SubmitDeliveryCheckResultInput,
  type SubmitDeliveryManualReviewInput,
  type SubmitDeliveryReviewInput,
  type WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../../context'
import { FlowTaskError } from '../../errors'
import {
  acceptanceCriteria,
  cognitiveSessions,
  deliveryGateChecks,
  deliveryGateConfigs,
  deliveryGateEvidence,
  deliveryGateRepairs,
  deliveryGateRunnerExecutions,
  deliveryGateRuns,
  gitRepos,
  tasks
} from '../../db/schema'
import { newId } from '../../util'
import { IssuesService } from '../issues'
import { TasksService } from '../tasks'
import { actorOf, getTaskById, getSubtreeIds, writeAudit } from '../shared'
import { computeCoreCheckFacts, isCoreCheckKey } from './core-facts'
import {
  deriveCheckStatusFromEvidence,
  evaluateDeliveryGate,
  type DerivedCheckOutcome
} from './evaluator'
import { hashJson } from './hash'
import {
  allPolicyChecks,
  buildAutomaticDeliveryPolicy,
  commandFingerprint,
  getCommandForCheck,
  normalizePolicyForSave,
  policyFingerprint
} from './policy'
import { DeliveryRunner, runnerLogDirectory, type DeliveryRunnerOutcome } from './runner'
import { captureDeliverySnapshot, snapshotHashOf } from './snapshot'

type ConfigRow = typeof deliveryGateConfigs.$inferSelect
type RunRow = typeof deliveryGateRuns.$inferSelect
type CheckRow = typeof deliveryGateChecks.$inferSelect
type EvidenceRow = typeof deliveryGateEvidence.$inferSelect
type ExecutionRow = typeof deliveryGateRunnerExecutions.$inferSelect
type RepairRow = typeof deliveryGateRepairs.$inferSelect

const ENGINE_WC: WriteContext = { source: 'fcvm', actor: 'delivery-gate-engine' }
const TERMINAL_CHECK_STATUSES = new Set<DeliveryCheckStatus>(['passed', 'failed', 'blocked', 'skipped'])
const MAX_LOG_RESPONSE_BYTES = 256 * 1024

function toJsonValue(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value ?? {})) as Record<string, unknown>
}

function normalizeRequirementText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function auditRunState(row: RunRow): Record<string, unknown> {
  return {
    status: row.status,
    outcome: row.outcome,
    policyVersion: row.policyVersion,
    snapshotHash: row.snapshotHash,
    attempt: row.attempt,
    revision: row.revision
  }
}

export class DeliveryGateService implements DeliveryGatePortal {
  private readonly runner: DeliveryRunner
  private started = false
  private disposed = false
  private reconcileRunning = false
  private reconcilePending = false
  private pendingReconcileWc: WriteContext = ENGINE_WC
  private recovering = false
  private readonly autoStartScheduled = new Set<string>()
  private readonly autoStartActive = new Set<string>()
  private offDomainEvent: (() => void) | null = null

  constructor(
    private readonly ctx: CoreContext,
    runner?: DeliveryRunner
  ) {
    this.runner = runner ?? new DeliveryRunner(ctx.dataDir)
  }

  // ---------------------------------------------------------------------------
  // 生命周期与事件
  // ---------------------------------------------------------------------------

  start(): void {
    if (this.started || this.disposed) return
    this.started = true
    this.ctx.events.on('domain-event', this.onDomainEvent)
    this.offDomainEvent = () => this.ctx.events.off('domain-event', this.onDomainEvent)
    try {
      this.recover()
    } catch (error) {
      console.error(
        '[flowtask] 交付门禁启动恢复失败:',
        error instanceof Error ? error.message : String(error)
      )
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.offDomainEvent?.()
    this.offDomainEvent = null
    this.runner.shutdown()
  }

  private readonly onDomainEvent = (event: DomainEvent): void => {
    if (this.disposed || this.recovering) return
    const relevant =
      event.type === 'tasks.changed' ||
      event.type === 'issues.changed' ||
      event.type === 'evidence.changed' ||
      event.type === 'git.changed' ||
      (event.type === 'delivery_gate.changed' && event.action === 'delivery_gate.config_changed')
    if (!relevant) return
    // 移动端事件来自已认证设备，但门禁协调是 Core 内部自动动作，不冒用设备身份；
    // 否则内部审计无法携带可信 deviceId，也容易被误读为设备直接操作门禁。
    const wc: WriteContext =
      event.source === 'mobile'
        ? { source: 'fcvm', actor: 'delivery-gate-watcher' }
        : { source: event.source, actor: 'delivery-gate-watcher' }
    this.requestReconcile(wc)
  }

  /**
   * 领域事件可能在同一轮协调中再次触发（例如自动安装策略）。事件不能丢，
   * 也不能递归重入，因此用 pending 位合并后再完整协调一轮。
   */
  private requestReconcile(wc: WriteContext): void {
    if (this.disposed) return
    this.pendingReconcileWc = wc
    this.reconcilePending = true
    if (this.reconcileRunning) return
    this.reconcileRunning = true
    try {
      let rounds = 0
      while (this.reconcilePending) {
        this.reconcilePending = false
        const currentWc = this.pendingReconcileWc
        this.reconcileAllOnce(currentWc)
        rounds += 1
        if (rounds >= 100 && this.reconcilePending) {
          console.error('[flowtask] 交付门禁协调超过最大重入轮次，等待下一次领域事件重试')
          break
        }
      }
    } catch (error) {
      console.error(
        '[flowtask] 交付门禁协调失败:',
        error instanceof Error ? error.message : String(error)
      )
    } finally {
      this.reconcileRunning = false
    }
  }

  private reconcileAll(wc: WriteContext): void {
    this.requestReconcile(wc)
  }

  private reconcileAllOnce(wc: WriteContext): void {
    this.cleanupDetachedAutomaticPolicies(wc)
    const roots = this.ctx.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(sql`${tasks.parentId} IS NULL`)
      .all()
    for (const root of roots) {
      try {
        if (!this.getConfigRow(root.id) && !this.rootNeedsGate(root.id)) continue
        this.ensureAutomaticPolicyForRoot(root.id, wc)
        this.syncForRoot(root.id, null, wc)
      } catch (error) {
        console.error(
          `[flowtask] 交付门禁协调 ${root.id} 失败:`,
          error instanceof Error ? error.message : String(error)
        )
      }
    }
  }

  /**
   * 自动策略永远只服务顶层根任务。根任务被移动到别的任务下、根任务删除时，
   * 先失效旧运行再移除自动配置；用户策略不受影响，仍保留完整历史。
   */
  private cleanupDetachedAutomaticPolicies(wc: WriteContext): void {
    const configs = this.ctx.db.select().from(deliveryGateConfigs).all()
    for (const config of configs) {
      if (config.policyOrigin !== 'automatic') continue
      const root = getTaskById(this.ctx, config.rootTaskId)
      if (root && root.parentId === null) continue
      const reason = root ? 'root_became_subtask' : 'root_task_missing'
      this.ctx.runWrite(() => {
        const rows = this.ctx.db
          .select()
          .from(deliveryGateRuns)
          .where(eq(deliveryGateRuns.rootTaskId, config.rootTaskId))
          .all()
        for (const row of rows) {
          if (row.status !== 'stale') this.invalidateRunInternal(row, reason, wc)
        }
        this.ctx.db
          .delete(deliveryGateConfigs)
          .where(eq(deliveryGateConfigs.rootTaskId, config.rootTaskId))
          .run()
        writeAudit(this.ctx, {
          entityType: 'delivery_gate_config',
          entityId: config.rootTaskId,
          action: 'delivery_gate.policy.auto_detach',
          summary: root ? '根任务变为子任务，解除其自动门禁并失效旧运行' : '根任务不存在，解除其自动门禁并保留失效历史',
          before: { version: config.policyVersion, origin: config.policyOrigin },
          after: null,
          wc
        })
        this.ctx.emitEvent(
          'delivery_gate.changed',
          'delivery_gate.config_changed',
          wc.source,
          config.rootTaskId,
          [config.rootTaskId]
        )
      })
    }
  }

  // ---------------------------------------------------------------------------
  // DTO 映射与基础读取
  // ---------------------------------------------------------------------------

  private runDto(row: RunRow): DeliveryGateRun {
    return {
      id: row.id,
      rootTaskId: row.rootTaskId,
      sessionId: row.sessionId,
      status: row.status,
      outcome: row.outcome,
      profile: row.profile,
      snapshotHash: row.snapshotHash,
      snapshot: row.snapshotJson,
      policyVersion: row.policyVersion,
      policySnapshot: row.policyJson,
      policyHash: row.policyHash,
      attempt: row.attempt,
      revision: row.revision,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      invalidatedAt: row.invalidatedAt,
      invalidationReason: row.invalidationReason
    }
  }

  private checkDto(row: CheckRow): DeliveryGateCheck {
    return {
      id: row.id,
      runId: row.runId,
      checkKey: row.checkKey,
      title: row.title,
      required: row.required,
      kind: row.kind,
      status: row.status,
      evidenceType: row.evidenceType,
      exitCode: row.exitCode,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      summary: row.summary,
      details: row.details ?? null,
      position: row.position,
      revision: row.revision
    }
  }

  private evidenceDto(row: EvidenceRow): DeliveryGateEvidence {
    return {
      id: row.id,
      runId: row.runId,
      checkId: row.checkId,
      source: row.source,
      evidenceType: row.evidenceType,
      snapshotHash: row.snapshotHash,
      content: row.content,
      contentHash: row.contentHash,
      createdAt: row.createdAt,
      valid: row.valid,
      invalidatedAt: row.invalidatedAt,
      invalidatedReason: row.invalidatedReason,
      createdBy: row.createdBy,
      idempotencyKey: row.idempotencyKey
    }
  }

  private executionDto(row: ExecutionRow): DeliveryGateRunnerExecution {
    return {
      id: row.id,
      runId: row.runId,
      checkId: row.checkId,
      snapshotHash: row.snapshotHash,
      commandFingerprint: row.commandFingerprint,
      status: row.status,
      exitCode: row.exitCode,
      timedOut: row.timedOut,
      cancelled: row.cancelled,
      stdoutHash: row.stdoutHash,
      stderrHash: row.stderrHash,
      stdoutBytes: row.stdoutBytes,
      stderrBytes: row.stderrBytes,
      outputLocation: row.outputLocation,
      environment: row.environment,
      errorSummary: row.errorSummary,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      createdAt: row.createdAt
    }
  }

  private repairDto(row: RepairRow): DeliveryGateRepair {
    return {
      id: row.id,
      runId: row.runId,
      checkId: row.checkId,
      rootTaskId: row.rootTaskId,
      targetTaskId: row.targetTaskId,
      issueId: row.issueId,
      failedEvidenceId: row.failedEvidenceId,
      filePaths: row.filePaths,
      description: row.description,
      wasTaskCreated: row.wasTaskCreated,
      createdAt: row.createdAt
    }
  }

  private getRunRow(runId: string): RunRow {
    const row = this.ctx.db.select().from(deliveryGateRuns).where(eq(deliveryGateRuns.id, runId)).get()
    if (!row) throw new FlowTaskError('NOT_FOUND', '交付门禁运行不存在')
    return row
  }

  private latestRunRow(rootTaskId: string): RunRow | null {
    return (
      this.ctx.db
        .select()
        .from(deliveryGateRuns)
        .where(eq(deliveryGateRuns.rootTaskId, rootTaskId))
        .orderBy(desc(deliveryGateRuns.attempt), desc(deliveryGateRuns.createdAt))
        .limit(1)
        .get() ?? null
    )
  }

  private getConfigRow(rootTaskId: string): ConfigRow | null {
    return (
      this.ctx.db
        .select()
        .from(deliveryGateConfigs)
        .where(eq(deliveryGateConfigs.rootTaskId, rootTaskId))
        .get() ?? null
    )
  }

  private hasActiveGateSession(rootTaskId: string): boolean {
    return Boolean(
      this.ctx.db
        .select({ id: cognitiveSessions.id })
        .from(cognitiveSessions)
        .where(
          and(
            eq(cognitiveSessions.rootTaskId, rootTaskId),
            inArray(cognitiveSessions.status, ['created', 'running', 'waiting', 'paused', 'escalated'])
          )
        )
        .limit(1)
        .get()
    )
  }

  /**
   * 已完成且从未进入门禁的历史根任务保留原记录，不追溯生成 PASS 或门禁运行；
   * 一旦根任务重新打开或有活跃认知会话，自动策略立即接手。
   */
  private isLegacyUngatedRoot(rootTaskId: string): boolean {
    if (this.getConfigRow(rootTaskId)) return false
    const root = getTaskById(this.ctx, rootTaskId)
    if (!root || root.parentId !== null) return false
    return computeCoreCheckFacts(this.ctx, rootTaskId).workReady && !this.hasActiveGateSession(rootTaskId)
  }

  private rootNeedsGate(rootTaskId: string): boolean {
    if (this.getConfigRow(rootTaskId)) return true
    if (!computeCoreCheckFacts(this.ctx, rootTaskId).workReady) return true
    return this.hasActiveGateSession(rootTaskId)
  }

  /**
   * 只认任务已有 Git 绑定，不读进程 cwd 或任务文字。子树内唯一仓库可直接绑定；
   * 没有仓库或有多个不同仓库时保持未绑定，由门禁明确阻断并等待用户选择。
   */
  private resolveAutomaticWorkspace(rootTaskId: string): string | null {
    const subtreeIds = getSubtreeIds(this.ctx, rootTaskId)
    if (subtreeIds.length === 0) return null
    const rows = this.ctx.db
      .select({ path: gitRepos.path })
      .from(gitRepos)
      .where(inArray(gitRepos.taskId, subtreeIds))
      .all()
    if (rows.length === 0) return null
    const byKey = new Map<string, string>()
    for (const row of rows) {
      let resolved = path.resolve(row.path)
      try {
        resolved = fs.realpathSync.native(resolved)
      } catch {
        // 已删除的绑定路径仍会形成不可用快照，不能被当成“没有工作区”而跳过门禁。
      }
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
      byKey.set(key, resolved)
    }
    return byKey.size === 1 ? [...byKey.values()][0]! : null
  }

  /**
   * Core 自动安装/校正默认策略。只允许自动来源的工作区被自动更新；
   * 桌面用户保存过的策略（policyOrigin=user）完全归用户所有。
   */
  ensureAutomaticPolicyForRoot(rootTaskId: string, wc: WriteContext = ENGINE_WC): void {
    const root = getTaskById(this.ctx, rootTaskId)
    if (!root || root.parentId !== null) return
    const workspaceRoot = this.resolveAutomaticWorkspace(rootTaskId)
    const existing = this.getConfigRow(rootTaskId)
    if (existing) {
      if (existing.policyOrigin !== 'automatic' || existing.workspaceSource !== 'automatic') return
      if (existing.policyJson.workspaceRoot === workspaceRoot) return
      const version = existing.policyVersion + 1
      const policy = buildAutomaticDeliveryPolicy(version, workspaceRoot)
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(deliveryGateConfigs)
        .set({
          profile: policy.profile,
          enforced: true,
          policyVersion: version,
          policyJson: policy,
          workspaceSource: 'automatic',
          updatedAt: now
        })
        .where(eq(deliveryGateConfigs.rootTaskId, rootTaskId))
        .run()
      writeAudit(this.ctx, {
        entityType: 'delivery_gate_config',
        entityId: rootTaskId,
        action: 'delivery_gate.policy.auto_workspace',
        summary: workspaceRoot
          ? `自动门禁绑定唯一 Git 工作区，升级策略至 v${version}`
          : `自动门禁未找到唯一 Git 工作区，策略升级至 v${version} 并保持阻断`,
        before: { version: existing.policyVersion, workspaceRoot: existing.policyJson.workspaceRoot },
        after: { version, workspaceRoot, required: true },
        wc
      })
      this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.config_changed', wc.source, rootTaskId, [
        rootTaskId
      ])
      return
    }
    const policy = buildAutomaticDeliveryPolicy(1, workspaceRoot)
    const now = this.ctx.nowIso()
    this.ctx.db
      .insert(deliveryGateConfigs)
      .values({
        rootTaskId,
        profile: policy.profile,
        enforced: true,
        policyOrigin: 'automatic',
        workspaceSource: 'automatic',
        policyVersion: policy.version,
        policyJson: policy,
        createdAt: now,
        updatedAt: now
      })
      .run()
    writeAudit(this.ctx, {
      entityType: 'delivery_gate_config',
      entityId: rootTaskId,
      action: 'delivery_gate.policy.auto_install',
      summary: '自动安装默认强制交付门禁策略（无需用户启用）',
      before: null,
      after: {
        version: policy.version,
        profile: policy.profile,
        enforced: true,
        origin: 'automatic',
        workspaceRoot,
        requiredChecks: policy.requiredChecks
      },
      wc
    })
    this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.config_changed', wc.source, rootTaskId, [
      rootTaskId
    ])
  }

  /**
   * 返回某个任务所属的有效门禁根任务。策略只能保存在顶层根任务上，
   * 但认知会话仍可把任意任务作为其目标边界；此时必须向上解析到实际
   * 根任务的策略，不能让子任务会话绕过强制门禁。
   */
  resolveGateRootId(taskId: string): string {
    let current = getTaskById(this.ctx, taskId)
    const visited = new Set<string>()
    let topmost = taskId
    while (current && !visited.has(current.id)) {
      visited.add(current.id)
      topmost = current.id
      if (this.getConfigRow(current.id)) return current.id
      if (!current.parentId) break
      current = getTaskById(this.ctx, current.parentId)
    }
    return topmost
  }

  private checksForRun(runId: string): CheckRow[] {
    return this.ctx.db
      .select()
      .from(deliveryGateChecks)
      .where(eq(deliveryGateChecks.runId, runId))
      .orderBy(asc(deliveryGateChecks.position), asc(deliveryGateChecks.checkKey))
      .all()
  }

  private evidenceForRun(runId: string): EvidenceRow[] {
    return this.ctx.db
      .select()
      .from(deliveryGateEvidence)
      .where(eq(deliveryGateEvidence.runId, runId))
      .orderBy(asc(deliveryGateEvidence.createdAt), asc(deliveryGateEvidence.id))
      .all()
  }

  getPolicy(rootTaskId: string): DeliveryPolicy | null {
    return this.getConfigRow(rootTaskId)?.policyJson ?? null
  }

  /** 轻量查询：仅判断是否已经产生门禁运行，供 MCP 避免每次写都采集全量快照。 */
  hasGateRunForTask(taskId: string): boolean {
    return this.latestRunRow(this.resolveGateRootId(taskId)) !== null
  }

  listRuns(input: { rootTaskId: string; limit?: number }): DeliveryGateHistory {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(deliveryGateRuns)
      .where(eq(deliveryGateRuns.rootTaskId, input.rootTaskId))
      .orderBy(desc(deliveryGateRuns.attempt), desc(deliveryGateRuns.createdAt))
      .limit(limit)
      .all()
    return { items: rows.map((row) => this.runDto(row)) }
  }

  getRunDetail(runId: string): DeliveryGateRunDetail {
    const run = this.getRunRow(runId)
    const checks = this.checksForRun(runId).map((row) => this.checkDto(row))
    const evidence = this.evidenceForRun(runId).map((row) => this.evidenceDto(row))
    const executions = this.ctx.db
      .select()
      .from(deliveryGateRunnerExecutions)
      .where(eq(deliveryGateRunnerExecutions.runId, runId))
      .orderBy(asc(deliveryGateRunnerExecutions.startedAt), asc(deliveryGateRunnerExecutions.id))
      .all()
      .map((row) => this.executionDto(row))
    const repairs = this.ctx.db
      .select()
      .from(deliveryGateRepairs)
      .where(eq(deliveryGateRepairs.runId, runId))
      .orderBy(asc(deliveryGateRepairs.createdAt), asc(deliveryGateRepairs.id))
      .all()
      .map((row) => this.repairDto(row))
    return { ...this.runDto(run), checks, evidence, executions, repairs }
  }

  // ---------------------------------------------------------------------------
  // 策略配置（只有桌面 UI 可以写）
  // ---------------------------------------------------------------------------

  private requireUi(wc: WriteContext, action: string): void {
    if (wc.source !== 'ui') {
      throw new FlowTaskError('DELIVERY_GATE_FORBIDDEN', `${action}只能由桌面用户执行`)
    }
  }

  savePolicy(input: SaveDeliveryPolicyInput, wc: WriteContext): DeliveryGateOverview {
    this.requireUi(wc, '交付门禁策略配置')
    const parsedResult = SaveDeliveryPolicyInputSchema.safeParse(input)
    if (!parsedResult.success) {
      throw new FlowTaskError('VALIDATION_FAILED', '交付门禁策略参数校验失败', {
        issues: parsedResult.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message
        }))
      })
    }
    const parsed = parsedResult.data
    this.ctx.runWrite(() => {
      const root = getTaskById(this.ctx, parsed.rootTaskId)
      if (!root) throw new FlowTaskError('NOT_FOUND', '根任务不存在')
      if (root.parentId !== null) {
        throw new FlowTaskError('VALIDATION_FAILED', '交付门禁策略只能绑定到根任务')
      }
      const existing = this.getConfigRow(parsed.rootTaskId)
      const version = (existing?.policyVersion ?? 0) + 1
      const policy = normalizePolicyForSave(parsed, version)
      const enforced = parsed.profile === 'custom' ? parsed.enforced ?? true : true
      const now = this.ctx.nowIso()
      if (existing) {
        this.ctx.db
          .update(deliveryGateConfigs)
          .set({
            profile: policy.profile,
            enforced,
            policyOrigin: 'user',
            workspaceSource: 'user',
            policyVersion: policy.version,
            policyJson: policy,
            updatedAt: now
          })
          .where(eq(deliveryGateConfigs.rootTaskId, parsed.rootTaskId))
          .run()
      } else {
        this.ctx.db
          .insert(deliveryGateConfigs)
          .values({
            rootTaskId: parsed.rootTaskId,
            profile: policy.profile,
            enforced,
            policyOrigin: 'user',
            workspaceSource: 'user',
            policyVersion: policy.version,
            policyJson: policy,
            createdAt: now,
            updatedAt: now
          })
          .run()
      }
      this.clearTerminalLatch(parsed.rootTaskId)
      writeAudit(this.ctx, {
        entityType: 'delivery_gate_config',
        entityId: parsed.rootTaskId,
        action: 'delivery_gate.policy.save',
        summary: `保存交付门禁策略 v${policy.version}（${policy.profile}，${enforced ? '强制' : '提示'}）`,
        before: existing ? { version: existing.policyVersion, profile: existing.profile, enforced: existing.enforced } : null,
        after: {
          version: policy.version,
          profile: policy.profile,
          enforced,
          policyOrigin: 'user',
          workspaceSource: 'user',
          requiredChecks: policy.requiredChecks,
          optionalChecks: policy.optionalChecks
        },
        wc
      })
      this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.config_changed', wc.source, parsed.rootTaskId, [
        parsed.rootTaskId
      ])
    })
    return this.getOverview(parsed.rootTaskId)
  }

  /**
   * 外部 AI 只能做这一项狭窄的门禁工作区绑定：不触碰检查项、命令、强制模式
   * 或人工审核。显式绑定会取代 Git 自动发现并保留为工作区来源，后台快照由
   * 正常协调队列执行，不在 MCP 请求线程里同步扫描整个项目。
   */
  bindWorkspace(
    input: BindDeliveryWorkspaceInput,
    wc: WriteContext
  ): {
    rootTaskId: string
    workspaceRoot: string
    workspaceSource: 'user'
    policyVersion: number
    changed: boolean
    pinned: boolean
    validationScheduled: boolean
    message: string
  } {
    if (wc.source !== 'mcp') {
      throw new FlowTaskError('DELIVERY_GATE_FORBIDDEN', '门禁工作区绑定 MCP 动作只接受已认证的外部 AI 调用')
    }
    const parsedResult = BindDeliveryWorkspaceInputSchema.safeParse(input)
    if (!parsedResult.success) {
      throw new FlowTaskError('VALIDATION_FAILED', '工作区绑定参数校验失败', {
        issues: parsedResult.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message
        }))
      })
    }
    const parsed = parsedResult.data
    const root = getTaskById(this.ctx, parsed.rootTaskId)
    if (!root) throw new FlowTaskError('NOT_FOUND', '根任务不存在')
    if (root.parentId !== null) {
      throw new FlowTaskError('VALIDATION_FAILED', '交付门禁工作区只能绑定到根任务')
    }
    if (!path.isAbsolute(parsed.workspaceRoot)) {
      throw new FlowTaskError('VALIDATION_FAILED', '工作区必须是绝对路径')
    }
    let resolved: string
    try {
      const stat = fs.statSync(parsed.workspaceRoot)
      if (!stat.isDirectory()) throw new FlowTaskError('VALIDATION_FAILED', '工作区路径不是目录')
      resolved = fs.realpathSync.native(parsed.workspaceRoot)
    } catch (error) {
      if (error instanceof FlowTaskError) throw error
      throw new FlowTaskError('VALIDATION_FAILED', '工作区路径不存在或不可访问')
    }
    if (path.dirname(resolved) === resolved) {
      throw new FlowTaskError('VALIDATION_FAILED', '不能把磁盘根目录绑定为项目工作区')
    }

    // 没有配置时先由 Core 幂等安装强制默认策略，再只替换它的工作区相关字段。
    this.ensureAutomaticPolicyForRoot(parsed.rootTaskId, wc)
    let changed = false
    let pinned = false
    let policyVersion = 0
    this.ctx.runWrite(() => {
      const existing = this.getConfigRow(parsed.rootTaskId)
      if (!existing) throw new FlowTaskError('INTERNAL_ERROR', '门禁默认策略建立失败')
      policyVersion = existing.policyVersion
      const current =
        existing.policyJson.workspaceRoot === null
          ? null
          : (() => {
              try {
                return fs.realpathSync.native(existing.policyJson.workspaceRoot)
              } catch {
                return path.resolve(existing.policyJson.workspaceRoot)
              }
            })()
      const pathKey = (value: string): string =>
        process.platform === 'win32' ? value.toLowerCase() : value
      const sameWorkspace = current !== null && pathKey(current) === pathKey(resolved)
      const alreadyExplicit = existing.workspaceSource === 'user'
      if (sameWorkspace && alreadyExplicit) return
      const now = this.ctx.nowIso()
      if (!sameWorkspace) {
        changed = true
        policyVersion = existing.policyVersion + 1
        const policy: DeliveryPolicy = {
          ...existing.policyJson,
          version: policyVersion,
          workspaceRoot: resolved
        }
        this.ctx.db
          .update(deliveryGateConfigs)
          .set({
            workspaceSource: 'user',
            policyVersion,
            policyJson: policy,
            updatedAt: now
          })
          .where(eq(deliveryGateConfigs.rootTaskId, parsed.rootTaskId))
          .run()
        this.clearTerminalLatch(parsed.rootTaskId)
      } else {
        pinned = true
        this.ctx.db
          .update(deliveryGateConfigs)
          .set({ workspaceSource: 'user', updatedAt: now })
          .where(eq(deliveryGateConfigs.rootTaskId, parsed.rootTaskId))
          .run()
      }
      writeAudit(this.ctx, {
        entityType: 'delivery_gate_config',
        entityId: parsed.rootTaskId,
        action: 'delivery_gate.workspace.bind',
        summary: changed
          ? `外部 AI 绑定交付工作区为 ${resolved}，仅更新工作区并保留全部检查与命令`
          : '外部 AI 将自动发现的同一工作区固定为显式来源',
        before: {
          workspaceRoot: existing.policyJson.workspaceRoot,
          workspaceSource: existing.workspaceSource,
          policyVersion: existing.policyVersion
        },
        after: {
          workspaceRoot: resolved,
          workspaceSource: 'user',
          policyVersion,
          changed
        },
        wc
      })
    })

    if (changed || pinned) {
      // 配置事件异步触发协调，避免仓库很大时把快照扫描塞进 MCP 超时预算。
      queueMicrotask(() => {
        this.ctx.emitEvent(
          'delivery_gate.changed',
          'delivery_gate.config_changed',
          wc.source,
          parsed.rootTaskId,
          [parsed.rootTaskId]
        )
      })
    }
    return {
      rootTaskId: parsed.rootTaskId,
      workspaceRoot: resolved,
      workspaceSource: 'user',
      policyVersion,
      changed,
      pinned,
      validationScheduled: changed,
      message: changed
        ? '工作区已绑定，后台将按现有策略重新采集快照并协调验证；可随后调用 get_status 查询。'
        : pinned
          ? '工作区路径未变化，已从自动来源固定为显式来源，不额外创建运行。'
          : '工作区路径与来源均未变化，无需重复写入。'
    }
  }

  removePolicy(rootTaskId: string, wc: WriteContext): DeliveryGateOverview {
    this.requireUi(wc, '恢复自动交付门禁策略')
    this.ctx.runWrite(() => {
      const existing = this.getConfigRow(rootTaskId)
      if (existing) {
        const rows = this.ctx.db
          .select()
          .from(deliveryGateRuns)
          .where(eq(deliveryGateRuns.rootTaskId, rootTaskId))
          .all()
        for (const row of rows) {
          if (row.status !== 'stale') this.invalidateRunInternal(row, 'policy_reset', wc)
        }
      }
      const root = getTaskById(this.ctx, rootTaskId)
      if (!root || root.parentId !== null) return
      const workspaceRoot = this.resolveAutomaticWorkspace(rootTaskId)
      const version = (existing?.policyVersion ?? 0) + 1
      const policy = buildAutomaticDeliveryPolicy(version, workspaceRoot)
      const now = this.ctx.nowIso()
      if (existing) {
        this.ctx.db
          .update(deliveryGateConfigs)
          .set({
            profile: policy.profile,
            enforced: true,
            policyOrigin: 'automatic',
            workspaceSource: 'automatic',
            policyVersion: version,
            policyJson: policy,
            updatedAt: now
          })
          .where(eq(deliveryGateConfigs.rootTaskId, rootTaskId))
          .run()
      } else {
        this.ctx.db
          .insert(deliveryGateConfigs)
          .values({
            rootTaskId,
            profile: policy.profile,
            enforced: true,
            policyOrigin: 'automatic',
            workspaceSource: 'automatic',
            policyVersion: version,
            policyJson: policy,
            createdAt: now,
            updatedAt: now
          })
          .run()
      }
      this.clearTerminalLatch(rootTaskId)
      writeAudit(this.ctx, {
        entityType: 'delivery_gate_config',
        entityId: rootTaskId,
        action: 'delivery_gate.policy.reset',
        summary: '恢复自动强制交付门禁策略（不能退化为未配置）',
        before: existing
          ? {
              version: existing.policyVersion,
              profile: existing.profile,
              enforced: existing.enforced,
              origin: existing.policyOrigin
            }
          : null,
        after: { version, profile: policy.profile, enforced: true, origin: 'automatic', workspaceRoot },
        wc
      })
      this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.config_changed', wc.source, rootTaskId, [rootTaskId])
    })
    return this.getOverview(rootTaskId)
  }

  // ---------------------------------------------------------------------------
  // 运行状态维护
  // ---------------------------------------------------------------------------

  private updateRunRow(
    row: RunRow,
    patch: Partial<
      Pick<
        RunRow,
        | 'status'
        | 'outcome'
        | 'startedAt'
        | 'completedAt'
        | 'invalidatedAt'
        | 'invalidationReason'
        | 'cancelledAt'
        | 'sessionId'
      >
    >,
    wc: WriteContext,
    action: string,
    summary: string
  ): RunRow {
    const result = this.ctx.db
      .update(deliveryGateRuns)
      .set({ ...patch, revision: row.revision + 1 })
      .where(and(eq(deliveryGateRuns.id, row.id), eq(deliveryGateRuns.revision, row.revision)))
      .run()
    if (result.changes !== 1) {
      throw new FlowTaskError('STATE_CONFLICT', '交付门禁运行已被其他操作更新，请重新读取后再试')
    }
    writeAudit(this.ctx, {
      entityType: 'delivery_gate_run',
      entityId: row.id,
      action: `delivery_gate.${action}`,
      summary,
      before: auditRunState(row),
      after: { ...auditRunState({ ...row, ...patch, revision: row.revision + 1 }) },
      wc
    })
    Object.assign(row, patch, { revision: row.revision + 1 })
    this.ctx.emitEvent('delivery_gate.changed', `delivery_gate.${action}`, wc.source, row.id, [row.rootTaskId])
    return row
  }

  private invalidateRunInternal(row: RunRow, reason: string, wc: WriteContext): RunRow {
    if (row.status === 'stale') return row
    const now = this.ctx.nowIso()
    const clipped = reason.slice(0, 1000) || 'invalidated'
    this.updateRunRow(
      row,
      { status: 'stale', invalidatedAt: now, invalidationReason: clipped },
      wc,
      'stale',
      `交付门禁运行失效：${clipped}`
    )
    this.ctx.db
      .update(deliveryGateEvidence)
      .set({ valid: false, invalidatedAt: now, invalidatedReason: clipped })
      .where(and(eq(deliveryGateEvidence.runId, row.id), eq(deliveryGateEvidence.valid, true)))
      .run()
    this.runner.cancelRun(row.id)
    return row
  }

  private createChecks(runId: string, policy: DeliveryPolicy): void {
    let position = 0
    for (const key of allPolicyChecks(policy)) {
      const definition = getDeliveryCheckDefinition(key)
      const required = policy.requiredChecks.includes(key)
      const command = getCommandForCheck(policy, key)
      let status: DeliveryCheckStatus = 'pending'
      let summary: string | null = null
      let details: Record<string, unknown> | null = null
      if (definition.commandBacked) {
        if (!command) {
          status = required ? 'blocked' : 'skipped'
          summary = required ? '缺少可执行命令配置' : '未配置选检命令'
          details = { code: required ? 'configuration_missing' : 'optional_not_configured', checkKey: key }
        }
      } else if (key === 'manual_review') {
        summary = '等待用户人工审核'
        details = { code: 'manual_review_pending' }
      } else if (key === 'code_review' || key === 'requirement_coverage') {
        summary = '等待外部 AI 提交结构化审查报告'
        details = { code: 'review_missing' }
      }
      this.ctx.db
        .insert(deliveryGateChecks)
        .values({
          id: newId(),
          runId,
          checkKey: key,
          title: definition.title,
          required,
          kind: definition.kind,
          status,
          evidenceType: null,
          exitCode: null,
          startedAt: null,
          completedAt: null,
          summary,
          details: details as never,
          position,
          revision: 0
        })
        .run()
      position += 1
    }
  }

  private createRunRow(
    rootTaskId: string,
    policy: DeliveryPolicy,
    snapshot: DeliverySnapshot,
    sessionId: string | null,
    wc: WriteContext
  ): RunRow {
    const maxRow = this.ctx.db
      .select({ max: sql<number | null>`max(${deliveryGateRuns.attempt})` })
      .from(deliveryGateRuns)
      .where(eq(deliveryGateRuns.rootTaskId, rootTaskId))
      .get()
    const attempt = Number(maxRow?.max ?? 0) + 1
    const id = newId()
    const now = this.ctx.nowIso()
    this.ctx.db
      .insert(deliveryGateRuns)
      .values({
        id,
        rootTaskId,
        sessionId,
        status: 'pending',
        outcome: null,
        profile: policy.profile,
        snapshotHash: snapshotHashOf(snapshot),
        snapshotJson: snapshot,
        policyVersion: policy.version,
        policyJson: policy,
        policyHash: policyFingerprint(policy),
        attempt,
        revision: 0,
        createdAt: now,
        startedAt: null,
        completedAt: null,
        invalidatedAt: null,
        invalidationReason: null
      })
      .run()
    let row = this.getRunRow(id)
    writeAudit(this.ctx, {
      entityType: 'delivery_gate_run',
      entityId: id,
      action: 'delivery_gate.created',
      summary: `创建第 ${attempt} 次交付门禁运行（${policy.profile}）`,
      before: null,
      after: auditRunState(row),
      wc
    })
    this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.created', wc.source, id, [rootTaskId])
    this.createChecks(id, policy)
    if (!snapshot.workspaceAvailable) {
      return this.updateRunRow(
        row,
        { status: 'blocked', outcome: 'blocked', completedAt: now },
        wc, 'blocked', snapshot.workspaceError ?? '工作区不可用'
      )
    }
    row = this.updateRunRow(row, { status: 'requested' }, wc, 'requested', '生成交付验证请求')
    return row
  }

  /**
   * 终态锁只属于当前完成周期。读取或后台事件都不能清除它；
   * 显式重新验证、显式配置变更或工作先退出完成态才会解除。
   */
  private setTerminalLatch(
    rootTaskId: string,
    runId: string,
    reason: 'passed' | 'cancelled'
  ): void {
    const config = this.getConfigRow(rootTaskId)
    if (!config) return
    this.ctx.db
      .update(deliveryGateConfigs)
      .set({
        terminalLatchEpoch: config.completionEpoch,
        terminalLatchRunId: runId,
        terminalLatchReason: reason,
        updatedAt: this.ctx.nowIso()
      })
      .where(eq(deliveryGateConfigs.rootTaskId, rootTaskId))
      .run()
  }

  private clearTerminalLatch(rootTaskId: string): void {
    const config = this.getConfigRow(rootTaskId)
    if (!config || config.terminalLatchReason === null) return
    this.ctx.db
      .update(deliveryGateConfigs)
      .set({
        terminalLatchEpoch: null,
        terminalLatchRunId: null,
        terminalLatchReason: null,
        updatedAt: this.ctx.nowIso()
      })
      .where(eq(deliveryGateConfigs.rootTaskId, rootTaskId))
      .run()
  }

  /**
   * 显式工作区绑定或桌面重验可解除当前终态锁；仍须重新经过完整验证，
   * 不会产生 PASS 或跳过任何必检项。
   */
  rearmForExplicitChange(rootTaskId: string): void {
    this.ctx.runWrite(() => this.clearTerminalLatch(rootTaskId))
  }

  /**
   * Git 绑定本身是显式配置动作，但只有它真正改变自动发现的有效门禁工作区时
   * 才解除终态锁；绑定到显式门禁工作区之外的仓库不会动既有终态。
   * 由 GitService 在已写入新绑定、同一写事务内调用。
   */
  notifyExplicitGitRepoBound(taskId: string): void {
    const rootTaskId = this.resolveGateRootId(taskId)
    const config = this.getConfigRow(rootTaskId)
    if (!config || config.workspaceSource !== 'automatic') return
    const nextWorkspace = this.resolveAutomaticWorkspace(rootTaskId)
    const key = (value: string | null): string =>
      value === null ? '' : process.platform === 'win32' ? value.toLowerCase() : value
    if (key(config.policyJson.workspaceRoot) === key(nextWorkspace)) return
    this.clearTerminalLatch(rootTaskId)
  }

  /**
   * 只有真实完成状态发生变化才推进周期：工作从“可完成”退出时推进一次，
   * 同一周期内改文件、改普通字段、补证据都不能重新武装自动验证。
   */
  private observeCompletionCycle(rootTaskId: string, workReady: boolean): ConfigRow | null {
    const config = this.getConfigRow(rootTaskId)
    if (!config) return null
    if (!workReady) {
      if (config.observedWorkReady || config.terminalLatchReason !== null) {
        this.ctx.db
          .update(deliveryGateConfigs)
          .set({
            completionEpoch: config.observedWorkReady
              ? config.completionEpoch + 1
              : config.completionEpoch,
            observedWorkReady: false,
            terminalLatchEpoch: null,
            terminalLatchRunId: null,
            terminalLatchReason: null,
            updatedAt: this.ctx.nowIso()
          })
          .where(eq(deliveryGateConfigs.rootTaskId, rootTaskId))
          .run()
      }
      return this.getConfigRow(rootTaskId)
    }
    if (!config.observedWorkReady) {
      this.ctx.db
        .update(deliveryGateConfigs)
        .set({ observedWorkReady: true, updatedAt: this.ctx.nowIso() })
        .where(eq(deliveryGateConfigs.rootTaskId, rootTaskId))
        .run()
      return this.getConfigRow(rootTaskId)
    }
    return config
  }

  /**
   * 依据根任务当前事实同步门禁状态；由 Core watcher、认知周期和完成守护共同调用。
   * 只在真的满足工作完成条件时创建验证请求；快照/策略变化先使旧 run 失效。
   */
  syncForRoot(rootTaskId: string, sessionId: string | null = null, wc: WriteContext = ENGINE_WC): DeliveryGateRunDetail | null {
    const result = this.ctx.runWrite(() => {
      const latest = this.latestRunRow(rootTaskId)
      const root = getTaskById(this.ctx, rootTaskId)
      if (!root) {
        if (latest && latest.status !== 'stale') this.invalidateRunInternal(latest, 'root_task_missing', wc)
        return null
      }
      // 缺策略本身永远不是放行原因：同步时由 Core 幂等补装默认策略。
      this.ensureAutomaticPolicyForRoot(rootTaskId, wc)
      let config = this.getConfigRow(rootTaskId)
      if (!config) return null
      const policy = config.policyJson
      const facts = computeCoreCheckFacts(this.ctx, rootTaskId)
      config = this.observeCompletionCycle(rootTaskId, facts.workReady) ?? config
      const terminalLatched =
        config.terminalLatchReason !== null &&
        config.terminalLatchEpoch === config.completionEpoch
      const snapshot = captureDeliverySnapshot(this.ctx, rootTaskId, policy)
      const currentHash = snapshotHashOf(snapshot)
      if (latest && latest.status !== 'stale') {
        const policyChanged = latest.policyVersion !== policy.version
        const snapshotChanged = latest.snapshotHash !== currentHash
        const repairing = latest.status === 'repair_required' || latest.status === 'failed'
        // 用户取消的运行保留取消终态供界面辨认；同一完成周期内快照漂移不把它
        // 改写成 stale，也不产生新运行。显式重验/配置变更或新周期才使其失效。
        const protectedCancellation = Boolean(
          latest.cancelledAt &&
            terminalLatched &&
            config.terminalLatchReason === 'cancelled'
        )
        // 修复要求本身（自动创建修复问题/任务）会改变快照；修复期间保持 repair_required，
        // 等工作完成条件重新成立时才关闭旧运行并创建新 attempt。
        const mustInvalidate =
          !protectedCancellation &&
          (policyChanged ||
            (!repairing && snapshotChanged) ||
            (repairing && facts.workReady) ||
            Boolean(latest.cancelledAt))
        if (mustInvalidate) {
          const reason = policyChanged
            ? 'policy_changed'
            : latest.status === 'passed'
              ? 'snapshot_changed'
              : repairing
                ? 'repair_completed'
                : latest.cancelledAt
                  ? 'revalidation_requested'
                  : 'snapshot_changed'
          this.invalidateRunInternal(latest, reason, wc)
        }
      }
      if (!facts.workReady) return null
      const activeLatest = this.latestRunRow(rootTaskId)
      if (
        activeLatest &&
        activeLatest.status !== 'stale' &&
        activeLatest.snapshotHash === currentHash &&
        activeLatest.policyVersion === policy.version
      ) {
        if (!snapshot.workspaceAvailable && activeLatest.status !== 'blocked') {
          this.runner.cancelRun(activeLatest.id)
          this.updateRunRow(activeLatest, {
            status: 'blocked', outcome: 'blocked', completedAt: this.ctx.nowIso()
          }, wc, 'blocked', snapshot.workspaceError ?? '工作区不可用')
        }
        return this.getRunDetail(activeLatest.id)
      }
      if (terminalLatched) {
        return activeLatest && activeLatest.status !== 'stale'
          ? this.getRunDetail(activeLatest.id)
          : activeLatest
            ? this.getRunDetail(activeLatest.id)
            : null
      }
      const created = this.createRunRow(rootTaskId, policy, snapshot, sessionId, wc)
      return this.getRunDetail(created.id)
    })
    if (result?.status === 'requested') this.scheduleAutoStart(result.id)
    return result
  }

  /**
   * 自动开始正常流程中的 requested 运行，不再依赖用户点击或外部 AI 调
   * start_validation。事务仍把状态写入交回 startValidation，保证与显式
   * 起始、并发调用和 Runner 的既有幂等/CAS 约束共用同一条路径。
   */
  private scheduleAutoStart(runId: string): void {
    if (this.disposed || this.autoStartActive.has(runId) || this.autoStartScheduled.has(runId)) return
    this.autoStartScheduled.add(runId)
    queueMicrotask(() => {
      this.autoStartScheduled.delete(runId)
      if (this.disposed || this.autoStartActive.has(runId)) return
      this.autoStartActive.add(runId)
      void this.autoStartRun(runId).finally(() => {
        this.autoStartActive.delete(runId)
      })
    })
  }

  private async autoStartRun(runId: string): Promise<void> {
    try {
      const run = this.getRunRow(runId)
      if (run.status !== 'requested') return
      await this.startValidation(runId, ENGINE_WC)
    } catch (error) {
      // 完成保护回滚或外部并发 start 可能让排队中的 run 已不存在/已开始；
      // 这些是安全的竞争结果。其他错误保留日志但不把任务写入改成失败。
      if (
        error instanceof FlowTaskError &&
        (error.code === 'NOT_FOUND' || error.code === 'STATE_CONFLICT' || error.code === 'DELIVERY_GATE_STALE')
      ) {
        return
      }
      console.error(
        `[flowtask] 自动开始交付验证 ${runId} 失败:`,
        error instanceof Error ? error.message : error
      )
    }
  }

  private workReadiness(rootTaskId: string): { ready: boolean; reasons: string[] } {
    const facts = computeCoreCheckFacts(this.ctx, rootTaskId)
    return { ready: facts.workReady, reasons: facts.workReasons }
  }

  // ---------------------------------------------------------------------------
  // 概览、请求与完成守护摘要
  // ---------------------------------------------------------------------------

  // 仅桌面刷新主动协调已变化的工作区，外部 GET 和 MCP 查询保持只读。
  refreshOverview(rootTaskId: string): DeliveryGateOverview {
    let view = this.getOverview(rootTaskId)
    if (!view.policy && !view.legacyUngated) {
      this.ctx.runWrite(() => this.ensureAutomaticPolicyForRoot(rootTaskId, ENGINE_WC))
      view = this.getOverview(rootTaskId)
    }
    if (!view.policy || !view.readiness.ready || view.snapshotMatches) return view
    this.syncForRoot(rootTaskId)
    return this.getOverview(rootTaskId)
  }

  getOverview(rootTaskId: string): DeliveryGateOverview {
    const root = getTaskById(this.ctx, rootTaskId)
    const config = this.getConfigRow(rootTaskId)
    const policy = config?.policyJson ?? null
    const legacyUngated = !config && this.isLegacyUngatedRoot(rootTaskId)
    const latest = this.latestRunRow(rootTaskId)
    const detail = latest ? this.getRunDetail(latest.id) : null
    const facts = computeCoreCheckFacts(this.ctx, rootTaskId)
    let currentSnapshot: DeliverySnapshot | null = null
    if (root && policy) {
      try {
        currentSnapshot = captureDeliverySnapshot(this.ctx, rootTaskId, policy)
      } catch {
        currentSnapshot = null
      }
    }
    const currentHash = currentSnapshot ? snapshotHashOf(currentSnapshot) : null
    const snapshotMatches = Boolean(
      detail && policy && currentHash && detail.snapshotHash === currentHash && detail.policyVersion === policy.version
    )
    let evaluation: DeliveryGateEvaluation | null = null
    if (detail && policy) {
      evaluation = evaluateDeliveryGate({
        policy,
        checks: detail.checks,
        evidence: detail.evidence,
        snapshotHash: detail.snapshotHash,
        currentSnapshotHash: currentHash,
        policyVersion: detail.policyVersion,
        currentPolicyVersion: config?.policyVersion ?? -1,
        workspaceAvailable: currentSnapshot?.workspaceAvailable ?? false,
        executions: detail.executions
      })
    }
    // 缺配置默认强制（fail-closed）；只有桌面用户显式保存的自定义非强制策略例外。
    const required = config ? config.enforced : true
    const completionAllowed = !required
      ? true
      : Boolean(detail && detail.status === 'passed' && snapshotMatches && evaluation?.result === 'passed')
    const terminalLatched = Boolean(
      config &&
        config.terminalLatchReason !== null &&
        config.terminalLatchEpoch === config.completionEpoch
    )
    const blockingCodes = new Set<string>()
    for (const reason of evaluation?.blockingReasons ?? []) blockingCodes.add(reason.code)
    if (legacyUngated) {
      blockingCodes.add('legacy_ungated')
    } else {
      if (required && !completionAllowed && !detail) blockingCodes.add('delivery_gate_required')
      if (required && detail && detail.status !== 'passed') blockingCodes.add(`delivery_gate_${detail.status}`)
      if (policy && policy.workspaceRoot === null) blockingCodes.add('workspace_unbound')
    }

    const checks = detail?.checks ?? []
    const counts = {
      required: checks.filter((check) => check.required).length,
      total: checks.length,
      passed: checks.filter((check) => check.status === 'passed').length,
      failed: checks.filter((check) => check.status === 'failed').length,
      blocked: checks.filter((check) => check.status === 'blocked').length,
      pending: checks.filter((check) => check.status === 'pending').length,
      running: checks.filter((check) => check.status === 'running').length,
      skipped: checks.filter((check) => check.status === 'skipped').length
    }
    return {
      rootTaskId,
      rootTitle: root?.title ?? null,
      rootExists: Boolean(root),
      required,
      enforced: required,
      policy,
      policyOrigin: config?.policyOrigin ?? null,
      workspaceSource: config?.workspaceSource ?? null,
      legacyUngated,
      currentRun: detail,
      readiness: { ready: facts.workReady, reasons: facts.workReasons },
      currentSnapshotHash: currentHash,
      currentSnapshotAvailable: Boolean(currentSnapshot?.workspaceAvailable),
      ...(currentSnapshot?.workspaceError ? { workspaceError: currentSnapshot.workspaceError } : {}),
      snapshotMatches,
      completionAllowed,
      revalidationRequired: Boolean(
        required && terminalLatched && facts.workReady && !completionAllowed
      ),
      autoRevalidationSuppressedReason: terminalLatched ? config?.terminalLatchReason ?? null : null,
      blockingCodes: [...blockingCodes],
      counts
    }
  }

  getCognitiveSummary(rootTaskId: string): CognitiveDeliveryGateSummary {
    const config = this.getConfigRow(rootTaskId)
    const policy = config?.policyJson ?? null
    const latest = this.latestRunRow(rootTaskId)
    const detail = latest ? this.getRunDetail(latest.id) : null
    let snapshot: DeliverySnapshot | null = null
    if (policy) {
      try {
        snapshot = captureDeliverySnapshot(this.ctx, rootTaskId, policy)
      } catch {
        snapshot = null
      }
    }
    const currentHash = snapshot ? snapshotHashOf(snapshot) : null
    const matches = Boolean(
      latest && policy && currentHash && latest.snapshotHash === currentHash && latest.policyVersion === policy.version
    )
    const evaluation = detail && policy
      ? evaluateDeliveryGate({
          policy,
          checks: detail.checks,
          evidence: detail.evidence,
          snapshotHash: detail.snapshotHash,
          currentSnapshotHash: currentHash,
          policyVersion: detail.policyVersion,
          currentPolicyVersion: config?.policyVersion ?? -1,
          workspaceAvailable: snapshot?.workspaceAvailable ?? false,
          executions: detail.executions
        })
      : null
    const pendingManualReview = Boolean(
      detail?.checks.some(
        (check) => check.checkKey === 'manual_review' && check.required && (check.status === 'pending' || check.status === 'blocked')
      )
    )
    // 必须与完成守卫一致：没有策略也视为强制，绝不返回 completionAllowed=true。
    const enforced = config ? config.enforced : true
    const allowed = !enforced
      ? true
      : Boolean(
          detail &&
            detail.status === 'passed' &&
            matches &&
            evaluation?.result === 'passed' &&
            !pendingManualReview
        )
    const blockingCodes = new Set<string>()
    for (const reason of evaluation?.blockingReasons ?? []) blockingCodes.add(reason.code)
    if (enforced && !allowed) {
      blockingCodes.add(detail ? `delivery_gate_${detail.status}` : 'delivery_gate_required')
      if (pendingManualReview) blockingCodes.add('manual_review_pending')
      if (policy && policy.workspaceRoot === null) blockingCodes.add('workspace_unbound')
    }
    return {
      required: enforced,
      enforced,
      profile: policy?.profile ?? null,
      status: detail?.status ?? null,
      runId: detail?.id ?? null,
      snapshotHash: detail?.snapshotHash ?? null,
      matchesCurrentSnapshot: matches,
      completionAllowed: allowed,
      pendingManualReview,
      blockingCodes: [...blockingCodes]
    }
  }

  /**
   * 完成认知会话前的硬保护。必须由 CognitiveService 在同一个 write 事务中调用。
   */
  assertCompletionAllowed(taskId: string, sessionId: string | null = null): void {
    const rootTaskId = this.resolveGateRootId(taskId)
    // completeSession 在 executeCycle 的写事务内调用本方法。若这里先 sync
    // 发现 stale 再抛错，外层回滚会连同 stale 一起撤销；登记回滚补偿，
    // 让失效与新 attempt 在事务外独立提交。
    this.ctx.afterRollback(() => {
      try {
        this.ctx.runWrite(() => this.ensureAutomaticPolicyForRoot(rootTaskId, ENGINE_WC))
        this.syncForRoot(rootTaskId, sessionId, ENGINE_WC)
      } catch (error) {
        console.error(
          '[flowtask] 完成保护回滚后的门禁补偿失败:',
          error instanceof Error ? error.message : String(error)
        )
      }
    })
    this.ctx.runWrite(() => this.ensureAutomaticPolicyForRoot(rootTaskId, ENGINE_WC))
    this.syncForRoot(rootTaskId, sessionId, ENGINE_WC)
    const root = getTaskById(this.ctx, rootTaskId)
    if (!root) throw new FlowTaskError('DELIVERY_GATE_REQUIRED', '根任务已不存在，不能完成交付')
    const currentConfig = this.getConfigRow(rootTaskId)
    // 只有桌面用户明确保存的非强制自定义策略可以放行；缺配置必须 fail-closed。
    if (!currentConfig) {
      throw new FlowTaskError('DELIVERY_GATE_REQUIRED', '缺少交付门禁策略，不能完成交付')
    }
    if (!currentConfig.enforced) return
    const latest = this.latestRunRow(rootTaskId)
    if (!latest || latest.status !== 'passed' || latest.invalidatedAt) {
      throw new FlowTaskError(
        'DELIVERY_GATE_REQUIRED',
        `FCVM 交付门禁尚未通过（当前：${latest?.status ?? '无验证运行'}），不能将会话标记为完成`
      )
    }
    const currentSnapshot = captureDeliverySnapshot(this.ctx, rootTaskId, latest.policyJson)
    if (
      snapshotHashOf(currentSnapshot) !== latest.snapshotHash ||
      currentConfig.policyVersion !== latest.policyVersion
    ) {
      this.invalidateRunInternal(latest, 'snapshot_changed', ENGINE_WC)
      throw new FlowTaskError('DELIVERY_GATE_STALE', '验证通过对应的交付快照已变化，必须重新验证后才能完成')
    }
    const detail = this.getRunDetail(latest.id)
    const evaluation = evaluateDeliveryGate({
      policy: latest.policyJson,
      checks: detail.checks,
      evidence: detail.evidence,
      snapshotHash: latest.snapshotHash,
      currentSnapshotHash: snapshotHashOf(currentSnapshot),
      policyVersion: latest.policyVersion,
      currentPolicyVersion: currentConfig.policyVersion,
      workspaceAvailable: currentSnapshot.workspaceAvailable,
      executions: detail.executions
    })
    if (evaluation.result !== 'passed') {
      throw new FlowTaskError('DELIVERY_GATE_REQUIRED', '交付门禁最终判定不是 PASS，不能完成认知会话')
    }
    const manualPending = detail.checks.some(
      (check) =>
        check.checkKey === 'manual_review' &&
        check.required &&
        (check.status === 'pending' || check.status === 'blocked')
    )
    if (manualPending) {
      throw new FlowTaskError('DELIVERY_GATE_REQUIRED', '存在尚未完成的强制人工审核，不能完成认知会话')
    }
  }

  // ---------------------------------------------------------------------------
  // 请求协议
  // ---------------------------------------------------------------------------

  private requirementChecklistForRoot(rootTaskId: string): string[] {
    const root = getTaskById(this.ctx, rootTaskId)
    if (!root) return []
    const criteria = this.ctx.db
      .select()
      .from(acceptanceCriteria)
      .where(eq(acceptanceCriteria.taskId, rootTaskId))
      .orderBy(asc(acceptanceCriteria.position), asc(acceptanceCriteria.id))
      .all()
    const raw = criteria.length > 0 ? criteria.map((item) => item.content) : [root.title]
    const seen = new Set<string>()
    const checklist: string[] = []
    for (const item of raw) {
      const trimmed = item.trim()
      const normalized = normalizeRequirementText(trimmed)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      checklist.push(trimmed)
    }
    return checklist
  }

  /**
   * 把 AI 报告里的自由文本需求覆盖清单与实际验收要求做确定性绑定。
   * 至少每条根任务验收要求（无标准时用根标题）必须有一条 covered 项
   * 明确引用；仅声明无关项或 not_applicable 不算覆盖。
   */
  private auditRequirementCoverage(
    rootTaskId: string,
    report: { requirements: Array<{ requirement: string; status: string; evidence?: string; note?: string }> }
  ): { passed: boolean; checklist: string[]; missing: string[] } {
    const checklist = this.requirementChecklistForRoot(rootTaskId)
    const coveredTexts = report.requirements
      .filter((item) => item.status === 'covered')
      .map((item) =>
        normalizeRequirementText(
          [item.requirement, item.evidence ?? '', item.note ?? ''].join(' ')
        )
      )
      .filter(Boolean)
    const missing = checklist.filter((expected) => {
      const normalized = normalizeRequirementText(expected)
      return !coveredTexts.some((text) => text.includes(normalized))
    })
    return { passed: missing.length === 0, checklist, missing }
  }

  private buildRequest(run: RunRow): DeliveryGateRequest {
    const checks = this.checksForRun(run.id)
    const policy = run.policyJson
    const describe = (check: CheckRow, required: boolean) => {
      const definition = getDeliveryCheckDefinition(check.checkKey)
      const command = getCommandForCheck(policy, check.checkKey)
      return {
        checkKey: check.checkKey,
        title: check.title,
        kind: definition.kind,
        required,
        evidenceTypes: [...definition.evidenceTypes],
        runnerConfigured: Boolean(command),
        command: required || definition.commandBacked ? command : null
      }
    }
    const instructions = [
      `本验证请求绑定 runId=${run.id}、snapshotHash=${run.snapshotHash}、policyVersion=${run.policyVersion}。所有提交必须带齐这些字段，旧运行或旧快照的提交会被拒绝。`,
      '按 requiredChecks 完整逐项验证；强制检查项不能跳过，缺少配置/证据/人工审核不能通过。',
      'deterministic 结果只能由 DeliveryRunner 执行你配置在策略快照里的真实命令产生；外部 AI 不得通过 submit_check_result 伪造 deterministic、manual 或最终门禁状态。',
      'code_review 与 requirement_coverage 使用 submit_review 提交结构化审查报告（范围、发现、严重度、位置、依据、修复建议、需求覆盖清单、结论）。候选声明不等于最终 PASS。',
      '提交 requirement_coverage 时，requirements 必须为 requirementChecklist 中每一条实际验收要求各提供一个 status=covered 的条目（requirement/evidence/note 中明确引用原文）；无关条目或 not_applicable 不能替代实际要求的覆盖。',
      'bugfix 的 regression_test 使用 submit_check_result 提交结构化 bugfix 报告（evidenceType=regression），并与已通过的真实回归命令证据一起由 evaluator 判定；不得伪造修复前 RED→GREEN。',
      '所有强制检查提交并终态后，用 get_status 读取最终判定。失败时按修复问题/修复任务继续修复，工作再次满足条件时 FCVM 会产生新的 attempt；只有明确 PASSED 才能向用户报告最终交付完成。',
      '任务级完成不等于交付完成。'
    ]
    return {
      runId: run.id,
      rootTaskId: run.rootTaskId,
      sessionId: run.sessionId,
      attempt: run.attempt,
      profile: run.profile,
      status: run.status,
      snapshotHash: run.snapshotHash,
      policyVersion: run.policyVersion,
      workspaceRoot: policy.workspaceRoot,
      requiredChecks: checks.filter((check) => check.required).map((check) => describe(check, true)),
      optionalChecks: checks.filter((check) => !check.required).map((check) => describe(check, false)),
      requirementChecklist: this.requirementChecklistForRoot(run.rootTaskId),
      instructions
    }
  }

  getRequest(input: { runId?: string; rootTaskId?: string }): DeliveryGateRequest | null {
    if (Boolean(input.runId) === Boolean(input.rootTaskId)) {
      throw new FlowTaskError('VALIDATION_FAILED', 'runId 与 rootTaskId 必须且只能提供一个')
    }
    let row: RunRow | null
    if (input.runId) {
      row = this.getRunRow(input.runId)
      const latest = this.latestRunRow(row.rootTaskId)
      if (!latest || latest.id !== row.id) {
        throw new FlowTaskError('DELIVERY_GATE_STALE', '该门禁运行已被更新的尝试取代')
      }
    } else if (input.rootTaskId) {
      row = this.latestRunRow(input.rootTaskId)
    } else {
      throw new FlowTaskError('VALIDATION_FAILED', '需要 runId 或 rootTaskId')
    }
    if (!row || row.status === 'stale') return null
    return this.buildRequest(row)
  }

  // ---------------------------------------------------------------------------
  // 外部验证提交（MCP/REST/UI）
  // ---------------------------------------------------------------------------

  private requireRunIdentityForSubmission(runId: string, snapshotHash: string): RunRow {
    const run = this.getRunRow(runId)
    if (run.cancelledAt) {
      throw new FlowTaskError('STATE_CONFLICT', '该门禁运行已被用户取消，不能继续提交证据')
    }
    const latest = this.latestRunRow(run.rootTaskId)
    if (!latest || latest.id !== run.id) throw new FlowTaskError('DELIVERY_GATE_STALE', '只能向最新门禁运行提交证据')
    if (run.status === 'stale' || run.invalidatedAt) {
      throw new FlowTaskError('DELIVERY_GATE_STALE', '该门禁运行已失效，必须重新验证')
    }
    if (run.snapshotHash !== snapshotHash) {
      throw new FlowTaskError('DELIVERY_GATE_STALE', '提交绑定的交付快照与当前门禁运行不一致')
    }
    const config = this.getConfigRow(run.rootTaskId)
    if (!config || config.policyVersion !== run.policyVersion) {
      throw new FlowTaskError('DELIVERY_GATE_STALE', '交付门禁策略已经变化，请等待新请求')
    }
    return run
  }

  private currentEvidenceForCheck(checkId: string): DeliveryGateEvidence[] {
    return this.ctx.db
      .select()
      .from(deliveryGateEvidence)
      .where(eq(deliveryGateEvidence.checkId, checkId))
      .orderBy(asc(deliveryGateEvidence.createdAt), asc(deliveryGateEvidence.id))
      .all()
      .map((row) => this.evidenceDto(row))
  }

  private updateCheckOutcome(
    check: CheckRow,
    outcome: DerivedCheckOutcome,
    wc: WriteContext,
    extra: { exitCode?: number | null; startedAt?: string | null; completedAt?: string | null } = {}
  ): CheckRow {
    const now = this.ctx.nowIso()
    const terminal = TERMINAL_CHECK_STATUSES.has(outcome.status)
    const patch = {
      status: outcome.status,
      evidenceType: outcome.evidenceType,
      summary: outcome.summary,
      details: outcome.details as never,
      completedAt: terminal ? (extra.completedAt ?? now) : null,
      ...(extra.exitCode !== undefined ? { exitCode: extra.exitCode } : {}),
      ...(extra.startedAt !== undefined ? { startedAt: extra.startedAt } : {})
    }
    const result = this.ctx.db
      .update(deliveryGateChecks)
      .set({ ...patch, revision: check.revision + 1 })
      .where(and(eq(deliveryGateChecks.id, check.id), eq(deliveryGateChecks.revision, check.revision)))
      .run()
    if (result.changes !== 1) throw new FlowTaskError('STATE_CONFLICT', '交付门禁检查项已被其他操作更新')
    Object.assign(check, patch, { revision: check.revision + 1 })
    writeAudit(this.ctx, {
      entityType: 'delivery_gate_check',
      entityId: check.id,
      action: 'delivery_gate.check_changed',
      summary: `${check.title} → ${outcome.status}：${outcome.summary ?? ''}`.slice(0, 500),
      before: null,
      after: { checkKey: check.checkKey, status: outcome.status, evidenceType: outcome.evidenceType },
      wc
    })
    this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.check_changed', wc.source, check.id, [
      this.getRunRow(check.runId).rootTaskId
    ])
    return check
  }

  private refreshEvidenceDrivenChecks(runId: string, wc: WriteContext): void {
    const checks = this.checksForRun(runId)
    for (const check of checks) {
      if (check.kind === 'core' || check.status === 'running') continue
      const evidence = this.currentEvidenceForCheck(check.id)
      const outcome = deriveCheckStatusFromEvidence(check.checkKey, evidence)
      const pinned =
        check.details?.code === 'configuration_missing' ||
        check.details?.code === 'optional_not_configured' ||
        check.details?.code === 'runner_interrupted' ||
        check.details?.code === 'cancelled'
      if (outcome.status === 'pending' && pinned) continue
      this.updateCheckOutcome(check, outcome, wc)
    }
  }

  private insertEvidence(params: {
    run: RunRow
    check: CheckRow
    source: string
    evidenceType: DeliveryEvidenceType
    content: Record<string, unknown>
    createdBy: string | null
    idempotencyKey: string
    wc: WriteContext
  }): EvidenceRow {
    const content = toJsonValue(params.content)
    const row: EvidenceRow = {
      id: newId(),
      runId: params.run.id,
      checkId: params.check.id,
      source: params.source,
      evidenceType: params.evidenceType,
      snapshotHash: params.run.snapshotHash,
      content,
      contentHash: hashJson(content),
      createdAt: this.ctx.nowIso(),
      valid: true,
      invalidatedAt: null,
      invalidatedReason: null,
      createdBy: params.createdBy,
      idempotencyKey: params.idempotencyKey
    }
    this.ctx.db.insert(deliveryGateEvidence).values(row).run()
    writeAudit(this.ctx, {
      entityType: 'delivery_gate_evidence',
      entityId: row.id,
      action: 'delivery_gate.evidence_added',
      summary: `${params.check.title} 新增 ${params.evidenceType} 证据`,
      before: null,
      after: {
        runId: row.runId,
        checkId: row.checkId,
        evidenceType: row.evidenceType,
        contentHash: row.contentHash
      },
      wc: params.wc
    })
    this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.evidence_changed', params.wc.source, row.id, [
      params.run.rootTaskId
    ])
    return row
  }

  private checkIdempotency(runId: string, keys: string[]): EvidenceRow | null {
    for (const key of keys) {
      const existing = this.ctx.db
        .select()
        .from(deliveryGateEvidence)
        .where(and(eq(deliveryGateEvidence.runId, runId), eq(deliveryGateEvidence.idempotencyKey, key)))
        .get()
      if (existing) return existing
    }
    return null
  }

  private validateRelatedTasks(rootTaskId: string, taskIds: string[]): void {
    if (taskIds.length === 0) return
    const subtree = new Set(getSubtreeIds(this.ctx, rootTaskId))
    if (taskIds.some((taskId) => !subtree.has(taskId))) {
      throw new FlowTaskError('VALIDATION_FAILED', '关联任务必须属于当前根任务子树')
    }
  }

  submitReview(input: SubmitDeliveryReviewInput, wc: WriteContext): DeliveryGateRunDetail {
    const parsed = SubmitDeliveryReviewInputSchema.parse(input)
    this.validateRelatedTasks(this.getRunRow(parsed.runId).rootTaskId, parsed.relatedTaskIds)
    let existingIdempotent = false
    this.ctx.runWrite(() => {
      const run = this.requireRunIdentityForSubmission(parsed.runId, parsed.snapshotHash)
      const checks = this.checksForRun(run.id)
      const targets = checks.filter(
        (check) => check.kind === 'ai_review' && (check.checkKey === 'code_review' || check.checkKey === 'requirement_coverage')
      )
      if (targets.length === 0) {
        throw new FlowTaskError('DELIVERY_GATE_FORBIDDEN', '当前运行未配置 AI 审查检查项')
      }
      const requirementAudit = this.auditRequirementCoverage(run.rootTaskId, parsed.review)
      const content = {
        report: parsed.review,
        relatedTaskIds: parsed.relatedTaskIds,
        filePaths: parsed.filePaths,
        requirementAudit,
        ...(parsed.summary ? { summary: parsed.summary } : {})
      }
      const existing = this.checkIdempotency(run.id, targets.map((check) => `${parsed.idempotencyKey}:${check.checkKey}`))
      if (existing) {
        if (existing.contentHash !== hashJson(toJsonValue(content))) {
          throw new FlowTaskError('DELIVERY_GATE_IDEMPOTENCY_CONFLICT', '相同幂等键被用于不同的审查提交')
        }
        existingIdempotent = true
        return
      }
      if (run.status !== 'validating') {
        throw new FlowTaskError('STATE_CONFLICT', '门禁验证尚未开始、已经结束或不可再提交证据')
      }
      for (const check of targets) {
        this.insertEvidence({
          run,
          check,
          source: wc.source,
          evidenceType: 'ai_review',
          content,
          createdBy: actorOf(wc),
          idempotencyKey: `${parsed.idempotencyKey}:${check.checkKey}`,
          wc
        })
      }
      this.refreshEvidenceDrivenChecks(run.id, wc)
    })
    if (!existingIdempotent) this.evaluateRun(parsed.runId, wc)
    return this.getRunDetail(parsed.runId)
  }

  submitCheckResult(input: SubmitDeliveryCheckResultInput, wc: WriteContext): DeliveryGateRunDetail {
    const parsed = SubmitDeliveryCheckResultInputSchema.parse(input)
    this.validateRelatedTasks(this.getRunRow(parsed.runId).rootTaskId, parsed.relatedTaskIds)
    let existingIdempotent = false
    this.ctx.runWrite(() => {
      const run = this.requireRunIdentityForSubmission(parsed.runId, parsed.snapshotHash)
      const check = this.checksForRun(run.id).find((item) => item.checkKey === parsed.checkKey)
      if (!check) throw new FlowTaskError('DELIVERY_GATE_FORBIDDEN', '该检查项不在当前门禁请求中')
      if (check.kind === 'core' || check.kind === 'runner' || check.kind === 'manual') {
        throw new FlowTaskError('DELIVERY_GATE_FORBIDDEN', '该检查项只能由 Core/Runner/桌面用户产生证据，外部 AI 不能提交')
      }
      if (check.kind === 'ai_review') {
        if (parsed.evidenceType !== 'ai_review' || !DeliveryGateReviewReportSchema.safeParse(parsed.report).success) {
          throw new FlowTaskError('VALIDATION_FAILED', 'ai_review 检查必须提交合规审查报告和 ai_review 证据类型')
        }
      } else if (check.kind === 'regression') {
        if (parsed.evidenceType !== 'regression' || !DeliveryGateBugfixReportSchema.safeParse(parsed.report).success) {
          throw new FlowTaskError('VALIDATION_FAILED', 'regression_test 必须提交合规 bugfix 报告和 regression 证据类型')
        }
      }
      const requirementAudit =
        check.kind === 'ai_review'
          ? this.auditRequirementCoverage(run.rootTaskId, DeliveryGateReviewReportSchema.parse(parsed.report))
          : undefined
      const content = {
        report: parsed.report,
        reportedStatus: parsed.reportedStatus,
        summary: parsed.summary ?? null,
        relatedTaskIds: parsed.relatedTaskIds,
        filePaths: parsed.filePaths,
        ...(requirementAudit ? { requirementAudit } : {})
      }
      const existing = this.checkIdempotency(run.id, [parsed.idempotencyKey])
      if (existing) {
        if (existing.contentHash !== hashJson(toJsonValue(content)) || existing.checkId !== check.id) {
          throw new FlowTaskError('DELIVERY_GATE_IDEMPOTENCY_CONFLICT', '相同幂等键被用于不同的检查结果提交')
        }
        existingIdempotent = true
        return
      }
      if (run.status !== 'validating') {
        throw new FlowTaskError('STATE_CONFLICT', '门禁验证尚未开始、已经结束或不可再提交证据')
      }
      this.insertEvidence({
        run,
        check,
        source: wc.source,
        evidenceType: parsed.evidenceType,
        content,
        createdBy: actorOf(wc),
        idempotencyKey: parsed.idempotencyKey,
        wc
      })
      this.refreshEvidenceDrivenChecks(run.id, wc)
    })
    if (!existingIdempotent) this.evaluateRun(parsed.runId, wc)
    return this.getRunDetail(parsed.runId)
  }

  submitManualReview(input: SubmitDeliveryManualReviewInput, wc: WriteContext): DeliveryGateRunDetail {
    this.requireUi(wc, '交付门禁人工审核')
    const parsed = SubmitDeliveryManualReviewInputSchema.parse(input)
    let duplicate = false
    this.ctx.runWrite(() => {
      const run = this.requireRunIdentityForSubmission(parsed.runId, parsed.snapshotHash)
      const idempotencyKey = parsed.idempotencyKey ?? `manual:${newId()}`
      const existing = this.checkIdempotency(run.id, [idempotencyKey])
      if (existing) {
        if (existing.contentHash !== hashJson(toJsonValue({ decision: parsed.decision, note: parsed.note }))) {
          throw new FlowTaskError('DELIVERY_GATE_IDEMPOTENCY_CONFLICT', '人工审核幂等键冲突')
        }
        duplicate = true
        return
      }
      if (run.status !== 'blocked' && run.status !== 'validating') {
        throw new FlowTaskError('STATE_CONFLICT', '当前门禁状态不接受人工审核')
      }
      const check = this.checksForRun(run.id).find((item) => item.checkKey === 'manual_review')
      if (!check) throw new FlowTaskError('DELIVERY_GATE_FORBIDDEN', '当前运行没有人工审核项')
      if (check.status === 'passed' || check.status === 'failed') {
        throw new FlowTaskError('STATE_CONFLICT', '人工审核项已经完成')
      }
      this.insertEvidence({
        run,
        check,
        source: 'ui',
        evidenceType: 'manual',
        content: { decision: parsed.decision, note: parsed.note },
        createdBy: actorOf(wc),
        idempotencyKey,
        wc
      })
      this.refreshEvidenceDrivenChecks(run.id, wc)
    })
    if (!duplicate) this.evaluateRun(parsed.runId, wc)
    return this.getRunDetail(parsed.runId)
  }

  // ---------------------------------------------------------------------------
  // 评估、失败修复与状态推进
  // ---------------------------------------------------------------------------

  private coreEvidenceForCheck(run: RunRow, check: CheckRow, facts: ReturnType<typeof computeCoreCheckFacts>): void {
    if (!isCoreCheckKey(check.checkKey)) return
    const fact = facts.facts[check.checkKey]
    this.updateCheckOutcome(
      check,
      {
        status: fact.status,
        evidenceType: 'acceptance',
        summary: fact.summary,
        details: fact.details
      },
      ENGINE_WC
    )
    const existing = this.currentEvidenceForCheck(check.id).find((item) => item.evidenceType === 'acceptance')
    const content = {
      checkKey: check.checkKey,
      result: fact.status,
      summary: fact.summary,
      details: fact.details
    }
    if (!existing) {
      this.insertEvidence({
        run,
        check,
        source: 'core',
        evidenceType: 'acceptance',
        content,
        createdBy: 'delivery-gate-evaluator',
        idempotencyKey: `core:${check.checkKey}:${run.snapshotHash}`,
        wc: ENGINE_WC
      })
    }
  }

  evaluateRun(runId: string, wc: WriteContext = ENGINE_WC): DeliveryGateEvaluation | null {
    let evaluation: DeliveryGateEvaluation | null = null
    let needsRepairs = false
    let needsSyncRoot: string | null = null
    this.ctx.runWrite(() => {
      let run = this.getRunRow(runId)
      if (run.status === 'stale' || run.cancelledAt) return
      if (run.status === 'requested' || run.status === 'pending') return
      if (run.status === 'failed' || run.status === 'repair_required') return
      const config = this.getConfigRow(run.rootTaskId)
      const facts = computeCoreCheckFacts(this.ctx, run.rootTaskId)
      const checks = this.checksForRun(run.id)
      for (const check of checks) {
        if (check.kind === 'core' && check.checkKey in facts.facts) {
          this.coreEvidenceForCheck(run, check, facts)
        }
      }
      this.refreshEvidenceDrivenChecks(run.id, wc)

      let snapshot: DeliverySnapshot | null
      try {
        snapshot = captureDeliverySnapshot(this.ctx, run.rootTaskId, run.policyJson)
      } catch {
        snapshot = null
      }
      const currentHash = snapshot ? snapshotHashOf(snapshot) : null
      const result = evaluateDeliveryGate({
        policy: run.policyJson,
        checks: this.checksForRun(run.id).map((row) => this.checkDto(row)),
        evidence: this.evidenceForRun(run.id).map((row) => this.evidenceDto(row)),
        snapshotHash: run.snapshotHash,
        currentSnapshotHash: currentHash,
        policyVersion: run.policyVersion,
        currentPolicyVersion: config?.policyVersion ?? -1,
        workspaceAvailable: snapshot?.workspaceAvailable ?? false,
        executions: this.ctx.db
          .select()
          .from(deliveryGateRunnerExecutions)
          .where(eq(deliveryGateRunnerExecutions.runId, run.id))
          .all()
          .map((row) => this.executionDto(row))
      })
      evaluation = result
      const now = this.ctx.nowIso()
      const snapshotCurrent = currentHash === run.snapshotHash && config?.policyVersion === run.policyVersion
      if (!snapshotCurrent) {
        const changed = currentHash !== run.snapshotHash
        this.invalidateRunInternal(run, changed ? 'snapshot_changed' : 'policy_changed', wc)
        needsSyncRoot = run.rootTaskId
        return
      }
      if (result.result === 'incomplete') {
        if (run.status === 'blocked') this.updateRunRow(run, { status: 'validating' }, wc, 'started', '阻塞条件处理后重新评估')
        return
      }
      if (result.result === 'passed') {
        if (run.status === 'blocked') {
          run = this.updateRunRow(run, { status: 'validating' }, wc, 'started', '阻塞条件处理后重新评估')
        }
        this.updateRunRow(
          run,
          { status: 'passed', outcome: 'passed', completedAt: now, invalidatedAt: null, invalidationReason: null },
          wc,
          'passed',
          '全部强制检查、证据和快照均通过交付门禁'
        )
        this.setTerminalLatch(run.rootTaskId, run.id, 'passed')
        return
      }
      if (result.result === 'failed') {
        if (run.status === 'blocked') {
          run = this.updateRunRow(run, { status: 'validating' }, wc, 'started', '阻塞条件处理后重新评估')
        }
        this.updateRunRow(
          run,
          { status: 'failed', outcome: 'failed', completedAt: now },
          wc,
          'failed',
          `交付门禁失败：${result.failedChecks.join(', ')}`
        )
        needsRepairs = true
        return
      }
      // blocked：已有阻塞态保持不变，不伪造完成时间；未阻塞的运行进入 blocked。
      if (run.status !== 'blocked') {
        run = this.updateRunRow(run, { status: 'validating' }, wc, 'started', '处理阻断条件后重新评估')
        this.updateRunRow(
          run,
          { status: 'blocked', outcome: 'blocked', completedAt: now },
          wc,
          'blocked',
          `交付门禁被阻断：${result.blockingReasons.map((reason) => reason.code).join(', ')}`
        )
      }
    })
    if (needsRepairs) this.prepareRepairsForRun(runId, wc)
    if (needsSyncRoot) {
      try {
        this.syncForRoot(needsSyncRoot, null, wc)
      } catch (error) {
        console.error('[flowtask] 门禁失效后重建验证请求失败:', error instanceof Error ? error.message : error)
      }
    }
    return evaluation
  }

  private pickRepairTask(run: RunRow, check: CheckRow): { taskId: string | null; filePaths: string[]; evidenceId: string | null } {
    const evidenceRows = this.ctx.db
      .select()
      .from(deliveryGateEvidence)
      .where(eq(deliveryGateEvidence.checkId, check.id))
      .orderBy(desc(deliveryGateEvidence.createdAt), desc(deliveryGateEvidence.id))
      .all()
    const subtree = new Set(getSubtreeIds(this.ctx, run.rootTaskId))
    let taskId: string | null = null
    let filePaths: string[] = []
    for (const row of evidenceRows) {
      const related = Array.isArray(row.content.relatedTaskIds)
        ? row.content.relatedTaskIds.filter((item): item is string => typeof item === 'string' && subtree.has(item))
        : []
      if (!taskId && related.length > 0) taskId = related[0] ?? null
      if (filePaths.length === 0 && Array.isArray(row.content.filePaths)) {
        filePaths = row.content.filePaths.filter((item): item is string => typeof item === 'string')
      }
    }
    const failedEvidence = evidenceRows.find((row) => row.valid) ?? evidenceRows[0] ?? null
    return { taskId, filePaths, evidenceId: failedEvidence?.id ?? null }
  }

  private prepareRepairsForRun(runId: string, wc: WriteContext): void {
    this.ctx.runWrite(() => {
      const run = this.getRunRow(runId)
      if (run.status !== 'failed' && run.status !== 'repair_required') return
      const checks = this.checksForRun(run.id)
      const failedChecks = checks.filter((check) => check.required && check.status === 'failed')
      for (const check of failedChecks) {
        const existing = this.ctx.db
          .select()
          .from(deliveryGateRepairs)
          .where(and(eq(deliveryGateRepairs.runId, run.id), eq(deliveryGateRepairs.checkId, check.id)))
          .get()
        if (existing) continue
        const related = this.pickRepairTask(run, check)
        const tasks = new TasksService(this.ctx)
        const issues = new IssuesService(this.ctx)
        let targetTaskId = related.taskId
        let wasTaskCreated = false
        if (!targetTaskId || !getTaskById(this.ctx, targetTaskId)) {
          const title = `[交付门禁] 修复：${check.title}`.slice(0, 500)
          const description = [
            `交付门禁第 ${run.attempt} 次运行未通过检查 ${check.checkKey}（${check.title}）。`,
            `失败摘要：${check.summary ?? '无'}`,
            `快照：${run.snapshotHash}`,
            `该任务由 FCVM 自动创建用于修复；请完成修复并通过任务/问题验收后重新等待门禁验证。`
          ].join('\n')
          const task = tasks.create(
            { title, description, parentId: run.rootTaskId, priority: 'high', tags: ['delivery-gate-repair'] },
            wc
          )
          targetTaskId = task.id
          wasTaskCreated = true
        }
        const failedEvidenceId = related.evidenceId
        const description = [
          `交付门禁检查失败：${check.checkKey}（${check.title}）`,
          `摘要：${check.summary ?? '无'}`,
          `运行：${run.id}，attempt ${run.attempt}，snapshot ${run.snapshotHash}`,
          `失败证据：${failedEvidenceId ?? '无'}`,
          `要求：修复失败项并重新完成对应任务/问题验收，随后交付门禁会以新快照重新验证。`
        ].join('\n')
        const issue = issues.create(
          {
            taskId: targetTaskId,
            title: `[交付门禁] ${check.title}`.slice(0, 500),
            description: description.slice(0, 20000),
            severity: 'normal',
            acceptanceMode: 'ai_self'
          },
          wc
        )
        this.ctx.db
          .insert(deliveryGateRepairs)
          .values({
            id: newId(),
            runId: run.id,
            checkId: check.id,
            rootTaskId: run.rootTaskId,
            targetTaskId,
            issueId: issue.id,
            failedEvidenceId,
            filePaths: related.filePaths.slice(0, 100),
            description: description.slice(0, 20000),
            wasTaskCreated,
            createdAt: this.ctx.nowIso()
          })
          .run()
      }
      if (run.status === 'failed' && failedChecks.length > 0) {
        this.updateRunRow(
          run,
          { status: 'repair_required' },
          wc,
          'repair_required',
          '已生成修复要求并关联任务/问题，等待修复后重新验证'
        )
      }
    })
  }

  // ---------------------------------------------------------------------------
  // Runner 调度与结果回写
  // ---------------------------------------------------------------------------

  async startValidation(runId: string, wc: WriteContext): Promise<DeliveryGateRunDetail> {
    let effectiveRunId = runId
    this.ctx.runWrite(() => {
      const run = this.getRunRow(runId)
      const latest = this.latestRunRow(run.rootTaskId)
      if (!latest || latest.id !== run.id) throw new FlowTaskError('DELIVERY_GATE_STALE', '该门禁运行已被取代')
      if (run.status === 'stale') throw new FlowTaskError('DELIVERY_GATE_STALE', '该门禁运行已失效')
      if (run.status !== 'requested' && run.status !== 'validating') {
        throw new FlowTaskError('STATE_CONFLICT', '只有请求中的门禁运行可以开始验证')
      }
      const current = this.syncForRoot(run.rootTaskId, run.sessionId, wc)
      if (!current || current.id !== run.id || current.status !== 'requested') {
        effectiveRunId = current?.id ?? run.id
        return
      }
      const now = this.ctx.nowIso()
      this.updateRunRow(
        run,
        { status: 'validating', startedAt: run.startedAt ?? now, completedAt: null },
        wc,
        'started',
        '开始交付验证'
      )
    })
    this.advanceValidation(effectiveRunId, wc)
    return this.getRunDetail(effectiveRunId)
  }

  private advanceValidation(runId: string, wc: WriteContext): void {
    let job: {
      executionId: string
      runId: string
      command: DeliveryRunnerCommand
      workspaceRoot: string
    } | null = null
    let shouldEvaluate = false
    this.ctx.runWrite(() => {
      const run = this.getRunRow(runId)
      if (run.status !== 'validating') return
      const checks = this.checksForRun(run.id)
      if (checks.some((check) => check.status === 'running')) return
      for (const check of checks) {
        if (check.status !== 'pending' || !['runner', 'regression'].includes(check.kind)) continue
        const hasExecution = this.ctx.db
          .select({ id: deliveryGateRunnerExecutions.id })
          .from(deliveryGateRunnerExecutions)
          .where(
            and(
              eq(deliveryGateRunnerExecutions.runId, run.id),
              eq(deliveryGateRunnerExecutions.checkId, check.id)
            )
          )
          .get()
        // regression_test 在命令成功后仍在等待结构化报告，状态可以暂时是 pending；
        // 已有 execution 就绝不再重复执行同一命令。重验必须走新 attempt/新 execution。
        if (hasExecution) continue
        const command = getCommandForCheck(run.policyJson, check.checkKey)
        if (!command) continue
        const workspaceRoot = run.policyJson.workspaceRoot
        if (!workspaceRoot) continue
        const executionId = newId()
        const now = this.ctx.nowIso()
        const result = this.ctx.db
          .update(deliveryGateChecks)
          .set({ status: 'running', startedAt: now, completedAt: null, summary: '命令开始执行', details: { executionId }, revision: check.revision + 1 })
          .where(and(eq(deliveryGateChecks.id, check.id), eq(deliveryGateChecks.revision, check.revision)))
          .run()
        if (result.changes !== 1) throw new FlowTaskError('STATE_CONFLICT', '检查项状态冲突')
        this.ctx.db
          .insert(deliveryGateRunnerExecutions)
          .values({
            id: executionId,
            runId: run.id,
            checkId: check.id,
            snapshotHash: run.snapshotHash,
            commandFingerprint: commandFingerprint(command),
            status: 'running',
            exitCode: null,
            timedOut: false,
            cancelled: false,
            stdoutHash: null,
            stderrHash: null,
            stdoutBytes: 0,
            stderrBytes: 0,
            outputLocation: null,
            environment: { platform: process.platform, arch: process.arch, checkKey: check.checkKey },
            errorSummary: null,
            startedAt: now,
            completedAt: null,
            createdAt: now
          })
          .run()
        writeAudit(this.ctx, {
          entityType: 'delivery_gate_check',
          entityId: check.id,
          action: 'delivery_gate.check_started',
          summary: `开始执行 ${check.title}`,
          before: { status: check.status },
          after: { status: 'running', executionId },
          wc
        })
        this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.check_changed', wc.source, check.id, [
          run.rootTaskId
        ])
        job = { executionId, runId: run.id, command, workspaceRoot }
        return
      }
      shouldEvaluate = true
    })
    if (job) {
      const startedJob = job as { executionId: string; runId: string; command: DeliveryRunnerCommand; workspaceRoot: string }
      void this.runner
        .run({
          executionId: startedJob.executionId,
          runId: startedJob.runId,
          command: startedJob.command,
          workspaceRoot: startedJob.workspaceRoot,
          beforeStart: () => {
            const run = this.getRunRow(startedJob.runId)
            if (run.status !== 'validating') return false
            const current = this.syncForRoot(run.rootTaskId, run.sessionId, ENGINE_WC)
            return current?.id === run.id && current.status === 'validating' && current.snapshot.workspaceAvailable
          }
        })
        .then((outcome) => this.completeRunnerExecution(startedJob.executionId, outcome))
        .catch((error) => {
          const now = this.ctx.nowIso()
          this.completeRunnerExecution(startedJob.executionId, {
            status: 'spawn_failed',
            exitCode: null,
            timedOut: false,
            cancelled: false,
            stdoutHash: '', stderrHash: '',
            stdoutBytes: 0, stderrBytes: 0,
            stdoutTruncated: false, stderrTruncated: false,
            outputLocation: null,
            environment: {},
            errorSummary: error instanceof Error ? error.message : String(error),
            startedAt: now,
            completedAt: now
          })
        })
    } else if (shouldEvaluate) {
      this.evaluateRun(runId, wc)
    }
  }

  private completeRunnerExecution(executionId: string, outcome: DeliveryRunnerOutcome): void {
    if (this.disposed) return
    let advanceRunId: string | null = null
    let syncRootId: string | null = null
    try {
      this.ctx.runWrite(() => {
        const execution = this.ctx.db
          .select()
          .from(deliveryGateRunnerExecutions)
          .where(eq(deliveryGateRunnerExecutions.id, executionId))
          .get()
        if (!execution || execution.status !== 'running') return
        const now = this.ctx.nowIso()
        this.ctx.db
          .update(deliveryGateRunnerExecutions)
          .set({
            status: outcome.status,
            exitCode: outcome.exitCode,
            timedOut: outcome.timedOut,
            cancelled: outcome.cancelled,
            stdoutHash: outcome.stdoutHash,
            stderrHash: outcome.stderrHash,
            stdoutBytes: outcome.stdoutBytes,
            stderrBytes: outcome.stderrBytes,
            outputLocation: outcome.outputLocation,
            environment: {
              ...outcome.environment,
              stdoutTruncated: outcome.stdoutTruncated,
              stderrTruncated: outcome.stderrTruncated
            },
            errorSummary: outcome.errorSummary,
            completedAt: outcome.completedAt || now
          })
          .where(eq(deliveryGateRunnerExecutions.id, executionId))
          .run()

        const run = this.getRunRow(execution.runId)
        if (run.status !== 'validating' || run.invalidatedAt) return
        const check = this.ctx.db.select().from(deliveryGateChecks).where(eq(deliveryGateChecks.id, execution.checkId)).get()
        if (!check) return
        let current: DeliverySnapshot | null
        try {
          current = captureDeliverySnapshot(this.ctx, run.rootTaskId, run.policyJson)
        } catch {
          current = null
        }
        const config = this.getConfigRow(run.rootTaskId)
        if (!current?.workspaceAvailable || snapshotHashOf(current) !== run.snapshotHash || config?.policyVersion !== run.policyVersion) {
          this.invalidateRunInternal(run, current && snapshotHashOf(current) !== run.snapshotHash ? 'snapshot_changed' : 'policy_changed', ENGINE_WC)
          syncRootId = run.rootTaskId
          return
        }
        const content = {
          executionId,
          commandFingerprint: execution.commandFingerprint,
          snapshotHash: run.snapshotHash,
          status: outcome.status,
          exitCode: outcome.exitCode,
          timedOut: outcome.timedOut,
          cancelled: outcome.cancelled,
          stdoutHash: outcome.stdoutHash,
          stderrHash: outcome.stderrHash,
          stdoutBytes: outcome.stdoutBytes,
          stderrBytes: outcome.stderrBytes
        }
        this.insertEvidence({
          run,
          check,
          source: 'delivery_runner',
          evidenceType: 'deterministic',
          content,
          createdBy: 'delivery-runner',
          idempotencyKey: `runner:${executionId}`,
          wc: ENGINE_WC
        })
        const evidence = this.currentEvidenceForCheck(check.id)
        const derived = deriveCheckStatusFromEvidence(check.checkKey, evidence)
        this.updateCheckOutcome(check, derived, ENGINE_WC, {
          exitCode: outcome.exitCode,
          completedAt: outcome.completedAt || now
        })
        advanceRunId = run.id
      })
    } catch (error) {
      console.error('[flowtask] 回写 DeliveryRunner 结果失败:', error instanceof Error ? error.message : error)
    }
    if (syncRootId) {
      try {
        this.syncForRoot(syncRootId, null, ENGINE_WC)
      } catch (error) {
        console.error('[flowtask] 门禁快照失效后同步失败:', error instanceof Error ? error.message : error)
      }
    } else if (advanceRunId) {
      this.advanceValidation(advanceRunId, ENGINE_WC)
    }
  }

  // ---------------------------------------------------------------------------
  // 取消、重试、日志、恢复
  // ---------------------------------------------------------------------------

  cancelValidation(runId: string, wc: WriteContext): DeliveryGateRunDetail {
    this.ctx.runWrite(() => {
      const run = this.getRunRow(runId)
      if (run.status !== 'requested' && run.status !== 'validating') {
        throw new FlowTaskError('STATE_CONFLICT', '当前门禁状态不能被取消')
      }
      const now = this.ctx.nowIso()
      const checks = this.checksForRun(run.id)
      for (const check of checks) {
        if (check.status === 'pending' || check.status === 'running') {
          this.updateCheckOutcome(
            check,
            { status: 'blocked', evidenceType: check.evidenceType, summary: '验证被用户取消', details: { code: 'cancelled' } },
            wc,
            { completedAt: now }
          )
        }
      }
      this.updateRunRow(
        run,
        { status: 'blocked', outcome: 'blocked', completedAt: now, cancelledAt: now },
        wc,
        'blocked',
        '交付验证被取消，未通过门禁'
      )
      this.setTerminalLatch(run.rootTaskId, run.id, 'cancelled')
      this.runner.cancelRun(run.id)
    })
    return this.getRunDetail(runId)
  }

  retryRun(runId: string, wc: WriteContext): DeliveryGateRunDetail {
    this.requireUi(wc, '重新验证交付门禁')
    let newRunId: string | null = null
    this.ctx.runWrite(() => {
      const run = this.getRunRow(runId)
      if (run.status !== 'blocked' && run.status !== 'repair_required' && run.status !== 'stale') {
        throw new FlowTaskError('STATE_CONFLICT', '只有阻塞、需重验或待修复的门禁才能重新验证')
      }
      const latest = this.latestRunRow(run.rootTaskId)
      if (!latest || latest.id !== run.id) throw new FlowTaskError('DELIVERY_GATE_STALE', '只能重试最新门禁运行')
      const readiness = this.workReadiness(run.rootTaskId)
      if (!readiness.ready) {
        throw new FlowTaskError('STATE_CONFLICT', `当前工作尚未达到重新验证条件：${readiness.reasons.join('；')}`)
      }
      this.invalidateRunInternal(run, 'manual_retry', wc)
      this.clearTerminalLatch(run.rootTaskId)
      const synced = this.syncForRoot(run.rootTaskId, run.sessionId, wc)
      if (!synced) throw new FlowTaskError('STATE_CONFLICT', '未生成新的交付验证请求')
      newRunId = synced.id
    })
    if (!newRunId) throw new FlowTaskError('STATE_CONFLICT', '未生成新的交付验证请求')
    return this.getRunDetail(newRunId)
  }

  getExecutionLog(executionId: string): DeliveryGateExecutionLog {
    const execution = this.ctx.db
      .select()
      .from(deliveryGateRunnerExecutions)
      .where(eq(deliveryGateRunnerExecutions.id, executionId))
      .get()
    if (!execution) throw new FlowTaskError('NOT_FOUND', '执行记录不存在')
    const directory = runnerLogDirectory(this.ctx.dataDir, execution.runId, execution.id)
    const read = (name: string): { text: string; truncated: boolean } => {
      try {
        const buffer = fs.readFileSync(path.join(directory, name))
        const slice = buffer.subarray(0, MAX_LOG_RESPONSE_BYTES)
        return { text: slice.toString('utf8'), truncated: buffer.length > MAX_LOG_RESPONSE_BYTES }
      } catch {
        return { text: '', truncated: false }
      }
    }
    const stdout = read('stdout.log')
    const stderr = read('stderr.log')
    return {
      executionId,
      stdout: stdout.text,
      stderr: stderr.text,
      stdoutTruncated: stdout.truncated || execution.environment.stdoutTruncated === true,
      stderrTruncated: stderr.truncated || execution.environment.stderrTruncated === true
    }
  }

  recover(): void {
    if (this.recovering) return
    this.recovering = true
    const evaluateAfter: string[] = []
    try {
      const rows = this.ctx.db.select().from(deliveryGateRuns).all()
      for (const row0 of rows) {
        try {
          this.ctx.runWrite(() => {
            const run = this.getRunRow(row0.id)
            const now = this.ctx.nowIso()
            const executions = this.ctx.db
              .select()
              .from(deliveryGateRunnerExecutions)
              .where(eq(deliveryGateRunnerExecutions.runId, run.id))
              .all()
            const runningExecutions = executions.filter((item) => item.status === 'running')
            if (runningExecutions.length > 0) {
              for (const execution of runningExecutions) {
                this.ctx.db
                  .update(deliveryGateRunnerExecutions)
                  .set({ status: 'interrupted', completedAt: now, errorSummary: '应用重启，执行中断，不视为通过' })
                  .where(eq(deliveryGateRunnerExecutions.id, execution.id))
                  .run()
              }
              for (const check of this.checksForRun(run.id)) {
                const interruptedCheck = runningExecutions.some((execution) => execution.checkId === check.id)
                if (check.status === 'running' && interruptedCheck) {
                  this.updateCheckOutcome(
                    check,
                    {
                      status: 'blocked',
                      evidenceType: check.evidenceType,
                      summary: '执行因应用重启中断，需要重新验证',
                      details: { code: 'runner_interrupted' }
                    },
                    ENGINE_WC,
                    { completedAt: now }
                  )
                }
              }
              this.ctx.emitEvent('delivery_gate.changed', 'delivery_gate.interrupted', ENGINE_WC.source, run.id, [
                run.rootTaskId
              ])
              if (run.status === 'validating') {
                this.updateRunRow(
                  run,
                  { status: 'blocked', outcome: 'blocked', completedAt: now },
                  ENGINE_WC,
                  'blocked',
                  '启动恢复：验证执行中断，已阻断，绝不视为通过'
                )
                return
              }
            }
            if (run.status === 'stale') return
            if (run.status === 'pending') {
              this.updateRunRow(run, { status: 'requested' }, ENGINE_WC, 'requested', '启动恢复：将待请求运行恢复为请求中')
              return
            }
            if (run.status === 'validating') {
              const checks = this.checksForRun(run.id)
              const unstartedRunnerChecks = checks.filter(
                (check) =>
                  check.status === 'pending' && (check.kind === 'runner' || check.kind === 'regression')
              )
              if (unstartedRunnerChecks.length > 0) {
                for (const check of unstartedRunnerChecks) {
                  this.updateCheckOutcome(
                    check,
                    {
                      status: 'blocked',
                      evidenceType: check.evidenceType,
                      summary: '应用重启时该验证命令尚未启动，需要重新验证',
                      details: { code: 'runner_interrupted' }
                    },
                    ENGINE_WC,
                    { completedAt: now }
                  )
                }
                this.updateRunRow(
                  run,
                  { status: 'blocked', outcome: 'blocked', completedAt: now },
                  ENGINE_WC,
                  'blocked',
                  '启动恢复：存在未启动的验证命令，已阻断，需重新验证'
                )
                this.ctx.emitEvent(
                  'delivery_gate.changed',
                  'delivery_gate.interrupted',
                  ENGINE_WC.source,
                  run.id,
                  [run.rootTaskId]
                )
                return
              }
              // 没有运行中或待启动的 Runner 检查时，只是等待 AI/人工证据；
              // 若所有检查已终态（崩溃发生在最后一次评估前），离开本事务后重新评估。
              if (!checks.some((check) => check.status === 'pending' || check.status === 'running')) {
                evaluateAfter.push(run.id)
              }
              return
            }
            if (run.status === 'passed') {
              const config = this.getConfigRow(run.rootTaskId)
              if (!config || config.policyVersion !== run.policyVersion) {
                this.invalidateRunInternal(run, 'policy_changed', ENGINE_WC)
                return
              }
              let snapshot: DeliverySnapshot | null
              try {
                snapshot = captureDeliverySnapshot(this.ctx, run.rootTaskId, run.policyJson)
              } catch {
                snapshot = null
              }
              if (!snapshot || snapshotHashOf(snapshot) !== run.snapshotHash) {
                this.invalidateRunInternal(run, snapshot ? 'snapshot_changed' : 'snapshot_unavailable', ENGINE_WC)
              }
              return
            }
            if (run.status === 'failed' || run.status === 'repair_required') {
              this.prepareRepairsForRun(run.id, ENGINE_WC)
            }
            void run
          })
        } catch (error) {
          console.error(`[flowtask] 门禁运行 ${row0.id} 启动恢复失败:`, error instanceof Error ? error.message : error)
        }
      }
      for (const runId of evaluateAfter) {
        try {
          this.evaluateRun(runId, ENGINE_WC)
        } catch (error) {
          console.error(
            `[flowtask] 门禁运行 ${runId} 恢复后重新评估失败:`,
            error instanceof Error ? error.message : error
          )
        }
      }
      this.reconcileAll(ENGINE_WC)
      const requested = this.ctx.db
        .select({ id: deliveryGateRuns.id })
        .from(deliveryGateRuns)
        .where(eq(deliveryGateRuns.status, 'requested'))
        .all()
      for (const row of requested) this.scheduleAutoStart(row.id)
    } finally {
      this.recovering = false
    }
  }
}

export interface DeliveryGatePortal {
  getPolicy(rootTaskId: string): DeliveryPolicy | null
  resolveGateRootId(taskId: string): string
  getCognitiveSummary(rootTaskId: string): CognitiveDeliveryGateSummary
  assertCompletionAllowed(rootTaskId: string, sessionId?: string | null): void
  syncForRoot(rootTaskId: string, sessionId?: string | null, wc?: WriteContext): DeliveryGateRunDetail | null
}
