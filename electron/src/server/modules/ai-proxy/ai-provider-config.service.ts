/**
 * AI 厂商配置管理服务
 *
 * 职责：
 * 1. 管理多厂商 API Key 配置（持久化到文件）
 * 2. 管理默认厂商和模型
 * 3. 管理模型参数（temperature / max_tokens 等）
 * 4. 支持配置导入导出
 * 5. 运行时动态切换（不重启服务）
 */

import { Injectable, Logger } from '@nestjs/common'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { getDataDir } from '../../paths'
import type { ProviderId, ModelParams } from './types'

/** 单个厂商配置 */
export interface ProviderKeyConfig {
  /** 厂商标识 */
  providerId: ProviderId
  /** API Key（明文存储，后续可扩展加密） */
  apiKey: string
  /** API 端点（可选，覆盖默认） */
  apiEndpoint?: string
  /** 当前选用的模型 */
  model: string
  /** 是否启用 */
  enabled: boolean
}

/** 完整配置文件结构 */
export interface AiProviderConfigFile {
  /** 默认厂商 ID */
  defaultProvider: ProviderId
  /** 各厂商配置 */
  providers: Record<string, ProviderKeyConfig>
  /** 全局模型参数 */
  modelParams: ModelParams
  updatedAt: string
}

/** 配置文件名 */
const CONFIG_FILE_NAME = 'ai-provider-config.json'

/** 默认配置 */
const DEFAULT_CONFIG: AiProviderConfigFile = {
  defaultProvider: 'agnes',
  providers: {
    agnes: {
      providerId: 'agnes',
      apiKey: '',
      apiEndpoint: 'https://apihub.agnes-ai.com/v1',
      model: 'agnes-2.0-flash',
      enabled: true
    }
  },
  modelParams: {
    enableThinking: true
  },
  updatedAt: new Date().toISOString()
}

@Injectable()
export class AiProviderConfigService {
  private readonly logger = new Logger(AiProviderConfigService.name)
  private config: AiProviderConfigFile

  constructor() {
    this.config = this.loadConfig()
  }

  /** 获取配置文件完整路径 */
  private getConfigFilePath(): string {
    return join(getDataDir(), CONFIG_FILE_NAME)
  }

  /** 从文件加载配置 */
  private loadConfig(): AiProviderConfigFile {
    const configPath = this.getConfigFilePath()
    if (!existsSync(configPath)) {
      this.logger.log('使用默认 AI 厂商配置')
      return { ...DEFAULT_CONFIG }
    }

    try {
      const content = readFileSync(configPath, 'utf-8')
      const data = JSON.parse(content) as AiProviderConfigFile
      // 基本字段校验
      if (!data.providers || typeof data.defaultProvider !== 'string') {
        this.logger.warn('配置文件结构不合法，使用默认配置')
        return { ...DEFAULT_CONFIG }
      }
      this.logger.log(`已加载 AI 厂商配置，默认厂商: ${data.defaultProvider}`)
      return data
    } catch (err) {
      this.logger.warn(`读取配置文件失败: ${(err as Error).message}，使用默认配置`)
      return { ...DEFAULT_CONFIG }
    }
  }

  /** 保存配置到文件 */
  private saveConfig(): void {
    const configPath = this.getConfigFilePath()
    const configDir = getDataDir()
    if (!existsSync(configDir)) {
      mkdirSync(configDir, { recursive: true })
    }
    this.config.updatedAt = new Date().toISOString()
    writeFileSync(configPath, JSON.stringify(this.config, null, 2), 'utf-8')
    this.logger.log(`AI 厂商配置已保存: ${configPath}`)
  }

  /**
   * 获取完整配置（API Key 脱敏）
   */
  getConfig(): AiProviderConfigFile {
    // 返回脱敏副本（API Key 只显示前后 4 位）
    const masked: AiProviderConfigFile = {
      ...this.config,
      providers: {}
    }
    for (const [id, cfg] of Object.entries(this.config.providers)) {
      masked.providers[id] = {
        ...cfg,
        apiKey: this.maskApiKey(cfg.apiKey)
      }
    }
    return masked
  }

  /** API Key 脱敏 */
  private maskApiKey(key: string): string {
    if (!key || key.length <= 8) return key ? '****' : ''
    return `${key.slice(0, 4)}****${key.slice(-4)}`
  }

  /**
   * 获取指定厂商的完整配置（含明文 API Key，仅内部使用）
   */
  getProviderConfig(providerId: ProviderId): ProviderKeyConfig | null {
    return this.config.providers[providerId] ?? null
  }

  /**
   * 获取默认厂商配置
   */
  getDefaultProviderConfig(): ProviderKeyConfig {
    const defaultId = this.config.defaultProvider
    return (
      this.config.providers[defaultId] ??
      this.config.providers.agnes ??
      DEFAULT_CONFIG.providers.agnes
    )
  }

  /**
   * 设置默认厂商
   */
  setDefaultProvider(providerId: ProviderId): void {
    if (!this.config.providers[providerId]) {
      throw new Error(`厂商「${providerId}」未配置，请先添加 API Key`)
    }
    this.config.defaultProvider = providerId
    this.saveConfig()
    this.logger.log(`默认厂商已切换为: ${providerId}`)
  }

  /**
   * 更新厂商配置
   */
  updateProviderConfig(
    providerId: ProviderId,
    data: Partial<Omit<ProviderKeyConfig, 'providerId'>>
  ): void {
    const existing = this.config.providers[providerId] ?? {
      providerId,
      apiKey: '',
      model: '',
      enabled: true
    }

    this.config.providers[providerId] = {
      ...existing,
      ...data,
      providerId
    }
    this.saveConfig()
    this.logger.log(`厂商「${providerId}」配置已更新`)
  }

  /**
   * 删除厂商配置
   */
  deleteProviderConfig(providerId: ProviderId): void {
    if (providerId === 'agnes') {
      throw new Error('不能删除默认厂商 Agnes')
    }
    delete this.config.providers[providerId]
    if (this.config.defaultProvider === providerId) {
      this.config.defaultProvider = 'agnes'
    }
    this.saveConfig()
    this.logger.log(`厂商「${providerId}」配置已删除`)
  }

  /**
   * 更新模型参数
   */
  updateModelParams(params: ModelParams): void {
    this.config.modelParams = { ...this.config.modelParams, ...params }
    this.saveConfig()
    this.logger.log('模型参数已更新')
  }

  /**
   * 获取模型参数
   */
  getModelParams(): ModelParams {
    return { ...this.config.modelParams }
  }

  /**
   * 导入配置
   */
  importConfig(config: AiProviderConfigFile): void {
    // 基本校验
    if (!config.providers || typeof config.defaultProvider !== 'string') {
      throw new Error('配置文件格式不合法')
    }
    this.config = config
    this.saveConfig()
    this.logger.log('配置已导入')
  }

  /**
   * 导出配置（API Key 脱敏）
   */
  exportConfig(): AiProviderConfigFile {
    return this.getConfig()
  }

  /**
   * 测试厂商连接
   *
   * 不同厂商协议不同，需按厂商类型选择测试路径与请求格式：
   * - Anthropic / OpenModel：Anthropic Messages 协议，POST /messages
   *   （OpenModel 用 Authorization: Bearer；Anthropic 用 x-api-key）
   * - 其他厂商：OpenAI Chat Completions 协议，POST /chat/completions
   */
  async testProviderConnection(
    providerId: ProviderId,
    apiKey: string,
    apiEndpoint?: string,
    model?: string
  ): Promise<{ success: boolean; message: string }> {
    try {
      const base = (apiEndpoint || '').replace(/\/$/, '')
      const isAnthropicProtocol = providerId === 'anthropic' || providerId === 'openmodel'

      let url: string
      let headers: Record<string, string>
      let body: string

      if (isAnthropicProtocol) {
        // Anthropic Messages 协议：max_tokens 必填
        url = `${base}/messages`
        headers = {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01'
        }
        // OpenModel 推荐 Bearer，Anthropic 原生用 x-api-key
        if (providerId === 'openmodel') {
          headers.Authorization = `Bearer ${apiKey}`
        } else {
          headers['x-api-key'] = apiKey
        }
        body = JSON.stringify({
          model: model || 'claude-sonnet-4-6',
          max_tokens: 1,
          messages: [{ role: 'user', content: 'hi' }]
        })
      } else {
        // OpenAI Chat Completions 协议
        url = `${base}/chat/completions`
        headers = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        }
        body = JSON.stringify({
          model: model || 'test',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1
        })
      }

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body
      })

      if (response.ok) {
        return { success: true, message: '连接成功' }
      }
      if (response.status === 401) {
        return { success: false, message: 'API Key 无效' }
      }
      if (response.status === 429) {
        return { success: true, message: '连接正常（触发限流）' }
      }
      const text = await response.text()
      return { success: false, message: `HTTP ${response.status}: ${text.slice(0, 100)}` }
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : '连接失败'
      }
    }
  }
}
