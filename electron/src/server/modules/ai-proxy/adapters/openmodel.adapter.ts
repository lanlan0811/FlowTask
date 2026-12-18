/**
 * OpenModel 适配器
 *
 * OpenModel 是聚合 API 网关，统一以 Anthropic Messages API 格式
 * （POST /v1/messages）暴露多家供应商模型：
 * Anthropic / DeepSeek / DashScope / Xiaomi / Kimi / MiniMax / Zai
 *
 * 协议与 Anthropic 完全一致，仅鉴权方式不同：
 * - OpenModel 推荐 `Authorization: Bearer om-xxx`（也接受 X-Api-Key）
 * - 切换供应商只需更改 `model` 参数
 *
 * 参考: https://docs.openmodel.ai/zh/docs/api-reference/messages
 */

import { AnthropicAdapter } from './anthropic.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class OpenModelAdapter extends AnthropicAdapter {
  readonly providerId: ProviderId = 'openmodel'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'openmodel',
      name: 'OpenModel',
      defaultEndpoint: 'https://api.openmodel.ai/v1',
      defaultModel: 'claude-sonnet-4-6',
      availableModels: [
        // Anthropic
        { label: 'Claude Opus 4.8', value: 'claude-opus-4-8' },
        { label: 'Claude Opus 4.7', value: 'claude-opus-4-7' },
        { label: 'Claude Opus 4.6', value: 'claude-opus-4-6' },
        { label: 'Claude Sonnet 4.6', value: 'claude-sonnet-4-6' },
        { label: 'Claude Haiku 4.5', value: 'claude-haiku-4-5-20251001' },
        // DeepSeek
        { label: 'DeepSeek V4 Pro', value: 'deepseek-v4-pro' },
        { label: 'DeepSeek V4 Flash', value: 'deepseek-v4-flash' },
        // DashScope（通义千问）
        { label: 'Qwen3.7 Max', value: 'qwen3.7-max' },
        { label: 'Qwen3.6 Max Preview', value: 'qwen3.6-max-preview' },
        { label: 'Qwen3.6 Plus', value: 'qwen3.6-plus' },
        { label: 'Qwen3.6 Flash', value: 'qwen3.6-flash' },
        { label: 'Qwen3 Max', value: 'qwen3-max' },
        // Xiaomi MiMo
        { label: 'MiMo V2.5 Pro', value: 'mimo-v2.5-pro' },
        { label: 'MiMo V2 Pro', value: 'mimo-v2-pro' },
        { label: 'MiMo V2.5', value: 'mimo-v2.5' },
        { label: 'MiMo V2 Omni', value: 'mimo-v2-omni' },
        { label: 'MiMo V2 Flash', value: 'mimo-v2-flash' },
        // Kimi
        { label: 'Kimi K2.5', value: 'kimi-k2.5' },
        // MiniMax
        { label: 'MiniMax M2.5', value: 'MiniMax-M2.5' },
        // Zai（智谱 GLM）
        { label: 'GLM-5', value: 'glm-5' }
      ],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: false,
      docsUrl: 'https://docs.openmodel.ai'
    }
  }

  /**
   * 构建请求头
   * OpenModel 推荐使用 `Authorization: Bearer om-xxx` 鉴权
   * 保留 anthropic-version 头以兼容 Anthropic SDK 约定（OpenModel 默认 2023-06-01）
   */
  protected buildHeaders(apiKey: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'anthropic-version': '2023-06-01'
    }
  }
}
