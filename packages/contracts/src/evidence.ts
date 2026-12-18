import { z } from 'zod'
import { ISODateTimeSchema, SourceSchema, UUIDSchema } from './common'

export const EVIDENCE_KINDS = ['note', 'link', 'file'] as const
export const EvidenceKindSchema = z.enum(EVIDENCE_KINDS)
export type EvidenceKind = z.infer<typeof EvidenceKindSchema>

export const ArtifactSchema = z.object({
  id: UUIDSchema,
  originalName: z.string(),
  mime: z.string(),
  size: z.number().int(),
  sha256: z.string(),
  relativePath: z.string(),
  createdAt: ISODateTimeSchema
})
export type Artifact = z.infer<typeof ArtifactSchema>

export const EvidenceSchema = z.object({
  id: UUIDSchema,
  taskId: UUIDSchema,
  issueId: UUIDSchema.nullable(),
  criterionId: UUIDSchema.nullable(),
  kind: EvidenceKindSchema,
  title: z.string(),
  content: z.string(),
  artifactId: UUIDSchema.nullable(),
  source: SourceSchema,
  createdAt: ISODateTimeSchema,
  artifact: ArtifactSchema.nullable()
})
export type Evidence = z.infer<typeof EvidenceSchema>

export const AddEvidenceInputSchema = z.object({
  taskId: UUIDSchema,
  issueId: UUIDSchema.optional(),
  criterionId: UUIDSchema.optional(),
  kind: z.enum(['note', 'link']),
  title: z.string().trim().min(1).max(500),
  content: z.string().trim().min(1).max(20000)
})
export type AddEvidenceInput = z.infer<typeof AddEvidenceInputSchema>

export const UploadEvidenceInputSchema = z.object({
  taskId: UUIDSchema,
  issueId: UUIDSchema.optional(),
  criterionId: UUIDSchema.optional(),
  title: z.string().trim().min(1).max(500).optional()
})
export type UploadEvidenceInput = z.infer<typeof UploadEvidenceInputSchema>

export const DeleteEvidenceInputSchema = z.object({ evidenceId: UUIDSchema })
export type DeleteEvidenceInput = z.infer<typeof DeleteEvidenceInputSchema>

export const ListEvidenceInputSchema = z.object({ taskId: UUIDSchema })
export type ListEvidenceInput = z.infer<typeof ListEvidenceInputSchema>
