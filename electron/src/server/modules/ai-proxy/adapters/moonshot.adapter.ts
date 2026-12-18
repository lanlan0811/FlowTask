/**
 * 月之暗面 Kimi 适配器
 * 兼容 OpenAI 格式
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class MoonshotAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'moonshot'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'moonshot',
      name: 'Kimi (月之暗面)',
      defaultEndpoint: 'https://api.moonshot.cn/v1',
      defaultModel: 'kimi-k2.6',
      availableModels: [
        { label: 'Kimi K2.6', value: 'kimi-k2.6' },
        { label: 'Kimi K2.5', value: 'kimi-k2.5' },
        { label: 'Kimi K2 Turbo', value: 'kimi-k2-turbo-preview' },
        { label: 'Kimi K2 Thinking (推理)', value: 'kimi-k2-thinking' },
        { label: 'Kimi K2 Thinking Turbo (推理)', value: 'kimi-k2-thinking-turbo' },
        { label: 'Kimi 8K', value: 'moonshot-v1-8k' },
        { label: 'Kimi 32K', value: 'moonshot-v1-32k' },
        { label: 'Kimi 128K', value: 'moonshot-v1-128k' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://platform.moonshot.cn/docs'
    }
  }
}
