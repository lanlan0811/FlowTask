import { z } from 'zod'
import { CursorSchema, ISODateTimeSchema, LimitSchema, UUIDSchema } from './common'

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

export const BRAINSTORM_NODE_STATUSES = ['proposed', 'accepted', 'rejected'] as const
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
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema
})
export type BrainstormNode = z.infer<typeof BrainstormNodeSchema>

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

export const BrainstormTaskLinkSchema = z.object({
  id: UUIDSchema,
  brainstormId: UUIDSchema,
  versionId: UUIDSchema,
  nodeId: z.string(),
  taskId: UUIDSchema,
  createdAt: ISODateTimeSchema
})
export type BrainstormTaskLink = z.infer<typeof BrainstormTaskLinkSchema>

export const BrainstormSchema = z.object({
  id: UUIDSchema,
  title: z.string(),
  seedIdea: z.string(),
  stage: BrainstormStageSchema,
  status: BrainstormStatusSchema,
  forkedFromVersionId: UUIDSchema.nullable(),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema,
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
  links: z.array(BrainstormTaskLinkSchema)
})
export type BrainstormDetail = z.infer<typeof BrainstormDetailSchema>

export const ListBrainstormsInputSchema = z.object({
  status: BrainstormStatusSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListBrainstormsInput = z.infer<typeof ListBrainstormsInputSchema>

export const BrainstormIdInputSchema = z.object({ brainstormId: UUIDSchema })
export type BrainstormIdInput = z.infer<typeof BrainstormIdInputSchema>

export const CreateBrainstormInputSchema = z.object({
  title: z.string().trim().min(1).max(500),
  seedIdea: z.string().trim().min(1).max(20000)
})
export type CreateBrainstormInput = z.infer<typeof CreateBrainstormInputSchema>

export const UpdateBrainstormInputSchema = z
  .object({
    brainstormId: UUIDSchema,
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

export const CreateBrainstormNodeInputSchema = z.object({
  brainstormId: UUIDSchema,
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
  nodeId: UUIDSchema
})
export type BrainstormNodeActionInput = z.infer<typeof BrainstormNodeActionInputSchema>

export const FinalizeBrainstormInputSchema = z.object({
  brainstormId: UUIDSchema,
  note: z.string().max(2000).optional()
})
export type FinalizeBrainstormInput = z.infer<typeof FinalizeBrainstormInputSchema>

export const ForkBrainstormInputSchema = z.object({
  versionId: UUIDSchema,
  title: z.string().trim().min(1).max(500).optional()
})
export type ForkBrainstormInput = z.infer<typeof ForkBrainstormInputSchema>

export const GenerateTasksPreviewInputSchema = z.object({
  brainstormId: UUIDSchema,
  versionId: UUIDSchema,
  parentTaskId: UUIDSchema.nullable().optional()
})
export type GenerateTasksPreviewInput = z.infer<typeof GenerateTasksPreviewInputSchema>

export interface GeneratedTaskPreview {
  title: string
  description: string
  criteria: string[]
  children: GeneratedTaskPreview[]
}

export const GeneratedTaskPreviewSchema: z.ZodType<GeneratedTaskPreview> = z.object({
  title: z.string(),
  description: z.string(),
  criteria: z.array(z.string()),
  children: z.lazy(() => z.array(GeneratedTaskPreviewSchema))
})

export const BrainstormGenerationPreviewSchema = z.object({
  mode: z.enum(['existing_parent', 'new_root']),
  rootTitle: z.string(),
  parentTaskId: UUIDSchema.nullable(),
  tasks: z.array(GeneratedTaskPreviewSchema),
  ignoredNodeCount: z.number().int()
})
export type BrainstormGenerationPreview = z.infer<typeof BrainstormGenerationPreviewSchema>

export const BrainstormGenerationResultSchema = z.object({
  rootTaskIds: z.array(UUIDSchema),
  createdTaskIds: z.array(UUIDSchema),
  linkCount: z.number().int(),
  preview: BrainstormGenerationPreviewSchema
})
export type BrainstormGenerationResult = z.infer<typeof BrainstormGenerationResultSchema>
