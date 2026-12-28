import { z } from 'zod'
import { AcceptanceModeSchema } from './acceptance'
import { CursorSchema, ISODateTimeSchema, LimitSchema, SourceSchema, UUIDSchema } from './common'

export const ISSUE_SEVERITIES = ['fatal', 'serious', 'normal', 'suggestion'] as const
export const IssueSeveritySchema = z.enum(ISSUE_SEVERITIES)
export type IssueSeverity = z.infer<typeof IssueSeveritySchema>

export const ISSUE_STATUSES = ['open', 'in_progress', 'resolved'] as const
export const IssueStatusSchema = z.enum(ISSUE_STATUSES)
export type IssueStatus = z.infer<typeof IssueStatusSchema>

export const ISSUE_CRITERION_STATUSES = ['pending', 'passed', 'failed'] as const
export const IssueCriterionStatusSchema = z.enum(ISSUE_CRITERION_STATUSES)
export type IssueCriterionStatus = z.infer<typeof IssueCriterionStatusSchema>

export const ISSUE_CRITERION_RESULTS = ['pending', 'passed', 'failed'] as const
export const IssueCriterionResultSchema = z.enum(ISSUE_CRITERION_RESULTS)
export type IssueCriterionResult = z.infer<typeof IssueCriterionResultSchema>

export const IssueCriterionResultInputSchema = z.object({
  criterionId: UUIDSchema,
  result: IssueCriterionResultSchema,
  evidence: z.string().max(4000).optional()
})
export type IssueCriterionResultInput = z.infer<typeof IssueCriterionResultInputSchema>

export const IssueCriterionSchema = z.object({
  id: UUIDSchema,
  issueId: UUIDSchema,
  content: z.string(),
  status: IssueCriterionStatusSchema,
  position: z.number().int()
})
export type IssueCriterion = z.infer<typeof IssueCriterionSchema>

export const IssueVerificationSchema = z.object({
  id: UUIDSchema,
  issueId: UUIDSchema,
  passed: z.boolean(),
  mode: AcceptanceModeSchema,
  notes: z.string().nullable(),
  results: z.array(IssueCriterionResultInputSchema),
  source: SourceSchema,
  createdAt: ISODateTimeSchema
})
export type IssueVerification = z.infer<typeof IssueVerificationSchema>

export const IssueSchema = z.object({
  id: UUIDSchema,
  taskId: UUIDSchema,
  title: z.string(),
  description: z.string(),
  severity: IssueSeveritySchema,
  status: IssueStatusSchema,
  acceptanceMode: AcceptanceModeSchema,
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema,
  resolvedAt: ISODateTimeSchema.nullable(),
  /** 真实持久的问题修订号；初始 1，同一事务内随问题自身字段成功写入递增。 */
  revision: z.number().int().min(1)
})
export type Issue = z.infer<typeof IssueSchema>

export const IssueDetailSchema = IssueSchema.extend({
  criteria: z.array(IssueCriterionSchema),
  verifications: z.array(IssueVerificationSchema)
})
export type IssueDetail = z.infer<typeof IssueDetailSchema>

export const IssueSummarySchema = IssueSchema.extend({
  criteria: z.array(IssueCriterionSchema)
})
export type IssueSummary = z.infer<typeof IssueSummarySchema>

export const CreateIssueInputSchema = z.object({
  taskId: UUIDSchema,
  title: z.string().trim().min(1).max(500),
  description: z.string().max(20000).optional(),
  severity: IssueSeveritySchema.optional(),
  acceptanceMode: AcceptanceModeSchema.optional(),
  criteria: z.array(z.string().trim().min(1).max(4000)).max(100).optional()
})
export type CreateIssueInput = z.infer<typeof CreateIssueInputSchema>

export const UpdateIssueInputSchema = z
  .object({
    issueId: UUIDSchema,
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(20000).optional(),
    severity: IssueSeveritySchema.optional(),
    acceptanceMode: AcceptanceModeSchema.optional()
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.severity !== undefined ||
      value.acceptanceMode !== undefined,
    { message: '至少需要修改一个字段' }
  )
export type UpdateIssueInput = z.infer<typeof UpdateIssueInputSchema>

export const ListIssuesInputSchema = z.object({
  taskId: UUIDSchema.optional(),
  status: IssueStatusSchema.optional(),
  severity: IssueSeveritySchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListIssuesInput = z.infer<typeof ListIssuesInputSchema>

export const IssueIdInputSchema = z.object({ issueId: UUIDSchema })
export type IssueIdInput = z.infer<typeof IssueIdInputSchema>

export const VerifyIssueInputSchema = z.object({
  issueId: UUIDSchema,
  passed: z.boolean(),
  mode: AcceptanceModeSchema,
  notes: z.string().max(20000).optional(),
  results: z.array(IssueCriterionResultInputSchema).max(200)
})
export type VerifyIssueInput = z.infer<typeof VerifyIssueInputSchema>
