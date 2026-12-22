import { createHash } from 'node:crypto'
import { and, asc, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import {
  COGNITIVE_SCHEMA_VERSION,
  decodeCursor,
  encodeCursor,
  type CognitiveAutomationJob,
  type CognitiveAutomationMode,
  type CognitiveActionResult,
  type CognitiveCheckpoint,
  type CognitiveControlState,
  type CognitiveCycle,
  type CognitiveDecisionRecord,
  type CognitiveEvaluation,
  type CognitiveExecution,
  type CognitiveGuidance,
  type CognitiveGoalSnapshot,
  type CognitiveGoalPhase,
  type CognitiveInnerLoop,
  type CognitivePerception,
  type CognitiveRootControl,
  type CognitiveSession,
  type CognitiveSessionController,
  type CognitiveSessionDetail,
  type CognitiveSessionOrigin,
  type CognitiveSessionStatus,
  type CognitiveSignal,
  type CognitiveSignalKind,
  type CognitiveSignalValue,
  type CognitiveStatePayload,
  type CognitiveStateRow,
  type CognitiveTaskFacts,
  type CognitiveTriggerKind,
  type CognitiveVerify,
  type CognitiveVerifyCheck,
  type CreateCognitiveSessionInput,
  type DomainEvent,
  type ListCognitiveRecordsInput,
  type ListCognitiveAutomationJobsInput,
  type ListCognitiveSessionsInput,
  type PageResult,
  type RearmCognitiveAutomationInput,
  type SetCognitiveRootModeInput,
  type WriteContext
} from '@flowtask/contracts'
import type { ConfigStore } from '../../config-store'
import type { CoreContext } from '../../context'
import { FlowTaskError } from '../../errors'
import {
  acceptanceCriteria,
  acceptanceSubmissions,
  cognitiveAutomationJobs,
  cognitiveCheckpoints,
  cognitiveCycles,
  cognitiveDecisions,
  cognitiveRootControls,
  cognitiveSessions,
  cognitiveSignals,
  cognitiveStates,
  cognitiveTriggerOutbox,
  evidence,
  issues,
  taskDependencies,
  taskGitCommits,
  tasks
} from '../../db/schema'
import { decodeListCursor, encodeListCursor, newId } from '../../util'
import { getSubtreeIds, getTaskOrThrow, writeAudit } from '../shared'
import { findNextTask } from '../scheduler'
import { evaluatePerception, perceptionFingerprint } from './evaluate'
import { decideCognitive, type CognitiveDecisionOutcome } from './decide'
import { resolveCognitivePolicy } from './policy'
import { emptyRetryEntry, retryLedgerForState } from './retry'
import {
  COGNITIVE_AUTOMATION_LIMITS,
  automationReasonText,
  automationRetryDelayMs,
  decideAutoRegistration,
  isTerminalCognitiveStatus,
  type AutomationSessionFact
} from './automation'
import type { DeliveryGatePortal } from '../delivery-gate'

const MAX_CHECKPOINTS = 100
/** 每会话保留的最新认知周期数；更早的周期级联清理其决策/信号/cycle 检查点。 */
export const MAX_RETAINED_CYCLES_PER_SESSION = 500
const RELEVANT_DOMAIN_EVENTS = new Set<string>([
  'tasks.changed',
  'issues.changed',
  'evidence.changed',
  'git.changed',
  'delivery_gate.changed'
])

type SessionRow = typeof cognitiveSessions.$inferSelect
type StateRow = typeof cognitiveStates.$inferSelect
type CycleRow = typeof cognitiveCycles.$inferSelect

export interface CognitiveTrigger {
  kind: CognitiveTriggerKind
  key: string
  detail?: string | null
  eventType?: string
  eventTypes?: string[]
}

export interface CognitiveCycleOutcome {
  cycle: CognitiveCycle
  decision: CognitiveDecisionRecord
}

const ENGINE_WC: WriteContext = { source: 'fcvm', actor: 'cognitive-engine' }
const MCP_AUTO_WC: WriteContext = { source: 'fcvm', actor: 'mcp-auto' }

function assertFcvmContext(wc: WriteContext): void {
  if (wc.source !== 'fcvm') {
    throw new FlowTaskError('FORBIDDEN', '认知服务只接受 FCVM 内部写上下文')
  }
}

function normalizeTriggerKey(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) throw new FlowTaskError('VALIDATION_FAILED', '认知触发键不能为空')
  if (trimmed.length <= 500) return trimmed
  return `sha256:${createHash('sha256').update(trimmed).digest('hex')}`
}

function maxIso(values: Array<string | null | undefined>): string | null {
  let result: string | null = null
  let resultMs = Number.NEGATIVE_INFINITY
  for (const value of values) {
    if (!value) continue
    const ms = Date.parse(value)
    if (Number.isNaN(ms) || ms <= resultMs) continue
    result = value
    resultMs = ms
  }
  return result
}

/**
 * 稳定事件标识。新事件用 CoreContext.emitEvent 生成的 UUID；
 * 仅为测试/旧式手写事件保留旧复合键的兜底。
 */
function eventIdentity(event: DomainEvent): string {
  if (typeof event.id === 'string' && event.id.length > 0) return event.id
  return `legacy:${event.type}:${event.action}:${event.entityId ?? '-'}:${event.createdAt}:${event.source}`
}

function deriveInnerLoop(
  perception: CognitivePerception,
  evaluation: CognitiveEvaluation,
  previousState: CognitiveStatePayload | null,
  nowIso: string
): CognitiveInnerLoop {
  const activeTask = perception.nextTask
    ? (perception.tasks.find((task) => task.id === perception.nextTask?.taskId) ?? null)
    : null
  const sameTask = activeTask !== null && previousState?.execution.currentTaskId === activeTask.id
  const attempt = activeTask
    ? sameTask
      ? previousState!.execution.innerLoop.attempt
      : 1
    : (previousState?.execution.innerLoop.attempt ?? 1)
  let state: CognitiveInnerLoop['state']
  let detail: string | null
  if (!perception.rootExists) {
    state = 'failed'
    detail = '根任务缺失'
  } else if (evaluation.success) {
    state = 'completed'
    detail = '目标达成'
  } else if (activeTask) {
    const latestFailed = activeTask.latestSubmission !== null && !activeTask.latestSubmission.passed
    if (latestFailed) {
      state = 'feedback'
      detail = '最近一次验收未通过，等待修复或重试'
    } else if (activeTask.status === 'in_progress') {
      state = 'executing'
      detail = '外部执行者执行中'
    } else {
      state = 'ready'
      detail = '等待外部执行者领取'
    }
  } else {
    state = evaluation.blocked ? 'blocked' : 'idle'
    detail = evaluation.blocked ? '当前无可执行任务' : null
  }
  return {
    schemaVersion: COGNITIVE_SCHEMA_VERSION,
    state,
    attempt,
    taskId: activeTask?.id ?? null,
    taskTitle: activeTask?.title ?? null,
    detail,
    updatedAt: nowIso
  }
}

function buildSignalsForEvaluation(
  evaluation: CognitiveEvaluation,
  execution: CognitiveExecution
): Array<{ kind: CognitiveSignalKind; value: CognitiveSignalValue }> {
  return [
    { kind: 'progress', value: { ...evaluation.progress } },
    { kind: 'dependency', value: { ...evaluation.dependencyHealth } },
    { kind: 'acceptance', value: { ...evaluation.acceptanceHealth } },
    { kind: 'evidence', value: { ...evaluation.evidenceCoverage } },
    { kind: 'manual_review', value: { ...evaluation.manualReview } },
    {
      kind: 'failure',
      value: {
        schemaVersion: COGNITIVE_SCHEMA_VERSION,
        consecutiveFailures: evaluation.consecutiveFailures,
        tasksWithFailedAcceptance: evaluation.acceptanceHealth.tasksWithFailedAcceptance
      }
    },
    {
      kind: 'retry',
      value: {
        schemaVersion: COGNITIVE_SCHEMA_VERSION,
        retriesUsed: execution.retriesUsed,
        maxRetries: execution.maxRetries,
        nextRetryAt: execution.nextRetryAt
      }
    },
    { kind: 'stall', value: { ...evaluation.stagnation } },
    {
      kind: 'risk',
      value: {
        schemaVersion: COGNITIVE_SCHEMA_VERSION,
        riskLevel: evaluation.riskLevel,
        stability: evaluation.stability,
        momentum: evaluation.momentum
      }
    }
  ]
}

function statusAfterDecision(outcome: CognitiveDecisionOutcome): CognitiveSessionStatus {
  if (outcome.decision === 'continue' || outcome.decision === 'reassess') return 'running'
  if (outcome.decision === 'wait' || outcome.decision === 'retry') return 'waiting'
  if (outcome.decision === 'escalate') return 'escalated'
  if (outcome.decision === 'complete') return 'completed'
  return outcome.haltStatus ?? 'halted'
}

function isTerminalStatus(status: CognitiveSessionStatus): boolean {
  return isTerminalCognitiveStatus(status)
}

export class CognitiveService {
  constructor(
    private readonly ctx: CoreContext,
    private readonly configStore: ConfigStore,
    private readonly deliveryGate?: DeliveryGatePortal
  ) {}

  // ---------------------------------------------------------------------------
  // 查询
  // ---------------------------------------------------------------------------

  listSessions(input: ListCognitiveSessionsInput = {}): PageResult<CognitiveSession> {
    const conditions: SQL[] = []
    if (input.status) conditions.push(eq(cognitiveSessions.status, input.status))
    if (input.rootTaskId) conditions.push(eq(cognitiveSessions.rootTaskId, input.rootTaskId))
    if (input.origin) conditions.push(eq(cognitiveSessions.origin, input.origin))
    if (input.controller) conditions.push(eq(cognitiveSessions.controller, input.controller))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(cognitiveSessions.createdAt, cursor.createdAt),
        and(
          eq(cognitiveSessions.createdAt, cursor.createdAt),
          lt(cognitiveSessions.id, cursor.id)
        )
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(cognitiveSessions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(cognitiveSessions.createdAt), desc(cognitiveSessions.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page,
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  getSession(sessionId: string): CognitiveSessionDetail {
    return this.getSessionInternal(sessionId)
  }

  /**
   * 只读建议：在 taskId 的祖先任务（含自身）中找最近更新的活跃认知会话
   * （running/waiting/escalated），返回最后一次周期的决策理由与等待原因。
   * 不写库、不推进周期；无会话或无状态/决策时返回 null。
   */
  guidanceForTask(taskId: string): CognitiveGuidance | null {
    const allTasks = this.ctx.db
      .select({ id: tasks.id, parentId: tasks.parentId })
      .from(tasks)
      .all()
    const parentById = new Map(allTasks.map((task) => [task.id, task.parentId]))
    const ancestors = new Set<string>()
    let current: string | null | undefined = taskId
    while (current && !ancestors.has(current)) {
      ancestors.add(current)
      current = parentById.get(current) ?? null
    }
    const sessions = this.ctx.db
      .select()
      .from(cognitiveSessions)
      .where(inArray(cognitiveSessions.status, ['running', 'waiting', 'escalated']))
      .orderBy(desc(cognitiveSessions.updatedAt), desc(cognitiveSessions.id))
      .all()
    const session = sessions.find((row) => ancestors.has(row.rootTaskId))
    if (!session) return null
    const stateRow = this.getStateRow(session.id)
    const control = stateRow?.state.control
    if (!stateRow || !control?.lastDecision || !control.lastCycleId) return null
    const cycle = this.ctx.db
      .select()
      .from(cognitiveCycles)
      .where(eq(cognitiveCycles.id, control.lastCycleId))
      .get()
    if (!cycle?.decisionId) return null
    const decision = this.ctx.db
      .select()
      .from(cognitiveDecisions)
      .where(eq(cognitiveDecisions.id, cycle.decisionId))
      .get()
    if (!decision) return null
    const rootControl = this.ctx.db
      .select({ mode: cognitiveRootControls.mode })
      .from(cognitiveRootControls)
      .where(eq(cognitiveRootControls.rootTaskId, session.rootTaskId))
      .get()
    return {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      sessionId: session.id,
      sessionStatus: session.status,
      decision: decision.decision,
      reasonCode: decision.reasonCode,
      reason: decision.reason,
      taskId: decision.taskId,
      waitReason: control.waitReason,
      waitReasonText: control.waitReasonText,
      wakeAt: control.wakeAt,
      requiresHuman: control.requiresHuman,
      controller: session.controller,
      automationMode: rootControl?.mode ?? 'auto',
      goalEpoch: session.goalEpoch
    }
  }

  listCycles(input: ListCognitiveRecordsInput): PageResult<CognitiveCycle> {
    this.getSessionRow(input.sessionId)
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    let cursorSeq: number | null = null
    if (input.cursor) {
      const parsed = decodeCursor<{ seq?: unknown }>(input.cursor)
      if (!parsed || typeof parsed.seq !== 'number' || !Number.isInteger(parsed.seq) || parsed.seq < 1) {
        throw new FlowTaskError('VALIDATION_FAILED', '分页游标无效')
      }
      cursorSeq = parsed.seq
    }
    const conditions: SQL[] = [eq(cognitiveCycles.sessionId, input.sessionId)]
    if (cursorSeq !== null) conditions.push(lt(cognitiveCycles.seq, cursorSeq))
    const rows = this.ctx.db
      .select()
      .from(cognitiveCycles)
      .where(and(...conditions))
      .orderBy(desc(cognitiveCycles.seq))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page,
      nextCursor: hasMore && last ? encodeCursor({ seq: last.seq }) : null
    }
  }

  listDecisions(input: ListCognitiveRecordsInput): PageResult<CognitiveDecisionRecord> {
    this.getSessionRow(input.sessionId)
    return this.listTimeOrdered(
      input,
      cognitiveDecisions,
      cognitiveDecisions.sessionId,
      cognitiveDecisions.createdAt,
      cognitiveDecisions.id
    )
  }

  listSignals(input: ListCognitiveRecordsInput): PageResult<CognitiveSignal> {
    this.getSessionRow(input.sessionId)
    return this.listTimeOrdered(
      input,
      cognitiveSignals,
      cognitiveSignals.sessionId,
      cognitiveSignals.createdAt,
      cognitiveSignals.id
    )
  }

  listCheckpoints(input: ListCognitiveRecordsInput): PageResult<CognitiveCheckpoint> {
    this.getSessionRow(input.sessionId)
    return this.listTimeOrdered(
      input,
      cognitiveCheckpoints,
      cognitiveCheckpoints.sessionId,
      cognitiveCheckpoints.createdAt,
      cognitiveCheckpoints.id
    )
  }

  nextWakeAt(): string | null {
    const rows = this.ctx.db
      .select({ state: cognitiveStates.state, session: cognitiveSessions })
      .from(cognitiveStates)
      .innerJoin(cognitiveSessions, eq(cognitiveSessions.id, cognitiveStates.sessionId))
      .where(inArray(cognitiveSessions.status, ['running', 'waiting']))
      .all()
    let next: string | null = null
    for (const row of rows) {
      if (!this.isAutonomousSession(row.session)) continue
      const { wakeKind, wakeAt } = row.state.control
      if (wakeKind === 'none' || !wakeAt) continue
      if (next === null || Date.parse(wakeAt) < Date.parse(next)) next = wakeAt
    }
    return next
  }

  // ---------------------------------------------------------------------------
  // V2 根级授权、目标周期与作业查询
  // ---------------------------------------------------------------------------

  private computeGoalPhase(rootTaskId: string): CognitiveGoalPhase {
    const exists = this.ctx.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, rootTaskId))
      .get()
    if (!exists) return 'inactive'
    return this.isRootGoalAchieved(rootTaskId) ? 'achieved' : 'active'
  }

  private mapRootControl(row: typeof cognitiveRootControls.$inferSelect): CognitiveRootControl {
    return {
      rootTaskId: row.rootTaskId,
      mode: row.mode,
      goalEpoch: row.goalEpoch,
      goalPhase: row.goalPhase,
      autoAttempts: row.autoAttempts,
      failureCount: row.failureCount,
      backoffUntil: row.backoffUntil,
      rearmedAt: row.rearmedAt,
      updatedAt: row.updatedAt,
      updatedBySource: row.updatedBySource,
      updatedByActor: row.updatedByActor
    }
  }

  /**
   * 在写事务内确保根控制存在，并观察目标阶段变化。目标从 achieved/inactive
   * 重新变为 active 时推进 goalEpoch、清零自动预算，并归档旧周期未结束会话。
   */
  private ensureRootControlRow(rootTaskId: string, wc: WriteContext): typeof cognitiveRootControls.$inferSelect {
    const nowIso = this.ctx.nowIso()
    const phase = this.computeGoalPhase(rootTaskId)
    const existing = this.ctx.db
      .select()
      .from(cognitiveRootControls)
      .where(eq(cognitiveRootControls.rootTaskId, rootTaskId))
      .get()
    if (!existing) {
      const inserted = {
        rootTaskId,
        mode: 'auto' as CognitiveAutomationMode,
        goalEpoch: 1,
        goalPhase: phase,
        autoAttempts: 0,
        failureCount: 0,
        backoffUntil: null,
        rearmedAt: null,
        updatedAt: nowIso,
        updatedBySource: wc.source,
        updatedByActor: wc.actor ?? null
      }
      this.ctx.db.insert(cognitiveRootControls).values(inserted).run()
      return inserted
    }
    if (existing.goalPhase !== phase) {
      const reopened = existing.goalPhase !== 'active' && phase === 'active'
      const next = {
        ...existing,
        goalPhase: phase,
        goalEpoch: reopened ? existing.goalEpoch + 1 : existing.goalEpoch,
        autoAttempts: reopened ? 0 : existing.autoAttempts,
        failureCount: reopened ? 0 : existing.failureCount,
        backoffUntil: reopened ? null : existing.backoffUntil,
        rearmedAt: reopened ? null : existing.rearmedAt,
        updatedAt: nowIso
      }
      this.ctx.db
        .update(cognitiveRootControls)
        .set({
          goalPhase: phase,
          goalEpoch: next.goalEpoch,
          autoAttempts: next.autoAttempts,
          failureCount: next.failureCount,
          backoffUntil: next.backoffUntil,
          rearmedAt: next.rearmedAt,
          updatedAt: nowIso,
          updatedBySource: wc.source,
          updatedByActor: wc.actor ?? null
        })
        .where(eq(cognitiveRootControls.rootTaskId, rootTaskId))
        .run()
      if (reopened) {
        const oldSessions = this.ctx.db
          .select()
          .from(cognitiveSessions)
          .where(
            and(
              eq(cognitiveSessions.rootTaskId, rootTaskId),
              lt(cognitiveSessions.goalEpoch, next.goalEpoch),
              inArray(cognitiveSessions.status, ['created', 'running', 'waiting', 'paused', 'escalated'])
            )
          )
          .all()
        for (const old of oldSessions) this.markSuperseded(old, 'goal_reopened', nowIso, wc)
        this.cancelPendingJobs(rootTaskId, 'goal_reopened', nowIso)
      }
      return next
    }
    return existing
  }

  private markSuperseded(
    session: SessionRow,
    reason: string,
    nowIso: string,
    wc: WriteContext
  ): void {
    this.ctx.db
      .update(cognitiveSessions)
      .set({ status: 'superseded', endedAt: nowIso, updatedAt: nowIso, revision: session.revision + 1 })
      .where(eq(cognitiveSessions.id, session.id))
      .run()
    writeAudit(this.ctx, {
      entityType: 'cognitive_session',
      entityId: session.id,
      action: 'cognitive.session.superseded',
      summary: `认知会话归档（${automationReasonText(reason)}）`,
      before: null,
      after: {
        schemaVersion: COGNITIVE_SCHEMA_VERSION,
        status: 'superseded',
        reason,
        rootTaskId: session.rootTaskId,
        goalEpoch: session.goalEpoch
      },
      wc
    })
    this.ctx.emitEvent('cognitive.changed', 'cognitive.session.superseded', wc.source, session.id)
  }

  rootControl(rootTaskId: string): CognitiveRootControl {
    return this.ctx.runWrite(() => {
      const resolved = this.resolveRootTask(rootTaskId)
      if (!resolved.rootTaskId) {
        throw new FlowTaskError('NOT_FOUND', automationReasonText(resolved.reason))
      }
      const row = this.ensureRootControlRow(resolved.rootTaskId, ENGINE_WC)
      return this.mapRootControl(row)
    })
  }

  private cancelPendingJobs(rootTaskId: string, reason: string, nowIso: string): void {
    this.ctx.db
      .update(cognitiveAutomationJobs)
      .set({
        status: 'cancelled',
        reasonCode: reason,
        detail: automationReasonText(reason),
        finishedAt: nowIso,
        updatedAt: nowIso
      })
      .where(
        and(
          eq(cognitiveAutomationJobs.rootTaskId, rootTaskId),
          inArray(cognitiveAutomationJobs.status, ['queued', 'start_pending', 'retrying'])
        )
      )
      .run()
  }

  setRootMode(input: SetCognitiveRootModeInput, wc: WriteContext): CognitiveRootControl {
    assertFcvmContext(wc)
    return this.ctx.runWrite(() => {
      const resolved = this.resolveRootTask(input.rootTaskId)
      if (!resolved.rootTaskId) throw new FlowTaskError('NOT_FOUND', automationReasonText(resolved.reason))
      const rootTaskId = resolved.rootTaskId
      const row = this.ensureRootControlRow(rootTaskId, wc)
      const nowIso = this.ctx.nowIso()
      if (row.mode === input.mode) return this.mapRootControl(row)
      this.ctx.db
        .update(cognitiveRootControls)
        .set({
          mode: input.mode,
          updatedAt: nowIso,
          updatedBySource: wc.source,
          updatedByActor: wc.actor ?? null
        })
        .where(eq(cognitiveRootControls.rootTaskId, rootTaskId))
        .run()
      if (input.mode === 'manual') this.cancelPendingJobs(rootTaskId, 'cancelled_by_manual', nowIso)
      writeAudit(this.ctx, {
        entityType: 'cognitive_root',
        entityId: rootTaskId,
        action: 'cognitive.automation.mode',
        summary: input.mode === 'manual' ? '任务树切换为人工控制（关闭自动触发）' : '任务树恢复自动模式',
        before: { mode: row.mode },
        after: { mode: input.mode, rootTaskId },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.automation.mode', wc.source, rootTaskId)
      if (input.mode === 'auto') this.enqueueRecoveryStartJobs(this.ctx.nowDate())
      return this.mapRootControl({ ...row, mode: input.mode, updatedAt: nowIso })
    })
  }

  rearmAutomation(input: RearmCognitiveAutomationInput, wc: WriteContext): CognitiveRootControl {
    assertFcvmContext(wc)
    return this.ctx.runWrite(() => {
      const resolved = this.resolveRootTask(input.rootTaskId)
      if (!resolved.rootTaskId) throw new FlowTaskError('NOT_FOUND', automationReasonText(resolved.reason))
      const rootTaskId = resolved.rootTaskId
      const row = this.ensureRootControlRow(rootTaskId, wc)
      const nowIso = this.ctx.nowIso()
      this.cancelPendingJobs(rootTaskId, 'cancelled_by_manual', nowIso)
      this.ctx.db
        .update(cognitiveRootControls)
        .set({
          autoAttempts: 0,
          failureCount: 0,
          backoffUntil: null,
          rearmedAt: nowIso,
          updatedAt: nowIso,
          updatedBySource: wc.source,
          updatedByActor: wc.actor ?? null
        })
        .where(eq(cognitiveRootControls.rootTaskId, rootTaskId))
        .run()
      writeAudit(this.ctx, {
        entityType: 'cognitive_root',
        entityId: rootTaskId,
        action: 'cognitive.automation.rearm',
        summary: '显式重新启用本任务树的自动触发（重置本周期尝试预算）',
        before: { autoAttempts: row.autoAttempts, failureCount: row.failureCount, backoffUntil: row.backoffUntil },
        after: { autoAttempts: 0, failureCount: 0, backoffUntil: null, rearmedAt: nowIso },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.automation.rearm', wc.source, rootTaskId)
      this.enqueueRecoveryStartJobs(this.ctx.nowDate(), true)
      return this.mapRootControl({
        ...row,
        autoAttempts: 0,
        failureCount: 0,
        backoffUntil: null,
        rearmedAt: nowIso,
        updatedAt: nowIso
      })
    })
  }

  takeOver(sessionId: string, _requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    return this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      if (isTerminalStatus(session.status)) {
        throw new FlowTaskError('STATE_CONFLICT', '已结束的认知会话不能被接管')
      }
      if (session.controller === 'user') return this.getSessionInternal(sessionId)
      const nowIso = this.ctx.nowIso()
      this.ctx.db
        .update(cognitiveSessions)
        .set({ controller: 'user', updatedAt: nowIso })
        .where(eq(cognitiveSessions.id, sessionId))
        .run()
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: sessionId,
        action: 'cognitive.session.takeover',
        summary: '人工接管认知会话，停止自动推进',
        before: { controller: session.controller },
        after: { controller: 'user' },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.session.takeover', wc.source, sessionId)
      return this.getSessionInternal(sessionId)
    })
  }

  handBack(sessionId: string, _requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    return this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      if (isTerminalStatus(session.status)) {
        throw new FlowTaskError('STATE_CONFLICT', '已结束的认知会话不能交还自动')
      }
      const resolved = this.resolveRootTask(session.rootTaskId)
      if (!resolved.rootTaskId) throw new FlowTaskError('STATE_CONFLICT', automationReasonText(resolved.reason))
      const control = this.ensureRootControlRow(resolved.rootTaskId, wc)
      if (control.mode !== 'auto') {
        throw new FlowTaskError('STATE_CONFLICT', '根任务树处于人工控制模式，请先恢复自动模式')
      }
      if (session.controller === 'auto') return this.getSessionInternal(sessionId)
      const nowIso = this.ctx.nowIso()
      this.ctx.db
        .update(cognitiveSessions)
        .set({ controller: 'auto', updatedAt: nowIso })
        .where(eq(cognitiveSessions.id, sessionId))
        .run()
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: sessionId,
        action: 'cognitive.session.handback',
        summary: '将会话交还自动管理',
        before: { controller: session.controller },
        after: { controller: 'auto' },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.session.handback', wc.source, sessionId)
      this.enqueueRecoveryStartJobs(this.ctx.nowDate())
      return this.getSessionInternal(sessionId)
    })
  }

  listAutomationJobs(
    input: ListCognitiveAutomationJobsInput = {}
  ): PageResult<CognitiveAutomationJob> {
    const conditions: SQL[] = []
    if (input.rootTaskId) conditions.push(eq(cognitiveAutomationJobs.rootTaskId, input.rootTaskId))
    if (input.status) conditions.push(eq(cognitiveAutomationJobs.status, input.status))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      conditions.push(
        or(
          lt(cognitiveAutomationJobs.createdAt, cursor.createdAt),
          and(
            eq(cognitiveAutomationJobs.createdAt, cursor.createdAt),
            lt(cognitiveAutomationJobs.id, cursor.id)
          )
        )!
      )
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(cognitiveAutomationJobs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(cognitiveAutomationJobs.createdAt), desc(cognitiveAutomationJobs.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page as CognitiveAutomationJob[],
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  /**
   * 只读判断自动运行时是否可以推进一个会话（不包含暂停/升级等运行状态判断）。
   * 人工创建的会话默认 controller=user（自动触发不抢占/不补启动），但用户已主动
   * 启动后其事件/定时周期语义保持 v1；只有被人工接管的自动会话才冻结自动推进。
   */
  private isAutonomousSession(
    session: Pick<SessionRow, 'controller' | 'origin' | 'rootTaskId' | 'goalEpoch'>
  ): boolean {
    if (session.controller !== 'auto' && session.origin !== 'manual') return false
    const control = this.ctx.db
      .select()
      .from(cognitiveRootControls)
      .where(eq(cognitiveRootControls.rootTaskId, session.rootTaskId))
      .get()
    if (control && (control.mode !== 'auto' || control.goalEpoch !== session.goalEpoch)) return false
    const resolved = this.resolveRootTask(session.rootTaskId)
    return resolved.rootTaskId === session.rootTaskId
  }

  nextAutomationAt(): string | null {
    const nowMs = this.ctx.nowDate().getTime()
    const rows = this.ctx.db
      .select()
      .from(cognitiveAutomationJobs)
      .where(inArray(cognitiveAutomationJobs.status, ['queued', 'start_pending', 'running', 'retrying']))
      .all()
    let nextMs: number | null = null
    for (const row of rows) {
      let at: number
      if (row.status === 'running') {
        at = row.leaseUntil ? Date.parse(row.leaseUntil) : nowMs
      } else {
        at = row.nextAttemptAt ? Date.parse(row.nextAttemptAt) : nowMs
      }
      if (Number.isNaN(at) || at <= nowMs) return new Date(nowMs).toISOString()
      if (nextMs === null || at < nextMs) nextMs = at
    }
    return nextMs === null ? null : new Date(nextMs).toISOString()
  }

  // ---------------------------------------------------------------------------
  // 会话控制
  // ---------------------------------------------------------------------------

  createSession(input: CreateCognitiveSessionInput, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.rootTaskId)
      if (task.parentId) {
        throw new FlowTaskError('VALIDATION_FAILED', '认知会话只能以当前顶层根任务为根')
      }
      const control = this.ensureRootControlRow(task.id, wc)
      const overlap = this.findOverlappingUnfinishedSession(input.rootTaskId)
      if (overlap) {
        throw new FlowTaskError(
          'STATE_CONFLICT',
          '该任务树已有未结束的认知会话；请先继续、终止或恢复该会话，再新建'
        )
      }
      return this.insertSession(input, wc, {
        origin: 'manual',
        controller: 'user',
        goalEpoch: control.goalEpoch,
        triggerTool: null,
        triggerClient: null,
        triggeredAt: null
      })
    })
  }

  private insertSession(
    input: CreateCognitiveSessionInput,
    wc: WriteContext,
    meta: {
      origin: CognitiveSessionOrigin
      controller: CognitiveSessionController
      goalEpoch: number
      triggerTool: string | null
      triggerClient: string | null
      triggeredAt: string | null
    }
  ): CognitiveSessionDetail {
    const task = getTaskOrThrow(this.ctx, input.rootTaskId)
    const policy = resolveCognitivePolicy(input.policy)
    const id = newId()
    const nowIso = this.ctx.nowIso()
    const objective: CognitiveGoalSnapshot = {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      rootTaskId: task.id,
      title: task.title,
      description: task.description,
      capturedAt: nowIso,
      successCondition: { allTasksCompleted: true, noUnresolvedIssues: true }
    }
    this.ctx.db
      .insert(cognitiveSessions)
      .values({
        id,
        rootTaskId: task.id,
        status: 'created',
        origin: meta.origin,
        controller: meta.controller,
        goalEpoch: meta.goalEpoch,
        triggerTool: meta.triggerTool,
        triggerClient: meta.triggerClient,
        triggeredAt: meta.triggeredAt,
        policy,
        objective,
        revision: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
        startedAt: null,
        endedAt: null,
        lastCycleAt: null
      })
      .run()
    writeAudit(this.ctx, {
      entityType: 'cognitive_session',
      entityId: id,
      action: 'cognitive.session.create',
      summary: `创建认知会话「${task.title}」`,
      before: null,
      after: {
        schemaVersion: COGNITIVE_SCHEMA_VERSION,
        status: 'created',
        rootTaskId: task.id,
        origin: meta.origin
      },
      wc
    })
    this.ctx.emitEvent('cognitive.changed', 'cognitive.session.create', wc.source, id)
    return this.getSessionInternal(id)
  }

  start(sessionId: string, requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    const now = this.ctx.nowDate()
    const nowIso = now.toISOString()
    const triggerKey = normalizeTriggerKey(`start:${requestId ?? newId()}`)
    let outcome: CognitiveCycleOutcome | null = null
    this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      const existing = this.findCycleByTrigger(sessionId, triggerKey)
      if (existing) {
        outcome = this.loadOutcome(existing)
        return
      }
      if (session.status !== 'created') {
        throw new FlowTaskError('STATE_CONFLICT', '只有已创建状态的认知会话可以开始')
      }
      this.updateSessionRow(
        session,
        {
          status: 'running',
          startedAt: session.startedAt ?? nowIso,
          endedAt: null
        },
        nowIso
      )
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: sessionId,
        action: 'cognitive.session.start',
        summary: `开始认知会话「${session.objective.title}」`,
        before: null,
        after: { schemaVersion: COGNITIVE_SCHEMA_VERSION, status: 'running' },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.session.start', wc.source, sessionId)
      outcome = this.executeCycle(
        sessionId,
        { kind: 'start', key: triggerKey, detail: 'started' },
        now
      )
    })
    const initial = outcome as CognitiveCycleOutcome | null
    if (initial) this.continueAfterReassess(sessionId, initial, now)
    return this.getSessionInternal(sessionId)
  }

  pause(sessionId: string, _requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    const nowIso = this.ctx.nowIso()
    this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      if (session.status === 'paused') return
      if (session.status !== 'running' && session.status !== 'waiting') {
        throw new FlowTaskError('STATE_CONFLICT', '当前认知会话状态不能暂停')
      }
      const stateRow = this.getStateRow(sessionId)
      if (stateRow) {
        const state = this.withControl(stateRow.state, {
          waitReason: null,
          waitReasonText: null,
          wakeKind: 'manual',
          wakeEvents: [],
          wakeAt: null,
          requiresHuman: false
        })
        const revision = this.persistState(sessionId, stateRow.revision, state, nowIso)
        this.insertCheckpoint(sessionId, null, revision, 'session:pause', state, nowIso)
        this.pruneCheckpoints(sessionId)
      }
      this.updateSessionRow(session, { status: 'paused' }, nowIso)
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: sessionId,
        action: 'cognitive.session.pause',
        summary: '暂停认知会话（不改变任务状态）',
        before: null,
        after: { schemaVersion: COGNITIVE_SCHEMA_VERSION, status: 'paused' },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.session.pause', wc.source, sessionId)
    })
    return this.getSessionInternal(sessionId)
  }

  resume(sessionId: string, requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    const now = this.ctx.nowDate()
    const nowIso = now.toISOString()
    const triggerKey = normalizeTriggerKey(`resume:${requestId ?? newId()}`)
    let outcome: CognitiveCycleOutcome | null = null
    this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      const existing = this.findCycleByTrigger(sessionId, triggerKey)
      if (existing) {
        outcome = this.loadOutcome(existing)
        return
      }
      if (session.status === 'running') return
      if (
        session.status !== 'paused' &&
        session.status !== 'escalated' &&
        session.status !== 'waiting'
      ) {
        throw new FlowTaskError('STATE_CONFLICT', '当前认知会话状态不能恢复')
      }
      const wasEscalated = session.status === 'escalated'
      const stateRow = this.getStateRow(sessionId)
      if (wasEscalated && stateRow?.state.control.waitReason === 'cycle_budget_exhausted') {
        throw new FlowTaskError(
          'STATE_CONFLICT',
          '周期预算已耗尽，不能恢复当前会话；请新建认知会话继续运行'
        )
      }
      if (stateRow) {
        const previous = stateRow.state
        let execution: CognitiveExecution = previous.execution
        if (wasEscalated) {
          const ledger = retryLedgerForState(previous)
          if (previous.execution.currentTaskId) {
            ledger[previous.execution.currentTaskId] = emptyRetryEntry()
          }
          execution = {
            ...previous.execution,
            retriesUsed: 0,
            nextRetryAt: null,
            retryByTask: ledger
          }
        }
        const state: CognitiveStatePayload = {
          ...previous,
          execution,
          control: {
            ...previous.control,
            waitReason: null,
            waitReasonText: null,
            wakeKind: 'manual',
            wakeEvents: [],
            wakeAt: null,
            requiresHuman: false,
            reassessRequested: false,
            stallResetAt: nowIso
          }
        }
        const revision = this.persistState(sessionId, stateRow.revision, state, nowIso)
        this.insertCheckpoint(
          sessionId,
          null,
          revision,
          wasEscalated ? 'session:resume_escalation' : 'session:resume',
          state,
          nowIso
        )
        this.pruneCheckpoints(sessionId)
      }
      this.updateSessionRow(session, { status: 'running', endedAt: null }, nowIso)
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: sessionId,
        action: 'cognitive.session.resume',
        summary: wasEscalated
          ? '人工恢复已升级的认知会话，并重置当前任务的重试预算'
          : '恢复认知会话',
        before: null,
        after: { schemaVersion: COGNITIVE_SCHEMA_VERSION, status: 'running' },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.session.resume', wc.source, sessionId)
      outcome = this.executeCycle(
        sessionId,
        { kind: 'resume', key: triggerKey, detail: wasEscalated ? 'resume-after-escalation' : 'resumed' },
        now
      )
    })
    const initial = outcome as CognitiveCycleOutcome | null
    if (initial) this.continueAfterReassess(sessionId, initial, now)
    return this.getSessionInternal(sessionId)
  }

  halt(sessionId: string, _requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    const nowIso = this.ctx.nowIso()
    this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      if (session.status === 'halted') return
      if (
        session.status === 'completed' ||
        session.status === 'failed' ||
        session.status === 'superseded'
      ) {
        throw new FlowTaskError('STATE_CONFLICT', '已结束的认知会话不能终止')
      }
      const stateRow = this.getStateRow(sessionId)
      if (stateRow) {
        const state = this.withControl(stateRow.state, {
          waitReason: null,
          waitReasonText: null,
          wakeKind: 'none',
          wakeEvents: [],
          wakeAt: null,
          requiresHuman: false,
          reassessRequested: false
        })
        const revision = this.persistState(sessionId, stateRow.revision, state, nowIso)
        this.insertCheckpoint(sessionId, null, revision, 'session:halt', state, nowIso)
        this.pruneCheckpoints(sessionId)
      }
      this.updateSessionRow(session, { status: 'halted', endedAt: nowIso }, nowIso)
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: sessionId,
        action: 'cognitive.session.halt',
        summary: '终止认知会话（任务与目标保持不变）',
        before: null,
        after: { schemaVersion: COGNITIVE_SCHEMA_VERSION, status: 'halted' },
        wc
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.session.halt', wc.source, sessionId)
    })
    return this.getSessionInternal(sessionId)
  }

  step(sessionId: string, requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    const now = this.ctx.nowDate()
    const triggerKey = normalizeTriggerKey(`manual:${requestId ?? newId()}`)
    let outcome: CognitiveCycleOutcome | null = null
    this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      const existing = this.findCycleByTrigger(sessionId, triggerKey)
      if (existing) {
        outcome = this.loadOutcome(existing)
        return
      }
      if (session.status !== 'running' && session.status !== 'waiting') {
        throw new FlowTaskError('STATE_CONFLICT', '只有运行中或等待中的认知会话可以手动推进')
      }
      outcome = this.executeCycle(
        sessionId,
        { kind: 'manual', key: triggerKey, detail: 'manual-step' },
        now
      )
    })
    const initial = outcome as CognitiveCycleOutcome | null
    if (initial) this.continueAfterReassess(sessionId, initial, now)
    return this.getSessionInternal(sessionId)
  }

  reassess(sessionId: string, requestId: string | undefined, wc: WriteContext): CognitiveSessionDetail {
    assertFcvmContext(wc)
    const now = this.ctx.nowDate()
    const nowIso = now.toISOString()
    const triggerKey = normalizeTriggerKey(`reassess:${requestId ?? newId()}`)
    let outcome: CognitiveCycleOutcome | null = null
    this.ctx.runWrite(() => {
      const session = this.getSessionRow(sessionId)
      const existing = this.findCycleByTrigger(sessionId, triggerKey)
      if (existing) {
        outcome = this.loadOutcome(existing)
        return
      }
      if (session.status !== 'running' && session.status !== 'waiting') {
        throw new FlowTaskError('STATE_CONFLICT', '只有运行中或等待中的认知会话可以重新评估')
      }
      const stateRow = this.getStateRow(sessionId)
      if (!stateRow) {
        throw new FlowTaskError('STATE_CONFLICT', '认知会话尚未产生状态，无法重新评估')
      }
      const state = this.withControl(stateRow.state, { reassessRequested: true })
      this.persistState(sessionId, stateRow.revision, state, nowIso)
      outcome = this.executeCycle(
        sessionId,
        { kind: 'manual', key: triggerKey, detail: 'manual-reassess' },
        now
      )
    })
    const initial = outcome as CognitiveCycleOutcome | null
    if (initial) this.continueAfterReassess(sessionId, initial, now)
    return this.getSessionInternal(sessionId)
  }

  // ---------------------------------------------------------------------------
  // V2 事务 outbox 注册与可恢复自动编排（仅供内部/桌面运行时调用）
  // ---------------------------------------------------------------------------

  /** CoreContext 提交后钩子：只做持久化 outbox 的轻量注册，绝不跑认知周期。 */
  onAfterCommit(events: DomainEvent[] = []): void {
    try {
      this.reconcileStructureAfterCommit(events)
      this.registerPendingOutbox()
    } catch (error) {
      console.error(
        '[flowtask] 注册自动触发失败（outbox 保留待工作器恢复）:',
        error instanceof Error ? error.message : error
      )
    }
  }

  /** 任务树结构变化后（on commit）归档不再有效的未结束会话；不改变任务本身。 */
  private reconcileStructureAfterCommit(events: DomainEvent[]): void {
    const structural = events.some(
      (event) =>
        event.type === 'tasks.changed' &&
        (event.action === 'task.move' ||
          event.action === 'task.delete' ||
          event.action === 'task.delete_cascade')
    )
    if (!structural) return
    this.ctx.runWrite(() => {
      const nowIso = this.ctx.nowIso()
      const sessions = this.ctx.db
        .select()
        .from(cognitiveSessions)
        .where(inArray(cognitiveSessions.status, ['created', 'running', 'waiting', 'paused', 'escalated']))
        .all()
      for (const session of sessions) {
        const resolved = this.resolveRootTask(session.rootTaskId)
        if (!resolved.rootTaskId) {
          this.markSuperseded(session, 'goal_removed', nowIso, MCP_AUTO_WC)
          this.cancelPendingJobs(session.rootTaskId, 'goal_removed', nowIso)
        } else if (resolved.rootTaskId !== session.rootTaskId) {
          this.markSuperseded(session, 'goal_scope_changed', nowIso, MCP_AUTO_WC)
          this.cancelPendingJobs(session.rootTaskId, 'goal_scope_changed', nowIso)
        }
      }
    })
  }

  private sessionFact(row: SessionRow): AutomationSessionFact {
    return {
      id: row.id,
      rootTaskId: row.rootTaskId,
      status: row.status,
      origin: row.origin,
      controller: row.controller,
      goalEpoch: row.goalEpoch,
      createdAt: row.createdAt
    }
  }

  private registerPendingOutbox(): void {
    const rows = this.ctx.db
      .select()
      .from(cognitiveTriggerOutbox)
      .where(eq(cognitiveTriggerOutbox.status, 'pending'))
      .orderBy(asc(cognitiveTriggerOutbox.createdAt), asc(cognitiveTriggerOutbox.id))
      .all()
    if (rows.length === 0) return
    const batches = new Map<string, typeof rows>()
    for (const row of rows) {
      const list = batches.get(row.batchId) ?? []
      list.push(row)
      batches.set(row.batchId, list)
    }
    for (const [batchId, batchRows] of batches) {
      try {
        this.ctx.runWrite(() => this.registerOutboxBatch(batchId, batchRows))
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        console.error(`[flowtask] 自动触发注册失败 batch=${batchId}:`, detail)
        try {
          this.ctx.runWrite(() => this.recordRegistrationFailure(batchId, batchRows, detail))
        } catch {
          // outbox 保持 pending；工作器恢复 / 下次提交后会再次尝试。
        }
      }
    }
  }

  private recordRegistrationFailure(
    batchId: string,
    rows: Array<typeof cognitiveTriggerOutbox.$inferSelect>,
    detail: string
  ): void {
    const nowIso = this.ctx.nowIso()
    const first = rows[0]
    if (!first) return
    const intentKey = `batch:${batchId}`
    const existing = this.ctx.db
      .select({ id: cognitiveAutomationJobs.id })
      .from(cognitiveAutomationJobs)
      .where(eq(cognitiveAutomationJobs.intentKey, intentKey))
      .get()
    if (!existing) {
      this.ctx.db
        .insert(cognitiveAutomationJobs)
        .values({
          id: newId(),
          rootTaskId: null,
          taskId: null,
          batchId,
          intentKey,
          cause: first.cause,
          action: first.action,
          actorSource: 'mcp',
          actorClient: first.actor,
          status: 'dead',
          outcome: 'failed',
          reasonCode: 'registration_failed',
          detail: detail.slice(0, 1000),
          sessionId: null,
          goalEpoch: null,
          attempts: 0,
          maxAttempts: COGNITIVE_AUTOMATION_LIMITS.maxStartAttempts,
          nextAttemptAt: null,
          leaseUntil: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          finishedAt: nowIso
        })
        .run()
    }
    this.consumeOutbox(rows, nowIso)
  }

  private consumeOutbox(
    rows: Array<typeof cognitiveTriggerOutbox.$inferSelect>,
    nowIso: string
  ): void {
    for (const row of rows) {
      this.ctx.db
        .update(cognitiveTriggerOutbox)
        .set({ status: 'consumed', consumedAt: nowIso })
        .where(and(eq(cognitiveTriggerOutbox.id, row.id), eq(cognitiveTriggerOutbox.status, 'pending')))
        .run()
    }
  }

  private registerOutboxBatch(
    batchId: string,
    rows: Array<typeof cognitiveTriggerOutbox.$inferSelect>
  ): void {
    const now = this.ctx.nowDate()
    const nowIso = now.toISOString()
    const pending = rows.filter((row) => row.status === 'pending')
    if (pending.length === 0) return
    const first = pending[0]!
    let taskId: string | null = null
    let resolved: ReturnType<CognitiveService['resolveRootTask']> | null = null
    for (const row of pending) {
      for (const id of row.taskIds) {
        const candidate = this.resolveRootTask(id)
        if (candidate.rootTaskId) {
          taskId = id
          resolved = candidate
          break
        }
      }
      if (resolved) break
    }
    const rootTaskId = resolved?.rootTaskId ?? null
    const baseIntentKey = `batch:${batchId}`
    const intentKey = rootTaskId ? `${baseIntentKey}:${rootTaskId}` : baseIntentKey
    const existing = this.ctx.db
      .select({ id: cognitiveAutomationJobs.id })
      .from(cognitiveAutomationJobs)
      .where(eq(cognitiveAutomationJobs.intentKey, intentKey))
      .get()
    if (existing) {
      this.consumeOutbox(pending, nowIso)
      return
    }
    const pendingCount =
      this.ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(cognitiveAutomationJobs)
        .where(
          inArray(cognitiveAutomationJobs.status, ['queued', 'start_pending', 'running', 'retrying'])
        )
        .get()?.count ?? 0
    if (pendingCount >= COGNITIVE_AUTOMATION_LIMITS.maxPendingJobs) {
      this.ctx.db
        .insert(cognitiveAutomationJobs)
        .values({
          id: newId(),
          rootTaskId,
          taskId,
          batchId,
          intentKey,
          cause: first.cause,
          action: first.action,
          actorSource: 'mcp',
          actorClient: first.actor,
          status: 'skipped',
          outcome: 'skipped',
          reasonCode: 'queue_limit',
          detail: automationReasonText('queue_limit'),
          sessionId: null,
          goalEpoch: null,
          attempts: 0,
          maxAttempts: COGNITIVE_AUTOMATION_LIMITS.maxStartAttempts,
          nextAttemptAt: null,
          leaseUntil: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          finishedAt: nowIso
        })
        .run()
      this.consumeOutbox(pending, nowIso)
      return
    }
    const jobId = newId()
    this.ctx.db
      .insert(cognitiveAutomationJobs)
      .values({
        id: jobId,
        rootTaskId,
        taskId,
        batchId,
        intentKey,
        cause: first.cause,
        action: first.action,
        actorSource: 'mcp',
        actorClient: first.actor,
        status: 'queued',
        outcome: null,
        reasonCode: null,
        detail: null,
        sessionId: null,
        goalEpoch: null,
        attempts: 0,
        maxAttempts: COGNITIVE_AUTOMATION_LIMITS.maxStartAttempts,
        nextAttemptAt: null,
        leaseUntil: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        finishedAt: null
      })
      .run()
    if (!rootTaskId) {
      this.updateJob(jobId, {
        status: 'skipped',
        outcome: 'skipped',
        reasonCode: resolved?.reason ?? 'task_missing',
        detail: automationReasonText(resolved?.reason ?? 'task_missing'),
        finishedAt: nowIso,
        updatedAt: nowIso
      })
      this.consumeOutbox(pending, nowIso)
      return
    }
    this.applyRegistration(jobId, rootTaskId, taskId, first, now, nowIso)
    this.consumeOutbox(pending, nowIso)
  }

  private updateJob(
    jobId: string,
    patch: Partial<typeof cognitiveAutomationJobs.$inferInsert>
  ): void {
    this.ctx.db
      .update(cognitiveAutomationJobs)
      .set(patch)
      .where(eq(cognitiveAutomationJobs.id, jobId))
      .run()
  }

  private auditAutoTrigger(
    action: 'created' | 'reused' | 'skipped' | 'failed' | 'started',
    job: Pick<
      typeof cognitiveAutomationJobs.$inferSelect,
      'id' | 'rootTaskId' | 'taskId' | 'cause' | 'actorClient' | 'sessionId' | 'goalEpoch'
    >,
    reason: string | null,
    detail: string | null
  ): void {
    const titles: Record<typeof action, string> = {
      created: 'MCP 自动触发：创建自动认知会话（等待首轮）',
      reused: 'MCP 自动触发：复用自动认知会话',
      skipped: `MCP 自动触发跳过：${automationReasonText(reason)}`,
      failed: `MCP 自动触发失败：${detail ?? automationReasonText(reason)}`,
      started: 'MCP 自动触发：异步启动首轮成功'
    }
    try {
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: job.sessionId ?? job.rootTaskId ?? job.taskId ?? job.id,
        action: `cognitive.auto_trigger.${action}`,
        summary: `${titles[action]}「${this.taskTitle(job.rootTaskId)}」`,
        before: null,
        after: {
          schemaVersion: COGNITIVE_SCHEMA_VERSION,
          jobId: job.id,
          rootTaskId: job.rootTaskId,
          taskId: job.taskId,
          sessionId: job.sessionId,
          goalEpoch: job.goalEpoch,
          cause: job.cause,
          client: job.actorClient,
          reason,
          detail
        },
        wc: MCP_AUTO_WC
      })
    } catch (error) {
      console.error('[flowtask] 写入认知自动触发审计失败:', error instanceof Error ? error.message : error)
    }
  }

  private applyRegistration(
    jobId: string,
    rootTaskId: string,
    taskId: string | null,
    outbox: Pick<typeof cognitiveTriggerOutbox.$inferSelect, 'cause' | 'action' | 'actor'>,
    now: Date,
    nowIso: string
  ): void {
    let control = this.ensureRootControlRow(rootTaskId, MCP_AUTO_WC)
    const latest = this.latestSessionForRoot(rootTaskId)
    const active = this.findOverlappingUnfinishedSession(rootTaskId)
    const nowMs = now.getTime()
    const latestIsCurrent = latest && latest.goalEpoch === control.goalEpoch

    // 技术失败会消耗自动尝试预算；首次观察到 failed 时设置退避，下一次事实到来前不忙等。
    const rearmedCoversLatest =
      control.rearmedAt !== null &&
      latest !== null &&
      Date.parse(control.rearmedAt) >= Date.parse(latest.createdAt)
    if (
      latestIsCurrent &&
      latest.controller === 'auto' &&
      latest.status === 'failed' &&
      !rearmedCoversLatest &&
      control.failureCount < control.autoAttempts &&
      control.autoAttempts < COGNITIVE_AUTOMATION_LIMITS.maxAutoAttemptsPerEpoch
    ) {
      const delay = automationRetryDelayMs(control.failureCount + 1)
      const nextFailureCount = control.failureCount + 1
      const backoffUntil = new Date(nowMs + delay).toISOString()
      this.ctx.db
        .update(cognitiveRootControls)
        .set({ failureCount: nextFailureCount, backoffUntil, updatedAt: nowIso })
        .where(eq(cognitiveRootControls.rootTaskId, rootTaskId))
        .run()
      control = { ...control, failureCount: nextFailureCount, backoffUntil }
    }

    const decision = decideAutoRegistration({
      globalEnabled: this.configStore.get().preferences.fcvmAutoTriggerOnMcp,
      rootMode: control.mode,
      rootMissing: false,
      goalPhase: control.goalPhase,
      goalEpoch: control.goalEpoch,
      autoAttempts: control.autoAttempts,
      backoffUntil: control.backoffUntil,
      rearmedAt: control.rearmedAt,
      nowMs,
      activeSession: active ? this.sessionFact(active) : null,
      latestSession: latest ? this.sessionFact(latest) : null
    })
    const jobBase = {
      id: jobId,
      rootTaskId,
      taskId,
      cause: outbox.cause,
      actorClient: outbox.actor,
      goalEpoch: control.goalEpoch
    }
    if (decision.kind === 'skip') {
      const sessionId = decision.sessionId ?? null
      this.updateJob(jobId, {
        status: 'skipped',
        outcome: 'skipped',
        reasonCode: decision.reason,
        detail: automationReasonText(decision.reason),
        sessionId,
        goalEpoch: control.goalEpoch,
        finishedAt: nowIso,
        updatedAt: nowIso
      })
      this.auditAutoTrigger('skipped', { ...jobBase, sessionId }, decision.reason, null)
      return
    }
    if (decision.kind === 'reuse') {
      const startPending = decision.start
      this.updateJob(jobId, {
        status: startPending ? 'start_pending' : 'succeeded',
        outcome: 'reused',
        reasonCode: null,
        detail: startPending ? '复用已创建的自动会话并排队首轮' : '复用现有自动会话',
        sessionId: decision.sessionId,
        goalEpoch: control.goalEpoch,
        finishedAt: startPending ? null : nowIso,
        updatedAt: nowIso
      })
      this.auditAutoTrigger(
        'reused',
        { ...jobBase, sessionId: decision.sessionId },
        null,
        startPending ? 'queued_start' : null
      )
      return
    }
    const created = this.insertSession(
      { rootTaskId },
      MCP_AUTO_WC,
      {
        origin: 'mcp-auto',
        controller: 'auto',
        goalEpoch: control.goalEpoch,
        triggerTool: outbox.cause,
        triggerClient: outbox.actor,
        triggeredAt: nowIso
      }
    )
    this.ctx.db
      .update(cognitiveRootControls)
      .set({
        autoAttempts: control.autoAttempts + 1,
        backoffUntil: null,
        updatedAt: nowIso
      })
      .where(eq(cognitiveRootControls.rootTaskId, rootTaskId))
      .run()
    this.updateJob(jobId, {
      status: 'start_pending',
      outcome: 'created',
      reasonCode: decision.replaceSessionId ? 'replaced_failed_session' : null,
      detail: decision.replaceSessionId ? `替代失败会话 ${decision.replaceSessionId}` : '已创建，等待异步首轮',
      sessionId: created.session.id,
      goalEpoch: control.goalEpoch,
      finishedAt: null,
      updatedAt: nowIso
    })
    this.auditAutoTrigger(
      'created',
      { ...jobBase, sessionId: created.session.id },
      null,
      decision.replaceSessionId ? `replaces:${decision.replaceSessionId}` : null
    )
  }

  /**
   * 工作器：处理到期的 start_pending / retrying / 过期租约任务，以及自动恢复
   * 因崩溃遗留的 created 自动会话。由桌面 CognitiveRuntime 在启动、事件提示和
   * 定时器驱动；测试可直接调用。永远不抛出到调用者。
   */
  processAutomationJobs(now: Date = this.ctx.nowDate()): number {
    let processed = 0
    try {
      this.enqueueRecoveryStartJobs(now)
      const nowMs = now.getTime()
      const rows = this.ctx.db
        .select()
        .from(cognitiveAutomationJobs)
        .where(
          inArray(cognitiveAutomationJobs.status, ['start_pending', 'retrying', 'running'])
        )
        .orderBy(asc(cognitiveAutomationJobs.createdAt), asc(cognitiveAutomationJobs.id))
        .all()
      for (const row of rows) {
        if (row.status === 'running') {
          if (!row.leaseUntil || Date.parse(row.leaseUntil) > nowMs) continue
        } else if (row.nextAttemptAt && Date.parse(row.nextAttemptAt) > nowMs) {
          continue
        }
        this.processOneAutomationJob(row.id, now)
        processed += 1
        if (processed >= 25) break
      }
    } catch (error) {
      console.error(
        '[flowtask] 自动编排工作器运行失败:',
        error instanceof Error ? error.message : error
      )
    }
    return processed
  }

  private enqueueRecoveryStartJobs(now: Date, allowAfterDead = false): void {
    const active = this.ctx.db
      .select()
      .from(cognitiveAutomationJobs)
      .where(
        inArray(cognitiveAutomationJobs.status, ['queued', 'start_pending', 'running', 'retrying'])
      )
      .all()
    const activeSessions = new Set(
      active.map((job) => job.sessionId).filter((id): id is string => Boolean(id))
    )
    const sessions = this.ctx.db
      .select()
      .from(cognitiveSessions)
      .where(
        and(
          eq(cognitiveSessions.status, 'created'),
          eq(cognitiveSessions.controller, 'auto')
        )
      )
      .all()
    for (const session of sessions) {
      if (activeSessions.has(session.id)) continue
      if (!this.isAutonomousSession(session)) continue
      if (!allowAfterDead) {
        const dead = this.ctx.db
          .select({ id: cognitiveAutomationJobs.id })
          .from(cognitiveAutomationJobs)
          .where(
            and(
              eq(cognitiveAutomationJobs.sessionId, session.id),
              eq(cognitiveAutomationJobs.status, 'dead')
            )
          )
          .limit(1)
          .get()
        // 启动重试耗尽必须由用户显式 rearm（或新的合格 MCP 事实再次注册），
        // 工作器/重启恢复不能无限补建启动作业。
        if (dead) continue
      }
      const control = this.ctx.db
        .select()
        .from(cognitiveRootControls)
        .where(eq(cognitiveRootControls.rootTaskId, session.rootTaskId))
        .get()
      if (!control || control.mode !== 'auto' || control.goalEpoch !== session.goalEpoch) continue
      const existingCount = this.ctx.db
        .select({ id: cognitiveAutomationJobs.id })
        .from(cognitiveAutomationJobs)
        .where(eq(cognitiveAutomationJobs.sessionId, session.id))
        .all().length
      this.ctx.db
        .insert(cognitiveAutomationJobs)
        .values({
          id: newId(),
          rootTaskId: session.rootTaskId,
          taskId: session.rootTaskId,
          batchId: null,
          intentKey: `recovery:${session.id}:${existingCount}`,
          cause: 'recovery_start',
          action: 'recovery',
          actorSource: 'fcvm',
          actorClient: null,
          status: 'start_pending',
          outcome: 'reused',
          reasonCode: null,
          detail: '自动会话处于 created 且无活动启动作业，恢复补启动',
          sessionId: session.id,
          goalEpoch: session.goalEpoch,
          attempts: 0,
          maxAttempts: COGNITIVE_AUTOMATION_LIMITS.maxStartAttempts,
          nextAttemptAt: null,
          leaseUntil: null,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          finishedAt: null
        })
        .run()
    }
  }

  private processOneAutomationJob(jobId: string, now: Date): void {
    const nowIso = now.toISOString()
    interface ClaimedJob {
      job: typeof cognitiveAutomationJobs.$inferSelect
      attempt: number
    }
    let claimed: ClaimedJob | null
    try {
      claimed = this.ctx.runWrite<ClaimedJob | null>(() => {
        const job = this.ctx.db
          .select()
          .from(cognitiveAutomationJobs)
          .where(eq(cognitiveAutomationJobs.id, jobId))
          .get()
        if (!job) return null
        if (!['start_pending', 'retrying', 'running'].includes(job.status)) return null
        if (job.status === 'running' && job.leaseUntil && Date.parse(job.leaseUntil) > now.getTime()) {
          return null
        }
        if (job.status === 'retrying' && job.nextAttemptAt && Date.parse(job.nextAttemptAt) > now.getTime()) {
          return null
        }
        const session = job.sessionId ? this.getSessionRow(job.sessionId) : null
        const cancel = (reason: string): ClaimedJob | null => {
          this.updateJob(jobId, {
            status: 'cancelled',
            outcome: 'skipped',
            reasonCode: reason,
            detail: automationReasonText(reason),
            leaseUntil: null,
            finishedAt: nowIso,
            updatedAt: nowIso
          })
          return null
        }
        if (!session) return cancel('task_missing')
        if (!this.configStore.get().preferences.fcvmAutoTriggerOnMcp) return cancel('switch_disabled')
        const control = this.ctx.db
          .select()
          .from(cognitiveRootControls)
          .where(eq(cognitiveRootControls.rootTaskId, session.rootTaskId))
          .get()
        if (control && control.mode !== 'auto') return cancel('tree_manual')
        if (session.controller !== 'auto') return cancel('user_controlled')
        if (control && control.goalEpoch !== session.goalEpoch) return cancel('goal_reopened')
        if (session.status !== 'created') {
          if (session.status === 'running' || session.status === 'waiting') {
            this.updateJob(jobId, {
              status: 'succeeded',
              outcome: 'started',
              reasonCode: null,
              detail: `会话已是 ${session.status}，补启动幂等跳过`,
              leaseUntil: null,
              finishedAt: nowIso,
              updatedAt: nowIso
            })
          } else {
            this.updateJob(jobId, {
              status: 'cancelled',
              outcome: 'skipped',
              reasonCode: `session_${session.status}`,
              detail: `会话状态为 ${session.status}，不再启动`,
              leaseUntil: null,
              finishedAt: nowIso,
              updatedAt: nowIso
            })
          }
          return null
        }
        const attempt = job.attempts + 1
        this.updateJob(jobId, {
          status: 'running',
          attempts: attempt,
          leaseUntil: new Date(now.getTime() + 30_000).toISOString(),
          nextAttemptAt: null,
          updatedAt: nowIso
        })
        return { job: { ...job, attempts: attempt, status: 'running' }, attempt }
      })
    } catch (error) {
      console.error(
        `[flowtask] 认领自动触发作业 ${jobId} 失败:`,
        error instanceof Error ? error.message : error
      )
      return
    }
    if (!claimed) return
    const { job, attempt } = claimed
    try {
      this.start(job.sessionId!, `auto:${job.sessionId}:${job.id}:${attempt}`, MCP_AUTO_WC)
      this.ctx.runWrite(() => {
        const fresh = this.ctx.db
          .select()
          .from(cognitiveAutomationJobs)
          .where(eq(cognitiveAutomationJobs.id, jobId))
          .get()
        if (!fresh) return
        const finishIso = this.ctx.nowIso()
        this.updateJob(jobId, {
          status: 'succeeded',
          outcome: 'started',
          reasonCode: null,
          detail: `首轮已启动（attempt ${attempt}）`,
          leaseUntil: null,
          nextAttemptAt: null,
          finishedAt: finishIso,
          updatedAt: finishIso
        })
        this.auditAutoTrigger(
          'started',
          {
            id: fresh.id,
            rootTaskId: fresh.rootTaskId,
            taskId: fresh.taskId,
            cause: fresh.cause,
            actorClient: fresh.actorClient,
            sessionId: fresh.sessionId,
            goalEpoch: fresh.goalEpoch
          },
          null,
          `attempt ${attempt}`
        )
      })
    } catch (error) {
      const detail = (error instanceof Error ? error.message : String(error)).slice(0, 1000)
      this.ctx.runWrite(() => {
        const fresh = this.ctx.db
          .select()
          .from(cognitiveAutomationJobs)
          .where(eq(cognitiveAutomationJobs.id, jobId))
          .get()
        if (!fresh) return
        const attemptNow = fresh.attempts
        const exhausted = attemptNow >= fresh.maxAttempts
        const finishIso = this.ctx.nowIso()
        const nextIso = exhausted
          ? null
          : new Date(this.ctx.nowDate().getTime() + automationRetryDelayMs(attemptNow)).toISOString()
        this.updateJob(jobId, {
          status: exhausted ? 'dead' : 'retrying',
          outcome: 'failed',
          reasonCode: exhausted ? 'start_retry_exhausted' : 'start_failed',
          detail: `${detail}（attempt ${attemptNow}/${fresh.maxAttempts}）`,
          nextAttemptAt: nextIso,
          leaseUntil: null,
          finishedAt: exhausted ? finishIso : null,
          updatedAt: finishIso
        })
        this.auditAutoTrigger(
          'failed',
          {
            id: fresh.id,
            rootTaskId: fresh.rootTaskId,
            taskId: fresh.taskId,
            cause: fresh.cause,
            actorClient: fresh.actorClient,
            sessionId: fresh.sessionId,
            goalEpoch: fresh.goalEpoch
          },
          exhausted ? 'start_retry_exhausted' : 'start_failed',
          detail
        )
      })
    }
  }

  private resolveRootTask(taskId: string): {
    rootTaskId: string | null
    reason?: 'task_missing' | 'parent_cycle'
  } {
    let current = taskId
    const visited = new Set<string>()
    while (true) {
      if (visited.has(current)) return { rootTaskId: null, reason: 'parent_cycle' }
      visited.add(current)
      const row = this.ctx.db
        .select({ id: tasks.id, parentId: tasks.parentId })
        .from(tasks)
        .where(eq(tasks.id, current))
        .get()
      if (!row) return { rootTaskId: null, reason: 'task_missing' }
      if (!row.parentId) return { rootTaskId: row.id }
      current = row.parentId
    }
  }

  private latestSessionForRoot(rootTaskId: string): SessionRow | null {
    return (
      this.ctx.db
        .select()
        .from(cognitiveSessions)
        .where(eq(cognitiveSessions.rootTaskId, rootTaskId))
        .orderBy(desc(cognitiveSessions.createdAt), desc(cognitiveSessions.id))
        .limit(1)
        .get() ?? null
    )
  }

  /**
   * 任务树未结束会话互斥：created/running/waiting/paused/escalated 的会话，
   * 只要其根与候选根存在祖先/后代重叠（任一方在另一方子树内）即视为冲突。
   * halted/completed/failed 不阻塞；历史已重叠数据不做强制清理。
   */
  findOverlappingUnfinishedSession(
    rootTaskId: string,
    excludeSessionId?: string
  ): CognitiveSession | null {
    const allTasks = this.ctx.db
      .select({ id: tasks.id, parentId: tasks.parentId })
      .from(tasks)
      .all()
    const parentById = new Map(allTasks.map((task) => [task.id, task.parentId]))
    const ancestorsOf = (taskId: string): Set<string> => {
      const result = new Set<string>()
      let current: string | null | undefined = taskId
      while (current && !result.has(current)) {
        result.add(current)
        current = parentById.get(current) ?? null
      }
      return result
    }
    const candidateAncestors = ancestorsOf(rootTaskId)
    const activeStatuses: CognitiveSession['status'][] = [
      'created',
      'running',
      'waiting',
      'paused',
      'escalated'
    ]
    const rows = this.ctx.db
      .select()
      .from(cognitiveSessions)
      .where(inArray(cognitiveSessions.status, activeStatuses))
      .all()
    for (const row of rows) {
      if (excludeSessionId && row.id === excludeSessionId) continue
      if (candidateAncestors.has(row.rootTaskId)) return row
      if (ancestorsOf(row.rootTaskId).has(rootTaskId)) return row
    }
    return null
  }

  private taskTitle(taskId: string | null): string {
    if (!taskId) return '未知根任务'
    const row = this.ctx.db
      .select({ title: tasks.title })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .get()
    return row?.title ?? taskId
  }

  private isRootGoalAchieved(rootTaskId: string): boolean {
    const allTasks = this.ctx.db
      .select({ id: tasks.id, parentId: tasks.parentId, status: tasks.status })
      .from(tasks)
      .all()
    if (!allTasks.some((task) => task.id === rootTaskId)) return false
    const childrenByParent = new Map<string | null, string[]>()
    for (const task of allTasks) {
      const list = childrenByParent.get(task.parentId) ?? []
      list.push(task.id)
      childrenByParent.set(task.parentId, list)
    }
    const subtree = new Set<string>()
    const stack = [rootTaskId]
    while (stack.length > 0) {
      const current = stack.pop()
      if (!current || subtree.has(current)) continue
      subtree.add(current)
      for (const childId of childrenByParent.get(current) ?? []) stack.push(childId)
    }
    const subtreeTasks = allTasks.filter((task) => subtree.has(task.id))
    if (subtreeTasks.length === 0 || !subtreeTasks.every((task) => task.status === 'completed')) {
      return false
    }
    const issueRows = this.ctx.db
      .select({ status: issues.status })
      .from(issues)
      .where(inArray(issues.taskId, [...subtree]))
      .all()
    return issueRows.every((issue) => issue.status === 'resolved')
  }

  // ---------------------------------------------------------------------------
  // 事件、定时器与恢复
  // ---------------------------------------------------------------------------

  runCycle(
    sessionId: string,
    trigger: CognitiveTrigger,
    now: Date = this.ctx.nowDate()
  ): CognitiveCycleOutcome | null {
    return this.runCycleInternal(sessionId, trigger, now)
  }

  handleDomainEvent(
    event: DomainEvent,
    now: Date = this.ctx.nowDate()
  ): CognitiveCycleOutcome[] {
    return this.handleDomainEvents([event], now)
  }

  /**
   * 批量处理领域事件：
   * - 每个批次按事件作用域过滤到相关会话；
   * - 同一会话在一个批次内最多推进一轮（事件类型取并集供等待态判断）；
   * - 幂等键基于稳定事件 id 集合，不依赖可能碰撞的 type/entity/createdAt。
   */
  handleDomainEvents(
    events: DomainEvent[],
    now: Date = this.ctx.nowDate()
  ): CognitiveCycleOutcome[] {
    const unique = new Map<string, DomainEvent>()
    for (const event of events) {
      if (!RELEVANT_DOMAIN_EVENTS.has(event.type)) continue
      const identity = eventIdentity(event)
      if (!unique.has(identity)) unique.set(identity, event)
    }
    const batch = [...unique.values()]
    if (batch.length === 0) return []
    const sessions = this.ctx.db
      .select()
      .from(cognitiveSessions)
      .where(inArray(cognitiveSessions.status, ['running', 'waiting']))
      .all()
    if (sessions.length === 0) return []

    const allTasks = this.ctx.db
      .select({ id: tasks.id, parentId: tasks.parentId })
      .from(tasks)
      .all()
    const childrenByParent = new Map<string, string[]>()
    for (const row of allTasks) {
      if (!row.parentId) continue
      const list = childrenByParent.get(row.parentId) ?? []
      list.push(row.id)
      childrenByParent.set(row.parentId, list)
    }
    const subtreeByRoot = new Map<string, Set<string>>()
    const subtreeFor = (rootId: string): Set<string> => {
      const cached = subtreeByRoot.get(rootId)
      if (cached) return cached
      const result = new Set<string>()
      const stack = [rootId]
      while (stack.length > 0) {
        const current = stack.pop()
        if (!current || result.has(current)) continue
        result.add(current)
        for (const childId of childrenByParent.get(current) ?? []) stack.push(childId)
      }
      subtreeByRoot.set(rootId, result)
      return result
    }
    const dependentsByUpstream = new Map<string, string[]>()
    for (const dependency of this.ctx.db.select().from(taskDependencies).all()) {
      const list = dependentsByUpstream.get(dependency.dependsOnTaskId) ?? []
      list.push(dependency.taskId)
      dependentsByUpstream.set(dependency.dependsOnTaskId, list)
    }
    const scoped = new Map<string, { ids: string[] | null; events: DomainEvent[] }>()
    for (const event of batch) {
      scoped.set(eventIdentity(event), { ids: this.resolveEventScope(event), events: [event] })
    }

    const outcomes: CognitiveCycleOutcome[] = []
    for (const session of sessions) {
      if (!this.isAutonomousSession(session)) continue
      const subtree = subtreeFor(session.rootTaskId)
      const relevant: DomainEvent[] = []
      for (const event of batch) {
        const scope = scoped.get(eventIdentity(event))?.ids ?? null
        if (
          scope === null ||
          scope.includes(session.rootTaskId) ||
          scope.some((id) => {
            if (subtree.has(id)) return true
            return (dependentsByUpstream.get(id) ?? []).some((taskId) => subtree.has(taskId))
          })
        ) {
          relevant.push(event)
        }
      }
      if (relevant.length === 0) continue
      const ids = relevant.map(eventIdentity).sort()
      const key = normalizeTriggerKey(
        `events:${createHash('sha256').update(ids.join('\n')).digest('hex').slice(0, 32)}`
      )
      const eventTypes = [...new Set(relevant.map((event) => event.type))]
      const detail = `${relevant.length} 个领域事件：${[
        ...new Set(relevant.map((event) => `${event.type}:${event.action}`))
      ]
        .join('、')
        .slice(0, 400)}`
      try {
        const outcome = this.runCycleInternal(
          session.id,
          {
            kind: 'event',
            key,
            detail,
            eventType: eventTypes[0],
            eventTypes
          },
          now
        )
        if (outcome) outcomes.push(outcome)
      } catch (error) {
        console.error(
          `[flowtask] 认知会话 ${session.id} 处理领域事件失败:`,
          error instanceof Error ? error.message : error
        )
      }
    }
    return outcomes
  }

  /**
   * scopeTaskIds 显式给出（含 [] 表示影响面未知→全局）；旧式无 scope 的事件按 entityId
   * 回退解析；解析不到时返回 null（全局、保守唤醒）。
   */
  private resolveEventScope(event: DomainEvent): string[] | null {
    if (event.scopeTaskIds !== undefined) {
      return event.scopeTaskIds.length === 0 ? null : [...new Set(event.scopeTaskIds)]
    }
    if (event.type === 'tasks.changed' || event.type === 'git.changed') {
      return event.entityId ? [event.entityId] : null
    }
    if (event.type === 'issues.changed' && event.entityId) {
      const issue = this.ctx.db
        .select({ taskId: issues.taskId })
        .from(issues)
        .where(eq(issues.id, event.entityId))
        .get()
      return issue ? [issue.taskId] : null
    }
    if (event.type === 'evidence.changed' && event.entityId) {
      const row = this.ctx.db
        .select({ taskId: evidence.taskId })
        .from(evidence)
        .where(eq(evidence.id, event.entityId))
        .get()
      return row ? [row.taskId] : null
    }
    return null
  }

  handleDueTimers(now: Date = this.ctx.nowDate()): CognitiveCycleOutcome[] {
    const rows = this.ctx.db
      .select({ session: cognitiveSessions, state: cognitiveStates })
      .from(cognitiveSessions)
      .innerJoin(cognitiveStates, eq(cognitiveStates.sessionId, cognitiveSessions.id))
      .where(inArray(cognitiveSessions.status, ['running', 'waiting']))
      .all()
    const outcomes: CognitiveCycleOutcome[] = []
    for (const row of rows) {
      if (!this.isAutonomousSession(row.session)) continue
      const control = row.state.state.control
      if (!control.wakeAt) continue
      if (Date.parse(control.wakeAt) > now.getTime()) continue
      try {
        const existingTimer = this.findCycleByTrigger(
          row.session.id,
          `timer:${row.session.id}:${control.wakeAt}`
        )
        if (existingTimer) {
          // 到期指针已执行过（例如上次异常后重试）但状态仍停留旧 wakeAt：
          // 只把等待指针推进到当前时间之后，避免 0ms 定时器空转，不伪造新的决策周期。
          this.advanceStaleWake(row.session.id, now)
          continue
        }
        const outcome = this.runCycleInternal(
          row.session.id,
          {
            kind: 'timer',
            key: `timer:${row.session.id}:${control.wakeAt}`,
            detail: control.wakeAt
          },
          now
        )
        if (outcome) outcomes.push(outcome)
      } catch (error) {
        console.error(
          `[flowtask] 认知会话 ${row.session.id} 处理定时唤醒失败:`,
          error instanceof Error ? error.message : error
        )
        this.advanceStaleWake(row.session.id, now)
      }
    }
    return outcomes
  }

  /**
   * 定时唤醒无法推进状态时（触发键已存在或执行抛错），把旧 wakeAt 指针推进到 now+1ms，
   * 防止运行时对过期 wakeAt 反复 0ms 唤醒；不修改任务事实，也不生成新的决策记录。
   */
  private advanceStaleWake(sessionId: string, now: Date): void {
    try {
      this.ctx.runWrite(() => {
        const fresh = this.getStateRow(sessionId)
        const freshSession = this.getSessionRow(sessionId)
        if (!fresh) return
        if (freshSession.status !== 'running' && freshSession.status !== 'waiting') return
        const wakeAt = fresh.state.control.wakeAt
        if (!wakeAt || Date.parse(wakeAt) > now.getTime()) return
        const nextWakeAt = new Date(now.getTime() + 1).toISOString()
        const state = this.withControl(fresh.state, { wakeAt: nextWakeAt })
        this.persistState(sessionId, fresh.revision, state, now.toISOString())
      })
    } catch (error) {
      console.error(
        `[flowtask] 认知会话 ${sessionId} 推进过期唤醒指针失败:`,
        error instanceof Error ? error.message : error
      )
    }
  }

  recover(now: Date = this.ctx.nowDate()): CognitiveCycleOutcome[] {
    const sessions = this.ctx.db
      .select()
      .from(cognitiveSessions)
      .where(inArray(cognitiveSessions.status, ['running', 'waiting']))
      .all()
    const outcomes: CognitiveCycleOutcome[] = []
    for (const session of sessions) {
      if (!this.isAutonomousSession(session)) continue
      try {
        const stateRow = this.getStateRow(session.id)
        if (!stateRow) {
          this.restoreStateFromCheckpoint(session.id, now.toISOString())
        }
        // 所有 running/waiting 会话都在启动时重新感知：即使 wakeAt 未到，
        // 也要兜住进程退出前提交了事实、但内存事件还未消费的“丢失唤醒”。
        // 事实指纹未变化时 executeCycle 会直接返回 null，不产生空转周期。
        const lastCycle = this.ctx.db
          .select({ seq: cognitiveCycles.seq })
          .from(cognitiveCycles)
          .where(eq(cognitiveCycles.sessionId, session.id))
          .orderBy(desc(cognitiveCycles.seq))
          .limit(1)
          .get()
        const nextSeq = (lastCycle?.seq ?? 0) + 1
        const outcome = this.runCycleInternal(
          session.id,
          {
            kind: 'recovery',
            key: `recovery:${session.id}:${nextSeq}`,
            detail: 'startup-recovery'
          },
          now
        )
        if (outcome) outcomes.push(outcome)
      } catch (error) {
        console.error(
          `[flowtask] 认知会话 ${session.id} 重启恢复失败:`,
          error instanceof Error ? error.message : error
        )
      }
    }
    return outcomes
  }

  /**
   * 状态行缺失（例如异常退出或外部损坏）时，用最新检查点恢复认知状态；
   * 恢复后仍由调用方重新感知任务事实，检查点仅提供上一次已提交的认知解释。
   */
  private restoreStateFromCheckpoint(sessionId: string, nowIso: string): StateRow | null {
    return this.ctx.runWrite(() => {
      const existing = this.getStateRow(sessionId)
      if (existing) return existing
      const checkpoint = this.ctx.db
        .select()
        .from(cognitiveCheckpoints)
        .where(eq(cognitiveCheckpoints.sessionId, sessionId))
        .orderBy(
          desc(cognitiveCheckpoints.revision),
          desc(cognitiveCheckpoints.createdAt),
          desc(cognitiveCheckpoints.id)
        )
        .limit(1)
        .get()
      if (!checkpoint) return null
      this.ctx.db
        .insert(cognitiveStates)
        .values({
          sessionId,
          revision: checkpoint.revision,
          state: checkpoint.state,
          updatedAt: nowIso
        })
        .run()
      writeAudit(this.ctx, {
        entityType: 'cognitive_session',
        entityId: sessionId,
        action: 'cognitive.checkpoint.restore',
        summary: `从检查点恢复认知状态（revision ${checkpoint.revision}）`,
        before: null,
        after: {
          schemaVersion: COGNITIVE_SCHEMA_VERSION,
          checkpointId: checkpoint.id,
          revision: checkpoint.revision
        },
        wc: ENGINE_WC
      })
      this.ctx.emitEvent('cognitive.changed', 'cognitive.checkpoint.restore', 'fcvm', sessionId)
      return this.getStateRow(sessionId)
    })
  }

  // ---------------------------------------------------------------------------
  // 外环周期
  // ---------------------------------------------------------------------------

  private runCycleInternal(
    sessionId: string,
    trigger: CognitiveTrigger,
    now: Date
  ): CognitiveCycleOutcome | null {
    const outcome = this.ctx.runWrite(() => this.executeCycle(sessionId, trigger, now))
    if (!outcome) return null
    return this.continueAfterReassess(sessionId, outcome, now, trigger.kind === 'reassess')
  }

  private continueAfterReassess(
    sessionId: string,
    outcome: CognitiveCycleOutcome,
    now: Date,
    alreadyFollowUp = false
  ): CognitiveCycleOutcome {
    if (alreadyFollowUp || outcome.decision.decision !== 'reassess') return outcome
    const followUp =
      this.runCycleInternal(
        sessionId,
        {
          kind: 'reassess',
          key: `reassess-followup:${outcome.cycle.seq}`,
          detail: 'auto-follow-up'
        },
        now
      ) ?? null
    return followUp ?? outcome
  }

  private executeCycle(
    sessionId: string,
    trigger: CognitiveTrigger,
    now: Date
  ): CognitiveCycleOutcome | null {
    const session = this.getSessionRow(sessionId)
    const nowIso = now.toISOString()
    const triggerKey = normalizeTriggerKey(trigger.key)
    const existing = this.findCycleByTrigger(sessionId, triggerKey)
    if (existing) return this.loadOutcome(existing)

    const stateRow = this.getStateRow(sessionId)
    if (!this.isTriggerAllowed(session, stateRow, trigger, now)) return null
    const previousState = stateRow?.state ?? null

    // PERCEIVE
    let perception = this.perceive(session, now)
    if (this.deliveryGate) {
      try {
        const gateRootId = this.deliveryGate.resolveGateRootId(session.rootTaskId)
        this.deliveryGate.syncForRoot(gateRootId, session.id)
        perception = {
          ...perception,
          deliveryGate: this.deliveryGate.getCognitiveSummary(gateRootId)
        }
      } catch (error) {
        console.error(
          `[flowtask] 认知会话 ${session.id} 同步交付门禁失败:`,
          error instanceof Error ? error.message : error
        )
      }
    }
    const factsHash = perceptionFingerprint(perception)

    // 事件/恢复只是“重新观察”的触发器：事实没有变化时不产生周期、不消耗预算。
    // 旧状态没有 factsHash 时照常跑一轮并补齐该字段。
    if (
      (trigger.kind === 'event' || trigger.kind === 'recovery') &&
      previousState?.perception.factsHash === factsHash
    ) {
      return null
    }

    // EVALUATE
    // 停滞基准取会话开始/恢复时刻与任务最近活动时间的较晚者：旧任务首次启动或人工恢复后
    // 从新的基准计时，避免把会话尚未观察的历史闲置误判为当前停滞；任务事实不被修改。
    const stallBaselineAt = maxIso([
      session.startedAt,
      previousState?.control.stallResetAt ?? null,
      perception.lastActivityAt
    ])
    const evaluation = evaluatePerception(perception, session.policy, previousState, now, stallBaselineAt)

    // DECIDE
    const outcome = decideCognitive({
      evaluation,
      perception,
      previousState,
      policy: session.policy,
      now,
      triggerKind: trigger.kind,
      factsFingerprint: factsHash
    })

    // CONTROL
    const activeTask = perception.nextTask
      ? (perception.tasks.find((task) => task.id === perception.nextTask?.taskId) ?? null)
      : null
    const activeTaskId = activeTask?.id ?? null
    const preInnerLoop = deriveInnerLoop(perception, evaluation, previousState, nowIso)
    const consumeRetry = outcome.consumesRetry
    const previousLedger = retryLedgerForState(previousState)
    const previousEntry = activeTaskId
      ? (previousLedger[activeTaskId] ?? emptyRetryEntry())
      : emptyRetryEntry()
    const retriesUsed = previousEntry.retriesUsed + (consumeRetry ? 1 : 0)
    const retryByTask = { ...previousLedger }
    let nextRetryAt: string | null = null
    if (activeTaskId) {
      const keepsPendingBackoff =
        outcome.decision === 'reassess' ||
        (outcome.decision === 'wait' && outcome.reasonCode === 'retry_backoff')
      retryByTask[activeTaskId] = {
        retriesUsed,
        nextRetryAt:
          outcome.decision === 'retry'
            ? outcome.wakeAt
            : keepsPendingBackoff
              ? previousEntry.nextRetryAt
              : null,
        basisFingerprint:
          outcome.decision === 'retry' || consumeRetry
            ? factsHash
            : previousEntry.basisFingerprint
      }
      nextRetryAt = retryByTask[activeTaskId]!.nextRetryAt
    }
    const attempt = activeTask
      ? retriesUsed + 1
      : (previousState?.execution.innerLoop.attempt ?? 1)
    const innerLoop: CognitiveInnerLoop = {
      ...preInnerLoop,
      attempt,
      taskId: activeTaskId,
      taskTitle: activeTask?.title ?? null,
      updatedAt: nowIso,
      detail: consumeRetry
        ? `${outcome.reasonText}（第 ${attempt} 次尝试，退避至 ${nextRetryAt ?? nowIso}）`
        : preInnerLoop.detail
    }
    const execution: CognitiveExecution = {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      currentTaskId: activeTaskId,
      currentTaskTitle: activeTask?.title ?? null,
      innerLoop,
      retriesUsed,
      maxRetries: session.policy.maxRetriesPerTask,
      nextRetryAt,
      retryByTask
    }

    const statusAfter = statusAfterDecision(outcome)
    const lastCycle = this.ctx.db
      .select({ seq: cognitiveCycles.seq })
      .from(cognitiveCycles)
      .where(eq(cognitiveCycles.sessionId, sessionId))
      .orderBy(desc(cognitiveCycles.seq))
      .limit(1)
      .get()
    const seq = (lastCycle?.seq ?? 0) + 1
    const cyclesRun = Math.max(previousState?.control.cyclesRun ?? 0, lastCycle?.seq ?? 0) + 1
    const cycleId = newId()
    const decisionId = newId()
    const decisionKey = `decision:${sessionId}:${seq}`
    const control: CognitiveControlState = {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      lastDecision: outcome.decision,
      lastDecisionAt: nowIso,
      lastCycleId: cycleId,
      cyclesRun,
      waitReason: outcome.waitReason,
      waitReasonText: outcome.waitReasonText,
      wakeKind: outcome.wakeKind,
      wakeEvents: outcome.wakeEvents,
      wakeAt: outcome.wakeAt,
      requiresHuman: outcome.requiresHuman,
      reassessRequested: false,
      stallResetAt: outcome.resetStallBaseline ? nowIso : stallBaselineAt
    }
    const state: CognitiveStatePayload = {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      objective: session.objective,
      progress: evaluation.progress,
      execution,
      perception: {
        schemaVersion: COGNITIVE_SCHEMA_VERSION,
        observedAt: perception.observedAt,
        factsHash,
        structureHash: perception.structureHash,
        riskLevel: evaluation.riskLevel,
        stability: evaluation.stability,
        momentum: evaluation.momentum,
        evidenceCoverage: evaluation.evidenceCoverage,
        dependencyHealth: evaluation.dependencyHealth,
        acceptanceHealth: evaluation.acceptanceHealth,
        manualReview: evaluation.manualReview,
        stagnation: evaluation.stagnation,
        consecutiveFailures: evaluation.consecutiveFailures,
        deliveryGate: perception.deliveryGate
      },
      control
    }

    const stateRevision = this.persistState(
      sessionId,
      stateRow?.revision ?? null,
      state,
      nowIso
    )
    const terminal = isTerminalStatus(statusAfter)
    if (statusAfter === 'completed') {
      this.completeSession(session, nowIso)
    } else {
      this.updateSessionRow(
        session,
        {
          status: statusAfter,
          startedAt: session.startedAt ?? nowIso,
          endedAt: terminal ? nowIso : null,
          lastCycleAt: nowIso
        },
        nowIso
      )
    }

    const action: CognitiveActionResult = {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      decision: outcome.decision,
      sessionStatusBefore: session.status,
      sessionStatusAfter: statusAfter,
      taskId: outcome.taskId,
      attempt: activeTaskId ? attempt : null,
      retriesUsed,
      waitReason: outcome.waitReason,
      waitReasonText: outcome.waitReasonText,
      wakeKind: outcome.wakeKind,
      wakeAt: outcome.wakeAt,
      wakeEvents: outcome.wakeEvents,
      reasonCode: outcome.reasonCode,
      reasonText: outcome.reasonText,
      idempotencyKey: decisionKey
    }

    const placeholderVerify: CognitiveVerify = {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      ok: false,
      checks: [],
      verifiedAt: nowIso
    }
    this.ctx.db
      .insert(cognitiveCycles)
      .values({
        id: cycleId,
        sessionId,
        seq,
        triggerKind: trigger.kind,
        triggerKey,
        triggerDetail: trigger.detail ?? null,
        attempt,
        perception,
        evaluation,
        innerLoop,
        decision: outcome.decision,
        decisionId,
        action,
        verify: placeholderVerify,
        status: 'completed',
        startedAt: nowIso,
        finishedAt: nowIso,
        createdAt: nowIso
      })
      .run()
    this.ctx.db
      .insert(cognitiveDecisions)
      .values({
        id: decisionId,
        sessionId,
        cycleId,
        decision: outcome.decision,
        reasonCode: outcome.reasonCode,
        reason: outcome.reasonText,
        taskId: outcome.taskId,
        action,
        idempotencyKey: decisionKey,
        createdAt: nowIso
      })
      .run()
    for (const signal of buildSignalsForEvaluation(evaluation, execution)) {
      this.ctx.db
        .insert(cognitiveSignals)
        .values({
          id: newId(),
          sessionId,
          cycleId,
          kind: signal.kind,
          value: signal.value,
          createdAt: nowIso
        })
        .run()
    }
    this.insertCheckpoint(
      sessionId,
      cycleId,
      stateRevision,
      `cycle:${outcome.decision}`,
      state,
      nowIso
    )
    this.pruneCheckpoints(sessionId)
    this.pruneCycles(sessionId)
    writeAudit(this.ctx, {
      entityType: 'cognitive_session',
      entityId: sessionId,
      action: `cognitive.cycle.${outcome.decision}`,
      summary: `认知会话第 ${seq} 轮：${outcome.reasonText}`,
      before: null,
      after: {
        schemaVersion: COGNITIVE_SCHEMA_VERSION,
        decision: outcome.decision,
        sessionStatus: statusAfter,
        waitReason: outcome.waitReason,
        wakeKind: outcome.wakeKind,
        wakeAt: outcome.wakeAt
      },
      wc: ENGINE_WC
    })

    // VERIFY
    const verify = this.verifyCycle({
      sessionId,
      cycleId,
      decisionId,
      expectedStatus: statusAfter,
      expectedSessionRevision: session.revision + 1,
      expectedStateRevision: stateRevision,
      expectedState: state,
      expectedDecisionId: decisionId,
      rootTaskId: session.rootTaskId,
      outcome,
      nowIso
    })
    this.ctx.db
      .update(cognitiveCycles)
      .set({ verify, status: verify.ok ? 'completed' : 'failed', finishedAt: nowIso })
      .where(eq(cognitiveCycles.id, cycleId))
      .run()
    if (!verify.ok) {
      if (outcome.decision === 'complete') {
        // 完成事务不能保留一个“状态已 completed 但写后校验失败”的半成品；
        // 抛错让外层 runWrite 整体回滚，下一轮重新评估/验证。
        throw new FlowTaskError('STATE_CONFLICT', '认知完成校验失败，已完成事务已回滚，请重新评估')
      }
      this.markVerifyFailed(sessionId, nowIso)
    }
    this.ctx.emitEvent('cognitive.changed', `cognitive.cycle.${outcome.decision}`, 'fcvm', sessionId)
    return this.loadOutcomeById(cycleId)
  }

  // ---------------------------------------------------------------------------
  // 感知与状态
  // ---------------------------------------------------------------------------

  private perceive(session: SessionRow, now: Date): CognitivePerception {
    const nowIso = now.toISOString()
    const missingPerception = (): CognitivePerception => ({
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      observedAt: nowIso,
      rootTaskId: session.rootTaskId,
      rootExists: false,
      rootStatus: null,
      structureHash: createHash('sha256').update(`missing:${session.rootTaskId}`).digest('hex').slice(0, 32),
      tasks: [],
      dependencies: [],
      nextTask: null,
      lastActivityAt: null
    })
    // 先读轻量 id/parent/status 定位子树与祖先；完整任务行只读取子树内的任务。
    const allTaskBrief = this.ctx.db
      .select({ id: tasks.id, parentId: tasks.parentId, status: tasks.status })
      .from(tasks)
      .all()
    if (!allTaskBrief.some((task) => task.id === session.rootTaskId)) return missingPerception()
    const briefById = new Map(allTaskBrief.map((task) => [task.id, task]))
    const childrenByParent = new Map<string | null, string[]>()
    for (const task of allTaskBrief) {
      const list = childrenByParent.get(task.parentId) ?? []
      list.push(task.id)
      childrenByParent.set(task.parentId, list)
    }
    const subtree = new Set<string>()
    const stack = [session.rootTaskId]
    while (stack.length > 0) {
      const current = stack.pop()
      if (!current || subtree.has(current)) continue
      subtree.add(current)
      for (const childId of childrenByParent.get(current) ?? []) stack.push(childId)
    }
    const subtreeIds = [...subtree]
    const subtreeTasks = this.ctx.db
      .select()
      .from(tasks)
      .where(inArray(tasks.id, subtreeIds))
      .all()
    const rootTask = subtreeTasks.find((task) => task.id === session.rootTaskId)
    if (!rootTask) return missingPerception()
    const taskById = new Map(subtreeTasks.map((task) => [task.id, task]))
    const relevantDependencies = this.ctx.db
      .select()
      .from(taskDependencies)
      .where(inArray(taskDependencies.taskId, subtreeIds))
      .all()
      .sort(
        (a, b) =>
          a.taskId.localeCompare(b.taskId) || a.dependsOnTaskId.localeCompare(b.dependsOnTaskId)
      )
    const externalDependencyIds = [
      ...new Set(
        relevantDependencies
          .map((dependency) => dependency.dependsOnTaskId)
          .filter((taskId) => !subtree.has(taskId))
      )
    ]
    const externalDependencyTasks =
      externalDependencyIds.length === 0
        ? []
        : this.ctx.db
            .select({
              id: tasks.id,
              title: tasks.title,
              parentId: tasks.parentId,
              status: tasks.status,
              position: tasks.position,
              blockDeep: tasks.blockDeep
            })
            .from(tasks)
            .where(inArray(tasks.id, externalDependencyIds))
            .all()

    const criteriaRows = this.ctx.db
      .select()
      .from(acceptanceCriteria)
      .where(inArray(acceptanceCriteria.taskId, subtreeIds))
      .all()
    const issueRows = this.ctx.db
      .select()
      .from(issues)
      .where(inArray(issues.taskId, subtreeIds))
      .all()
    const evidenceRows = this.ctx.db
      .select({
        taskId: evidence.taskId,
        criterionId: evidence.criterionId,
        createdAt: evidence.createdAt
      })
      .from(evidence)
      .where(inArray(evidence.taskId, subtreeIds))
      .all()
    const commitRows = this.ctx.db
      .select({ taskId: taskGitCommits.taskId, createdAt: taskGitCommits.createdAt })
      .from(taskGitCommits)
      .where(inArray(taskGitCommits.taskId, subtreeIds))
      .all()
    const submissionRows = this.ctx.db
      .select()
      .from(acceptanceSubmissions)
      .where(inArray(acceptanceSubmissions.taskId, subtreeIds))
      .orderBy(asc(acceptanceSubmissions.createdAt), asc(acceptanceSubmissions.id))
      .all()

    const criteriaByTask = new Map<string, typeof criteriaRows>()
    const criterionIds = new Set<string>()
    for (const criterion of criteriaRows) {
      criterionIds.add(criterion.id)
      const list = criteriaByTask.get(criterion.taskId) ?? []
      list.push(criterion)
      criteriaByTask.set(criterion.taskId, list)
    }
    const issuesByTask = new Map<string, typeof issueRows>()
    for (const issue of issueRows) {
      const list = issuesByTask.get(issue.taskId) ?? []
      list.push(issue)
      issuesByTask.set(issue.taskId, list)
    }
    const evidenceCountByTask = new Map<string, number>()
    for (const row of evidenceRows) {
      evidenceCountByTask.set(row.taskId, (evidenceCountByTask.get(row.taskId) ?? 0) + 1)
    }
    const commitCountByTask = new Map<string, number>()
    for (const row of commitRows) {
      commitCountByTask.set(row.taskId, (commitCountByTask.get(row.taskId) ?? 0) + 1)
    }
    const criteriaWithEvidenceByTask = new Map<string, Set<string>>()
    for (const row of evidenceRows) {
      if (!row.criterionId || !criterionIds.has(row.criterionId)) continue
      const set = criteriaWithEvidenceByTask.get(row.taskId) ?? new Set<string>()
      set.add(row.criterionId)
      criteriaWithEvidenceByTask.set(row.taskId, set)
    }
    const submissionsByTask = new Map<string, typeof submissionRows>()
    const latestSubmissionByTask = new Map<string, (typeof submissionRows)[number]>()
    for (const submission of submissionRows) {
      const list = submissionsByTask.get(submission.taskId) ?? []
      list.push(submission)
      submissionsByTask.set(submission.taskId, list)
      latestSubmissionByTask.set(submission.taskId, submission)
    }
    const issueActivityByTask = new Map<string, string>()
    for (const issue of issueRows) {
      const current = issueActivityByTask.get(issue.taskId)
      const latest = maxIso([current, issue.updatedAt, issue.createdAt])
      if (latest) issueActivityByTask.set(issue.taskId, latest)
    }
    const evidenceActivityByTask = new Map<string, string>()
    for (const row of evidenceRows) {
      const latest = maxIso([evidenceActivityByTask.get(row.taskId), row.createdAt])
      if (latest) evidenceActivityByTask.set(row.taskId, latest)
    }
    const commitActivityByTask = new Map<string, string>()
    for (const row of commitRows) {
      const latest = maxIso([commitActivityByTask.get(row.taskId), row.createdAt])
      if (latest) commitActivityByTask.set(row.taskId, latest)
    }

    const dependencyBlockedIds = new Set<string>()
    for (const dependency of relevantDependencies) {
      if (briefById.get(dependency.dependsOnTaskId)?.status !== 'completed') {
        dependencyBlockedIds.add(dependency.taskId)
      }
    }
    const cancelledCache = new Map<string, boolean>()
    const hasCancelledAncestor = (taskId: string): boolean => {
      const cached = cancelledCache.get(taskId)
      if (cached !== undefined) return cached
      let current = briefById.get(taskId)
      const visited = new Set<string>()
      let result = false
      while (current?.parentId) {
        if (visited.has(current.parentId)) break
        visited.add(current.parentId)
        const parent = briefById.get(current.parentId)
        if (!parent) break
        if (parent.status === 'cancelled') {
          result = true
          break
        }
        current = parent
      }
      cancelledCache.set(taskId, result)
      return result
    }

    const activityCandidates: Array<string | null> = []
    const taskFacts: CognitiveTaskFacts[] = []
    for (const task of subtreeTasks) {
      const taskCriteria = criteriaByTask.get(task.id) ?? []
      const taskIssues = issuesByTask.get(task.id) ?? []
      const unresolvedIssues = taskIssues.filter(
        (issue) => issue.status === 'open' || issue.status === 'in_progress'
      )
      const severeIssues = unresolvedIssues.filter(
        (issue) => issue.severity === 'fatal' || issue.severity === 'serious'
      )
      const submissions = submissionsByTask.get(task.id) ?? []
      const latest = latestSubmissionByTask.get(task.id) ?? null
      let consecutiveFailures = 0
      for (let index = submissions.length - 1; index >= 0; index -= 1) {
        const submission = submissions[index]
        if (!submission || submission.passed) break
        consecutiveFailures += 1
      }
      const dependencyBlocked = dependencyBlockedIds.has(task.id)
      const active = task.status === 'pending' || task.status === 'in_progress'
      const facts: CognitiveTaskFacts = {
        id: task.id,
        parentId: task.parentId,
        title: task.title,
        status: task.status,
        position: task.position,
        blockDeep: task.blockDeep,
        updatedAt: task.updatedAt,
        startedAt: task.startedAt,
        completedAt: task.completedAt,
        criteria: {
          total: taskCriteria.length,
          passed: taskCriteria.filter((criterion) => criterion.status === 'passed').length,
          pending: taskCriteria.filter((criterion) => criterion.status === 'pending').length,
          rejected: taskCriteria.filter((criterion) => criterion.status === 'rejected').length,
          manualPending: taskCriteria.filter(
            (criterion) => criterion.requireManualReview && criterion.status !== 'passed'
          ).length,
          withEvidence: criteriaWithEvidenceByTask.get(task.id)?.size ?? 0
        },
        unresolvedIssues: {
          total: unresolvedIssues.length,
          severe: severeIssues.length
        },
        evidenceCount: evidenceCountByTask.get(task.id) ?? 0,
        gitCommitCount: commitCountByTask.get(task.id) ?? 0,
        latestSubmission: latest
          ? {
              id: latest.id,
              passed: latest.passed,
              mode: latest.mode,
              source: latest.source,
              createdAt: latest.createdAt
            }
          : null,
        consecutiveFailures,
        dependencyBlocked,
        blocked: active && (dependencyBlocked || hasCancelledAncestor(task.id))
      }
      taskFacts.push(facts)
      activityCandidates.push(task.updatedAt)
      if (latest) activityCandidates.push(latest.createdAt)
      activityCandidates.push(
        issueActivityByTask.get(task.id) ?? null,
        evidenceActivityByTask.get(task.id) ?? null,
        commitActivityByTask.get(task.id) ?? null
      )
    }

    const nextCandidate = findNextTask({
      tasks: [...subtreeTasks, ...externalDependencyTasks].map((task) => ({
        id: task.id,
        title: task.title,
        parentId: task.parentId,
        status: task.status,
        position: task.position,
        blockDeep: task.blockDeep
      })),
      dependencies: relevantDependencies,
      rootTaskId: rootTask.id
    })
    const nextTask = nextCandidate
      ? {
          taskId: nextCandidate.taskId,
          path: nextCandidate.path,
          title: taskById.get(nextCandidate.taskId)?.title ?? nextCandidate.taskId
        }
      : null

    const structureHash = createHash('sha256')
      .update(
        JSON.stringify({
          root: {
            id: rootTask.id,
            title: rootTask.title,
            description: rootTask.description
          },
          tasks: [...subtreeTasks]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((task) => ({
              id: task.id,
              parentId: task.parentId,
              title: task.title,
              description: task.description,
              position: task.position,
              blockDeep: task.blockDeep
            })),
          dependencies: relevantDependencies.map((dependency) => ({
            taskId: dependency.taskId,
            dependsOnTaskId: dependency.dependsOnTaskId
          })),
          criteria: [...criteriaRows]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((criterion) => ({
              id: criterion.id,
              taskId: criterion.taskId,
              content: criterion.content,
              requireManualReview: criterion.requireManualReview,
              position: criterion.position
            }))
        })
      )
      .digest('hex')
      .slice(0, 32)

    return {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      observedAt: nowIso,
      rootTaskId: rootTask.id,
      rootExists: true,
      rootStatus: rootTask.status,
      structureHash,
      tasks: taskFacts,
      dependencies: relevantDependencies.map((dependency) => ({
        taskId: dependency.taskId,
        dependsOnTaskId: dependency.dependsOnTaskId,
        dependsOnStatus: briefById.get(dependency.dependsOnTaskId)?.status ?? null
      })),
      nextTask,
      lastActivityAt: maxIso(activityCandidates)
    }
  }

  // ---------------------------------------------------------------------------
  // 持久化与验证辅助
  // ---------------------------------------------------------------------------

  private verifyCycle(input: {
    sessionId: string
    cycleId: string
    decisionId: string
    expectedStatus: CognitiveSessionStatus
    expectedSessionRevision: number
    expectedStateRevision: number
    expectedState: CognitiveStatePayload
    expectedDecisionId: string
    rootTaskId: string
    outcome: CognitiveDecisionOutcome
    nowIso: string
  }): CognitiveVerify {
    const session = this.getSessionRow(input.sessionId)
    const stateRow = this.getStateRow(input.sessionId)
    const decision = this.ctx.db
      .select()
      .from(cognitiveDecisions)
      .where(eq(cognitiveDecisions.id, input.decisionId))
      .get()
    const cycle = this.ctx.db
      .select()
      .from(cognitiveCycles)
      .where(eq(cognitiveCycles.id, input.cycleId))
      .get()
    const control = stateRow?.state.control
    const checks: CognitiveVerifyCheck[] = [
      {
        name: 'session_status',
        ok: session.status === input.expectedStatus,
        detail: `期望 ${input.expectedStatus}，实际 ${session.status}`
      },
      {
        name: 'session_revision',
        ok: session.revision === input.expectedSessionRevision,
        detail: `期望 ${input.expectedSessionRevision}，实际 ${session.revision}`
      },
      {
        name: 'state_revision',
        ok: stateRow?.revision === input.expectedStateRevision,
        detail: `期望 ${input.expectedStateRevision}，实际 ${stateRow?.revision ?? '无'}`
      },
      {
        name: 'state_matches_expected',
        ok:
          control !== undefined &&
          control.lastDecision === input.outcome.decision &&
          control.cyclesRun === input.expectedState.control.cyclesRun &&
          control.wakeKind === input.expectedState.control.wakeKind &&
          (control.wakeAt ?? null) === input.expectedState.control.wakeAt &&
          control.requiresHuman === input.expectedState.control.requiresHuman
      },
      {
        name: 'cycle_persisted',
        ok: Boolean(cycle) && cycle?.decisionId === input.expectedDecisionId
      },
      {
        name: 'decision_persisted',
        ok: Boolean(decision) && decision?.cycleId === input.cycleId
      }
    ]
    if (input.outcome.decision === 'complete') {
      checks.push({
        name: 'success_condition',
        ok: this.successConditionHolds(input.rootTaskId),
        detail: '根目标完成条件：全部任务 completed 且无未解决问题'
      })
      if (this.deliveryGate) {
        const gateRootId = this.deliveryGate.resolveGateRootId(input.rootTaskId)
        const gate = this.deliveryGate.getCognitiveSummary(gateRootId)
        checks.push({
          name: 'delivery_gate_passed',
          ok:
            !gate.required ||
            (gate.completionAllowed &&
              gate.status === 'passed' &&
              gate.matchesCurrentSnapshot),
          detail: '强制交付门禁必须为当前有效 PASS，且无待人工审核'
        })
      }
    }
    const ok = checks.every((check) => check.ok)
    return {
      schemaVersion: COGNITIVE_SCHEMA_VERSION,
      ok,
      checks,
      verifiedAt: input.nowIso
    }
  }

  private markVerifyFailed(sessionId: string, nowIso: string): void {
    const session = this.getSessionRow(sessionId)
    if (!isTerminalStatus(session.status)) {
      this.updateSessionRow(session, { status: 'failed', endedAt: nowIso }, nowIso)
    }
    const stateRow = this.getStateRow(sessionId)
    if (stateRow) {
      const state = this.withControl(stateRow.state, {
        waitReason: 'verify_failed',
        waitReasonText: '认知周期验证失败，已停止认知运行',
        wakeKind: 'none',
        wakeEvents: [],
        wakeAt: null,
        requiresHuman: false,
        reassessRequested: false
      })
      this.persistState(sessionId, stateRow.revision, state, nowIso)
    }
    writeAudit(this.ctx, {
      entityType: 'cognitive_session',
      entityId: sessionId,
      action: 'cognitive.verify_failed',
      summary: '认知周期 Verify 阶段校验失败，会话置为 failed',
      before: null,
      after: { schemaVersion: COGNITIVE_SCHEMA_VERSION },
      wc: ENGINE_WC
    })
  }

  private successConditionHolds(rootTaskId: string): boolean {
    const root = this.ctx.db.select().from(tasks).where(eq(tasks.id, rootTaskId)).get()
    if (!root) return false
    const subtreeIds = getSubtreeIds(this.ctx, rootTaskId)
    const rows = this.ctx.db
      .select({ status: tasks.status })
      .from(tasks)
      .where(inArray(tasks.id, subtreeIds))
      .all()
    if (rows.length === 0 || rows.some((row) => row.status !== 'completed')) return false
    const unresolved = this.ctx.db
      .select({ id: issues.id })
      .from(issues)
      .where(and(inArray(issues.taskId, subtreeIds), inArray(issues.status, ['open', 'in_progress'])))
      .all()
    return unresolved.length === 0
  }

  private isTriggerAllowed(
    session: SessionRow,
    stateRow: StateRow | null,
    trigger: CognitiveTrigger,
    now: Date
  ): boolean {
    const control = stateRow?.state.control ?? null
    if (session.status === 'running') {
      if (trigger.kind === 'timer') {
        return Boolean(
          control &&
            control.wakeKind === 'timer' &&
            control.wakeAt &&
            Date.parse(control.wakeAt) <= now.getTime()
        )
      }
      return (
        trigger.kind === 'event' ||
        trigger.kind === 'manual' ||
        trigger.kind === 'recovery' ||
        trigger.kind === 'reassess' ||
        trigger.kind === 'start' ||
        trigger.kind === 'resume'
      )
    }
    if (session.status === 'waiting') {
      if (trigger.kind === 'manual') return true
      // 启动恢复始终允许重新感知，由事实指纹决定是否真的写入新周期。
      if (trigger.kind === 'recovery') return true
      if (!control) return false
      if (trigger.kind === 'event') {
        const eventTypes =
          trigger.eventTypes && trigger.eventTypes.length > 0
            ? trigger.eventTypes
            : trigger.eventType
              ? [trigger.eventType]
              : []
        return (
          control.wakeKind === 'event' &&
          eventTypes.some((type) => control.wakeEvents.includes(type))
        )
      }
      if (trigger.kind === 'timer') {
        return (
          control.wakeAt !== null &&
          Date.parse(control.wakeAt) <= now.getTime()
        )
      }
      return trigger.kind === 'reassess'
    }
    return false
  }

  private withControl(
    state: CognitiveStatePayload,
    patch: Partial<CognitiveControlState>
  ): CognitiveStatePayload {
    return {
      ...state,
      control: { ...state.control, ...patch }
    }
  }

  private persistState(
    sessionId: string,
    previousRevision: number | null,
    state: CognitiveStatePayload,
    nowIso: string
  ): number {
    if (previousRevision === null) {
      this.ctx.db
        .insert(cognitiveStates)
        .values({ sessionId, revision: 1, state, updatedAt: nowIso })
        .run()
      return 1
    }
    const result = this.ctx.db
      .update(cognitiveStates)
      .set({ revision: previousRevision + 1, state, updatedAt: nowIso })
      .where(
        and(
          eq(cognitiveStates.sessionId, sessionId),
          eq(cognitiveStates.revision, previousRevision)
        )
      )
      .run()
    if (result.changes !== 1) {
      throw new FlowTaskError('STATE_CONFLICT', '认知状态已被其他操作更新，请重新读取后再试')
    }
    return previousRevision + 1
  }

  private updateSessionRow(
    session: SessionRow,
    patch: Partial<Pick<SessionRow, 'status' | 'startedAt' | 'endedAt' | 'lastCycleAt'>>,
    nowIso: string,
    allowCompletion = false
  ): SessionRow {
    if (patch.status === 'completed' && session.status !== 'completed' && !allowCompletion) {
      throw new FlowTaskError(
        'DELIVERY_GATE_REQUIRED',
        '认知会话完成必须经过唯一 completeSession 入口及 FCVM 交付门禁硬保护'
      )
    }
    const result = this.ctx.db
      .update(cognitiveSessions)
      .set({ ...patch, updatedAt: nowIso, revision: session.revision + 1 })
      .where(
        and(
          eq(cognitiveSessions.id, session.id),
          eq(cognitiveSessions.revision, session.revision)
        )
      )
      .run()
    if (result.changes !== 1) {
      throw new FlowTaskError('STATE_CONFLICT', '认知会话状态已被其他操作更新，请重新读取后再试')
    }
    return { ...session, ...patch, updatedAt: nowIso, revision: session.revision + 1 }
  }

  /**
   * 唯一允许把认知会话置为 completed 的入口。交付门禁必须在同一 SQLite 事务里
   * 以实时快照验证当前 PASS；任何绕过 updateSessionRow 的完成写入都会被拒绝。
   */
  private completeSession(session: SessionRow, nowIso: string): SessionRow {
    this.deliveryGate?.assertCompletionAllowed(session.rootTaskId, session.id)
    return this.updateSessionRow(
      session,
      {
        status: 'completed',
        startedAt: session.startedAt ?? nowIso,
        endedAt: nowIso,
        lastCycleAt: nowIso
      },
      nowIso,
      true
    )
  }

  private insertCheckpoint(
    sessionId: string,
    cycleId: string | null,
    revision: number,
    reason: string,
    state: CognitiveStatePayload,
    nowIso: string
  ): void {
    this.ctx.db
      .insert(cognitiveCheckpoints)
      .values({
        id: newId(),
        sessionId,
        cycleId,
        revision,
        reason,
        state,
        createdAt: nowIso
      })
      .run()
  }

  private pruneCheckpoints(sessionId: string): void {
    const rows = this.ctx.db
      .select({ id: cognitiveCheckpoints.id })
      .from(cognitiveCheckpoints)
      .where(eq(cognitiveCheckpoints.sessionId, sessionId))
      .orderBy(
        desc(cognitiveCheckpoints.revision),
        desc(cognitiveCheckpoints.createdAt),
        desc(cognitiveCheckpoints.id)
      )
      .all()
    const excess = rows.slice(MAX_CHECKPOINTS).map((row) => row.id)
    if (excess.length > 0) {
      this.ctx.db
        .delete(cognitiveCheckpoints)
        .where(inArray(cognitiveCheckpoints.id, excess))
        .run()
    }
  }

  /**
   * 保留最新 MAX_RETAINED_CYCLES_PER_SESSION 个周期（按 seq），删除更早周期。
   * cognitive_decisions / cognitive_signals / cognitive_checkpoints 通过 cycle_id 外键级联清理；
   * audit_logs、任务、会话与当前状态不受影响。seq 不回退，单调递增。
   */
  private pruneCycles(sessionId: string): void {
    const cutoff = this.ctx.db
      .select({ seq: cognitiveCycles.seq })
      .from(cognitiveCycles)
      .where(eq(cognitiveCycles.sessionId, sessionId))
      .orderBy(desc(cognitiveCycles.seq))
      .limit(1)
      .offset(MAX_RETAINED_CYCLES_PER_SESSION - 1)
      .get()
    if (!cutoff) return
    this.ctx.db
      .delete(cognitiveCycles)
      .where(
        and(
          eq(cognitiveCycles.sessionId, sessionId),
          lt(cognitiveCycles.seq, cutoff.seq)
        )
      )
      .run()
  }

  private findCycleByTrigger(sessionId: string, triggerKey: string): CycleRow | null {
    return (
      this.ctx.db
        .select()
        .from(cognitiveCycles)
        .where(
          and(
            eq(cognitiveCycles.sessionId, sessionId),
            eq(cognitiveCycles.triggerKey, triggerKey)
          )
        )
        .get() ?? null
    )
  }

  private loadOutcome(cycle: CycleRow): CognitiveCycleOutcome {
    const decision = cycle.decisionId
      ? this.ctx.db
          .select()
          .from(cognitiveDecisions)
          .where(eq(cognitiveDecisions.id, cycle.decisionId))
          .get()
      : undefined
    if (!decision) {
      throw new FlowTaskError('INTERNAL_ERROR', '认知决策记录缺失')
    }
    return { cycle, decision }
  }

  private loadOutcomeById(cycleId: string): CognitiveCycleOutcome {
    const cycle = this.ctx.db
      .select()
      .from(cognitiveCycles)
      .where(eq(cognitiveCycles.id, cycleId))
      .get()
    if (!cycle) throw new FlowTaskError('INTERNAL_ERROR', '认知周期记录缺失')
    return this.loadOutcome(cycle)
  }

  private getSessionRow(sessionId: string): SessionRow {
    const session = this.ctx.db
      .select()
      .from(cognitiveSessions)
      .where(eq(cognitiveSessions.id, sessionId))
      .get()
    if (!session) throw new FlowTaskError('NOT_FOUND', '认知会话不存在')
    return session
  }

  private getStateRow(sessionId: string): StateRow | null {
    return (
      this.ctx.db
        .select()
        .from(cognitiveStates)
        .where(eq(cognitiveStates.sessionId, sessionId))
        .get() ?? null
    )
  }

  private getSessionInternal(sessionId: string): CognitiveSessionDetail {
    const session = this.getSessionRow(sessionId)
    const stateRow = this.getStateRow(sessionId)
    const cycleCount =
      this.ctx.db
        .select({ value: sql<number>`count(*)` })
        .from(cognitiveCycles)
        .where(eq(cognitiveCycles.sessionId, sessionId))
        .get()?.value ?? 0
    const decisionCount =
      this.ctx.db
        .select({ value: sql<number>`count(*)` })
        .from(cognitiveDecisions)
        .where(eq(cognitiveDecisions.sessionId, sessionId))
        .get()?.value ?? 0
    const state: CognitiveStateRow | null = stateRow
      ? {
          sessionId: stateRow.sessionId,
          revision: stateRow.revision,
          state: stateRow.state,
          updatedAt: stateRow.updatedAt
        }
      : null
    return { session, state, cycleCount, decisionCount }
  }

  private listTimeOrdered<T extends { createdAt: string; id: string }>(
    input: ListCognitiveRecordsInput,
    table: any,
    sessionColumn: any,
    createdAtColumn: any,
    idColumn: any
  ): PageResult<T> {
    const cursor = decodeListCursor(input.cursor)
    const conditions: SQL[] = [eq(sessionColumn, input.sessionId)]
    if (cursor) {
      const condition = or(
        lt(createdAtColumn, cursor.createdAt),
        and(eq(createdAtColumn, cursor.createdAt), lt(idColumn, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(table)
      .where(and(...conditions))
      .orderBy(desc(createdAtColumn), desc(idColumn))
      .limit(limit + 1)
      .all() as T[]
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page,
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }
}
