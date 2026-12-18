import { Injectable } from '@nestjs/common'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { getDataDir } from '../../paths'

// 默认硬编码值（保留作为最低优先级的兜底默认值）
const DEFAULT_LIMIT = 30
const DEFAULT_WINDOW_MS = 60 * 1000 // 1 分钟

// 配置文件名
const CONFIG_FILE_NAME = 'ai-rate-limit-config.json'

interface AIRateLimitConfig {
  limit: number
  windowMs: number
  updatedAt?: string
}

// 模块级共享缓存：确保多个服务实例共享同一份配置内存缓存，
// 避免 DI 实例与中间件直接实例化的实例之间出现配置不一致
let cachedConfig: AIRateLimitConfig | null = null

@Injectable()
export class AIRateLimitConfigService {
  private static instance: AIRateLimitConfigService

  /**
   * 获取单例实例
   * 供无法使用 DI 的场景（如函数式中间件）直接调用
   */
  static getInstance(): AIRateLimitConfigService {
    if (!AIRateLimitConfigService.instance) {
      AIRateLimitConfigService.instance = new AIRateLimitConfigService()
    }
    return AIRateLimitConfigService.instance
  }

  /**
   * 获取配置文件路径（位于数据目录下）
   */
  private getConfigPath(): string {
    return join(getDataDir(), CONFIG_FILE_NAME)
  }

  /**
   * 从环境变量读取配置
   * 支持的环境变量：AI_RATE_LIMIT（次数）、AI_RATE_WINDOW_MS（窗口毫秒）
   */
  private readFromEnv(): Partial<AIRateLimitConfig> {
    const config: Partial<AIRateLimitConfig> = {}
    const envLimit = process.env.AI_RATE_LIMIT
    const envWindowMs = process.env.AI_RATE_WINDOW_MS

    if (envLimit) {
      const n = parseInt(envLimit, 10)
      if (!Number.isNaN(n) && n > 0) config.limit = n
    }
    if (envWindowMs) {
      const n = parseInt(envWindowMs, 10)
      if (!Number.isNaN(n) && n > 0) config.windowMs = n
    }
    return config
  }

  /**
   * 从配置文件读取配置
   * 文件格式：{"limit": 100, "windowMs": 60000, "updatedAt": "..."}
   */
  private readFromFile(): Partial<AIRateLimitConfig> {
    try {
      const configPath = this.getConfigPath()
      if (existsSync(configPath)) {
        const content = readFileSync(configPath, 'utf-8')
        const data = JSON.parse(content)
        const config: Partial<AIRateLimitConfig> = {}
        if (typeof data.limit === 'number' && data.limit > 0) {
          config.limit = data.limit
        }
        if (typeof data.windowMs === 'number' && data.windowMs > 0) {
          config.windowMs = data.windowMs
        }
        return config
      }
    } catch (err) {
      console.error('[AIRateLimitConfig] 读取配置文件失败:', err)
    }
    return {}
  }

  /**
   * 加载配置并缓存
   * 优先级：环境变量 > 配置文件 > 默认硬编码值
   */
  private loadConfig(): AIRateLimitConfig {
    if (cachedConfig) return cachedConfig

    const fileConfig = this.readFromFile()
    const envConfig = this.readFromEnv()

    cachedConfig = {
      limit: envConfig.limit ?? fileConfig.limit ?? DEFAULT_LIMIT,
      windowMs: envConfig.windowMs ?? fileConfig.windowMs ?? DEFAULT_WINDOW_MS
    }
    return cachedConfig
  }

  /**
   * 获取限流次数阈值
   */
  getLimit(): number {
    return this.loadConfig().limit
  }

  /**
   * 获取限流时间窗口（毫秒）
   */
  getWindowMs(): number {
    return this.loadConfig().windowMs
  }

  /**
   * 获取当前完整配置（用于调试/展示）
   */
  getConfig(): AIRateLimitConfig {
    return { ...this.loadConfig() }
  }

  /**
   * 更新配置并持久化到配置文件
   * 注意：环境变量优先级最高，若对应环境变量已设置，则该项配置不生效
   *
   * @param limit 限流次数阈值
   * @param windowMs 限流时间窗口（毫秒）
   * @returns 更新后的生效配置
   */
  updateConfig(limit: number, windowMs: number): AIRateLimitConfig {
    // 参数校验
    if (typeof limit !== 'number' || limit <= 0) {
      throw new Error('limit 必须为正整数')
    }
    if (typeof windowMs !== 'number' || windowMs <= 0) {
      throw new Error('windowMs 必须为正整数')
    }

    const newConfig: AIRateLimitConfig = {
      limit,
      windowMs,
      updatedAt: new Date().toISOString()
    }

    // 写入配置文件
    try {
      const configDir = getDataDir()
      if (!existsSync(configDir)) {
        mkdirSync(configDir, { recursive: true })
      }
      writeFileSync(this.getConfigPath(), JSON.stringify(newConfig, null, 2), 'utf-8')
    } catch (err) {
      console.error('[AIRateLimitConfig] 写入配置文件失败:', err)
    }

    // 更新内存缓存（需考虑环境变量优先级）
    const envConfig = this.readFromEnv()
    cachedConfig = {
      limit: envConfig.limit ?? newConfig.limit,
      windowMs: envConfig.windowMs ?? newConfig.windowMs
    }
    return cachedConfig
  }
}
