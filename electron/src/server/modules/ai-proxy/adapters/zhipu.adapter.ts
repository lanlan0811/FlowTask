/**
 * 智谱 GLM 适配器
 * 兼容 OpenAI 格式，支持思考模式
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class ZhipuAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'zhipu'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'zhipu',
      name: '智谱 GLM',
      defaultEndpoint: 'https://open.bigmodel.cn/api/paas/v4',
      defaultModel: 'glm-5.2',
      availableModels: [
        { label: 'GLM-5.2', value: 'glm-5.2' },
        { label: 'GLM-4.7', value: 'glm-4.7' },
        { label: 'GLM-4.5 Air', value: 'glm-4.5-air' },
        { label: 'GLM-4 Plus', value: 'glm-4-plus' },
        { label: 'GLM-4 Air', value: 'glm-4-air' },
        { label: 'GLM-4 Flash', value: 'glm-4-flash' },
        { label: 'GLM-4 FlashX', value: 'glm-4-flashx' },
        { label: 'GLM-Z1 Air (推理)', value: 'glm-z1-air' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://open.bigmodel.cn/dev/api'
    }
  }
}
