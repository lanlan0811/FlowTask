/**
 * OpenAI 官方适配器
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class OpenAIAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'openai'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'openai',
      name: 'OpenAI',
      defaultEndpoint: 'https://api.openai.com/v1',
      defaultModel: 'gpt-5.4',
      availableModels: [
        { label: 'GPT-5.5 Pro', value: 'gpt-5.5-pro' },
        { label: 'GPT-5.5', value: 'gpt-5.5' },
        { label: 'GPT-5.4 Pro', value: 'gpt-5.4-pro' },
        { label: 'GPT-5.4', value: 'gpt-5.4' },
        { label: 'GPT-5.4 mini', value: 'gpt-5.4-mini' },
        { label: 'GPT-5.4 nano', value: 'gpt-5.4-nano' },
        { label: 'GPT-5.2', value: 'gpt-5.2' },
        { label: 'GPT-5.1', value: 'gpt-5.1' },
        { label: 'GPT-5', value: 'gpt-5' },
        { label: 'GPT-5 mini', value: 'gpt-5-mini' },
        { label: 'GPT-5 nano', value: 'gpt-5-nano' },
        { label: 'GPT-4.1', value: 'gpt-4.1' },
        { label: 'GPT-4.1 mini', value: 'gpt-4.1-mini' },
        { label: 'GPT-4.1 nano', value: 'gpt-4.1-nano' },
        { label: 'o3', value: 'o3' },
        { label: 'o3-mini', value: 'o3-mini' },
        { label: 'o4-mini', value: 'o4-mini' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://platform.openai.com/docs'
    }
  }
}
