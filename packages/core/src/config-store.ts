import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  AppConfigSchema,
  DEFAULT_PREFERENCES,
  ServerRuntimeSchema,
  type AppConfig,
  type AppPreferences,
  type ServerRuntime
} from '@flowtask/contracts'
import { FlowTaskError } from './errors'

const DEFAULT_PORT = 3456

export function resolveDataDir(defaultUserData: string, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.FLOWTASK_DATA_DIR?.trim()
  return override ? path.resolve(override) : defaultUserData
}

export function generateApiToken(): string {
  return randomBytes(32).toString('base64url')
}

export class ConfigStore {
  readonly dataDir: string
  readonly configPath: string
  readonly runtimePath: string
  private config: AppConfig | null = null

  constructor(dataDir: string) {
    this.dataDir = dataDir
    this.configPath = path.join(dataDir, 'config.json')
    this.runtimePath = path.join(dataDir, 'server.json')
    fs.mkdirSync(dataDir, { recursive: true })
  }

  load(): AppConfig {
    if (this.config) return this.config
    if (!fs.existsSync(this.configPath)) {
      this.config = {
        apiToken: generateApiToken(),
        port: DEFAULT_PORT,
        revision: 0,
        preferences: { ...DEFAULT_PREFERENCES }
      }
      this.save(this.config)
      return this.config
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'))
    } catch {
      throw new FlowTaskError('INTERNAL_ERROR', 'config.json 无法解析，请检查数据目录配置文件')
    }
    const result = AppConfigSchema.safeParse(parsed)
    if (!result.success) {
      throw new FlowTaskError('INTERNAL_ERROR', 'config.json 内容无效，请检查数据目录配置文件')
    }
    this.config = result.data
    return this.config
  }

  get(): AppConfig {
    return this.config ?? this.load()
  }

  save(config: AppConfig): void {
    const validated = AppConfigSchema.parse(config)
    fs.mkdirSync(this.dataDir, { recursive: true })
    const tempPath = `${this.configPath}.${process.pid}.tmp`
    fs.writeFileSync(tempPath, `${JSON.stringify(validated, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tempPath, this.configPath)
    this.config = validated
  }

  updatePreferences(patch: Partial<AppPreferences>): AppConfig {
    const current = this.get()
    const next: AppConfig = {
      ...current,
      revision: current.revision + 1,
      preferences: { ...current.preferences, ...patch }
    }
    this.save(next)
    return next
  }

  /**
   * Compare-and-swap for preferences. Scheduled wallpaper rotation uses this
   * to avoid overwriting a manual selection that happened while its catalog
   * read was in flight. Returns null without writing on revision mismatch.
   */
  updatePreferencesIfRevision(
    patch: Partial<AppPreferences>,
    expectedRevision: number
  ): AppConfig | null {
    if (this.get().revision !== expectedRevision) return null
    return this.updatePreferences(patch)
  }

  setPort(port: number): AppConfig {
    const current = this.get()
    const next: AppConfig = { ...current, port, revision: current.revision + 1 }
    this.save(next)
    return next
  }

  rotateToken(): AppConfig {
    const current = this.get()
    const next: AppConfig = {
      ...current,
      apiToken: generateApiToken(),
      revision: current.revision + 1
    }
    this.save(next)
    return next
  }

  readServerRuntime(): ServerRuntime | null {
    if (!fs.existsSync(this.runtimePath)) return null
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.runtimePath, 'utf8'))
      const result = ServerRuntimeSchema.safeParse(parsed)
      return result.success ? result.data : null
    } catch {
      return null
    }
  }

  writeServerRuntime(runtime: ServerRuntime): void {
    const validated = ServerRuntimeSchema.parse(runtime)
    const tempPath = `${this.runtimePath}.${process.pid}.tmp`
    fs.writeFileSync(tempPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8')
    fs.renameSync(tempPath, this.runtimePath)
  }

  clearServerRuntime(): void {
    try {
      fs.rmSync(this.runtimePath, { force: true })
    } catch {
      // 忽略清理失败
    }
  }
}
