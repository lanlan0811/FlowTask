/**
 * 自定义厂商适配器
 *
 * 用于兼容 OpenAI Chat Completions 格式的第三方接口
 * 作为无法识别厂商时的兜底适配器
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class CustomAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'custom'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'custom',
      name: '自定义 (OpenAI 兼容)',
      defaultEndpoint: '',
      defaultModel: '',
      availableModels: [],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://platform.openai.com/docs'
    }
  }
}
