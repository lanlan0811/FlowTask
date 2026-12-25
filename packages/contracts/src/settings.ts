import { z } from 'zod'
import { ISODateTimeSchema } from './common'
import { UpdateSourcePreferenceSchema } from './updater'
import {
  ColorPaletteIdSchema,
  DEFAULT_WALLPAPER_SELECTION,
  DEFAULT_WALLPAPER_ROTATION,
  GLASS_BLUR_DEFAULT,
  GLASS_BLUR_MAX,
  GLASS_BLUR_MIN,
  WallpaperFitSchema,
  WallpaperRotationPreferencesSchema,
  WallpaperSelectionSchema
} from './appearance'

export const ThemePreferenceSchema = z.enum(['system', 'light', 'dark'])
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>

export const AppPreferencesSchema = z.object({
  theme: ThemePreferenceSchema,
  notificationsEnabled: z.boolean(),
  closeToTray: z.boolean(),
  autoCheckUpdates: z.boolean().default(true),
  updateSource: UpdateSourcePreferenceSchema.default('auto'),
  fcvmAutoTriggerOnMcp: z.boolean().default(true),
  colorPalette: ColorPaletteIdSchema.default('ocean'),
  glassEnabled: z.boolean().default(true),
  glassBlurPx: z.number().int().min(GLASS_BLUR_MIN).max(GLASS_BLUR_MAX).default(GLASS_BLUR_DEFAULT),
  wallpaper: WallpaperSelectionSchema.default(DEFAULT_WALLPAPER_SELECTION),
  wallpaperFit: WallpaperFitSchema.default('contain'),
  wallpaperRotation: WallpaperRotationPreferencesSchema.default(DEFAULT_WALLPAPER_ROTATION),
  memoryAutoOptimize: z.boolean().default(true)
})
export type AppPreferences = z.infer<typeof AppPreferencesSchema>

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: 'system',
  notificationsEnabled: true,
  closeToTray: true,
  autoCheckUpdates: true,
  updateSource: 'auto',
  fcvmAutoTriggerOnMcp: true,
  colorPalette: 'ocean',
  glassEnabled: true,
  glassBlurPx: GLASS_BLUR_DEFAULT,
  wallpaper: DEFAULT_WALLPAPER_SELECTION,
  wallpaperFit: 'contain',
  wallpaperRotation: DEFAULT_WALLPAPER_ROTATION,
  memoryAutoOptimize: true
}

export const AppConfigSchema = z.object({
  apiToken: z.string().min(16),
  port: z.number().int().min(1024).max(65535),
  /** Monotonic optimistic-concurrency revision; incremented on every write. */
  revision: z.number().int().nonnegative().default(0),
  preferences: AppPreferencesSchema
})
export type AppConfig = z.infer<typeof AppConfigSchema>

export const ServerRuntimeSchema = z.object({
  port: z.number().int().min(1).max(65535),
  pid: z.number().int(),
  startedAt: ISODateTimeSchema
})
export type ServerRuntime = z.infer<typeof ServerRuntimeSchema>

export const SettingsViewSchema = z.object({
  apiToken: z.string(),
  configuredPort: z.number().int(),
  actualPort: z.number().int().nullable(),
  serverRunning: z.boolean(),
  dataDir: z.string(),
  dbPath: z.string(),
  preferences: AppPreferencesSchema,
  version: z.string(),
  backups: z.array(
    z.object({
      name: z.string(),
      size: z.number().int(),
      createdAt: ISODateTimeSchema
    })
  )
})
export type SettingsView = z.infer<typeof SettingsViewSchema>

export const SettingsGetInputSchema = z.object({})

export const UpdatePreferencesInputSchema = z
  .object({
    theme: ThemePreferenceSchema.optional(),
    notificationsEnabled: z.boolean().optional(),
    closeToTray: z.boolean().optional(),
    autoCheckUpdates: z.boolean().optional(),
    updateSource: UpdateSourcePreferenceSchema.optional(),
    fcvmAutoTriggerOnMcp: z.boolean().optional(),
    colorPalette: ColorPaletteIdSchema.optional(),
    glassEnabled: z.boolean().optional(),
    glassBlurPx: z.number().int().min(GLASS_BLUR_MIN).max(GLASS_BLUR_MAX).optional(),
    wallpaper: WallpaperSelectionSchema.optional(),
    wallpaperFit: WallpaperFitSchema.optional(),
    wallpaperRotation: WallpaperRotationPreferencesSchema.optional(),
    memoryAutoOptimize: z.boolean().optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: '至少需要修改一个偏好' })
export type UpdatePreferencesInput = z.infer<typeof UpdatePreferencesInputSchema>

export const SetPortInputSchema = z.object({
  port: z.number().int().min(1024).max(65535)
})
export type SetPortInput = z.infer<typeof SetPortInputSchema>

export const RotateTokenInputSchema = z.object({})

export const BackupNowInputSchema = z.object({})

export const BackupResultSchema = z.object({
  path: z.string(),
  size: z.number().int()
})
export type BackupResult = z.infer<typeof BackupResultSchema>

export const McpTransportSchema = z.enum(['stdio', 'http'])
export type McpTransport = z.infer<typeof McpTransportSchema>

export const McpConfigInputSchema = z.object({ transport: McpTransportSchema })
export type McpConfigInput = z.infer<typeof McpConfigInputSchema>

export const McpConfigViewSchema = z.object({
  transport: McpTransportSchema,
  json: z.string()
})
export type McpConfigView = z.infer<typeof McpConfigViewSchema>

export const McpAgentIdSchema = z.enum(['trae-cn', 'dsh', 'codex'])
export type McpAgentId = z.infer<typeof McpAgentIdSchema>

export const McpAgentStatusSchema = z.enum([
  'unavailable',
  'not_configured',
  'configured',
  'outdated',
  'disabled',
  'conflict',
  'invalid'
])
export type McpAgentStatus = z.infer<typeof McpAgentStatusSchema>

export const McpAgentViewSchema = z.object({
  id: McpAgentIdSchema,
  name: z.string(),
  description: z.string(),
  configPath: z.string(),
  available: z.boolean(),
  status: McpAgentStatusSchema,
  message: z.string().optional()
})
export type McpAgentView = z.infer<typeof McpAgentViewSchema>

export const McpAgentsInputSchema = z.object({ transport: McpTransportSchema })
export type McpAgentsInput = z.infer<typeof McpAgentsInputSchema>

export const ConfigureMcpAgentInputSchema = z.object({
  agent: McpAgentIdSchema,
  transport: McpTransportSchema
})
export type ConfigureMcpAgentInput = z.infer<typeof ConfigureMcpAgentInputSchema>

export const McpAgentConfigureResultSchema = z.object({
  agent: McpAgentIdSchema,
  transport: McpTransportSchema,
  configPath: z.string(),
  notice: z.string()
})
export type McpAgentConfigureResult = z.infer<typeof McpAgentConfigureResultSchema>

export const AgentSkillStatusSchema = z.enum([
  'unavailable',
  'not_installed',
  'installed',
  'outdated',
  'conflict',
  'invalid'
])
export type AgentSkillStatus = z.infer<typeof AgentSkillStatusSchema>

export const AgentSkillViewSchema = z.object({
  id: McpAgentIdSchema,
  name: z.string(),
  description: z.string(),
  skillPath: z.string(),
  available: z.boolean(),
  status: AgentSkillStatusSchema,
  message: z.string().optional()
})
export type AgentSkillView = z.infer<typeof AgentSkillViewSchema>

export const AgentSkillsInputSchema = z.object({})
export type AgentSkillsInput = z.infer<typeof AgentSkillsInputSchema>

export const InstallAgentSkillInputSchema = z.object({
  agent: McpAgentIdSchema
})
export type InstallAgentSkillInput = z.infer<typeof InstallAgentSkillInputSchema>

export const AgentSkillInstallResultSchema = z.object({
  agent: McpAgentIdSchema,
  skillPath: z.string(),
  notice: z.string()
})
export type AgentSkillInstallResult = z.infer<typeof AgentSkillInstallResultSchema>
