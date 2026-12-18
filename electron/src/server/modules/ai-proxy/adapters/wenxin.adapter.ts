/**
 * 文心一言适配器（百度千帆 v2）
 * 兼容 OpenAI 格式
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class WenxinAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'wenxin'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'wenxin',
      name: '文心一言 (ERNIE)',
      defaultEndpoint: 'https://qianfan.baidubce.com/v2',
      defaultModel: 'ernie-5.1-8k-preview',
      availableModels: [
        { label: 'ERNIE 5.1', value: 'ernie-5.1-8k-preview' },
        { label: 'ERNIE 4.5 Turbo', value: 'ernie-4.5-turbo-8k' },
        { label: 'ERNIE 4.5', value: 'ernie-4.5-8k-preview' },
        { label: 'ERNIE 4.0', value: 'ernie-4.0-8k-latest' },
        { label: 'ERNIE 4.0 Turbo', value: 'ernie-4.0-turbo-8k' },
        { label: 'ERNIE Speed', value: 'ernie-speed-8k' },
        { label: 'ERNIE Lite', value: 'ernie-lite-8k' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://cloud.baidu.com/doc/WENXINWORKSHOP/index'
    }
  }
}
