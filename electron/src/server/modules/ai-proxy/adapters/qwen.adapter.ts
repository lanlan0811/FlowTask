/**
 * 通义千问适配器（阿里云 DashScope 兼容模式）
 * 兼容 OpenAI 格式
 */

import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class QwenAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'qwen'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'qwen',
      name: '通义千问 (Qwen)',
      defaultEndpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      defaultModel: 'qwen3.7-max',
      availableModels: [
        { label: 'Qwen3.7 Max', value: 'qwen3.7-max' },
        { label: 'Qwen3.6 Plus', value: 'qwen3.6-plus' },
        { label: 'Qwen3 Max Thinking (推理)', value: 'qwen3-max-thinking' },
        { label: 'Qwen3 Max', value: 'qwen3-max' },
        { label: 'Qwen Max', value: 'qwen-max' },
        { label: 'Qwen Plus', value: 'qwen-plus' },
        { label: 'Qwen Turbo', value: 'qwen-turbo' },
        { label: 'Qwen Long', value: 'qwen-long' },
        { label: 'QwQ-32B (推理)', value: 'qwq-32b-preview' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://help.aliyun.com/zh/dashscope/developer-reference'
    }
  }
}
