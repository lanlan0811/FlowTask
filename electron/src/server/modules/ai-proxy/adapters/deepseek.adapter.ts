/**
 * DeepSeek 适配器
 * 兼容 OpenAI 格式，原生支持 reasoning_content 思考链输出
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class DeepSeekAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'deepseek'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'deepseek',
      name: 'DeepSeek',
      defaultEndpoint: 'https://api.deepseek.com/v1',
      defaultModel: 'deepseek-v4-pro',
      availableModels: [
        { label: 'DeepSeek V4 Pro', value: 'deepseek-v4-pro' },
        { label: 'DeepSeek V4 Flash', value: 'deepseek-v4-flash' },
        { label: 'DeepSeek Chat', value: 'deepseek-chat' },
        { label: 'DeepSeek Reasoner (R1)', value: 'deepseek-reasoner' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://platform.deepseek.com/docs'
    }
  }
}
