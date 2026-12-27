import { z } from 'zod'
import { AcceptanceModeSchema } from './acceptance'
import {
  CursorSchema,
  ISODateTimeSchema,
  LimitSchema,
  SourceSchema,
  UUIDSchema
} from './common'
import { TaskStatusSchema } from './task'
import { CognitiveDeliveryGateSummarySchema } from './delivery-gate'

export const COGNITIVE_SCHEMA_VERSION = 1
const SchemaVersionSchema = z.literal(COGNITIVE_SCHEMA_VERSION)

export const COGNITIVE_SESSION_STATUSES = [
  'created',
  'running',
  'waiting',
  'paused',
  'escalated',
  'halted',
  'completed',
  'failed',
  'superseded'
] as const
export const CognitiveSessionStatusSchema = z.enum(COGNITIVE_SESSION_STATUSES)
export type CognitiveSessionStatus = z.infer<typeof CognitiveSessionStatusSchema>

export const COGNITIVE_SESSION_ORIGINS = ['manual', 'mcp-auto'] as const
export const CognitiveSessionOriginSchema = z.enum(COGNITIVE_SESSION_ORIGINS)
export type CognitiveSessionOrigin = z.infer<typeof CognitiveSessionOriginSchema>

/** 谁可以推进会话。origin 只表示创建来源，不再承担授权语义。 */
export const COGNITIVE_SESSION_CONTROLLERS = ['auto', 'user'] as const
export const CognitiveSessionControllerSchema = z.enum(COGNITIVE_SESSION_CONTROLLERS)
export type CognitiveSessionController = z.infer<typeof CognitiveSessionControllerSchema>

export const COGNITIVE_AUTOMATION_MODES = ['auto', 'manual'] as const
export const CognitiveAutomationModeSchema = z.enum(COGNITIVE_AUTOMATION_MODES)
export type CognitiveAutomationMode = z.infer<typeof CognitiveAutomationModeSchema>

export const COGNITIVE_GOAL_PHASES = ['active', 'achieved', 'inactive'] as const
export const CognitiveGoalPhaseSchema = z.enum(COGNITIVE_GOAL_PHASES)
export type CognitiveGoalPhase = z.infer<typeof CognitiveGoalPhaseSchema>

export const COGNITIVE_AUTOMATION_JOB_STATUSES = [
  'queued',
  'start_pending',
  'running',
  'retrying',
  'succeeded',
  'skipped',
  'dead',
  'cancelled'
] as const
export const CognitiveAutomationJobStatusSchema = z.enum(COGNITIVE_AUTOMATION_JOB_STATUSES)
export type CognitiveAutomationJobStatus = z.infer<typeof CognitiveAutomationJobStatusSchema>

export const COGNITIVE_AUTOMATION_OUTCOMES = ['created', 'started', 'reused', 'skipped', 'failed'] as const
export const CognitiveAutomationOutcomeSchema = z.enum(COGNITIVE_AUTOMATION_OUTCOMES)
export type CognitiveAutomationOutcome = z.infer<typeof CognitiveAutomationOutcomeSchema>

export const COGNITIVE_DECISIONS = [
  'continue',
  'wait',
  'retry',
  'reassess',
  'escalate',
  'halt',
  'complete'
] as const
export const CognitiveDecisionSchema = z.enum(COGNITIVE_DECISIONS)
export type CognitiveDecision = z.infer<typeof CognitiveDecisionSchema>

export const COGNITIVE_TRIGGER_KINDS = [
  'start',
  'manual',
  'event',
  'timer',
  'recovery',
  'resume',
  'reassess'
] as const
export const CognitiveTriggerKindSchema = z.enum(COGNITIVE_TRIGGER_KINDS)
export type CognitiveTriggerKind = z.infer<typeof CognitiveTriggerKindSchema>

export const COGNITIVE_INNER_STATES = [
  'idle',
  'ready',
  'executing',
  'completed',
  'feedback',
  'blocked',
  'failed'
] as const
export const CognitiveInnerStateSchema = z.enum(COGNITIVE_INNER_STATES)
export type CognitiveInnerState = z.infer<typeof CognitiveInnerStateSchema>

export const COGNITIVE_RISK_LEVELS = ['low', 'medium', 'high'] as const
export const CognitiveRiskLevelSchema = z.enum(COGNITIVE_RISK_LEVELS)
export type CognitiveRiskLevel = z.infer<typeof CognitiveRiskLevelSchema>

export const COGNITIVE_STABILITIES = ['stable', 'degraded', 'unstable'] as const
export const CognitiveStabilitySchema = z.enum(COGNITIVE_STABILITIES)
export type CognitiveStability = z.infer<typeof CognitiveStabilitySchema>

export const COGNITIVE_SIGNAL_KINDS = [
  'progress',
  'dependency',
  'acceptance',
  'evidence',
  'manual_review',
  'failure',
  'retry',
  'stall',
  'risk'
] as const
export const CognitiveSignalKindSchema = z.enum(COGNITIVE_SIGNAL_KINDS)
export type CognitiveSignalKind = z.infer<typeof CognitiveSignalKindSchema>

export const COGNITIVE_WAKE_KINDS = ['event', 'timer', 'manual', 'none'] as const
export const CognitiveWakeKindSchema = z.enum(COGNITIVE_WAKE_KINDS)
export type CognitiveWakeKind = z.infer<typeof CognitiveWakeKindSchema>

export const CognitivePolicySchema = z.object({
  schemaVersion: SchemaVersionSchema,
  maxRetriesPerTask: z.number().int().min(0).max(50),
  retryBaseDelayMs: z.number().int().min(1).max(86_400_000),
  stallThresholdMs: z.number().int().min(1).max(604_800_000),
  maxCyclesPerSession: z.number().int().min(1).max(100_000)
})
export type CognitivePolicy = z.infer<typeof CognitivePolicySchema>

/** Core 与界面共用的新建会话默认策略，避免两边各自硬编码默认数字。 */
export const DEFAULT_COGNITIVE_POLICY: CognitivePolicy = {
  schemaVersion: COGNITIVE_SCHEMA_VERSION,
  maxRetriesPerTask: 5,
  retryBaseDelayMs: 60_000,
  stallThresholdMs: 900_000,
  maxCyclesPerSession: 1000
}

export const CognitivePolicyInputSchema = z.object({
  maxRetriesPerTask: z.number().int().min(0).max(50).optional(),
  retryBaseDelayMs: z.number().int().min(1).max(86_400_000).optional(),
  stallThresholdMs: z.number().int().min(1).max(604_800_000).optional(),
  maxCyclesPerSession: z.number().int().min(1).max(100_000).optional()
})
export type CognitivePolicyInput = z.infer<typeof CognitivePolicyInputSchema>

export const CognitiveGoalSnapshotSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  rootTaskId: UUIDSchema,
  title: z.string(),
  description: z.string(),
  capturedAt: ISODateTimeSchema,
  successCondition: z.object({
    allTasksCompleted: z.literal(true),
    noUnresolvedIssues: z.literal(true)
  })
})
export type CognitiveGoalSnapshot = z.infer<typeof CognitiveGoalSnapshotSchema>

export const CognitiveTaskFactsSchema = z.object({
  id: UUIDSchema,
  parentId: UUIDSchema.nullable(),
  title: z.string(),
  status: TaskStatusSchema,
  position: z.number().int(),
  blockDeep: z.boolean(),
  updatedAt: ISODateTimeSchema,
  startedAt: ISODateTimeSchema.nullable(),
  completedAt: ISODateTimeSchema.nullable(),
  criteria: z.object({
    total: z.number().int(),
    passed: z.number().int(),
    pending: z.number().int(),
    rejected: z.number().int(),
    manualPending: z.number().int(),
    /** 至少有一条证据并列到该标准的验收标准数；旧状态/旧周期可能缺省。 */
    withEvidence: z.number().int().min(0).optional()
  }),
  unresolvedIssues: z.object({
    total: z.number().int(),
    severe: z.number().int()
  }),
  evidenceCount: z.number().int(),
  gitCommitCount: z.number().int(),
  latestSubmission: z
    .object({
      id: UUIDSchema,
      passed: z.boolean(),
      mode: AcceptanceModeSchema,
      source: SourceSchema,
      createdAt: ISODateTimeSchema
    })
    .nullable(),
  consecutiveFailures: z.number().int().min(0),
  dependencyBlocked: z.boolean(),
  blocked: z.boolean()
})
export type CognitiveTaskFacts = z.infer<typeof CognitiveTaskFactsSchema>

export const CognitivePerceptionSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  observedAt: ISODateTimeSchema,
  rootTaskId: UUIDSchema,
  rootExists: z.boolean(),
  rootStatus: TaskStatusSchema.nullable(),
  structureHash: z.string(),
  tasks: z.array(CognitiveTaskFactsSchema),
  dependencies: z.array(
    z.object({
      taskId: UUIDSchema,
      dependsOnTaskId: UUIDSchema,
      dependsOnStatus: TaskStatusSchema.nullable()
    })
  ),
  nextTask: z
    .object({
      taskId: UUIDSchema,
      path: z.array(UUIDSchema),
      title: z.string()
    })
    .nullable(),
  lastActivityAt: ISODateTimeSchema.nullable(),
  /** 交付门禁摘要为后加可选字段，旧周期/旧检查点缺少时保持可读。 */
  deliveryGate: CognitiveDeliveryGateSummarySchema.optional()
})
export type CognitivePerception = z.infer<typeof CognitivePerceptionSchema>

export const CognitiveProgressSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  total: z.number().int().min(0),
  pending: z.number().int().min(0),
  inProgress: z.number().int().min(0),
  completed: z.number().int().min(0),
  cancelled: z.number().int().min(0),
  blocked: z.number().int().min(0),
  unfinished: z.number().int().min(0),
  completionRatio: z.number().min(0).max(1),
  lastActivityAt: ISODateTimeSchema.nullable()
})
export type CognitiveProgress = z.infer<typeof CognitiveProgressSchema>

export const CognitiveDependencyHealthSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  blockedTaskCount: z.number().int().min(0),
  dependencyBlockedTaskCount: z.number().int().min(0),
  cancelledTaskCount: z.number().int().min(0),
  hasBlockedTasks: z.boolean()
})
export type CognitiveDependencyHealth = z.infer<typeof CognitiveDependencyHealthSchema>

export const CognitiveAcceptanceHealthSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  criteria: z.object({
    total: z.number().int().min(0),
    passed: z.number().int().min(0),
    pending: z.number().int().min(0),
    rejected: z.number().int().min(0),
    manualPending: z.number().int().min(0)
  }),
  tasksWithFailedAcceptance: z.number().int().min(0),
  consecutiveFailedSubmissions: z.number().int().min(0),
  latestSubmissionPassed: z.boolean().nullable(),
  latestSubmissionAt: ISODateTimeSchema.nullable()
})
export type CognitiveAcceptanceHealth = z.infer<typeof CognitiveAcceptanceHealthSchema>

export const CognitiveEvidenceCoverageSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  evidenceCount: z.number().int().min(0),
  tasksWithEvidence: z.number().int().min(0),
  tasksWithCriteria: z.number().int().min(0),
  /** 任务级有证据比例（分母为 0 时取 0），旧状态兼容保留原名。 */
  coverageRatio: z.number().min(0).max(1),
  /** 至少有 1 条并列到 criterionId 的证据的验收标准数（去重）。 */
  criteriaWithEvidence: z.number().int().min(0).optional(),
  /** 标准级证据覆盖比例（分母为 0 时取 0）；旧状态可能缺省。 */
  criteriaCoverageRatio: z.number().min(0).max(1).optional()
})
export type CognitiveEvidenceCoverage = z.infer<typeof CognitiveEvidenceCoverageSchema>

export const CognitiveManualReviewSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  pendingManualCriteria: z.number().int().min(0),
  unresolvedSevereIssues: z.number().int().min(0),
  required: z.boolean()
})
export type CognitiveManualReview = z.infer<typeof CognitiveManualReviewSchema>

export const CognitiveStagnationSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  stalled: z.boolean(),
  idleMs: z.number().int().min(0),
  thresholdMs: z.number().int().min(0),
  lastActivityAt: ISODateTimeSchema.nullable()
})
export type CognitiveStagnation = z.infer<typeof CognitiveStagnationSchema>

export const CognitiveMomentumSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  completedDelta: z.number().int(),
  previousCompleted: z.number().int().min(0),
  completed: z.number().int().min(0)
})
export type CognitiveMomentum = z.infer<typeof CognitiveMomentumSchema>

export const CognitiveEvaluationSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  progress: CognitiveProgressSchema,
  dependencyHealth: CognitiveDependencyHealthSchema,
  acceptanceHealth: CognitiveAcceptanceHealthSchema,
  evidenceCoverage: CognitiveEvidenceCoverageSchema,
  manualReview: CognitiveManualReviewSchema,
  stagnation: CognitiveStagnationSchema,
  momentum: CognitiveMomentumSchema,
  riskLevel: CognitiveRiskLevelSchema,
  stability: CognitiveStabilitySchema,
  consecutiveFailures: z.number().int().min(0),
  rootMissing: z.boolean(),
  success: z.boolean(),
  noExecutableTask: z.boolean(),
  blocked: z.boolean()
})
export type CognitiveEvaluation = z.infer<typeof CognitiveEvaluationSchema>

export const CognitiveInnerLoopSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  state: CognitiveInnerStateSchema,
  attempt: z.number().int().min(1),
  taskId: UUIDSchema.nullable(),
  taskTitle: z.string().nullable(),
  detail: z.string().nullable(),
  updatedAt: ISODateTimeSchema
})
export type CognitiveInnerLoop = z.infer<typeof CognitiveInnerLoopSchema>

export const CognitiveTaskRetrySchema = z.object({
  retriesUsed: z.number().int().min(0),
  nextRetryAt: ISODateTimeSchema.nullable(),
  /** 上次授权重试时的事实指纹；只有事实变化才允许再次消耗重试预算。 */
  basisFingerprint: z.string().nullable()
})
export type CognitiveTaskRetry = z.infer<typeof CognitiveTaskRetrySchema>

export const CognitiveExecutionSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  currentTaskId: UUIDSchema.nullable(),
  currentTaskTitle: z.string().nullable(),
  innerLoop: CognitiveInnerLoopSchema,
  retriesUsed: z.number().int().min(0),
  maxRetries: z.number().int().min(0),
  nextRetryAt: ISODateTimeSchema.nullable(),
  /** 每任务独立的重试预算与退避账本；旧状态可能缺省（按旧 execution 字段兼容）。 */
  retryByTask: z.record(z.string(), CognitiveTaskRetrySchema).optional()
})
export type CognitiveExecution = z.infer<typeof CognitiveExecutionSchema>

export const CognitivePerceptionStateSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  observedAt: ISODateTimeSchema,
  /** 事实指纹（排除 observedAt），用于事件/恢复周期去重；旧状态可缺省。 */
  factsHash: z.string().optional(),
  structureHash: z.string(),
  riskLevel: CognitiveRiskLevelSchema,
  stability: CognitiveStabilitySchema,
  momentum: CognitiveMomentumSchema,
  evidenceCoverage: CognitiveEvidenceCoverageSchema,
  dependencyHealth: CognitiveDependencyHealthSchema,
  acceptanceHealth: CognitiveAcceptanceHealthSchema,
  manualReview: CognitiveManualReviewSchema,
  stagnation: CognitiveStagnationSchema,
  consecutiveFailures: z.number().int().min(0),
  deliveryGate: CognitiveDeliveryGateSummarySchema.optional()
})
export type CognitivePerceptionState = z.infer<typeof CognitivePerceptionStateSchema>

export const CognitiveControlStateSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  lastDecision: CognitiveDecisionSchema.nullable(),
  lastDecisionAt: ISODateTimeSchema.nullable(),
  lastCycleId: UUIDSchema.nullable(),
  cyclesRun: z.number().int().min(0),
  waitReason: z.string().nullable(),
  waitReasonText: z.string().nullable(),
  wakeKind: CognitiveWakeKindSchema,
  wakeEvents: z.array(z.string()),
  wakeAt: ISODateTimeSchema.nullable(),
  requiresHuman: z.boolean(),
  reassessRequested: z.boolean(),
  /** 最近一次停滞基准/恢复时刻（ISO），用于重置会话内停滞计时，不改变任务事实 */
  stallResetAt: ISODateTimeSchema.nullable()
})
export type CognitiveControlState = z.infer<typeof CognitiveControlStateSchema>

export const CognitiveStatePayloadSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  objective: CognitiveGoalSnapshotSchema,
  progress: CognitiveProgressSchema,
  execution: CognitiveExecutionSchema,
  perception: CognitivePerceptionStateSchema,
  control: CognitiveControlStateSchema
})
export type CognitiveStatePayload = z.infer<typeof CognitiveStatePayloadSchema>

export const CognitiveActionResultSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  decision: CognitiveDecisionSchema,
  sessionStatusBefore: CognitiveSessionStatusSchema,
  sessionStatusAfter: CognitiveSessionStatusSchema,
  taskId: UUIDSchema.nullable(),
  attempt: z.number().int().min(1).nullable(),
  retriesUsed: z.number().int().min(0).nullable(),
  waitReason: z.string().nullable(),
  waitReasonText: z.string().nullable(),
  wakeKind: CognitiveWakeKindSchema.nullable(),
  wakeAt: ISODateTimeSchema.nullable(),
  wakeEvents: z.array(z.string()).nullable(),
  reasonCode: z.string(),
  reasonText: z.string(),
  idempotencyKey: z.string()
})
export type CognitiveActionResult = z.infer<typeof CognitiveActionResultSchema>

export const CognitiveVerifyCheckSchema = z.object({
  name: z.string(),
  ok: z.boolean(),
  detail: z.string().optional()
})
export type CognitiveVerifyCheck = z.infer<typeof CognitiveVerifyCheckSchema>

export const CognitiveVerifySchema = z.object({
  schemaVersion: SchemaVersionSchema,
  ok: z.boolean(),
  checks: z.array(CognitiveVerifyCheckSchema).max(50),
  verifiedAt: ISODateTimeSchema
})
export type CognitiveVerify = z.infer<typeof CognitiveVerifySchema>

export const CognitiveSessionSchema = z.object({
  id: UUIDSchema,
  rootTaskId: UUIDSchema,
  status: CognitiveSessionStatusSchema,
  origin: CognitiveSessionOriginSchema,
  /** 自动调度/人工控制；旧会话迁移时由 origin 推得。 */
  controller: CognitiveSessionControllerSchema,
  /** 目标周期；根目标从非活跃重新打开时递增，旧周期历史只读保留。 */
  goalEpoch: z.number().int().min(1),
  triggerTool: z.string().max(200).nullable(),
  triggerClient: z.string().max(200).nullable(),
  triggeredAt: ISODateTimeSchema.nullable(),
  policy: CognitivePolicySchema,
  objective: CognitiveGoalSnapshotSchema,
  revision: z.number().int().min(0),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema,
  startedAt: ISODateTimeSchema.nullable(),
  endedAt: ISODateTimeSchema.nullable(),
  lastCycleAt: ISODateTimeSchema.nullable()
})
export type CognitiveSession = z.infer<typeof CognitiveSessionSchema>

export const CognitiveStateRowSchema = z.object({
  sessionId: UUIDSchema,
  revision: z.number().int().min(0),
  state: CognitiveStatePayloadSchema,
  updatedAt: ISODateTimeSchema
})
export type CognitiveStateRow = z.infer<typeof CognitiveStateRowSchema>

export const CognitiveSessionDetailSchema = z.object({
  session: CognitiveSessionSchema,
  state: CognitiveStateRowSchema.nullable(),
  cycleCount: z.number().int().min(0),
  decisionCount: z.number().int().min(0)
})
export type CognitiveSessionDetail = z.infer<typeof CognitiveSessionDetailSchema>

/** 给外部执行者的只读建议（get_next_task 可选附带），不是任务状态或控制命令。 */
export const CognitiveGuidanceSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  sessionId: UUIDSchema,
  sessionStatus: CognitiveSessionStatusSchema,
  decision: CognitiveDecisionSchema,
  reasonCode: z.string(),
  reason: z.string(),
  taskId: UUIDSchema.nullable(),
  waitReason: z.string().nullable(),
  waitReasonText: z.string().nullable(),
  wakeAt: ISODateTimeSchema.nullable(),
  requiresHuman: z.boolean(),
  controller: CognitiveSessionControllerSchema.optional(),
  automationMode: CognitiveAutomationModeSchema.optional(),
  goalEpoch: z.number().int().min(1).optional()
})
export type CognitiveGuidance = z.infer<typeof CognitiveGuidanceSchema>

/** 根任务自动化治理记录。缺省视为 auto、周期 1，按目标当前事实计算阶段。 */
export const CognitiveRootControlSchema = z.object({
  rootTaskId: UUIDSchema,
  mode: CognitiveAutomationModeSchema,
  goalEpoch: z.number().int().min(1),
  goalPhase: CognitiveGoalPhaseSchema,
  autoAttempts: z.number().int().min(0),
  failureCount: z.number().int().min(0),
  backoffUntil: ISODateTimeSchema.nullable(),
  rearmedAt: ISODateTimeSchema.nullable(),
  updatedAt: ISODateTimeSchema.nullable(),
  updatedBySource: z.string().nullable(),
  updatedByActor: z.string().nullable()
})
export type CognitiveRootControl = z.infer<typeof CognitiveRootControlSchema>

/** 持久化自动触发作业：既是可恢复队列，也是桌面诊断记录。 */
export const CognitiveAutomationJobSchema = z.object({
  id: UUIDSchema,
  rootTaskId: UUIDSchema.nullable(),
  taskId: UUIDSchema.nullable(),
  batchId: z.string().nullable(),
  cause: z.string(),
  action: z.string().nullable(),
  actorSource: z.string().nullable(),
  actorClient: z.string().nullable(),
  status: CognitiveAutomationJobStatusSchema,
  outcome: CognitiveAutomationOutcomeSchema.nullable(),
  reasonCode: z.string().nullable(),
  detail: z.string().nullable(),
  sessionId: UUIDSchema.nullable(),
  goalEpoch: z.number().int().min(1).nullable(),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  nextAttemptAt: ISODateTimeSchema.nullable(),
  leaseUntil: ISODateTimeSchema.nullable(),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema,
  finishedAt: ISODateTimeSchema.nullable()
})
export type CognitiveAutomationJob = z.infer<typeof CognitiveAutomationJobSchema>

export const CognitiveCycleSchema = z.object({
  id: UUIDSchema,
  sessionId: UUIDSchema,
  seq: z.number().int().min(1),
  triggerKind: CognitiveTriggerKindSchema,
  triggerKey: z.string(),
  triggerDetail: z.string().nullable(),
  attempt: z.number().int().min(1),
  perception: CognitivePerceptionSchema,
  evaluation: CognitiveEvaluationSchema,
  innerLoop: CognitiveInnerLoopSchema,
  decision: CognitiveDecisionSchema.nullable(),
  decisionId: UUIDSchema.nullable(),
  action: CognitiveActionResultSchema.nullable(),
  verify: CognitiveVerifySchema,
  status: z.enum(['completed', 'failed']),
  startedAt: ISODateTimeSchema,
  finishedAt: ISODateTimeSchema,
  createdAt: ISODateTimeSchema
})
export type CognitiveCycle = z.infer<typeof CognitiveCycleSchema>

export const CognitiveDecisionRecordSchema = z.object({
  id: UUIDSchema,
  sessionId: UUIDSchema,
  cycleId: UUIDSchema,
  decision: CognitiveDecisionSchema,
  reasonCode: z.string(),
  reason: z.string(),
  taskId: UUIDSchema.nullable(),
  action: CognitiveActionResultSchema,
  idempotencyKey: z.string(),
  createdAt: ISODateTimeSchema
})
export type CognitiveDecisionRecord = z.infer<typeof CognitiveDecisionRecordSchema>

export const CognitiveSignalValueSchema = z
  .object({ schemaVersion: SchemaVersionSchema })
  .passthrough()
export type CognitiveSignalValue = z.infer<typeof CognitiveSignalValueSchema>

export const CognitiveSignalSchema = z.object({
  id: UUIDSchema,
  sessionId: UUIDSchema,
  cycleId: UUIDSchema.nullable(),
  kind: CognitiveSignalKindSchema,
  value: CognitiveSignalValueSchema,
  createdAt: ISODateTimeSchema
})
export type CognitiveSignal = z.infer<typeof CognitiveSignalSchema>

export const CognitiveCheckpointSchema = z.object({
  id: UUIDSchema,
  sessionId: UUIDSchema,
  cycleId: UUIDSchema.nullable(),
  revision: z.number().int().min(0),
  reason: z.string(),
  state: CognitiveStatePayloadSchema,
  createdAt: ISODateTimeSchema
})
export type CognitiveCheckpoint = z.infer<typeof CognitiveCheckpointSchema>

export const CreateCognitiveSessionInputSchema = z.object({
  rootTaskId: UUIDSchema,
  policy: CognitivePolicyInputSchema.optional()
})
export type CreateCognitiveSessionInput = z.infer<typeof CreateCognitiveSessionInputSchema>

export const ListCognitiveSessionsInputSchema = z.object({
  status: CognitiveSessionStatusSchema.optional(),
  rootTaskId: UUIDSchema.optional(),
  origin: CognitiveSessionOriginSchema.optional(),
  controller: CognitiveSessionControllerSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListCognitiveSessionsInput = z.infer<typeof ListCognitiveSessionsInputSchema>

export const CognitiveSessionIdInputSchema = z.object({ sessionId: UUIDSchema })
export type CognitiveSessionIdInput = z.infer<typeof CognitiveSessionIdInputSchema>

export const ListCognitiveRecordsInputSchema = z.object({
  sessionId: UUIDSchema,
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListCognitiveRecordsInput = z.infer<typeof ListCognitiveRecordsInputSchema>

export const CognitiveSessionActionInputSchema = z.object({
  sessionId: UUIDSchema,
  requestId: z.string().trim().min(1).max(200).optional()
})
export type CognitiveSessionActionInput = z.infer<typeof CognitiveSessionActionInputSchema>

export const CognitiveRootTaskInputSchema = z.object({ rootTaskId: UUIDSchema })
export type CognitiveRootTaskInput = z.infer<typeof CognitiveRootTaskInputSchema>

export const SetCognitiveRootModeInputSchema = z.object({
  rootTaskId: UUIDSchema,
  mode: CognitiveAutomationModeSchema,
  requestId: z.string().trim().min(1).max(200).optional()
})
export type SetCognitiveRootModeInput = z.infer<typeof SetCognitiveRootModeInputSchema>

export const RearmCognitiveAutomationInputSchema = z.object({
  rootTaskId: UUIDSchema,
  requestId: z.string().trim().min(1).max(200).optional()
})
export type RearmCognitiveAutomationInput = z.infer<typeof RearmCognitiveAutomationInputSchema>

export const ListCognitiveAutomationJobsInputSchema = z.object({
  rootTaskId: UUIDSchema.optional(),
  status: CognitiveAutomationJobStatusSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListCognitiveAutomationJobsInput = z.infer<
  typeof ListCognitiveAutomationJobsInputSchema
>
