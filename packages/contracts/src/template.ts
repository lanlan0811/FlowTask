import { z } from 'zod'
import { CursorSchema, ISODateTimeSchema, LimitSchema, UUIDSchema } from './common'

export interface TemplateTaskDefinition {
  title: string
  description: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  blockDeep: boolean
  acceptanceCriteria: Array<{ content: string; requireManualReview: boolean }>
  children: TemplateTaskDefinition[]
}

export const TemplateTaskDefinitionSchema: z.ZodType<TemplateTaskDefinition> = z.object({
  title: z.string().min(1).max(500),
  description: z.string().max(20000),
  priority: z.enum(['low', 'medium', 'high', 'urgent']),
  blockDeep: z.boolean(),
  acceptanceCriteria: z
    .array(
      z.object({
        content: z.string().min(1).max(4000),
        requireManualReview: z.boolean()
      })
    )
    .max(100),
  children: z.lazy(() => z.array(TemplateTaskDefinitionSchema).max(100))
})

export const TaskTemplateSchema = z.object({
  id: UUIDSchema,
  name: z.string(),
  description: z.string(),
  definition: TemplateTaskDefinitionSchema,
  nodeCount: z.number().int(),
  builtIn: z.boolean().default(false),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema
})
export type TaskTemplate = z.infer<typeof TaskTemplateSchema>

export const CreateTemplateFromTaskInputSchema = z.object({
  taskId: UUIDSchema,
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional()
})
export type CreateTemplateFromTaskInput = z.infer<typeof CreateTemplateFromTaskInputSchema>

export const TemplateIdInputSchema = z.object({ templateId: UUIDSchema })
export type TemplateIdInput = z.infer<typeof TemplateIdInputSchema>

export const UpdateTemplateInputSchema = z
  .object({
    templateId: UUIDSchema,
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(2000).optional()
  })
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: '至少需要修改一个字段'
  })
export type UpdateTemplateInput = z.infer<typeof UpdateTemplateInputSchema>

export const ApplyTemplateInputSchema = z.object({
  templateId: UUIDSchema,
  parentTaskId: UUIDSchema.nullable().optional()
})
export type ApplyTemplateInput = z.infer<typeof ApplyTemplateInputSchema>

export const ListTemplatesInputSchema = z.object({
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListTemplatesInput = z.infer<typeof ListTemplatesInputSchema>

export const TemplateApplicationResultSchema = z.object({
  templateId: UUIDSchema,
  rootTaskIds: z.array(UUIDSchema),
  createdTaskIds: z.array(UUIDSchema)
})
export type TemplateApplicationResult = z.infer<typeof TemplateApplicationResultSchema>

export interface OutlineNode {
  title: string
  children: OutlineNode[]
}

export const OutlineNodeSchema: z.ZodType<OutlineNode> = z.object({
  title: z.string(),
  children: z.lazy(() => z.array(OutlineNodeSchema))
})

export const OutlineErrorSchema = z.object({
  line: z.number().int(),
  message: z.string()
})
export type OutlineError = z.infer<typeof OutlineErrorSchema>

export const OutlinePreviewSchema = z.object({
  ok: z.boolean(),
  nodes: z.array(OutlineNodeSchema),
  errors: z.array(OutlineErrorSchema),
  total: z.number().int()
})
export type OutlinePreview = z.infer<typeof OutlinePreviewSchema>

export const ParseOutlineInputSchema = z.object({ text: z.string().max(200000) })
export type ParseOutlineInput = z.infer<typeof ParseOutlineInputSchema>

export const ApplyOutlineInputSchema = z.object({
  text: z.string().max(200000),
  parentTaskId: UUIDSchema.nullable().optional()
})
export type ApplyOutlineInput = z.infer<typeof ApplyOutlineInputSchema>

export const OutlineApplicationResultSchema = z.object({
  rootTaskIds: z.array(UUIDSchema),
  createdTaskIds: z.array(UUIDSchema)
})
export type OutlineApplicationResult = z.infer<typeof OutlineApplicationResultSchema>
