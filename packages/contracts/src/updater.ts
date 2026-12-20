import { z } from 'zod'
import { ISODateTimeSchema } from './common'

export const UpdateSourcePreferenceSchema = z.enum(['auto', 'github', 'gitcode'])
export type UpdateSourcePreference = z.infer<typeof UpdateSourcePreferenceSchema>

export const UpdateSourceIdSchema = z.enum(['github', 'gitcode'])
export type UpdateSourceId = z.infer<typeof UpdateSourceIdSchema>

export const UpdaterProbeSchema = z.object({
  source: UpdateSourceIdSchema,
  available: z.boolean(),
  latencyMs: z.number().int().min(0).nullable(),
  latestVersion: z.string().nullable()
})
export type UpdaterProbe = z.infer<typeof UpdaterProbeSchema>

export const UpdaterReleaseInfoSchema = z.object({
  version: z.string(),
  title: z.string(),
  notes: z.string(),
  source: UpdateSourceIdSchema,
  publishedAt: ISODateTimeSchema.nullable(),
  sizeBytes: z.number().int().min(0).nullable()
})
export type UpdaterReleaseInfo = z.infer<typeof UpdaterReleaseInfoSchema>

export const UpdaterDownloadSchema = z.object({
  source: UpdateSourceIdSchema,
  receivedBytes: z.number().int().min(0),
  totalBytes: z.number().int().min(0).nullable(),
  percent: z.number().int().min(0).max(100).nullable()
})
export type UpdaterDownload = z.infer<typeof UpdaterDownloadSchema>

export const UpdaterPhaseSchema = z.enum([
  'idle',
  'checking',
  'up-to-date',
  'available',
  'downloading',
  'downloaded',
  'installing',
  'error'
])
export type UpdaterPhase = z.infer<typeof UpdaterPhaseSchema>

export const UpdaterErrorSchema = z.object({
  code: z.string(),
  message: z.string()
})
export type UpdaterError = z.infer<typeof UpdaterErrorSchema>

export const UpdaterStateSchema = z.object({
  phase: UpdaterPhaseSchema,
  currentVersion: z.string(),
  preference: UpdateSourcePreferenceSchema,
  autoCheck: z.boolean(),
  checkedAt: ISODateTimeSchema.nullable(),
  probes: z.array(UpdaterProbeSchema),
  update: UpdaterReleaseInfoSchema.nullable(),
  download: UpdaterDownloadSchema.nullable(),
  error: UpdaterErrorSchema.nullable()
})
export type UpdaterState = z.infer<typeof UpdaterStateSchema>

export const UpdaterStatusInputSchema = z.object({})
export const UpdaterCheckInputSchema = z.object({})
export const UpdaterDownloadInputSchema = z.object({})
export const UpdaterInstallInputSchema = z.object({})
