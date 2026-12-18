import { z } from 'zod'
import { CursorSchema, ISODateTimeSchema, LimitSchema, UUIDSchema } from './common'

export const ACCEPTANCE_MODES = ['ai_self', 'user_spot', 'user_manual'] as const
export const AcceptanceModeSchema = z.enum(ACCEPTANCE_MODES)
export type AcceptanceMode = z.infer<typeof AcceptanceModeSchema>

export const CRITERION_STATUSES = ['pending', 'passed', 'rejected'] as const
export const CriterionStatusSchema = z.enum(CRITERION_STATUSES)
export type CriterionStatus = z.infer<typeof CriterionStatusSchema>

export const CRITERION_RESULTS = ['pending', 'passed', 'rejected'] as const
export const CriterionResultSchema = z.enum(CRITERION_RESULTS)
export type CriterionResult = z.infer<typeof CriterionResultSchema>

export const AcceptanceCriterionSchema = z.object({
  id: UUIDSchema,
  taskId: UUIDSchema,
  content: z.string(),
  status: CriterionStatusSchema,
  requireManualReview: z.boolean(),
  position: z.number().int(),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema
})
export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionSchema>

export const AcceptanceCriterionSeedSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  requireManualReview: z.boolean().optional()
})
export type AcceptanceCriterionSeed = z.infer<typeof AcceptanceCriterionSeedSchema>

export const CriterionResultInputSchema = z.object({
  criterionId: UUIDSchema,
  result: CriterionResultSchema,
  evidence: z.string().max(4000).optional()
})
export type CriterionResultInput = z.infer<typeof CriterionResultInputSchema>

export const AddCriterionBodySchema = z.object({
  content: z.string().trim().min(1).max(4000),
  requireManualReview: z.boolean().optional(),
  position: z.number().int().min(0).optional()
})
export const AddCriterionInputSchema = AddCriterionBodySchema.extend({ taskId: UUIDSchema })
export type AddCriterionInput = z.infer<typeof AddCriterionInputSchema>

export const UpdateCriterionBodySchema = z
  .object({
    content: z.string().trim().min(1).max(4000).optional(),
    requireManualReview: z.boolean().optional(),
    position: z.number().int().min(0).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: '至少需要修改一个字段' })
export const UpdateCriterionInputSchema = UpdateCriterionBodySchema.and(
  z.object({ taskId: UUIDSchema, criterionId: UUIDSchema })
)
export type UpdateCriterionInput = z.infer<typeof UpdateCriterionInputSchema>

export const DeleteCriterionInputSchema = z.object({
  taskId: UUIDSchema,
  criterionId: UUIDSchema
})
export type DeleteCriterionInput = z.infer<typeof DeleteCriterionInputSchema>

export const CriterionOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add'),
    content: z.string().trim().min(1).max(4000),
    requireManualReview: z.boolean().optional(),
    position: z.number().int().min(0).optional()
  }),
  z.object({
    op: z.literal('update'),
    criterionId: UUIDSchema,
    content: z.string().trim().min(1).max(4000).optional(),
    requireManualReview: z.boolean().optional(),
    position: z.number().int().min(0).optional()
  }),
  z.object({
    op: z.literal('delete'),
    criterionId: UUIDSchema
  })
])
export type CriterionOperation = z.infer<typeof CriterionOperationSchema>

export const MutateCriteriaInputSchema = z.object({
  taskId: UUIDSchema,
  operations: z.array(CriterionOperationSchema).min(1).max(200)
})
export type MutateCriteriaInput = z.infer<typeof MutateCriteriaInputSchema>

export const IssueDraftSchema = z.object({
  title: z.string().trim().min(1).max(500),
  description: z.string().max(20000).optional(),
  severity: z.enum(['fatal', 'serious', 'normal', 'suggestion']).optional(),
  acceptanceMode: AcceptanceModeSchema.optional(),
  criteria: z.array(z.string().trim().min(1).max(4000)).max(100).optional(),
  criterionId: UUIDSchema.optional()
})
export type IssueDraft = z.infer<typeof IssueDraftSchema>

export const SubmitAcceptanceBodySchema = z.object({
  passed: z.boolean(),
  mode: AcceptanceModeSchema,
  notes: z.string().max(20000).optional(),
  criteriaResults: z.array(CriterionResultInputSchema).max(500),
  issues: z.array(IssueDraftSchema).max(100).optional()
})
export type SubmitAcceptanceBody = z.infer<typeof SubmitAcceptanceBodySchema>
export const SubmitAcceptanceInputSchema = SubmitAcceptanceBodySchema.extend({ taskId: UUIDSchema })
export type SubmitAcceptanceInput = z.infer<typeof SubmitAcceptanceInputSchema>

export const AcceptanceSubmissionSchema = z.object({
  id: UUIDSchema,
  taskId: UUIDSchema,
  passed: z.boolean(),
  mode: AcceptanceModeSchema,
  notes: z.string().nullable(),
  criteriaResults: z.array(CriterionResultInputSchema),
  source: z.enum(['ui', 'rest', 'mcp']),
  createdAt: ISODateTimeSchema
})
export type AcceptanceSubmission = z.infer<typeof AcceptanceSubmissionSchema>

export const ListAcceptanceSubmissionsInputSchema = z.object({
  taskId: UUIDSchema,
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListAcceptanceSubmissionsInput = z.infer<typeof ListAcceptanceSubmissionsInputSchema>
