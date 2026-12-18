# AI 适配层使用文档

## 概述

FlowTask AI 适配层提供统一的接口，支持多家主流大语言模型厂商，包括：

- **OpenAI**（GPT-4o、GPT-4.1、o3-mini 等）
- **Anthropic Claude**（Claude Sonnet 4.5、Claude Opus 4 等）
- **Google Gemini**（Gemini 2.5 Pro、Gemini 2.0 Flash 等）
- **DeepSeek**（DeepSeek Chat、DeepSeek Reasoner）
- **通义千问**（Qwen Max、Qwen Plus、QwQ-32B）
- **文心一言**（ERNIE 4.0、ERNIE Speed）
- **智谱 GLM**（GLM-4 Plus、GLM-Z1 Air）
- **月之暗面 Kimi**（Kimi 8K/32K/128K、Kimi K1.5）
- **Agnes AI**（默认，agnes-2.0-flash）

## 架构设计

```
┌─────────────────────────────────────────────────────────┐
│                    AIProxyController                     │
│              /api/ai/chat/completions                    │
│              /api/ai/chat/stream                         │
│              /api/ai/providers                           │
│              /api/ai/provider-config/*                   │
└────────────────────────┬────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────┐
│                  AiAdapterService                        │
│  - resolveAdapter(providerId, apiEndpoint)              │
│  - chat(request, providerId)                            │
│  - chatStream(request, providerId)                      │
│  - listProviders()                                      │
└────────────────────────┬────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────┐
│                  AdapterRegistry                         │
│  - register(providerId, constructor)                    │
│  - getAdapter(providerId) → IAIAdapter                  │
│  - listProviderConfigs()                                │
└────────────────────────┬────────────────────────────────┘
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│ OpenAI 兼容  │ │  Anthropic   │ │    Gemini    │
│ (基类)       │ │   Adapter    │ │   Adapter    │
├──────────────┤ └──────────────┘ └──────────────┘
│ - OpenAI     │
│ - DeepSeek   │
│ - Qwen       │
│ - Wenxin     │
│ - Zhipu      │
│ - Moonshot   │
│ - Agnes      │
└──────────────┘
```

## 核心概念

### 1. 统一消息格式（UnifiedMessage）

所有厂商的消息都统一为以下格式：

```typescript
interface UnifiedMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: UnifiedToolCall[]  // assistant 发起的工具调用
  tool_call_id?: string           // tool 消息对应的工具调用 ID
}
```

### 2. 统一响应格式（UnifiedChatResponse）

```typescript
interface UnifiedChatResponse {
  content: string           // 回复文本
  reasoning?: string        // 思考链内容
  toolCalls?: UnifiedToolCall[]  // 工具调用
  finishReason: FinishReason
  usage?: UnifiedUsage      // token 统计
}
```

### 3. 统一流式 chunk（UnifiedStreamChunk）

```typescript
interface UnifiedStreamChunk {
  content?: string          // 增量文本
  reasoning?: string        // 增量思考链
  toolCall?: {
    index: number
    id?: string
    name?: string
    argumentsDelta?: string
  }
  finishReason?: FinishReason
  usage?: UnifiedUsage
  error?: UnifiedAIError
}
```

### 4. 思考链（reasoning_content）

适配层统一使用 `reasoning` 字段输出思考链：

- **OpenAI 兼容厂商**：读取 `reasoning_content` 或 `reasoning` 字段
- **Anthropic Claude**：读取 `thinking` content block
- **Google Gemini**：通过 `thinkingConfig.includeThoughts` 启用

## API 接口

### 1. 获取厂商列表

```
GET /api/ai/providers
```

返回所有支持的厂商配置列表。

### 2. 非流式对话

```
POST /api/ai/chat/completions
```

请求体：

```json
{
  "apiKey": "your-api-key",
  "apiEndpoint": "https://api.openai.com/v1",
  "model": "gpt-4o",
  "provider": "openai",
  "messages": [
    { "role": "system", "content": "你是助手" },
    { "role": "user", "content": "你好" }
  ],
  "enableThinking": true,
  "temperature": 0.7,
  "maxTokens": 2000
}
```

### 3. 流式对话

```
POST /api/ai/chat/stream
```

请求体同上，返回 SSE 流：

```
data: {"content":"你"}
data: {"content":"好"}
data: {"reasoning":"思考中..."}
data: [DONE]
```

### 4. 厂商配置管理

```
GET    /api/ai/provider-config              获取配置（API Key 脱敏）
PUT    /api/ai/provider-config/default      设置默认厂商
PUT    /api/ai/provider-config/:id          更新厂商配置
DELETE /api/ai/provider-config/:id          删除厂商配置
PUT    /api/ai/provider-config/params       更新模型参数
POST   /api/ai/provider-config/test         测试厂商连接
GET    /api/ai/provider-config/export       导出配置
POST   /api/ai/provider-config/import       导入配置
```

## 前端使用

### 1. 加载厂商配置

```typescript
import { useAIStore } from '@/stores/ai'

const aiStore = useAIStore()
await aiStore.loadProviderConfig()
```

### 2. 切换厂商

```typescript
await aiStore.setProvider('openai')
// 自动同步 apiEndpoint 和 currentModel
```

### 3. 保存厂商 API Key

```typescript
await aiStore.saveProviderKeyConfig('openai', {
  apiKey: 'sk-xxx',
  apiEndpoint: 'https://api.openai.com/v1',
  model: 'gpt-4o',
  enabled: true
})
```

### 4. 测试连接

```typescript
const result = await aiStore.testProviderConnection(
  'openai',
  'sk-xxx',
  'https://api.openai.com/v1',
  'gpt-4o'
)
console.log(result.success, result.message)
```

## 新增厂商适配器开发指南

### 步骤 1：判断厂商类型

首先判断目标厂商是否兼容 OpenAI 格式：

- **兼容 OpenAI 格式**（多数国内厂商）：继承 `OpenAICompatibleAdapter`，只需覆写 `providerId` 和 `getProviderConfig()`
- **不兼容 OpenAI 格式**：实现 `IAIAdapter` 接口或继承 `BaseAIAdapter`

### 步骤 2：创建适配器文件

在 `electron/src/main/server/modules/ai-proxy/adapters/` 下创建 `{provider}.adapter.ts`。

#### 示例：兼容 OpenAI 格式的厂商

```typescript
import { OpenAICompatibleAdapter } from './openai-compatible.adapter'
import type { ProviderId, ProviderConfig } from '../types'

export class MyProviderAdapter extends OpenAICompatibleAdapter {
  readonly providerId: ProviderId = 'custom'

  getProviderConfig(): ProviderConfig {
    return {
      id: 'custom',
      name: 'My Provider',
      defaultEndpoint: 'https://api.my-provider.com/v1',
      defaultModel: 'my-model-v1',
      availableModels: [
        { label: 'My Model v1', value: 'my-model-v1' }
      ],
      supportsThinking: false,
      supportsTools: true,
      openaiCompatible: true,
      docsUrl: 'https://docs.my-provider.com'
    }
  }
}
```

#### 示例：不兼容 OpenAI 格式的厂商

```typescript
import { BaseAIAdapter } from '../adapter.interface'
import type {
  UnifiedChatRequest, UnifiedChatResponse, UnifiedStreamChunk,
  ProviderId, ProviderConfig, AdapterCapabilities
} from '../types'

export class MyCustomAdapter extends BaseAIAdapter {
  readonly providerId: ProviderId = 'custom'

  async chat(request: UnifiedChatRequest): Promise<UnifiedChatResponse> {
    // 1. 转换统一请求为厂商格式
    // 2. 调用厂商 API
    // 3. 转换厂商响应为统一格式
    // 4. 错误处理使用 this.toUnifiedError(error, statusCode)
  }

  async *chatStream(request: UnifiedChatRequest): AsyncIterable<UnifiedStreamChunk> {
    // 流式实现
  }

  getProviderConfig(): ProviderConfig { /* ... */ }
  getCapabilities(): AdapterCapabilities { /* ... */ }
}
```

### 步骤 3：注册适配器

在 `adapters/index.ts` 中添加：

```typescript
import { MyProviderAdapter } from './my-provider.adapter'

export const BUILTIN_ADAPTERS: Record<ProviderId, AdapterConstructor> = {
  // ... 现有适配器
  custom: MyProviderAdapter
}
```

### 步骤 4：更新类型定义

在 `types.ts` 的 `ProviderId` 类型中添加新厂商标识：

```typescript
export type ProviderId =
  | 'openai' | 'anthropic' | 'gemini'
  // ...
  | 'my-provider'  // 新增
```

### 步骤 5：更新端点推断（可选）

在 `ai-adapter.service.ts` 的 `inferProviderFromEndpoint` 中添加端点匹配规则：

```typescript
if (endpoint.includes('my-provider.com')) return 'my-provider'
```

## 测试

### 运行单元测试

```bash
# 编译
npm run build:server

# 运行测试
node out/server/modules/ai-proxy/adapters/__tests__/adapters.test.js
```

### 测试覆盖范围

- ✅ OpenAI 兼容适配器：消息转换、响应解析、流式 chunk 解析
- ✅ Anthropic 适配器：system 提取、tool_result 转换、thinking 解析
- ✅ Gemini 适配器：contents 结构转换、functionCall 解析
- ✅ 思考链输出解析
- ✅ 错误分类（401/429/500/网络错误）
- ✅ 适配器注册表（注册、单例、列表）

## 文件结构

```
electron/src/main/server/modules/ai-proxy/
├── types.ts                          # 统一类型定义
├── adapter.interface.ts              # 适配器抽象接口 IAIAdapter + BaseAIAdapter
├── adapter.registry.ts               # 适配器注册表 AdapterRegistry
├── ai-adapter.service.ts             # 适配器服务（解析、调用）
├── ai-provider-config.service.ts     # 厂商配置管理服务
├── ai-provider-config.controller.ts  # 厂商配置 CRUD 接口
├── ai-proxy.controller.ts            # AI 对话接口（流式/非流式）
├── ai-proxy.module.ts                # 模块定义
├── adapters/
│   ├── index.ts                      # 适配器统一导出与注册
│   ├── openai-compatible.adapter.ts  # OpenAI 兼容适配器基类
│   ├── openai.adapter.ts             # OpenAI 官方
│   ├── anthropic.adapter.ts          # Anthropic Claude
│   ├── gemini.adapter.ts             # Google Gemini
│   ├── deepseek.adapter.ts           # DeepSeek
│   ├── qwen.adapter.ts               # 通义千问
│   ├── wenxin.adapter.ts             # 文心一言
│   ├── zhipu.adapter.ts              # 智谱 GLM
│   ├── moonshot.adapter.ts           # 月之暗面 Kimi
│   ├── agnes.adapter.ts              # Agnes AI（默认）
│   └── __tests__/
│       └── adapters.test.ts          # 单元测试
└── ADAPTER.md                        # 本文档
```
