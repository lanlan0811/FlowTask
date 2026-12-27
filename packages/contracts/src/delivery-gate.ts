import { z } from 'zod'
import { ISODateTimeSchema, UUIDSchema } from './common'

export const DELIVERY_SCHEMA_VERSION = 1 as const
const DeliverySchemaVersionSchema = z.literal(DELIVERY_SCHEMA_VERSION)

export const DELIVERY_PROFILES = ['development', 'bugfix', 'custom'] as const
export const DeliveryProfileSchema = z.enum(DELIVERY_PROFILES)
export type DeliveryProfile = z.infer<typeof DeliveryProfileSchema>

/** 自动策略由 Core 在根任务上强制安装；用户策略由桌面端明确保存。 */
export const DELIVERY_POLICY_ORIGINS = ['automatic', 'user'] as const
export const DeliveryPolicyOriginSchema = z.enum(DELIVERY_POLICY_ORIGINS)
export type DeliveryPolicyOrigin = z.infer<typeof DeliveryPolicyOriginSchema>

/** 工作区来源无论自动解析还是用户选择，都只允许 Core 的内部自动流程改写自动字段。 */
export const DELIVERY_WORKSPACE_SOURCES = ['automatic', 'user'] as const
export const DeliveryWorkspaceSourceSchema = z.enum(DELIVERY_WORKSPACE_SOURCES)
export type DeliveryWorkspaceSource = z.infer<typeof DeliveryWorkspaceSourceSchema>

export const DELIVERY_GATE_STATUSES = [
  'pending',
  'requested',
  'validating',
  'passed',
  'failed',
  'repair_required',
  'blocked',
  'stale'
] as const
export const DeliveryGateStatusSchema = z.enum(DELIVERY_GATE_STATUSES)
export type DeliveryGateStatus = z.infer<typeof DeliveryGateStatusSchema>

export const DELIVERY_GATE_OUTCOMES = ['passed', 'failed', 'blocked'] as const
export const DeliveryGateOutcomeSchema = z.enum(DELIVERY_GATE_OUTCOMES)
export type DeliveryGateOutcome = z.infer<typeof DeliveryGateOutcomeSchema>

export const DELIVERY_CHECK_STATUSES = [
  'pending',
  'running',
  'passed',
  'failed',
  'blocked',
  'skipped'
] as const
export const DeliveryCheckStatusSchema = z.enum(DELIVERY_CHECK_STATUSES)
export type DeliveryCheckStatus = z.infer<typeof DeliveryCheckStatusSchema>

export const DELIVERY_CHECK_KINDS = [
  'core',
  'ai_review',
  'runner',
  'regression',
  'manual'
] as const
export const DeliveryCheckKindSchema = z.enum(DELIVERY_CHECK_KINDS)
export type DeliveryCheckKind = z.infer<typeof DeliveryCheckKindSchema>

export const DELIVERY_EVIDENCE_TYPES = [
  'deterministic',
  'ai_review',
  'acceptance',
  'regression',
  'manual',
  'environment'
] as const
export const DeliveryEvidenceTypeSchema = z.enum(DELIVERY_EVIDENCE_TYPES)
export type DeliveryEvidenceType = z.infer<typeof DeliveryEvidenceTypeSchema>

export const DELIVERY_RUNNER_EXECUTION_STATUSES = [
  'running',
  'exited',
  'timed_out',
  'cancelled',
  'interrupted',
  'spawn_failed',
  'output_limit'
] as const
export const DeliveryRunnerExecutionStatusSchema = z.enum(DELIVERY_RUNNER_EXECUTION_STATUSES)
export type DeliveryRunnerExecutionStatus = z.infer<typeof DeliveryRunnerExecutionStatusSchema>

export const DELIVERY_CHECK_KEYS = [
  'task_tree',
  'acceptance_coverage',
  'issue_closure',
  'evidence_coverage',
  'requirement_coverage',
  'code_review',
  'regression_test',
  'lint',
  'typecheck',
  'unit_test',
  'integration_test',
  'e2e_test',
  'build',
  'package',
  'dependency_audit',
  'manual_review'
] as const
export const DeliveryCheckKeySchema = z.enum(DELIVERY_CHECK_KEYS)
export type DeliveryCheckKey = z.infer<typeof DeliveryCheckKeySchema>

export const DELIVERY_BASE_CHECKS = [
  'task_tree',
  'acceptance_coverage',
  'issue_closure',
  'evidence_coverage',
  'requirement_coverage',
  'code_review'
] as const satisfies readonly DeliveryCheckKey[]

export const DELIVERY_RUNNER_CHECKS = [
  'lint',
  'typecheck',
  'unit_test',
  'integration_test',
  'e2e_test',
  'build',
  'package',
  'dependency_audit'
] as const satisfies readonly DeliveryCheckKey[]

export const DELIVERY_RUNNER_COMMAND_KEYS = [
  ...DELIVERY_RUNNER_CHECKS,
  'regression_test'
] as const satisfies readonly DeliveryCheckKey[]

export interface DeliveryCheckDefinition {
  checkKey: DeliveryCheckKey
  title: string
  kind: DeliveryCheckKind
  evidenceTypes: readonly DeliveryEvidenceType[]
  commandBacked: boolean
}

export const DELIVERY_CHECK_DEFINITIONS: readonly DeliveryCheckDefinition[] = [
  { checkKey: 'task_tree', title: '任务树完整', kind: 'core', evidenceTypes: ['acceptance'], commandBacked: false },
  { checkKey: 'acceptance_coverage', title: '验收覆盖', kind: 'core', evidenceTypes: ['acceptance'], commandBacked: false },
  { checkKey: 'issue_closure', title: '问题闭环', kind: 'core', evidenceTypes: ['acceptance'], commandBacked: false },
  { checkKey: 'evidence_coverage', title: '证据覆盖', kind: 'core', evidenceTypes: ['acceptance'], commandBacked: false },
  { checkKey: 'requirement_coverage', title: '需求覆盖审查', kind: 'ai_review', evidenceTypes: ['ai_review'], commandBacked: false },
  { checkKey: 'code_review', title: 'AI 交付审查', kind: 'ai_review', evidenceTypes: ['ai_review'], commandBacked: false },
  { checkKey: 'regression_test', title: 'Bug 回归验证', kind: 'regression', evidenceTypes: ['deterministic', 'regression'], commandBacked: true },
  { checkKey: 'lint', title: '代码规范检查', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'typecheck', title: '类型检查', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'unit_test', title: '单元测试', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'integration_test', title: '集成测试', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'e2e_test', title: '端到端测试', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'build', title: '项目构建', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'package', title: '发布包检查', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'dependency_audit', title: '依赖风险检查', kind: 'runner', evidenceTypes: ['deterministic'], commandBacked: true },
  { checkKey: 'manual_review', title: '人工审核', kind: 'manual', evidenceTypes: ['manual'], commandBacked: false }
]

const definitionByKey = new Map(DELIVERY_CHECK_DEFINITIONS.map((item) => [item.checkKey, item]))

export function getDeliveryCheckDefinition(checkKey: DeliveryCheckKey): DeliveryCheckDefinition {
  return definitionByKey.get(checkKey) ?? DELIVERY_CHECK_DEFINITIONS[0]!
}

export const DELIVERY_DEFAULT_TIMEOUT_MS = 300_000
export const DELIVERY_DEFAULT_MAX_OUTPUT_BYTES = 2 * 1024 * 1024
export const DELIVERY_MIN_TIMEOUT_MS = 1_000
export const DELIVERY_MAX_TIMEOUT_MS = 3_600_000
export const DELIVERY_MIN_OUTPUT_BYTES = 4 * 1024
export const DELIVERY_MAX_OUTPUT_BYTES = 8 * 1024 * 1024

export const DeliveryRunnerCommandSchema = z
  .object({
    checkKey: z.enum(DELIVERY_RUNNER_COMMAND_KEYS),
    executable: z.string().trim().min(1).max(4096),
    args: z.array(z.string().max(4096)).max(128),
    cwd: z.string().trim().min(1).max(1024).default('.'),
    timeoutMs: z
      .number()
      .int()
      .min(DELIVERY_MIN_TIMEOUT_MS)
      .max(DELIVERY_MAX_TIMEOUT_MS)
      .default(DELIVERY_DEFAULT_TIMEOUT_MS),
    maxOutputBytes: z
      .number()
      .int()
      .min(DELIVERY_MIN_OUTPUT_BYTES)
      .max(DELIVERY_MAX_OUTPUT_BYTES)
      .default(DELIVERY_DEFAULT_MAX_OUTPUT_BYTES)
  })
  .strict()
export type DeliveryRunnerCommand = z.infer<typeof DeliveryRunnerCommandSchema>

const RelativePolicyPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((value) => !value.includes('\0'), '路径不能包含空字符')

export const DeliveryPolicySchema = z
  .object({
    schemaVersion: DeliverySchemaVersionSchema,
    profile: DeliveryProfileSchema,
    version: z.number().int().min(1).max(1_000_000_000),
    requiredChecks: z.array(DeliveryCheckKeySchema).min(1).max(64),
    optionalChecks: z.array(DeliveryCheckKeySchema).max(64).default([]),
    requireTaskAcceptance: z.boolean(),
    requireIssueClosure: z.boolean(),
    requireEvidenceCoverage: z.boolean(),
    requireManualReview: z.boolean(),
    requireCodeReview: z.boolean(),
    requireRegressionTest: z.boolean(),
    allowUnverifiedChecks: z.literal(false),
    /** 自动默认策略可以在尚未绑定工作区时存在，此时运行会被阻断而不是跳过门禁。 */
    workspaceRoot: z.string().trim().min(1).max(4096).nullable(),
    snapshotIncludePaths: z.array(RelativePolicyPathSchema).max(100).default([]),
    snapshotExcludePaths: z.array(RelativePolicyPathSchema).max(100).default([]),
    commands: z.array(DeliveryRunnerCommandSchema).max(32).default([])
  })
  .strict()
  .superRefine((value, ctx) => {
    const required = new Set(value.requiredChecks)
    const optional = new Set(value.optionalChecks)
    if (required.size !== value.requiredChecks.length) {
      ctx.addIssue({ code: 'custom', path: ['requiredChecks'], message: '必检项不能重复' })
    }
    if (optional.size !== value.optionalChecks.length) {
      ctx.addIssue({ code: 'custom', path: ['optionalChecks'], message: '选检项不能重复' })
    }
    for (const key of optional) {
      if (required.has(key)) {
        ctx.addIssue({ code: 'custom', path: ['optionalChecks'], message: `检查项 ${key} 不能同时为必检和选检` })
      }
    }
    const flagPairs: Array<[keyof Pick<typeof value,
      | 'requireTaskAcceptance'
      | 'requireIssueClosure'
      | 'requireEvidenceCoverage'
      | 'requireManualReview'
      | 'requireCodeReview'
      | 'requireRegressionTest'>, DeliveryCheckKey]> = [
      ['requireTaskAcceptance', 'acceptance_coverage'],
      ['requireIssueClosure', 'issue_closure'],
      ['requireEvidenceCoverage', 'evidence_coverage'],
      ['requireManualReview', 'manual_review'],
      ['requireCodeReview', 'code_review'],
      ['requireRegressionTest', 'regression_test']
    ]
    for (const [flag, key] of flagPairs) {
      if (value[flag] !== required.has(key)) {
        ctx.addIssue({ code: 'custom', path: [flag], message: `策略标志 ${flag} 必须与必检项 ${key} 一致` })
      }
    }
    const commandKeys = new Set(value.commands.map((command) => command.checkKey))
    if (commandKeys.size !== value.commands.length) {
      ctx.addIssue({ code: 'custom', path: ['commands'], message: '同一个检查项只能配置一条命令' })
    }
    for (const command of value.commands) {
      const definition = getDeliveryCheckDefinition(command.checkKey)
      if (!definition.commandBacked) {
        ctx.addIssue({
          code: 'custom',
          path: ['commands'],
          message: `${command.checkKey} 不是可通过 Runner 配置的检查项`
        })
      }
    }
  })
export type DeliveryPolicy = z.infer<typeof DeliveryPolicySchema>

export const SaveDeliveryPolicyInputSchema = z
  .object({
    rootTaskId: UUIDSchema,
    profile: DeliveryProfileSchema,
    enforced: z.boolean().optional(),
    requiredChecks: z.array(DeliveryCheckKeySchema).min(1).max(64),
    optionalChecks: z.array(DeliveryCheckKeySchema).max(64).default([]),
    requireManualReview: z.boolean().optional(),
    workspaceRoot: z.string().trim().min(1).max(4096),
    snapshotIncludePaths: z.array(RelativePolicyPathSchema).max(100).default([]),
    snapshotExcludePaths: z.array(RelativePolicyPathSchema).max(100).default([]),
    commands: z.array(DeliveryRunnerCommandSchema).max(32).default([])
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.requiredChecks).size !== value.requiredChecks.length) {
      ctx.addIssue({ code: 'custom', path: ['requiredChecks'], message: '必检项不能重复' })
    }
    if (new Set(value.optionalChecks).size !== value.optionalChecks.length) {
      ctx.addIssue({ code: 'custom', path: ['optionalChecks'], message: '选检项不能重复' })
    }
    const required = new Set(value.requiredChecks)
    if (value.optionalChecks.some((key) => required.has(key))) {
      ctx.addIssue({ code: 'custom', path: ['optionalChecks'], message: '检查项不能同时为必检和选检' })
    }
  })
export type SaveDeliveryPolicyInput = z.infer<typeof SaveDeliveryPolicyInputSchema>

/** MCP 只能绑定工作区；检查项、命令与强制模式仍由桌面策略流程管理。 */
export const BindDeliveryWorkspaceInputSchema = z
  .object({
    rootTaskId: UUIDSchema,
    workspaceRoot: z.string().trim().min(1).max(4096)
  })
  .strict()
export type BindDeliveryWorkspaceInput = z.infer<typeof BindDeliveryWorkspaceInputSchema>

const HashStringSchema = z.string().regex(/^[a-f0-9]{64}$/, '必须是 64 位小写 SHA-256')

export const DeliverySnapshotSchema = z
  .object({
    schemaVersion: DeliverySchemaVersionSchema,
    rootTaskId: UUIDSchema,
    workspaceRoot: z.string().max(4096).nullable(),
    workspaceAvailable: z.boolean(),
    workspaceError: z.string().max(1000).nullable().default(null),
    gitHeadSha: z.string().max(128).nullable(),
    workingTreeFingerprint: HashStringSchema,
    untrackedFilesFingerprint: HashStringSchema,
    taskStructureHash: HashStringSchema,
    acceptanceHash: HashStringSchema,
    issueStateHash: HashStringSchema,
    evidenceHash: HashStringSchema,
    policyVersion: z.number().int().min(1),
    policyFingerprint: HashStringSchema,
    capturedAt: ISODateTimeSchema
  })
  .strict()
export type DeliverySnapshot = z.infer<typeof DeliverySnapshotSchema>

const JsonObjectSchema = z.record(z.string(), z.unknown())
export type DeliveryJsonObject = z.infer<typeof JsonObjectSchema>

export const DeliveryGateCheckSchema = z
  .object({
    id: UUIDSchema,
    runId: UUIDSchema,
    checkKey: DeliveryCheckKeySchema,
    title: z.string(),
    required: z.boolean(),
    kind: DeliveryCheckKindSchema,
    status: DeliveryCheckStatusSchema,
    evidenceType: DeliveryEvidenceTypeSchema.nullable(),
    exitCode: z.number().int().nullable(),
    startedAt: ISODateTimeSchema.nullable(),
    completedAt: ISODateTimeSchema.nullable(),
    summary: z.string().nullable(),
    details: JsonObjectSchema.nullable(),
    position: z.number().int().min(0),
    revision: z.number().int().min(0)
  })
  .strict()
export type DeliveryGateCheck = z.infer<typeof DeliveryGateCheckSchema>

export const DeliveryGateEvidenceSchema = z
  .object({
    id: UUIDSchema,
    runId: UUIDSchema,
    checkId: UUIDSchema.nullable(),
    source: z.string(),
    evidenceType: DeliveryEvidenceTypeSchema,
    snapshotHash: HashStringSchema,
    content: JsonObjectSchema,
    contentHash: HashStringSchema,
    createdAt: ISODateTimeSchema,
    valid: z.boolean(),
    invalidatedAt: ISODateTimeSchema.nullable(),
    invalidatedReason: z.string().nullable(),
    createdBy: z.string().nullable(),
    idempotencyKey: z.string().nullable()
  })
  .strict()
export type DeliveryGateEvidence = z.infer<typeof DeliveryGateEvidenceSchema>

export const DeliveryGateRunnerExecutionSchema = z
  .object({
    id: UUIDSchema,
    runId: UUIDSchema,
    checkId: UUIDSchema,
    snapshotHash: HashStringSchema,
    commandFingerprint: HashStringSchema,
    status: DeliveryRunnerExecutionStatusSchema,
    exitCode: z.number().int().nullable(),
    timedOut: z.boolean(),
    cancelled: z.boolean(),
    stdoutHash: HashStringSchema.nullable(),
    stderrHash: HashStringSchema.nullable(),
    stdoutBytes: z.number().int().min(0),
    stderrBytes: z.number().int().min(0),
    outputLocation: z.string().nullable(),
    environment: JsonObjectSchema,
    errorSummary: z.string().nullable(),
    startedAt: ISODateTimeSchema,
    completedAt: ISODateTimeSchema.nullable(),
    createdAt: ISODateTimeSchema
  })
  .strict()
export type DeliveryGateRunnerExecution = z.infer<typeof DeliveryGateRunnerExecutionSchema>

export const DeliveryGateRepairSchema = z
  .object({
    id: UUIDSchema,
    runId: UUIDSchema,
    checkId: UUIDSchema,
    rootTaskId: UUIDSchema,
    targetTaskId: UUIDSchema.nullable(),
    issueId: UUIDSchema.nullable(),
    failedEvidenceId: UUIDSchema.nullable(),
    filePaths: z.array(z.string()).max(100),
    description: z.string(),
    wasTaskCreated: z.boolean(),
    createdAt: ISODateTimeSchema
  })
  .strict()
export type DeliveryGateRepair = z.infer<typeof DeliveryGateRepairSchema>

export const DeliveryGateRunSchema = z
  .object({
    id: UUIDSchema,
    rootTaskId: UUIDSchema,
    sessionId: UUIDSchema.nullable(),
    status: DeliveryGateStatusSchema,
    outcome: DeliveryGateOutcomeSchema.nullable(),
    profile: DeliveryProfileSchema,
    snapshotHash: HashStringSchema,
    snapshot: DeliverySnapshotSchema,
    policyVersion: z.number().int().min(1),
    policySnapshot: DeliveryPolicySchema,
    policyHash: HashStringSchema,
    attempt: z.number().int().min(1),
    revision: z.number().int().min(0),
    createdAt: ISODateTimeSchema,
    startedAt: ISODateTimeSchema.nullable(),
    completedAt: ISODateTimeSchema.nullable(),
    invalidatedAt: ISODateTimeSchema.nullable(),
    invalidationReason: z.string().nullable()
  })
  .strict()
export type DeliveryGateRun = z.infer<typeof DeliveryGateRunSchema>

export const DeliveryGateRunDetailSchema = DeliveryGateRunSchema.extend({
  checks: z.array(DeliveryGateCheckSchema),
  evidence: z.array(DeliveryGateEvidenceSchema),
  executions: z.array(DeliveryGateRunnerExecutionSchema),
  repairs: z.array(DeliveryGateRepairSchema)
})
export type DeliveryGateRunDetail = z.infer<typeof DeliveryGateRunDetailSchema>

export const DeliveryGateEvaluationReasonSchema = z
  .object({
    code: z.string().min(1).max(200),
    message: z.string().min(1).max(2000),
    checkKey: DeliveryCheckKeySchema.optional()
  })
  .strict()
export type DeliveryGateEvaluationReason = z.infer<typeof DeliveryGateEvaluationReasonSchema>

export const DeliveryGateEvaluationSchema = z
  .object({
    result: z.enum(['passed', 'failed', 'blocked', 'incomplete']),
    blockingReasons: z.array(DeliveryGateEvaluationReasonSchema),
    failedChecks: z.array(DeliveryCheckKeySchema),
    missingChecks: z.array(DeliveryCheckKeySchema),
    pendingChecks: z.array(DeliveryCheckKeySchema),
    blockedChecks: z.array(DeliveryCheckKeySchema),
    invalidEvidenceIds: z.array(UUIDSchema),
    snapshotMatches: z.boolean(),
    policyMatches: z.boolean()
  })
  .strict()
export type DeliveryGateEvaluation = z.infer<typeof DeliveryGateEvaluationSchema>

export const DeliveryGateFindingSeveritySchema = z.enum(['blocker', 'major', 'minor', 'info'])
export type DeliveryGateFindingSeverity = z.infer<typeof DeliveryGateFindingSeveritySchema>

export const DeliveryGateReviewFindingSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    severity: DeliveryGateFindingSeveritySchema,
    location: z.string().trim().min(1).max(1000),
    rationale: z.string().trim().min(1).max(4000),
    suggestedFix: z.string().trim().min(1).max(4000)
  })
  .strict()
export type DeliveryGateReviewFinding = z.infer<typeof DeliveryGateReviewFindingSchema>

export const DeliveryGateRequirementCoverageSchema = z
  .object({
    requirement: z.string().trim().min(1).max(2000),
    status: z.enum(['covered', 'missing', 'not_applicable']),
    evidence: z.string().trim().max(4000).optional(),
    note: z.string().trim().max(2000).optional()
  })
  .strict()
export type DeliveryGateRequirementCoverage = z.infer<typeof DeliveryGateRequirementCoverageSchema>

export const DeliveryGateReviewReportSchema = z
  .object({
    scope: z.string().trim().min(1).max(4000),
    filesReviewed: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
    findings: z.array(DeliveryGateReviewFindingSchema).max(100),
    requirements: z.array(DeliveryGateRequirementCoverageSchema).min(1).max(500),
    conclusion: z.enum(['pass', 'fail', 'blocked']),
    summary: z.string().trim().max(4000).optional()
  })
  .strict()
export type DeliveryGateReviewReport = z.infer<typeof DeliveryGateReviewReportSchema>

export const DeliveryGatePreFixEvidenceSchema = z.discriminatedUnion('available', [
  z
    .object({
      available: z.literal(true),
      evidenceRefs: z.array(z.string().trim().min(1).max(1000)).min(1).max(50),
      summary: z.string().trim().min(1).max(2000)
    })
    .strict(),
  z
    .object({
      available: z.literal(false),
      reason: z.string().trim().min(1).max(2000),
      alternativeVerification: z.string().trim().min(1).max(2000)
    })
    .strict()
])
export type DeliveryGatePreFixEvidence = z.infer<typeof DeliveryGatePreFixEvidenceSchema>

export const DeliveryGateBugfixReportSchema = z
  .object({
    bugSummary: z.string().trim().min(1).max(4000),
    reproductionSteps: z.array(z.string().trim().min(1).max(2000)).min(1).max(100),
    expectedBehavior: z.string().trim().min(1).max(4000),
    actualBehavior: z.string().trim().min(1).max(4000),
    preFixEvidence: DeliveryGatePreFixEvidenceSchema,
    regressionScopes: z.array(z.string().trim().min(1).max(2000)).min(1).max(100),
    limitations: z.array(z.string().trim().min(1).max(2000)).max(100).default([]),
    conclusion: z.enum(['pass', 'fail', 'blocked'])
  })
  .strict()
export type DeliveryGateBugfixReport = z.infer<typeof DeliveryGateBugfixReportSchema>

export const DeliveryGateRequestCheckSchema = z
  .object({
    checkKey: DeliveryCheckKeySchema,
    title: z.string(),
    kind: DeliveryCheckKindSchema,
    required: z.boolean(),
    evidenceTypes: z.array(DeliveryEvidenceTypeSchema),
    runnerConfigured: z.boolean(),
    command: DeliveryRunnerCommandSchema.nullable()
  })
  .strict()
export type DeliveryGateRequestCheck = z.infer<typeof DeliveryGateRequestCheckSchema>

export const DeliveryGateRequestSchema = z
  .object({
    runId: UUIDSchema,
    rootTaskId: UUIDSchema,
    sessionId: UUIDSchema.nullable(),
    attempt: z.number().int().min(1),
    profile: DeliveryProfileSchema,
    status: DeliveryGateStatusSchema,
    snapshotHash: HashStringSchema,
    policyVersion: z.number().int().min(1),
    workspaceRoot: z.string().nullable(),
    requiredChecks: z.array(DeliveryGateRequestCheckSchema),
    optionalChecks: z.array(DeliveryGateRequestCheckSchema),
    requirementChecklist: z.array(z.string().trim().min(1).max(4000)).max(500),
    instructions: z.array(z.string())
  })
  .strict()
export type DeliveryGateRequest = z.infer<typeof DeliveryGateRequestSchema>

export const DeliveryGateRunIdInputSchema = z.object({ runId: UUIDSchema }).strict()
export const DeliveryGateRootTaskInputSchema = z.object({ rootTaskId: UUIDSchema }).strict()
export const DeliveryGateRemovePolicyInputSchema = DeliveryGateRootTaskInputSchema
export const DeliveryGateExecutionLogInputSchema = z.object({ executionId: UUIDSchema }).strict()

export const DeliveryGateLookupInputSchema = z
  .object({
    runId: UUIDSchema.optional(),
    rootTaskId: UUIDSchema.optional()
  })
  .strict()
  .refine((value) => Boolean(value.runId) !== Boolean(value.rootTaskId), {
    message: 'runId 与 rootTaskId 必须且只能提供一个'
  })
export type DeliveryGateLookupInput = z.infer<typeof DeliveryGateLookupInputSchema>

export const ListDeliveryGateRunsInputSchema = z
  .object({
    rootTaskId: UUIDSchema,
    limit: z.number().int().min(1).max(100).optional()
  })
  .strict()
export type ListDeliveryGateRunsInput = z.infer<typeof ListDeliveryGateRunsInputSchema>

export const SubmitDeliveryCheckResultInputSchema = z
  .object({
    runId: UUIDSchema,
    snapshotHash: HashStringSchema,
    checkKey: DeliveryCheckKeySchema,
    reportedStatus: z.enum(['passed', 'failed', 'blocked']),
    evidenceType: z.enum(['ai_review', 'regression']),
    summary: z.string().trim().max(4000).optional(),
    report: z.union([DeliveryGateReviewReportSchema, DeliveryGateBugfixReportSchema]),
    relatedTaskIds: z.array(UUIDSchema).max(50).default([]),
    filePaths: z.array(z.string().trim().min(1).max(2000)).max(100).default([]),
    idempotencyKey: z.string().trim().min(8).max(200)
  })
  .strict()
export type SubmitDeliveryCheckResultInput = z.infer<typeof SubmitDeliveryCheckResultInputSchema>

export const SubmitDeliveryReviewInputSchema = z
  .object({
    runId: UUIDSchema,
    snapshotHash: HashStringSchema,
    summary: z.string().trim().max(4000).optional(),
    review: DeliveryGateReviewReportSchema,
    relatedTaskIds: z.array(UUIDSchema).max(50).default([]),
    filePaths: z.array(z.string().trim().min(1).max(2000)).max(100).default([]),
    idempotencyKey: z.string().trim().min(8).max(200)
  })
  .strict()
export type SubmitDeliveryReviewInput = z.infer<typeof SubmitDeliveryReviewInputSchema>

export const SubmitDeliveryManualReviewInputSchema = z
  .object({
    runId: UUIDSchema,
    snapshotHash: HashStringSchema,
    decision: z.enum(['approved', 'rejected']),
    note: z.string().trim().min(1).max(4000),
    idempotencyKey: z.string().trim().min(8).max(200).optional()
  })
  .strict()
export type SubmitDeliveryManualReviewInput = z.infer<typeof SubmitDeliveryManualReviewInputSchema>

export const DeliveryGateRetryInputSchema = z
  .object({
    runId: UUIDSchema,
    reason: z.string().trim().max(1000).optional()
  })
  .strict()
export type DeliveryGateRetryInput = z.infer<typeof DeliveryGateRetryInputSchema>

export const DeliveryGateOverviewSchema = z
  .object({
    rootTaskId: UUIDSchema,
    rootTitle: z.string().nullable(),
    rootExists: z.boolean(),
    required: z.boolean(),
    enforced: z.boolean(),
    policy: DeliveryPolicySchema.nullable(),
    policyOrigin: DeliveryPolicyOriginSchema.nullable(),
    workspaceSource: DeliveryWorkspaceSourceSchema.nullable(),
    legacyUngated: z.boolean(),
    currentRun: DeliveryGateRunDetailSchema.nullable(),
    readiness: z.object({
      ready: z.boolean(),
      reasons: z.array(z.string())
    }),
    currentSnapshotHash: HashStringSchema.nullable(),
    currentSnapshotAvailable: z.boolean(),
    workspaceError: z.string().max(1000).optional(),
    snapshotMatches: z.boolean(),
    completionAllowed: z.boolean(),
    /** 当前完成周期已到终态，必须由桌面用户主动重新验证，或等待真实的新完成周期。 */
    revalidationRequired: z.boolean(),
    /** 后台自动重验被锁定的原因；无终态锁时为 null。 */
    autoRevalidationSuppressedReason: z.enum(['passed', 'cancelled']).nullable(),
    blockingCodes: z.array(z.string()),
    counts: z.object({
      required: z.number().int().min(0),
      total: z.number().int().min(0),
      passed: z.number().int().min(0),
      failed: z.number().int().min(0),
      blocked: z.number().int().min(0),
      pending: z.number().int().min(0),
      running: z.number().int().min(0),
      skipped: z.number().int().min(0)
    })
  })
  .strict()
export type DeliveryGateOverview = z.infer<typeof DeliveryGateOverviewSchema>

export const DeliveryGateOverviewInputSchema = z.object({ rootTaskId: UUIDSchema }).strict()

export const DeliveryGateHistorySchema = z.object({
  items: z.array(DeliveryGateRunSchema)
})
export type DeliveryGateHistory = z.infer<typeof DeliveryGateHistorySchema>

export const DeliveryGateExecutionLogSchema = z.object({
  executionId: UUIDSchema,
  stdout: z.string(),
  stderr: z.string(),
  stdoutTruncated: z.boolean(),
  stderrTruncated: z.boolean()
})
export type DeliveryGateExecutionLog = z.infer<typeof DeliveryGateExecutionLogSchema>

export const CognitiveDeliveryGateSummarySchema = z
  .object({
    required: z.boolean(),
    enforced: z.boolean(),
    profile: DeliveryProfileSchema.nullable(),
    status: DeliveryGateStatusSchema.nullable(),
    runId: UUIDSchema.nullable(),
    snapshotHash: HashStringSchema.nullable(),
    matchesCurrentSnapshot: z.boolean(),
    completionAllowed: z.boolean(),
    pendingManualReview: z.boolean(),
    blockingCodes: z.array(z.string())
  })
  .strict()
export type CognitiveDeliveryGateSummary = z.infer<typeof CognitiveDeliveryGateSummarySchema>
