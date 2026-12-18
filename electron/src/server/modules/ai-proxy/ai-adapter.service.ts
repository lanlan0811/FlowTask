/**
 * AI 适配器服务
 *
 * 职责：
 * 1. 管理适配器注册表
 * 2. 根据 providerId 获取适配器
 * 3. 自动推断厂商（根据 apiEndpoint）
 * 4. 提供统一的 chat / chatStream 入口
 */

import { Injectable, Logger } from '@nestjs/common'
import { AdapterRegistry } from './adapter.registry'
import { BUILTIN_ADAPTERS } from './adapters'
import type { IAIAdapter } from './adapter.interface'
import type {
  UnifiedChatRequest,
  UnifiedChatResponse,
  UnifiedStreamChunk,
  ProviderId,
  ProviderConfig
} from './types'

@Injectable()
export class AiAdapterService {
  private readonly logger = new Logger(AiAdapterService.name)
  private readonly registry: AdapterRegistry

  constructor() {
    this.registry = new AdapterRegistry()
    // 注册所有内置适配器
    this.registry.registerAll(BUILTIN_ADAPTERS)
    this.logger.log(`已注册 ${this.registry.listProviderIds().length} 个 AI 适配器`)
  }

  /**
   * 根据 providerId 获取适配器
   */
  getAdapter(providerId: ProviderId): IAIAdapter | null {
    return this.registry.getAdapter(providerId)
  }

  /**
   * 根据 apiEndpoint 自动推断厂商
   */
  inferProviderFromEndpoint(apiEndpoint: string): ProviderId {
    const endpoint = apiEndpoint.toLowerCase()
    if (endpoint.includes('api.openai.com')) return 'openai'
    if (endpoint.includes('api.anthropic.com')) return 'anthropic'
    if (endpoint.includes('generativelanguage.googleapis.com')) return 'gemini'
    if (endpoint.includes('api.deepseek.com')) return 'deepseek'
    if (endpoint.includes('dashscope.aliyuncs.com')) return 'qwen'
    if (endpoint.includes('qianfan.baidubce.com')) return 'wenxin'
    if (endpoint.includes('open.bigmodel.cn')) return 'zhipu'
    if (endpoint.includes('api.moonshot.cn')) return 'moonshot'
    if (endpoint.includes('openmodel.ai')) return 'openmodel'
    if (endpoint.includes('agnes-ai.com')) return 'agnes'
    return 'custom'
  }

  /**
   * 获取适配器（带自动推断）
   * 优先使用 providerId，否则根据 apiEndpoint 推断
   */
  resolveAdapter(providerId?: ProviderId, apiEndpoint?: string): IAIAdapter | null {
    if (providerId) {
      const adapter = this.registry.getAdapter(providerId)
      if (adapter) return adapter
    }

    if (apiEndpoint) {
      const inferred = this.inferProviderFromEndpoint(apiEndpoint)
      if (inferred !== 'custom') {
        return this.registry.getAdapter(inferred)
      }
    }

    // 兜底：使用 Agnes 适配器（兼容 OpenAI 格式）
    return this.registry.getAdapter('agnes')
  }

  /**
   * 非流式对话
   */
  async chat(request: UnifiedChatRequest, providerId?: ProviderId): Promise<UnifiedChatResponse> {
    const adapter = this.resolveAdapter(providerId, request.apiEndpoint)
    if (!adapter) {
      throw new Error(`未找到适配器: ${providerId ?? 'auto'}`)
    }
    return adapter.chat(request)
  }

  /**
   * 流式对话
   */
  async *chatStream(
    request: UnifiedChatRequest,
    providerId?: ProviderId
  ): AsyncIterable<UnifiedStreamChunk> {
    const adapter = this.resolveAdapter(providerId, request.apiEndpoint)
    if (!adapter) {
      throw new Error(`未找到适配器: ${providerId ?? 'auto'}`)
    }
    yield* adapter.chatStream(request)
  }

  /**
   * 获取所有厂商配置列表
   */
  listProviders(): ProviderConfig[] {
    return this.registry.listProviderConfigs()
  }

  /**
   * 获取指定厂商配置
   */
  getProviderConfig(providerId: ProviderId): ProviderConfig | null {
    const adapter = this.registry.getAdapter(providerId)
    return adapter?.getProviderConfig() ?? null
  }
}
