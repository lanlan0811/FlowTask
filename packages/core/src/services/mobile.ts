import { createHash } from 'node:crypto'
import { and, eq, lte } from 'drizzle-orm'
import { z } from 'zod'
import type { AuditLog, WriteContext } from '@flowtask/contracts'
import {
  MOBILE_API_PREFIX,
  MOBILE_LIMITS,
  isMobileUuid,
  isValidMobileIdempotencyKey,
  validateMobileCreateEvidenceRequest,
  validateMobileCreateIssueRequest,
  validateMobileCreateTaskRequest,
  validateMobileTaskProgressRequest,
  validateMobileUpdateTaskRequest,
  type MobileCreateEvidenceRequest,
  type MobileCreateIssueRequest,
  type MobileCreateTaskRequest,
  type MobileActivityPage,
  type MobileAttentionPage,
  type MobileAuditItem,
  type MobileAuditPage,
  type MobileAuditQuery,
  type MobileCognitiveCyclePage,
  type MobileCognitiveSessionDetail,
  type MobileCognitiveSessionPage,
  type MobileCognitiveSessionsQuery,
  type MobileDashboardResponse,
  type MobileDeliveryGateOverview,
  type MobileDeliveryGateRunDetail,
  type MobileDeliveryGateRunsQuery,
  type MobileDeliveryGateRunsResponse,
  type MobileEvidenceItem,
  type MobileEvidencePage,
  type MobileGitCommitListQuery,
  type MobileGitCommitListResponse,
  type MobileIssueDetail,
  type MobileIssueListQuery,
  type MobileIssuePage,
  type MobilePageQuery,
  type MobileTaskDetail,
  type MobileTaskListQuery,
  type MobileTaskPage,
  type MobileTaskProgressRequest,
  type MobileTaskSummary,
  type MobileTaskTreeQuery,
  type MobileTaskTreeResponse,
  type MobileUpdateTaskRequest
} from '@flowtask/mobile-contracts'
import type { CoreContext } from '../context'
import { auditLogs, mobileIdempotency } from '../db/schema'
import { FlowTaskError } from '../errors'
import type { CognitiveService } from './cognitive'
import type { DeliveryGateService } from './delivery-gate'
import type { EvidenceService } from './evidence'
import type { GitService } from './git'
import type { IssuesService } from './issues'
import {
  MobileQueryService,
  toMobileEvidence,
  toMobileIssueDetail,
  toTaskSummary
} from './mobile-query'
import { auditRowToDto, writeAudit } from './shared'
import type { TasksService } from './tasks'

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

const MobileDeviceActorSchema = z
  .object({
    deviceId: z.string().uuid(),
    deviceName: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((value) => !hasControlCharacters(value))
  })
  .strict()

const MobileAuditInputSchema = z
  .object({
    actor: MobileDeviceActorSchema,
    action: z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/),
    entityType: z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/),
    entityId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine((value) => !hasControlCharacters(value))
  })
  .strict()

export type MobileDeviceActor = z.infer<typeof MobileDeviceActorSchema>
export type MobileAuditInput = z.infer<typeof MobileAuditInputSchema>

export interface MobileIdempotentWriteResult<T> {
  result: T
  replayed: boolean
  statusCode: number
}

function stableRequestJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableRequestJson(item)).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableRequestJson(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function hashRequest(value: unknown): string {
  return createHash('sha256').update(stableRequestJson(value), 'utf8').digest('hex')
}

function parseStrict<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  try {
    return schema.parse(value)
  } catch {
    // 不把 Zod 原始错误/客户端输入回显到错误消息中。
    throw new FlowTaskError('VALIDATION_FAILED', message)
  }
}

/**
 * 移动端可信门面。
 *
 * - source=mobile、actor（设备显示名）、deviceId 一律由 Core 构造，输入中的
 *   source/actor/deviceId 等额外字段会被严格 Schema 拒绝。
 * - 业务写方法（M2 起）必须只接受 createWriteContext 返回的 WriteContext。
 * - recordAudit 不接收 before/after，避免调用方把 Token、请求体或私钥写入审计。
 */
export class MobileService {
  private readonly queries: MobileQueryService

  constructor(
    private readonly ctx: CoreContext,
    private readonly tasks: TasksService,
    private readonly issues: IssuesService,
    private readonly evidence: EvidenceService,
    git: GitService,
    cognitive: CognitiveService,
    deliveryGate: DeliveryGateService
  ) {
    this.queries = new MobileQueryService(
      this.ctx,
      this.tasks,
      this.issues,
      this.evidence,
      git,
      cognitive,
      deliveryGate
    )
  }

  createWriteContext(input: MobileDeviceActor): WriteContext {
    const actor = parseStrict(MobileDeviceActorSchema, input, '移动设备身份无效')
    return {
      source: 'mobile',
      actor: actor.deviceName,
      deviceId: actor.deviceId
    }
  }

  private requireTaskId(taskId: unknown): string {
    if (!isMobileUuid(taskId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '移动端任务 ID 无效')
    }
    return taskId
  }

  private runIdempotentWrite<T>(
    actor: MobileDeviceActor,
    method: 'POST',
    path: string,
    idempotencyKey: string,
    request: unknown,
    statusCode: number,
    execute: (wc: WriteContext) => T
  ): MobileIdempotentWriteResult<T> {
    const wc = this.createWriteContext(actor)
    const deviceId = wc.deviceId
    if (!deviceId) throw new FlowTaskError('VALIDATION_FAILED', '移动设备身份无效')
    if (!isValidMobileIdempotencyKey(idempotencyKey)) {
      throw new FlowTaskError('VALIDATION_FAILED', '幂等键无效')
    }
    const requestHash = hashRequest(request)
    return this.ctx.runWrite(() => {
      const nowDate = this.ctx.nowDate()
      const now = nowDate.toISOString()
      const expiresAt = new Date(
        nowDate.getTime() + MOBILE_LIMITS.idempotencyResultTtlMs
      ).toISOString()
      // 幂等结果独立于业务表并随业务事务原子提交；过期记录不参与重放。
      this.ctx.db
        .delete(mobileIdempotency)
        .where(lte(mobileIdempotency.expiresAt, now))
        .run()
      const existing = this.ctx.db
        .select()
        .from(mobileIdempotency)
        .where(
          and(
            eq(mobileIdempotency.deviceId, deviceId),
            eq(mobileIdempotency.method, method),
            eq(mobileIdempotency.path, path),
            eq(mobileIdempotency.idempotencyKey, idempotencyKey)
          )
        )
        .get()
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new FlowTaskError('IDEMPOTENCY_CONFLICT', '相同幂等键对应了不同的请求内容')
        }
        let result: T
        try {
          result = JSON.parse(existing.responseJson) as T
        } catch {
          throw new FlowTaskError('INTERNAL_ERROR', '幂等结果无法恢复')
        }
        return { result, replayed: true, statusCode: existing.statusCode }
      }
      const result = execute(wc)
      const responseJson = JSON.stringify(result)
      if (typeof responseJson !== 'string') {
        throw new FlowTaskError('INTERNAL_ERROR', '移动写操作结果无法持久化')
      }
      this.ctx.db
        .insert(mobileIdempotency)
        .values({
          deviceId,
          method,
          path,
          idempotencyKey,
          requestHash,
          statusCode,
          responseJson,
          createdAt: now,
          expiresAt
        })
        .run()
      return { result, replayed: false, statusCode }
    })
  }

  /** 移动任务写入统一入口：可信设备上下文由 Core 构造，期望修订在服务事务内校验。 */
  createTask(
    actor: MobileDeviceActor,
    input: MobileCreateTaskRequest,
    idempotencyKey: string
  ): MobileIdempotentWriteResult<MobileTaskSummary> {
    const parsed = validateMobileCreateTaskRequest(input)
    if (!parsed.ok) throw new FlowTaskError('VALIDATION_FAILED', '移动端创建任务输入无效')
    // parentId:null 与省略等价，幂等请求哈希按等价语义归一化。
    const normalized = parsed.value.parentId === null
      ? (() => {
          const { parentId: _parentId, ...rest } = parsed.value
          return rest
        })()
      : parsed.value
    return this.runIdempotentWrite(
      actor,
      'POST',
      MOBILE_API_PREFIX + '/tasks',
      idempotencyKey,
      normalized,
      201,
      (wc) => {
        const { expectedParentRevision, ...taskInput } = normalized
        return toTaskSummary(this.tasks.create(taskInput, wc, expectedParentRevision))
      }
    )
  }

  updateTask(actor: MobileDeviceActor, taskId: string, input: MobileUpdateTaskRequest): MobileTaskSummary {
    const wc = this.createWriteContext(actor)
    const parsed = validateMobileUpdateTaskRequest(input)
    if (!parsed.ok) throw new FlowTaskError('VALIDATION_FAILED', '移动端更新任务输入无效')
    const id = this.requireTaskId(taskId)
    const { expectedRevision, ...fields } = parsed.value
    return toTaskSummary(this.tasks.update({ taskId: id, ...fields }, wc, expectedRevision))
  }

  reportTaskProgress(
    actor: MobileDeviceActor,
    taskId: string,
    input: MobileTaskProgressRequest,
    idempotencyKey: string
  ): MobileIdempotentWriteResult<MobileTaskSummary> {
    const parsed = validateMobileTaskProgressRequest(input)
    if (!parsed.ok) throw new FlowTaskError('VALIDATION_FAILED', '移动端任务进度输入无效')
    const id = this.requireTaskId(taskId)
    return this.runIdempotentWrite(
      actor,
      'POST',
      MOBILE_API_PREFIX + '/tasks/' + id + '/progress',
      idempotencyKey,
      parsed.value,
      200,
      (wc) =>
        toTaskSummary(
          this.tasks.reportProgress(
            { taskId: id, percent: parsed.value.percent, note: parsed.value.note },
            wc,
            parsed.value.expectedRevision
          )
        )
    )
  }

  createIssue(
    actor: MobileDeviceActor,
    input: MobileCreateIssueRequest,
    idempotencyKey: string
  ): MobileIdempotentWriteResult<MobileIssueDetail> {
    const parsed = validateMobileCreateIssueRequest(input)
    if (!parsed.ok) throw new FlowTaskError('VALIDATION_FAILED', '移动端创建问题输入无效')
    return this.runIdempotentWrite(
      actor,
      'POST',
      MOBILE_API_PREFIX + '/issues',
      idempotencyKey,
      parsed.value,
      201,
      (wc) => {
        const { expectedTaskRevision, ...issueInput } = parsed.value
        return toMobileIssueDetail(this.issues.create(issueInput, wc, expectedTaskRevision))
      }
    )
  }

  createEvidence(
    actor: MobileDeviceActor,
    taskId: string,
    input: MobileCreateEvidenceRequest,
    idempotencyKey: string
  ): MobileIdempotentWriteResult<MobileEvidenceItem> {
    const parsed = validateMobileCreateEvidenceRequest(input)
    if (!parsed.ok) throw new FlowTaskError('VALIDATION_FAILED', '移动端证据输入无效')
    const id = this.requireTaskId(taskId)
    return this.runIdempotentWrite(
      actor,
      'POST',
      MOBILE_API_PREFIX + '/tasks/' + id + '/evidence',
      idempotencyKey,
      parsed.value,
      201,
      (wc) => {
        const { expectedTaskRevision, ...evidenceInput } = parsed.value
        return toMobileEvidence(
          this.evidence.add({ taskId: id, ...evidenceInput }, wc, expectedTaskRevision)
        )
      }
    )
  }

  getDashboard(permissions: readonly string[]): MobileDashboardResponse {
    return this.queries.getDashboard(permissions)
  }

  getAttention(permissions: readonly string[], query: MobilePageQuery): MobileAttentionPage {
    return this.queries.getAttention(permissions, query)
  }

  getActivities(permissions: readonly string[], query: MobilePageQuery): MobileActivityPage {
    return this.queries.getActivities(permissions, query)
  }

  listTasks(permissions: readonly string[], query: MobileTaskListQuery): MobileTaskPage {
    return this.queries.listTasks(permissions, query)
  }

  getTaskTree(permissions: readonly string[], query: MobileTaskTreeQuery): MobileTaskTreeResponse {
    return this.queries.getTaskTree(permissions, query)
  }

  getTaskDetail(permissions: readonly string[], taskId: string): MobileTaskDetail {
    return this.queries.getTaskDetail(permissions, taskId)
  }

  listIssues(permissions: readonly string[], query: MobileIssueListQuery): MobileIssuePage {
    return this.queries.listIssues(permissions, query)
  }

  getIssueDetail(permissions: readonly string[], issueId: string): MobileIssueDetail {
    return this.queries.getIssueDetail(permissions, issueId)
  }

  listEvidence(
    permissions: readonly string[],
    taskId: string,
    query: MobilePageQuery
  ): MobileEvidencePage {
    return this.queries.listEvidence(permissions, taskId, query)
  }

  listGitCommits(
    permissions: readonly string[],
    taskId: string,
    query: MobileGitCommitListQuery
  ): MobileGitCommitListResponse {
    return this.queries.listGitCommits(permissions, taskId, query)
  }

  listCognitiveSessions(
    permissions: readonly string[],
    query: MobileCognitiveSessionsQuery
  ): MobileCognitiveSessionPage {
    return this.queries.listCognitiveSessions(permissions, query)
  }

  getCognitiveSessionDetail(
    permissions: readonly string[],
    sessionId: string
  ): MobileCognitiveSessionDetail {
    return this.queries.getCognitiveSessionDetail(permissions, sessionId)
  }

  listCognitiveCycles(
    permissions: readonly string[],
    sessionId: string,
    query: MobilePageQuery
  ): MobileCognitiveCyclePage {
    return this.queries.listCognitiveCycles(permissions, sessionId, query)
  }

  getTaskDeliveryGate(permissions: readonly string[], taskId: string): MobileDeliveryGateOverview {
    return this.queries.getTaskDeliveryGate(permissions, taskId)
  }

  listDeliveryGateRuns(
    permissions: readonly string[],
    taskId: string,
    query: MobileDeliveryGateRunsQuery
  ): MobileDeliveryGateRunsResponse {
    return this.queries.listDeliveryGateRuns(permissions, taskId, query)
  }

  getDeliveryGateRunDetail(
    permissions: readonly string[],
    runId: string
  ): MobileDeliveryGateRunDetail {
    return this.queries.getDeliveryGateRunDetail(permissions, runId)
  }

  listAudit(permissions: readonly string[], query: MobileAuditQuery): MobileAuditPage {
    return this.queries.listAudit(permissions, query)
  }

  getAuditDetail(permissions: readonly string[], auditId: string): MobileAuditItem {
    return this.queries.getAuditDetail(permissions, auditId)
  }

  recordAudit(input: MobileAuditInput): AuditLog {
    const parsed = parseStrict(MobileAuditInputSchema, input, '移动审计输入无效')
    const wc = this.createWriteContext(parsed.actor)
    const logId = this.ctx.runWrite(() =>
      writeAudit(this.ctx, {
        entityType: parsed.entityType,
        entityId: parsed.entityId,
        action: parsed.action,
        summary: parsed.summary,
        before: null,
        after: null,
        wc
      })
    )
    const row = this.ctx.db.select().from(auditLogs).where(eq(auditLogs.id, logId)).get()
    if (!row) throw new FlowTaskError('INTERNAL_ERROR', '移动审计记录未保存')
    return auditRowToDto(row)
  }
}
