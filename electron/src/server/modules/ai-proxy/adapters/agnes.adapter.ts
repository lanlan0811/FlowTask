/**
 * Agnes AI 适配器（默认）
 * 兼容 OpenAI 格式，支持 chat_template_kwargs.enable_thinking 思考链
 * 保留原有实现逻辑
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class AgnesAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'agnes'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'agnes',
      name: 'Agnes AI',
      defaultEndpoint: 'https://apihub.agnes-ai.com/v1',
      defaultModel: 'agnes-2.0-flash',
      availableModels: [{ label: 'Agnes 2.0 Flash', value: 'agnes-2.0-flash' }],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://agnes-ai.com'
    }
  }
}
