import { Injectable, Logger } from '@nestjs/common'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { getDataDir } from '../../paths'

/** 请求接口（与守卫保持一致） */
interface RequestWithHeaders {
  method: string
  url: string
  headers: Record<string, string | undefined>
  body?: Record<string, unknown>
}

/** 白名单规则（含可选条件） */
export interface WhitelistRule {
  method: string
  pathPattern: RegExp
  /** 原始路径模板，如 /api/tasks/:id */
  pathTemplate: string
  /** 是否强制字段限制（针对 PUT /api/tasks/:id） */
  hasFieldRestriction: boolean
}

/** 黑名单规则 */
export interface BlacklistRule {
  method: string
  pathPattern: RegExp
  /** 原始路径模板 */
  pathTemplate: string
}

/** 配置文件结构 */
export interface AiWhitelistConfigFile {
  whitelist: string[]
  blacklist: string[]
  /** 可选：PUT /api/tasks/:id 允许更新的字段 */
  allowedUpdateFields?: string[]
  updatedAt?: string
}

/** 环境变量名称 */
const ENV_WHITELIST = 'AI_WHITELIST_ROUTES'
const ENV_BLACKLIST = 'AI_BLACKLIST_ROUTES'

/** 配置文件名 */
const CONFIG_FILE_NAME = 'ai-whitelist-config.json'

/** 默认白名单（保留原硬编码值作为兜底默认值） */
const DEFAULT_WHITELIST: string[] = [
  'GET /api/tasks',
  'GET /api/tasks/:id',
  'PUT /api/tasks/:id/progress',
  'POST /api/tasks',
  'PUT /api/tasks/:id',
  'POST /api/tasks/:id/acceptance',
  // 问题清单（Issue）相关接口：供 AI 在验收失败后创建独立问题清单、查询、验收
  'POST /api/issues',
  'GET /api/issues/:id',
  'GET /api/tasks/:taskId/issues',
  'GET /api/tasks/:taskId/issues-status',
  'POST /api/issues/:id/verify'
]

/** 默认黑名单（保留原硬编码值作为兜底默认值） */
const DEFAULT_BLACKLIST: string[] = ['DELETE /api/tasks/:id']

/** 默认允许 AI 更新的字段（低风险字段） */
const DEFAULT_ALLOWED_UPDATE_FIELDS: string[] = ['status', 'progress']

/** 触发字段限制的路径模板（PUT /api/tasks/:id） */
const FIELD_RESTRICTION_PATH = '/api/tasks/:id'

/**
 * AI 白名单/黑名单配置服务
 *
 * 优先级：环境变量 > 配置文件 > 默认硬编码值
 * - 环境变量 AI_WHITELIST_ROUTES / AI_BLACKLIST_ROUTES（逗号分隔）
 * - 用户数据目录下 ai-whitelist-config.json
 * - 默认硬编码值（保留原守卫中的常量）
 */
@Injectable()
export class AiConfigService {
  private readonly logger = new Logger(AiConfigService.name)

  /** 内存中的白名单规则 */
  private whitelistRules: WhitelistRule[] = []

  /** 内存中的黑名单规则 */
  private blacklistRules: BlacklistRule[] = []

  /** 当前允许更新的字段 */
  private allowedUpdateFields: string[] = [...DEFAULT_ALLOWED_UPDATE_FIELDS]

  /** 当前配置来源，用于调试 */
  private currentSource: 'env' | 'file' | 'default' = 'default'

  constructor() {
    this.loadConfig()
  }

  /** 获取配置文件完整路径 */
  private getConfigFilePath(): string {
    return join(getDataDir(), CONFIG_FILE_NAME)
  }

  /** 从环境变量解析路由列表（逗号分隔） */
  private parseEnvRoutes(envValue: string | undefined): string[] | null {
    if (!envValue || envValue.trim() === '') {
      return null
    }
    return envValue
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
  }

  /** 读取配置文件 */
  private readConfigFile(): AiWhitelistConfigFile | null {
    const configPath = this.getConfigFilePath()
    if (!existsSync(configPath)) {
      return null
    }
    try {
      const content = readFileSync(configPath, 'utf-8')
      const data = JSON.parse(content) as AiWhitelistConfigFile
      if (!Array.isArray(data.whitelist) || !Array.isArray(data.blacklist)) {
        this.logger.warn(`配置文件结构不合法: ${configPath}`)
        return null
      }
      return data
    } catch (err) {
      this.logger.warn(`读取配置文件失败: ${(err as Error).message}`)
      return null
    }
  }

  /**
   * 加载配置到内存
   * 优先级：环境变量 > 配置文件 > 默认值
   */
  loadConfig(): void {
    const envWhitelist = this.parseEnvRoutes(process.env[ENV_WHITELIST])
    const envBlacklist = this.parseEnvRoutes(process.env[ENV_BLACKLIST])

    let whitelist: string[]
    let blacklist: string[]
    let allowedFields: string[] = [...DEFAULT_ALLOWED_UPDATE_FIELDS]

    if (envWhitelist !== null || envBlacklist !== null) {
      // 环境变量优先
      this.currentSource = 'env'
      whitelist = envWhitelist ?? [...DEFAULT_WHITELIST]
      blacklist = envBlacklist ?? [...DEFAULT_BLACKLIST]
      this.logger.log('AI 白名单配置来源: 环境变量')
    } else {
      const fileConfig = this.readConfigFile()
      if (fileConfig) {
        // 配置文件次之
        this.currentSource = 'file'
        whitelist = fileConfig.whitelist
        blacklist = fileConfig.blacklist
        if (fileConfig.allowedUpdateFields && fileConfig.allowedUpdateFields.length > 0) {
          allowedFields = fileConfig.allowedUpdateFields
        }
        this.logger.log('AI 白名单配置来源: 配置文件')
      } else {
        // 默认硬编码值兜底
        this.currentSource = 'default'
        whitelist = [...DEFAULT_WHITELIST]
        blacklist = [...DEFAULT_BLACKLIST]
        this.logger.log('AI 白名单配置来源: 默认值')
      }
    }

    this.allowedUpdateFields = allowedFields
    this.whitelistRules = whitelist.map((route) => this.parseWhitelistRoute(route))
    this.blacklistRules = blacklist.map((route) => this.parseBlacklistRoute(route))
  }

  /**
   * 将路由字符串转换为正则表达式
   * 支持 :param 占位符，会转换为 [^/]+
   * 例如: "GET /api/tasks/:id" => { method: "GET", pathPattern: /^\/api\/tasks\/[^/]+$/ }
   */
  private parseRouteString(route: string): { method: string; pathTemplate: string; pathPattern: RegExp } {
    const trimmed = route.trim()
    const spaceIndex = trimmed.indexOf(' ')
    if (spaceIndex === -1) {
      throw new Error(`路由格式不合法（缺少方法与路径分隔符）: "${route}"`)
    }

    const method = trimmed.substring(0, spaceIndex).trim().toUpperCase()
    const pathTemplate = trimmed.substring(spaceIndex + 1).trim()

    if (!method) {
      throw new Error(`路由格式不合法（缺少 HTTP 方法）: "${route}"`)
    }
    if (!pathTemplate.startsWith('/')) {
      throw new Error(`路由格式不合法（路径必须以 / 开头）: "${route}"`)
    }

    // 将 :param 转换为 [^/]+，其余字符转义
    const regexStr = pathTemplate
      .split('/')
      .map((segment) => {
        if (segment.startsWith(':')) {
          return '[^/]+'
        }
        // 转义正则特殊字符
        return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      })
      .join('/')

    const pathPattern = new RegExp(`^${regexStr}$`)
    return { method, pathTemplate, pathPattern }
  }

  /** 解析白名单路由字符串 */
  private parseWhitelistRoute(route: string): WhitelistRule {
    const { method, pathTemplate, pathPattern } = this.parseRouteString(route)
    // PUT /api/tasks/:id 需要强制字段限制
    const hasFieldRestriction =
      method === 'PUT' && pathTemplate === FIELD_RESTRICTION_PATH
    return { method, pathTemplate, pathPattern, hasFieldRestriction }
  }

  /** 解析黑名单路由字符串 */
  private parseBlacklistRoute(route: string): BlacklistRule {
    const { method, pathTemplate, pathPattern } = this.parseRouteString(route)
    return { method, pathTemplate, pathPattern }
  }

  /** 获取当前白名单规则 */
  getWhitelistRules(): WhitelistRule[] {
    return this.whitelistRules
  }

  /** 获取当前黑名单规则 */
  getBlacklistRules(): BlacklistRule[] {
    return this.blacklistRules
  }

  /** 获取允许更新的字段列表 */
  getAllowedUpdateFields(): string[] {
    return this.allowedUpdateFields
  }

  /**
   * 校验 PUT /api/tasks/:id 请求体字段是否在允许范围内
   * 仅对 hasFieldRestriction 为 true 的规则生效
   */
  validateUpdateFields(req: RequestWithHeaders): boolean {
    const body = req.body || {}
    const keys = Object.keys(body)
    return keys.length > 0 && keys.every((k) => this.allowedUpdateFields.includes(k))
  }

  /** 查询当前配置（返回路由字符串形式，便于前端展示） */
  getConfig(): {
    whitelist: string[]
    blacklist: string[]
    allowedUpdateFields: string[]
    source: string
    updatedAt: string | null
  } {
    const fileConfig = this.readConfigFile()
    return {
      whitelist: this.whitelistRules.map(
        (r) => `${r.method} ${r.pathTemplate}`
      ),
      blacklist: this.blacklistRules.map(
        (r) => `${r.method} ${r.pathTemplate}`
      ),
      allowedUpdateFields: [...this.allowedUpdateFields],
      source: this.currentSource,
      updatedAt: fileConfig?.updatedAt ?? null
    }
  }

  /**
   * 更新配置并写入配置文件，同时刷新内存
   * 注意：如果当前来源为环境变量，则仅刷新内存（环境变量优先级最高，配置文件不生效）
   */
  updateConfig(data: {
    whitelist: string[]
    blacklist: string[]
    allowedUpdateFields?: string[]
  }): { success: boolean; source: string; updatedAt: string } {
    // 校验所有路由格式
    for (const route of data.whitelist) {
      this.parseRouteString(route) // 不合法会抛出异常
    }
    for (const route of data.blacklist) {
      this.parseRouteString(route)
    }

    const updatedAt = new Date().toISOString()
    const configData: AiWhitelistConfigFile = {
      whitelist: data.whitelist,
      blacklist: data.blacklist,
      allowedUpdateFields: data.allowedUpdateFields ?? [...DEFAULT_ALLOWED_UPDATE_FIELDS],
      updatedAt
    }

    // 写入配置文件
    const configPath = this.getConfigFilePath()
    const configDir = getDataDir()
    if (!existsSync(configDir)) {
      mkdirSync(configDir, { recursive: true })
    }
    writeFileSync(configPath, JSON.stringify(configData, null, 2), 'utf-8')
    this.logger.log(`AI 白名单配置已写入: ${configPath}`)

    // 刷新内存（如果环境变量存在，环境变量仍优先生效）
    this.loadConfig()

    return {
      success: true,
      source: this.currentSource,
      updatedAt
    }
  }
}
