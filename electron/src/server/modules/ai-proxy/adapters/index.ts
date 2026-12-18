/**
 * 适配器统一导出与注册
 *
 * 使用时通过 AdapterRegistry 注册所有适配器
 */

import type { AdapterConstructor } from '../adapter.interface'
import type { ProviderId } from '../types'

import { OpenAIAdapter } from './openai.adapter'
import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import { AnthropicAdapter } from './anthropic.adapter'
import { GeminiAdapter } from './gemini.adapter'
import { DeepSeekAdapter } from './deepseek.adapter'
import { QwenAdapter } from './qwen.adapter'
import { WenxinAdapter } from './wenxin.adapter'
import { ZhipuAdapter } from './zhipu.adapter'
import { MoonshotAdapter } from './moonshot.adapter'
import { OpenModelAdapter } from './openmodel.adapter'
import { AgnesAdapter } from './agnes.adapter'
import { CustomAdapter } from './custom.adapter'

/** 所有内置适配器构造函数映射 */
export const BUILTIN_ADAPTERS: Record<ProviderId, AdapterConstructor> = {
  openai: OpenAIAdapter,
  anthropic: AnthropicAdapter,
  gemini: GeminiAdapter,
  deepseek: DeepSeekAdapter,
  qwen: QwenAdapter,
  wenxin: WenxinAdapter,
  zhipu: ZhipuAdapter,
  moonshot: MoonshotAdapter,
  openmodel: OpenModelAdapter,
  agnes: AgnesAdapter,
  // custom 使用自定义适配器（兼容 OpenAI 格式）
  custom: CustomAdapter
}

/** 导出所有适配器类 */
export {
  OpenAIAdapter,
  AnthropicAdapter,
  GeminiAdapter,
  DeepSeekAdapter,
  QwenAdapter,
  WenxinAdapter,
  ZhipuAdapter,
  MoonshotAdapter,
  OpenModelAdapter,
  AgnesAdapter,
  CustomAdapter,
  OpenAICompatibleAdapter
}
