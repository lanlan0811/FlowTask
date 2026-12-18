import { z } from 'zod'
import { ISODateTimeSchema, SourceSchema, UUIDSchema } from './common'

export const GitRepoSchema = z.object({
  id: UUIDSchema,
  taskId: UUIDSchema,
  path: z.string(),
  createdAt: ISODateTimeSchema
})
export type GitRepo = z.infer<typeof GitRepoSchema>

export const GitCommitSchema = z.object({
  id: UUIDSchema,
  taskId: UUIDSchema,
  sha: z.string(),
  branch: z.string(),
  subject: z.string(),
  author: z.string(),
  committedAt: ISODateTimeSchema,
  filesChanged: z.number().int(),
  insertions: z.number().int(),
  deletions: z.number().int(),
  source: SourceSchema,
  createdAt: ISODateTimeSchema
})
export type GitCommit = z.infer<typeof GitCommitSchema>

export const BindGitRepoInputSchema = z.object({
  taskId: UUIDSchema,
  path: z.string().trim().min(1).max(4096)
})
export type BindGitRepoInput = z.infer<typeof BindGitRepoInputSchema>

export const RecordGitCommitInputSchema = z.object({
  taskId: UUIDSchema,
  sha: z.string().trim().min(4).max(64).regex(/^[0-9a-fA-F]+$/, 'sha 必须是十六进制字符串')
})
export type RecordGitCommitInput = z.infer<typeof RecordGitCommitInputSchema>

export const ListGitCommitsInputSchema = z.object({ taskId: UUIDSchema })
export type ListGitCommitsInput = z.infer<typeof ListGitCommitsInputSchema>

export const GitRepoLogInputSchema = z.object({
  taskId: UUIDSchema,
  limit: z.number().int().min(1).max(100).optional()
})
export type GitRepoLogInput = z.infer<typeof GitRepoLogInputSchema>

export const GitShowInputSchema = z.object({
  taskId: UUIDSchema,
  sha: z.string().trim().min(4).max(64).regex(/^[0-9a-fA-F]+$/)
})
export type GitShowInput = z.infer<typeof GitShowInputSchema>

export const GitLogEntrySchema = z.object({
  sha: z.string(),
  branch: z.string(),
  subject: z.string(),
  author: z.string(),
  committedAt: ISODateTimeSchema,
  filesChanged: z.number().int(),
  insertions: z.number().int(),
  deletions: z.number().int()
})
export type GitLogEntry = z.infer<typeof GitLogEntrySchema>

export const GitShowResultSchema = z.object({
  sha: z.string(),
  branch: z.string(),
  subject: z.string(),
  author: z.string(),
  committedAt: ISODateTimeSchema,
  stat: z.string()
})
export type GitShowResult = z.infer<typeof GitShowResultSchema>
