import { z } from 'zod'
import { ISODateTimeSchema } from './common'

export const COLOR_PALETTE_IDS = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite'] as const
export const ColorPaletteIdSchema = z.enum(COLOR_PALETTE_IDS)
export type ColorPaletteId = z.infer<typeof ColorPaletteIdSchema>

export const GLASS_BLUR_MIN = 0
export const GLASS_BLUR_MAX = 32
export const GLASS_BLUR_DEFAULT = 16

/** Wallpaper IDs are opaque, filesystem-safe tokens. They are never file paths. */
export const WallpaperIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,96}$/, '壁纸 ID 格式无效')
export type WallpaperId = z.infer<typeof WallpaperIdSchema>

export const WallpaperSelectionSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('none') }).strict(),
  z.object({ source: z.literal('bundled'), id: WallpaperIdSchema.nullable() }).strict(),
  z.object({ source: z.literal('imported'), id: WallpaperIdSchema }).strict()
])
export type WallpaperSelection = z.infer<typeof WallpaperSelectionSchema>

export const DEFAULT_WALLPAPER_SELECTION: WallpaperSelection = {
  source: 'bundled',
  id: null
}

export const WALLPAPER_FORMATS = [
  'png',
  'jpeg',
  'webp',
  'avif',
  'gif',
  'bmp',
  'ico',
  'tiff',
  'heic',
  'svg'
] as const
export const WallpaperFormatSchema = z.enum(WALLPAPER_FORMATS)
export type WallpaperFormat = z.infer<typeof WallpaperFormatSchema>

export const WallpaperSourceSchema = z.enum(['bundled', 'imported'])
export type WallpaperSource = z.infer<typeof WallpaperSourceSchema>

export const WallpaperItemSchema = z
  .object({
    id: WallpaperIdSchema,
    source: WallpaperSourceSchema,
    name: z.string().min(1).max(120),
    format: WallpaperFormatSchema,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    sizeBytes: z.number().int().nonnegative(),
    /** Only the app's controlled flowtask-wallpaper:// protocol URL. */
    imageUrl: z.string().min(1).max(2048),
    thumbnailUrl: z.string().min(1).max(2048),
    importedAt: ISODateTimeSchema.optional()
  })
  .strict()
export type WallpaperItem = z.infer<typeof WallpaperItemSchema>

export const WallpaperResolutionKindSchema = z.enum(['available', 'fallback', 'none'])
export type WallpaperResolutionKind = z.infer<typeof WallpaperResolutionKindSchema>

export const WallpaperFallbackReasonSchema = z.enum([
  'missing-wallpaper',
  'no-bundled-wallpaper'
])
export type WallpaperFallbackReason = z.infer<typeof WallpaperFallbackReasonSchema>

export const WallpaperResolutionSchema = z
  .object({
    requested: WallpaperSelectionSchema,
    kind: WallpaperResolutionKindSchema,
    wallpaper: WallpaperItemSchema.nullable(),
    fallbackReason: WallpaperFallbackReasonSchema.nullable()
  })
  .strict()
export type WallpaperResolution = z.infer<typeof WallpaperResolutionSchema>

export const AppearanceCatalogSchema = z
  .object({
    items: z.array(WallpaperItemSchema).max(500),
    effective: WallpaperResolutionSchema,
    defaultId: WallpaperIdSchema.nullable()
  })
  .strict()
export type AppearanceCatalog = z.infer<typeof AppearanceCatalogSchema>

export const AppearanceEmptyInputSchema = z.object({}).strict()

export const AppearanceImportResultSchema = z
  .object({
    cancelled: z.boolean(),
    imported: WallpaperItemSchema.nullable(),
    catalog: AppearanceCatalogSchema
  })
  .strict()
export type AppearanceImportResult = z.infer<typeof AppearanceImportResultSchema>

export const DeleteWallpaperInputSchema = z
  .object({
    wallpaperId: WallpaperIdSchema
  })
  .strict()
export type DeleteWallpaperInput = z.infer<typeof DeleteWallpaperInputSchema>
