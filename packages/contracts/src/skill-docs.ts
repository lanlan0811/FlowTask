import { z } from 'zod'

export const SKILL_DOC_NAME = 'flowtask'
export const SKILL_DOC_ENTRY = 'flowtask/SKILL.md'
export const SKILL_ZIP_FILENAME = 'flowtask-skill.zip'

const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/)

export const SkillArchiveInfoSchema = z.object({
  fileName: z.literal(SKILL_ZIP_FILENAME),
  entryName: z.literal(SKILL_DOC_ENTRY),
  sizeBytes: z.number().int().nonnegative(),
  sha256: Sha256HexSchema
})
export type SkillArchiveInfo = z.infer<typeof SkillArchiveInfoSchema>

export const SkillDocViewSchema = z.object({
  name: z.literal(SKILL_DOC_NAME),
  description: z.string().min(1),
  content: z.string().min(1),
  archive: SkillArchiveInfoSchema
})
export type SkillDocView = z.infer<typeof SkillDocViewSchema>

export const SkillDocsInputSchema = z.object({}).strict()
export type SkillDocsInput = z.infer<typeof SkillDocsInputSchema>

export const SkillZipDownloadResultSchema = z.discriminatedUnion('cancelled', [
  z.object({ cancelled: z.literal(true), archive: z.null() }),
  z.object({ cancelled: z.literal(false), archive: SkillArchiveInfoSchema })
])
export type SkillZipDownloadResult = z.infer<typeof SkillZipDownloadResultSchema>
