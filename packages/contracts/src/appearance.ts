import { z } from 'zod'
import { ISODateTimeSchema } from './common'

export const COLOR_PALETTE_IDS = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite'] as const
export const ColorPaletteIdSchema = z.enum(COLOR_PALETTE_IDS)
export type ColorPaletteId = z.infer<typeof ColorPaletteIdSchema>

export const GLASS_BLUR_MIN = 0
export const GLASS_BLUR_MAX = 32
export const GLASS_BLUR_DEFAULT = 16

export const WALLPAPER_VIDEO_MAX_BYTES = 50 * 1024 * 1024
export const WALLPAPER_VIDEO_MAX_DURATION_MS = 120_000
export const WALLPAPER_VIDEO_MAX_EDGE = 3840
export const WALLPAPER_VIDEO_MAX_FPS = 60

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

export const WALLPAPER_FIT_MODES = ['contain', 'cover'] as const
export const WallpaperFitSchema = z.enum(WALLPAPER_FIT_MODES)
export type WallpaperFit = z.infer<typeof WallpaperFitSchema>

export const WALLPAPER_ROTATION_MODES = ['off', 'interval', 'daily'] as const
export const WallpaperRotationModeSchema = z.enum(WALLPAPER_ROTATION_MODES)
export type WallpaperRotationMode = z.infer<typeof WallpaperRotationModeSchema>

export const WALLPAPER_ROTATION_ORDERS = ['sequential', 'random'] as const
export const WallpaperRotationOrderSchema = z.enum(WALLPAPER_ROTATION_ORDERS)
export type WallpaperRotationOrder = z.infer<typeof WallpaperRotationOrderSchema>

export const WALLPAPER_ROTATION_MIN_INTERVAL_MINUTES = 5
export const WALLPAPER_ROTATION_MAX_INTERVAL_MINUTES = 10080

export const WallpaperTimeOfDaySchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, '定时时间必须是 HH:mm')

export const WallpaperRotationPreferencesSchema = z
  .object({
    mode: WallpaperRotationModeSchema.default('off'),
    order: WallpaperRotationOrderSchema.default('sequential'),
    intervalMinutes: z
      .number()
      .int()
      .min(WALLPAPER_ROTATION_MIN_INTERVAL_MINUTES)
      .max(WALLPAPER_ROTATION_MAX_INTERVAL_MINUTES)
      .default(60),
    dailyTimes: z
      .array(WallpaperTimeOfDaySchema)
      .min(1)
      .max(12)
      .default(['09:00'])
      .refine((times) => new Set(times).size === times.length, '定时时间不能重复')
  })
  .strict()
export type WallpaperRotationPreferences = z.infer<typeof WallpaperRotationPreferencesSchema>

export const DEFAULT_WALLPAPER_ROTATION: WallpaperRotationPreferences =
  WallpaperRotationPreferencesSchema.parse({})

export const WallpaperRotationStatusSchema = z
  .object({
    nextChangeAt: ISODateTimeSchema.nullable(),
    eligibleCount: z.number().int().nonnegative()
  })
  .strict()
export type WallpaperRotationStatus = z.infer<typeof WallpaperRotationStatusSchema>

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
  'svg',
  'mp4'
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
    /** Present for animated GIFs that can be played as a real animation. */
    animated: z.boolean().optional(),
    /** Static fallback used in dark/hidden/reduced-motion contexts. */
    posterUrl: z.string().min(1).max(2048).optional(),
    /** Present for MP4 video wallpapers. */
    durationMs: z.number().int().positive().optional(),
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
    defaultId: WallpaperIdSchema.nullable(),
    rotation: WallpaperRotationStatusSchema.optional()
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
