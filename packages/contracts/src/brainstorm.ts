import { z } from 'zod'
import { CursorSchema, ISODateTimeSchema, LimitSchema, UUIDSchema } from './common'
import { TaskPrioritySchema, type TaskPriority, type TaskStatus } from './task'

export const BRAINSTORM_STAGES = ['idea', 'clarify', 'structure', 'finalized'] as const
export const BrainstormStageSchema = z.enum(BRAINSTORM_STAGES)
export type BrainstormStage = z.infer<typeof BrainstormStageSchema>

export const BRAINSTORM_STATUSES = ['active', 'archived'] as const
export const BrainstormStatusSchema = z.enum(BRAINSTORM_STATUSES)
export type BrainstormStatus = z.infer<typeof BrainstormStatusSchema>

export const BRAINSTORM_NODE_TYPES = [
  'idea',
  'question',
  'answer',
  'requirement',
  'acceptance',
  'constraint',
  'risk'
] as const
export const BrainstormNodeTypeSchema = z.enum(BRAINSTORM_NODE_TYPES)
export type BrainstormNodeType = z.infer<typeof BrainstormNodeTypeSchema>

export const BRAINSTORM_NODE_STATUSES = ['proposed', 'accepted', 'rejected', 'merged'] as const
export const BrainstormNodeStatusSchema = z.enum(BRAINSTORM_NODE_STATUSES)
export type BrainstormNodeStatus = z.infer<typeof BrainstormNodeStatusSchema>

export const BrainstormNodeSourceSchema = z.enum(['user', 'external'])
export type BrainstormNodeSource = z.infer<typeof BrainstormNodeSourceSchema>

export const BrainstormNodeSchema = z.object({
  id: UUIDSchema,
  brainstormId: UUIDSchema,
  parentId: UUIDSchema.nullable(),
  type: BrainstormNodeTypeSchema,
  content: z.string(),
  status: BrainstormNodeStatusSchema,
  source: BrainstormNodeSourceSchema,
  positionX: z.number().nullable(),
  positionY: z.number().nullable(),
  sortOrder: z.number().int().nonnegative().default(0),
  roundId: UUIDSchema.nullable().default(null),
  proposalBatchId: z.string().nullable().default(null),
  rejectionReason: z.string().nullable().default(null),
  voteCount: z.number().int().min(0).max(99).default(0),
  mergedIntoId: UUIDSchema.nullable().default(null),
  deletedAt: ISODateTimeSchema.nullable().default(null),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema
})
export type BrainstormNode = z.infer<typeof BrainstormNodeSchema>

export const BRAINSTORM_ROUND_LENSES = [
  'diverge',
  'clarify',
  'risk',
  'structure',
  'custom',
  'five_whys',
  'first_principles',
  'user_journey',
  'devil_advocate'
] as const
export const BrainstormRoundLensSchema = z.enum(BRAINSTORM_ROUND_LENSES)
export type BrainstormRoundLens = z.infer<typeof BrainstormRoundLensSchema>

export const BrainstormRoundSchema = z.object({
  id: UUIDSchema,
  brainstormId: UUIDSchema,
  roundNo: z.number().int().positive(),
  lens: BrainstormRoundLensSchema,
  title: z.string(),
  prompt: z.string(),
  createdAt: ISODateTimeSchema,
  closedAt: ISODateTimeSchema.nullable()
})
export type BrainstormRound = z.infer<typeof BrainstormRoundSchema>

export const BrainstormSnapshotSchema = z.object({
  brainstorm: z.object({
    id: UUIDSchema,
    title: z.string(),
    seedIdea: z.string()
  }),
  nodes: z.array(BrainstormNodeSchema),
  capturedAt: ISODateTimeSchema
})
export type BrainstormSnapshot = z.infer<typeof BrainstormSnapshotSchema>

export const BrainstormVersionSchema = z.object({
  id: UUIDSchema,
  brainstormId: UUIDSchema,
  versionNo: z.number().int(),
  snapshot: BrainstormSnapshotSchema,
  note: z.string().nullable(),
  createdAt: ISODateTimeSchema
})
export type BrainstormVersion = z.infer<typeof BrainstormVersionSchema>

export const BrainstormVersionSummarySchema = BrainstormVersionSchema.omit({ snapshot: true }).extend({
  nodeCount: z.number().int().nonnegative()
})
export type BrainstormVersionSummary = z.infer<typeof BrainstormVersionSummarySchema>

export const BrainstormTaskLinkSchema = z.object({
  id: UUIDSchema,
  brainstormId: UUIDSchema,
  versionId: UUIDSchema,
  nodeId: z.string(),
  taskId: UUIDSchema,
  generationId: UUIDSchema.nullable().default(null),
  createdAt: ISODateTimeSchema
})
export type BrainstormTaskLink = z.infer<typeof BrainstormTaskLinkSchema>

export const BrainstormGenerationAdjustmentSchema = z.object({
  nodeId: UUIDSchema,
  include: z.boolean().optional(),
  title: z.string().trim().min(1).max(500).optional(),
  priority: TaskPrioritySchema.optional(),
  requireManualReview: z.boolean().optional()
})
export type BrainstormGenerationAdjustment = z.infer<typeof BrainstormGenerationAdjustmentSchema>

export const BrainstormGenerationOptionsSchema = z.object({
  adjustments: z.array(BrainstormGenerationAdjustmentSchema).max(500).optional(),
  includeConstraints: z.boolean().optional(),
  includeRisks: z.boolean().optional()
})
export type BrainstormGenerationOptions = z.infer<typeof BrainstormGenerationOptionsSchema>

export const BrainstormGenerationSchema = z.object({
  id: UUIDSchema,
  brainstormId: UUIDSchema,
  versionId: UUIDSchema,
  versionNo: z.number().int().nullable(),
  parentTaskId: UUIDSchema.nullable(),
  requestKey: z.string().nullable(),
  options: BrainstormGenerationOptionsSchema,
  rootTaskIds: z.array(UUIDSchema),
  createdTaskIds: z.array(UUIDSchema),
  createdAt: ISODateTimeSchema,
  createdBySource: z.string(),
  createdByActor: z.string()
})
export type BrainstormGeneration = z.infer<typeof BrainstormGenerationSchema>

export const BrainstormDriftSchema = z.object({
  state: z.enum(['never_finalized', 'clean', 'dirty']),
  baseVersionId: UUIDSchema.nullable(),
  baseVersionNo: z.number().int().nullable(),
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  modified: z.number().int().nonnegative()
})
export type BrainstormDrift = z.infer<typeof BrainstormDriftSchema>

export const BRAINSTORM_READINESS_CODES = [
  'NO_ACCEPTED_REQUIREMENT',
  'ACCEPTANCE_TOO_LONG',
  'TOO_MANY_CRITERIA',
  'DESCRIPTION_TOO_LONG',
  'REQUIREMENT_WITHOUT_ACCEPTANCE',
  'ORPHAN_ACCEPTANCE',
  'IGNORED_ACCEPTED_NODE',
  'PENDING_PROPOSALS'
] as const

export const BrainstormReadinessIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(['blocker', 'warning']),
  message: z.string(),
  nodeId: UUIDSchema.nullable()
})
export type BrainstormReadinessIssue = z.infer<typeof BrainstormReadinessIssueSchema>

export const BrainstormReadinessSchema = z.object({
  canFinalize: z.boolean(),
  blockers: z.array(BrainstormReadinessIssueSchema),
  warnings: z.array(BrainstormReadinessIssueSchema)
})
export type BrainstormReadiness = z.infer<typeof BrainstormReadinessSchema>

export const BrainstormUndoStateSchema = z.object({
  available: z.boolean(),
  action: z.string().nullable(),
  summary: z.string().nullable(),
  createdAt: ISODateTimeSchema.nullable()
})
export type BrainstormUndoState = z.infer<typeof BrainstormUndoStateSchema>

export const BrainstormSchema = z.object({
  id: UUIDSchema,
  title: z.string(),
  seedIdea: z.string(),
  stage: BrainstormStageSchema,
  status: BrainstormStatusSchema,
  forkedFromVersionId: UUIDSchema.nullable(),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema,
  revision: z.number().int().nonnegative(),
  nodeCount: z.number().int(),
  acceptedRequirementCount: z.number().int(),
  pendingProposalCount: z.number().int(),
  latestVersionNo: z.number().int().nullable()
})
export type Brainstorm = z.infer<typeof BrainstormSchema>

export const BrainstormDetailSchema = z.object({
  brainstorm: BrainstormSchema,
  nodes: z.array(BrainstormNodeSchema),
  versions: z.array(BrainstormVersionSchema),
  links: z.array(BrainstormTaskLinkSchema),
  rounds: z.array(BrainstormRoundSchema).optional(),
  generations: z.array(BrainstormGenerationSchema).optional(),
  drift: BrainstormDriftSchema.optional(),
  readiness: BrainstormReadinessSchema.optional(),
  undo: BrainstormUndoStateSchema.optional(),
  deletedNodes: z.array(BrainstormNodeSchema).optional()
})
export type BrainstormDetail = z.infer<typeof BrainstormDetailSchema>

export const BrainstormOverviewSchema = z.object({
  brainstorm: BrainstormSchema,
  nodes: z.array(BrainstormNodeSchema),
  versionSummaries: z.array(BrainstormVersionSummarySchema),
  links: z.array(BrainstormTaskLinkSchema),
  rounds: z.array(BrainstormRoundSchema),
  generations: z.array(BrainstormGenerationSchema),
  drift: BrainstormDriftSchema,
  readiness: BrainstormReadinessSchema,
  undo: BrainstormUndoStateSchema,
  deletedNodes: z.array(BrainstormNodeSchema)
})
export type BrainstormOverview = z.infer<typeof BrainstormOverviewSchema>

export const BrainstormNodeFieldChangeSchema = z.object({
  field: z.string(),
  before: z.unknown(),
  after: z.unknown()
})
export type BrainstormNodeFieldChange = z.infer<typeof BrainstormNodeFieldChangeSchema>

export const BrainstormVersionDiffSchema = z.object({
  brainstormId: UUIDSchema,
  fromVersionId: UUIDSchema.nullable(),
  toVersionId: UUIDSchema.nullable(),
  added: z.array(BrainstormNodeSchema),
  removed: z.array(BrainstormNodeSchema),
  modified: z.array(
    z.object({
      nodeId: UUIDSchema,
      before: BrainstormNodeSchema,
      after: BrainstormNodeSchema,
      fields: z.array(z.string())
    })
  )
})
export type BrainstormVersionDiff = z.infer<typeof BrainstormVersionDiffSchema>

export const BrainstormTraceTaskSchema = z.object({
  taskId: UUIDSchema,
  title: z.string(),
  status: z.string(),
  parentId: UUIDSchema.nullable(),
  generationId: UUIDSchema.nullable(),
  versionId: UUIDSchema,
  versionNo: z.number().int().nullable(),
  criteriaTotal: z.number().int(),
  criteriaPassed: z.number().int(),
  completedAt: z.string().nullable(),
  latestAcceptancePassed: z.boolean().nullable(),
  latestAcceptanceAt: z.string().nullable()
})
export type BrainstormTraceTask = z.infer<typeof BrainstormTraceTaskSchema>

export const BrainstormTraceRequirementSchema = z.object({
  nodeId: UUIDSchema,
  title: z.string(),
  nodeStatus: BrainstormNodeStatusSchema,
  tasks: z.array(BrainstormTraceTaskSchema)
})
export type BrainstormTraceRequirement = z.infer<typeof BrainstormTraceRequirementSchema>

export const BrainstormTraceabilitySchema = z.object({
  brainstormId: UUIDSchema,
  requirements: z.array(BrainstormTraceRequirementSchema),
  totals: z.object({
    requirements: z.number().int(),
    tasks: z.number().int(),
    completed: z.number().int()
  })
})
export type BrainstormTraceability = z.infer<typeof BrainstormTraceabilitySchema>

export const BrainstormCountsSchema = z.object({
  all: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  archived: z.number().int().nonnegative()
})
export type BrainstormCounts = z.infer<typeof BrainstormCountsSchema>

export const BrainstormSimilarGroupsSchema = z.array(z.array(UUIDSchema))
export type BrainstormSimilarGroups = z.infer<typeof BrainstormSimilarGroupsSchema>

export const BrainstormTaskSourceSchema = z.object({
  brainstormId: UUIDSchema,
  brainstormTitle: z.string(),
  brainstormDeletedAt: ISODateTimeSchema.nullable(),
  versionId: UUIDSchema,
  versionNo: z.number().int().nullable(),
  nodeId: z.string(),
  nodeTitle: z.string(),
  generationId: UUIDSchema.nullable()
})
export type BrainstormTaskSource = z.infer<typeof BrainstormTaskSourceSchema>

export const ListBrainstormsInputSchema = z.object({
  status: BrainstormStatusSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListBrainstormsInput = z.infer<typeof ListBrainstormsInputSchema>

export const BrainstormIdInputSchema = z.object({ brainstormId: UUIDSchema })
export type BrainstormIdInput = z.infer<typeof BrainstormIdInputSchema>

/** 界面写入的乐观并发令牌；外部提议不需要也不能伪造它。 */
export const BrainstormRevisionSchema = z.number().int().nonnegative()
export const BrainstormMutationBaseSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional()
})
export const UndoBrainstormInputSchema = BrainstormMutationBaseSchema
export type UndoBrainstormInput = z.infer<typeof UndoBrainstormInputSchema>

export const CreateBrainstormInputSchema = z.object({
  title: z.string().trim().min(1).max(500),
  seedIdea: z.string().trim().min(1).max(20000)
})
export type CreateBrainstormInput = z.infer<typeof CreateBrainstormInputSchema>

export const UpdateBrainstormInputSchema = z
  .object({
    brainstormId: UUIDSchema,
    expectedRevision: BrainstormRevisionSchema.optional(),
    title: z.string().trim().min(1).max(500).optional(),
    seedIdea: z.string().trim().min(1).max(20000).optional(),
    stage: BrainstormStageSchema.optional(),
    status: BrainstormStatusSchema.optional()
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.seedIdea !== undefined ||
      value.stage !== undefined ||
      value.status !== undefined,
    { message: '至少需要修改一个字段' }
  )
export type UpdateBrainstormInput = z.infer<typeof UpdateBrainstormInputSchema>

/** UI-only whole-storm soft delete; the revision is required to prevent stale actions. */
export const DeleteBrainstormInputSchema = z
  .object({
    brainstormId: UUIDSchema,
    expectedRevision: BrainstormRevisionSchema
  })
  .strict()
export type DeleteBrainstormInput = z.infer<typeof DeleteBrainstormInputSchema>

export const BrainstormDeleteResultSchema = z.object({
  id: UUIDSchema,
  deletedAt: ISODateTimeSchema
})
export type BrainstormDeleteResult = z.infer<typeof BrainstormDeleteResultSchema>

export const CreateBrainstormNodeInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  parentId: UUIDSchema.nullable().optional(),
  type: BrainstormNodeTypeSchema,
  content: z.string().trim().min(1).max(20000),
  positionX: z.number().finite().nullable().optional(),
  positionY: z.number().finite().nullable().optional()
})
export type CreateBrainstormNodeInput = z.infer<typeof CreateBrainstormNodeInputSchema>

export const UpdateBrainstormNodeInputSchema = z
  .object({
    brainstormId: UUIDSchema,
    expectedRevision: BrainstormRevisionSchema.optional(),
    nodeId: UUIDSchema,
    type: BrainstormNodeTypeSchema.optional(),
    content: z.string().trim().min(1).max(20000).optional(),
    positionX: z.number().finite().nullable().optional(),
    positionY: z.number().finite().nullable().optional()
  })
  .refine(
    (value) =>
      value.type !== undefined ||
      value.content !== undefined ||
      value.positionX !== undefined ||
      value.positionY !== undefined,
    { message: '至少需要修改一个字段' }
  )
export type UpdateBrainstormNodeInput = z.infer<typeof UpdateBrainstormNodeInputSchema>

export const ProposedNodeSchema = z.object({
  tempId: z.string().trim().min(1).max(100).optional(),
  parentId: z.string().trim().min(1).max(100).nullable().optional(),
  type: BrainstormNodeTypeSchema,
  content: z.string().trim().min(1).max(20000),
  positionX: z.number().finite().nullable().optional(),
  positionY: z.number().finite().nullable().optional()
})
export type ProposedNode = z.infer<typeof ProposedNodeSchema>

export const ProposeNodesInputSchema = z.object({
  brainstormId: UUIDSchema,
  roundId: UUIDSchema.optional(),
  nodes: z.array(ProposedNodeSchema).min(1).max(50)
})
export type ProposeNodesInput = z.infer<typeof ProposeNodesInputSchema>

export const ProposeNodesResultSchema = z.object({
  nodes: z.array(BrainstormNodeSchema),
  idMap: z.record(z.string(), UUIDSchema)
})
export type ProposeNodesResult = z.infer<typeof ProposeNodesResultSchema>

export const BrainstormNodeActionInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  nodeId: UUIDSchema
})
export type BrainstormNodeActionInput = z.infer<typeof BrainstormNodeActionInputSchema>

/** 采纳时可同时修正 type/content；服务端保留原提议的审计前值。 */
export const AcceptBrainstormNodeInputSchema = BrainstormNodeActionInputSchema.extend({
  type: BrainstormNodeTypeSchema.optional(),
  content: z.string().trim().min(1).max(20000).optional()
})
export type AcceptBrainstormNodeInput = z.infer<typeof AcceptBrainstormNodeInputSchema>

export const RejectBrainstormNodeInputSchema = BrainstormNodeActionInputSchema.extend({
  reason: z.string().trim().max(2000).nullable().optional()
})
export type RejectBrainstormNodeInput = z.infer<typeof RejectBrainstormNodeInputSchema>

export const FinalizeBrainstormInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  note: z.string().max(2000).optional(),
  acknowledgeWarnings: z.boolean().optional()
})
export type FinalizeBrainstormInput = z.infer<typeof FinalizeBrainstormInputSchema>

export const ForkBrainstormInputSchema = z.object({
  versionId: UUIDSchema,
  title: z.string().trim().min(1).max(500).optional()
})
export type ForkBrainstormInput = z.infer<typeof ForkBrainstormInputSchema>

export const StartBrainstormRoundInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  lens: BrainstormRoundLensSchema,
  title: z.string().trim().min(1).max(200).optional(),
  prompt: z.string().trim().min(1).max(8000).optional()
})
export type StartBrainstormRoundInput = z.infer<typeof StartBrainstormRoundInputSchema>

export const CloseBrainstormRoundInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  roundId: UUIDSchema
})
export type CloseBrainstormRoundInput = z.infer<typeof CloseBrainstormRoundInputSchema>

export const BrainstormVersionInputSchema = z.object({ versionId: UUIDSchema })
export type BrainstormVersionInput = z.infer<typeof BrainstormVersionInputSchema>

export const BrainstormVersionDiffInputSchema = z.object({
  brainstormId: UUIDSchema,
  fromVersionId: UUIDSchema.nullable(),
  toVersionId: UUIDSchema.nullable()
})
export type BrainstormVersionDiffInput = z.infer<typeof BrainstormVersionDiffInputSchema>

export const BrainstormVoteInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  nodeId: UUIDSchema,
  delta: z.union([z.literal(1), z.literal(-1)])
})
export type BrainstormVoteInput = z.infer<typeof BrainstormVoteInputSchema>

export const BrainstormMoveNodeInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  nodeId: UUIDSchema,
  parentId: UUIDSchema.nullable(),
  sortOrder: z.number().int().nonnegative().optional()
})
export type BrainstormMoveNodeInput = z.infer<typeof BrainstormMoveNodeInputSchema>

export const BrainstormDeleteNodeInputSchema = BrainstormNodeActionInputSchema
export type BrainstormDeleteNodeInput = z.infer<typeof BrainstormDeleteNodeInputSchema>

export const BrainstormMergeNodesInputSchema = z.object({
  brainstormId: UUIDSchema,
  expectedRevision: BrainstormRevisionSchema.optional(),
  targetNodeId: UUIDSchema,
  sourceNodeIds: z.array(UUIDSchema).min(1).max(50),
  content: z.string().trim().min(1).max(20000).optional()
})
export type BrainstormMergeNodesInput = z.infer<typeof BrainstormMergeNodesInputSchema>

export const GenerateTasksPreviewInputSchema = z.object({
  brainstormId: UUIDSchema,
  versionId: UUIDSchema,
  parentTaskId: UUIDSchema.nullable().optional(),
  options: BrainstormGenerationOptionsSchema.optional()
})
export type GenerateTasksPreviewInput = z.infer<typeof GenerateTasksPreviewInputSchema>

export const GenerateBrainstormTasksInputSchema = GenerateTasksPreviewInputSchema.extend({
  expectedRevision: BrainstormRevisionSchema.optional(),
  requestKey: z.string().trim().min(8).max(200).optional(),
  allowDuplicate: z.boolean().optional()
})
export type GenerateBrainstormTasksInput = z.infer<typeof GenerateBrainstormTasksInputSchema>

export interface GeneratedTaskPreview {
  nodeId: string
  title: string
  description: string
  criteria: string[]
  children: GeneratedTaskPreview[]
  priority: TaskPriority
  requireManualReview: boolean
  constraints: string[]
  risks: string[]
}

export const GeneratedTaskPreviewSchema: z.ZodType<GeneratedTaskPreview> = z.object({
  nodeId: UUIDSchema,
  title: z.string(),
  description: z.string(),
  criteria: z.array(z.string()),
  children: z.lazy(() => z.array(GeneratedTaskPreviewSchema)),
  priority: TaskPrioritySchema,
  requireManualReview: z.boolean(),
  constraints: z.array(z.string()),
  risks: z.array(z.string())
})

export const BrainstormGenerationPreviewSchema = z.object({
  mode: z.enum(['existing_parent', 'new_root']),
  rootTitle: z.string(),
  parentTaskId: UUIDSchema.nullable(),
  tasks: z.array(GeneratedTaskPreviewSchema),
  ignoredNodeCount: z.number().int(),
  warnings: z.array(z.string()).optional()
})
export type BrainstormGenerationPreview = z.infer<typeof BrainstormGenerationPreviewSchema>

export const BrainstormGenerationResultSchema = z.object({
  generationId: UUIDSchema,
  rootTaskIds: z.array(UUIDSchema),
  createdTaskIds: z.array(UUIDSchema),
  linkCount: z.number().int(),
  preview: BrainstormGenerationPreviewSchema,
  reused: z.boolean()
})
export type BrainstormGenerationResult = z.infer<typeof BrainstormGenerationResultSchema>

/** 生成计划中的任务状态只用于展示追溯。 */
export type BrainstormTraceTaskStatus = TaskStatus | string
