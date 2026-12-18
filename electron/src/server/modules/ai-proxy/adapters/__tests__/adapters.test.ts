/**
 * AI 适配层单元测试
 *
 * 使用 Node.js 内置 assert 模块，无需安装测试框架
 * 运行方式：编译后执行 node out/server/modules/ai-proxy/adapters/__tests__/adapters.test.js
 *
 * 测试范围：
 * 1. OpenAI 兼容适配器：消息转换、响应解析、流式 chunk 解析
 * 2. Anthropic 适配器：消息转换（system 提取、tool_result）、响应解析、流式事件解析
 * 3. Gemini 适配器：消息转换（contents 结构）、响应解析、流式 chunk 解析
 * 4. 思考链输出解析
 * 5. 错误处理与分类
 * 6. 适配器注册表
 */

import assert from 'node:assert'
import { OpenAICompatibleAdapter } from '../openai-compatible.adapter'
import { AnthropicAdapter } from '../anthropic.adapter'
import { GeminiAdapter } from '../gemini.adapter'
import { AdapterRegistry } from '../../adapter.registry'
import { BUILTIN_ADAPTERS } from '../index'
import type { UnifiedMessage, UnifiedChatRequest } from '../../types'

// ==================== 测试工具 ====================

let passedCount = 0
let failedCount = 0

function test(name: string, fn: () => void): void {
  try {
    fn()
    passedCount++
    console.log(`  ✅ ${name}`)
  } catch (error) {
    failedCount++
    console.error(`  ❌ ${name}`)
    console.error(`     ${(error as Error).message}`)
  }
}

// ==================== 测试用的适配器子类 ====================

/** 测试用 OpenAI 兼容适配器（暴露受保护方法） */
class TestableOpenAIAdapter extends OpenAICompatibleAdapter {
  readonly providerId = 'custom' as const
  getProviderConfig() {
    return {
      id: 'custom' as const,
      name: 'Test',
      defaultEndpoint: 'https://test.example.com/v1',
      defaultModel: 'test-model',
      availableModels: [{ label: 'Test', value: 'test-model' }],
      supportsThinking: true,
      supportsTools: true,
      openaiCompatible: true
    }
  }

  // 暴露受保护方法用于测试
  public testConvertMessages(messages: UnifiedMessage[]) {
    return this.convertMessages(messages)
  }
  public testParseResponse(data: unknown) {
    return this.parseResponse(data)
  }
  public testParseStreamChunk(data: unknown) {
    return this.parseStreamChunk(data)
  }
  public testBuildRequestBody(request: UnifiedChatRequest) {
    return this.buildRequestBody(request)
  }
}

/** 测试用 Anthropic 适配器 */
class TestableAnthropicAdapter extends AnthropicAdapter {
  public testConvertMessages(messages: UnifiedMessage[]) {
    return this.convertMessages(messages)
  }
  public testParseResponse(data: unknown) {
    return this.parseResponse(data)
  }
  public testBuildRequestBody(request: UnifiedChatRequest) {
    return this.buildRequestBody(request)
  }
}

/** 测试用 Gemini 适配器 */
class TestableGeminiAdapter extends GeminiAdapter {
  public testConvertMessages(messages: UnifiedMessage[]) {
    return this.convertMessages(messages)
  }
  public testParseResponse(data: unknown) {
    return this.parseResponse(data)
  }
  public testBuildRequestBody(request: UnifiedChatRequest) {
    return this.buildRequestBody(request)
  }
}

// ==================== 测试用例 ====================

console.log('\n🧪 AI 适配层单元测试\n')

// ---------- 1. OpenAI 兼容适配器 ----------
console.log('📦 OpenAI 兼容适配器')

test('消息转换：基本消息透传', () => {
  const adapter = new TestableOpenAIAdapter()
  const messages: UnifiedMessage[] = [
    { role: 'system', content: '你是助手' },
    { role: 'user', content: '你好' }
  ]
  const result = adapter.testConvertMessages(messages)
  assert.strictEqual(result.length, 2)
  assert.strictEqual(result[0].role, 'system')
  assert.strictEqual(result[0].content, '你是助手')
  assert.strictEqual(result[1].role, 'user')
  assert.strictEqual(result[1].content, '你好')
})

test('消息转换：assistant 含 tool_calls', () => {
  const adapter = new TestableOpenAIAdapter()
  const messages: UnifiedMessage[] = [
    {
      role: 'assistant',
      content: '调用工具',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'get_weather', arguments: '{"city":"北京"}' }
        }
      ]
    }
  ]
  const result = adapter.testConvertMessages(messages)
  assert.strictEqual(result[0].tool_calls?.length, 1)
  assert.strictEqual(result[0].tool_calls?.[0].function.name, 'get_weather')
})

test('响应解析：基本文本响应', () => {
  const adapter = new TestableOpenAIAdapter()
  const data = {
    choices: [
      {
        message: { content: '你好', role: 'assistant' },
        finish_reason: 'stop'
      }
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
  }
  const result = adapter.testParseResponse(data)
  assert.strictEqual(result.content, '你好')
  assert.strictEqual(result.finishReason, 'stop')
  assert.strictEqual(result.usage?.totalTokens, 15)
})

test('响应解析：思考链 reasoning_content', () => {
  const adapter = new TestableOpenAIAdapter()
  const data = {
    choices: [
      {
        message: {
          content: '答案是 42',
          reasoning_content: '让我思考一下...',
          role: 'assistant'
        },
        finish_reason: 'stop'
      }
    ]
  }
  const result = adapter.testParseResponse(data)
  assert.strictEqual(result.content, '答案是 42')
  assert.strictEqual(result.reasoning, '让我思考一下...')
})

test('响应解析：工具调用', () => {
  const adapter = new TestableOpenAIAdapter()
  const data = {
    choices: [
      {
        message: {
          content: '',
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'get_weather', arguments: '{"city":"北京"}' }
            }
          ],
          role: 'assistant'
        },
        finish_reason: 'tool_calls'
      }
    ]
  }
  const result = adapter.testParseResponse(data)
  assert.strictEqual(result.toolCalls?.length, 1)
  assert.strictEqual(result.toolCalls?.[0].function.name, 'get_weather')
  assert.strictEqual(result.finishReason, 'tool_calls')
})

test('流式 chunk 解析：文本内容', () => {
  const adapter = new TestableOpenAIAdapter()
  const data = {
    choices: [{ delta: { content: '你好' } }]
  }
  const result = adapter.testParseStreamChunk(data)
  assert.strictEqual(result?.content, '你好')
})

test('流式 chunk 解析：思考链内容', () => {
  const adapter = new TestableOpenAIAdapter()
  const data = {
    choices: [{ delta: { reasoning_content: '思考中...' } }]
  }
  const result = adapter.testParseStreamChunk(data)
  assert.strictEqual(result?.reasoning, '思考中...')
})

test('流式 chunk 解析：工具调用增量', () => {
  const adapter = new TestableOpenAIAdapter()
  const data = {
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              function: { name: 'get_weather', arguments: '{"city"' }
            }
          ]
        }
      }
    ]
  }
  const result = adapter.testParseStreamChunk(data)
  assert.strictEqual(result?.toolCall?.index, 0)
  assert.strictEqual(result?.toolCall?.id, 'call_1')
  assert.strictEqual(result?.toolCall?.name, 'get_weather')
})

test('请求体构建：思考链配置', () => {
  const adapter = new TestableOpenAIAdapter()
  const request: UnifiedChatRequest = {
    apiKey: 'test-key',
    apiEndpoint: 'https://test.example.com/v1',
    model: 'test-model',
    messages: [{ role: 'user', content: '你好' }],
    thinking: { enabled: true, effort: 'medium' }
  }
  const body = adapter.testBuildRequestBody(request)
  assert.strictEqual(body.chat_template_kwargs?.enable_thinking, true)
  assert.strictEqual(body.reasoning?.effort, 'medium')
})

// ---------- 2. Anthropic 适配器 ----------
console.log('\n📦 Anthropic 适配器')

test('消息转换：system 提取为顶层字段', () => {
  const adapter = new TestableAnthropicAdapter()
  const messages: UnifiedMessage[] = [
    { role: 'system', content: '你是助手' },
    { role: 'user', content: '你好' }
  ]
  const result = adapter.testConvertMessages(messages)
  assert.strictEqual(result.system, '你是助手')
  assert.strictEqual(result.messages.length, 1)
  assert.strictEqual(result.messages[0].role, 'user')
})

test('消息转换：tool 消息转换为 tool_result', () => {
  const adapter = new TestableAnthropicAdapter()
  const messages: UnifiedMessage[] = [
    { role: 'tool', content: '工具结果', tool_call_id: 'call_1' }
  ]
  const result = adapter.testConvertMessages(messages)
  assert.strictEqual(result.messages.length, 1)
  assert.strictEqual(result.messages[0].role, 'user')
  // content 应为 tool_result 数组
  const content = result.messages[0].content as Array<{ type: string; tool_use_id: string }>
  assert.strictEqual(content[0].type, 'tool_result')
  assert.strictEqual(content[0].tool_use_id, 'call_1')
})

test('消息转换：assistant tool_calls 转换为 tool_use', () => {
  const adapter = new TestableAnthropicAdapter()
  const messages: UnifiedMessage[] = [
    {
      role: 'assistant',
      content: '调用工具',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'get_weather', arguments: '{"city":"北京"}' }
        }
      ]
    }
  ]
  const result = adapter.testConvertMessages(messages)
  const content = result.messages[0].content as Array<{ type: string; name?: string; input?: unknown }>
  assert.strictEqual(content.length, 2) // text + tool_use
  assert.strictEqual(content[0].type, 'text')
  assert.strictEqual(content[1].type, 'tool_use')
  assert.strictEqual(content[1].name, 'get_weather')
  assert.deepStrictEqual(content[1].input, { city: '北京' })
})

test('响应解析：text + thinking content blocks', () => {
  const adapter = new TestableAnthropicAdapter()
  const data = {
    content: [
      { type: 'thinking', thinking: '思考过程...' },
      { type: 'text', text: '你好' }
    ],
    stop_reason: 'end_turn',
    usage: { input_tokens: 10, output_tokens: 5 }
  }
  const result = adapter.testParseResponse(data)
  assert.strictEqual(result.content, '你好')
  assert.strictEqual(result.reasoning, '思考过程...')
  assert.strictEqual(result.finishReason, 'stop')
  assert.strictEqual(result.usage?.totalTokens, 15)
})

test('响应解析：tool_use content block', () => {
  const adapter = new TestableAnthropicAdapter()
  const data = {
    content: [
      { type: 'text', text: '查询天气' },
      { type: 'tool_use', id: 'call_1', name: 'get_weather', input: { city: '北京' } }
    ],
    stop_reason: 'tool_use'
  }
  const result = adapter.testParseResponse(data)
  assert.strictEqual(result.toolCalls?.length, 1)
  assert.strictEqual(result.toolCalls?.[0].id, 'call_1')
  assert.strictEqual(result.toolCalls?.[0].function.name, 'get_weather')
  assert.strictEqual(result.toolCalls?.[0].function.arguments, '{"city":"北京"}')
  assert.strictEqual(result.finishReason, 'tool_calls')
})

test('请求体构建：thinking 配置', () => {
  const adapter = new TestableAnthropicAdapter()
  const request: UnifiedChatRequest = {
    apiKey: 'test-key',
    apiEndpoint: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5-20250929',
    messages: [{ role: 'user', content: '你好' }],
    thinking: { enabled: true, budgetTokens: 2048 }
  }
  const body = adapter.testBuildRequestBody(request)
  assert.strictEqual(body.thinking?.type, 'enabled')
  assert.strictEqual(body.thinking?.budget_tokens, 2048)
})

// ---------- 3. Gemini 适配器 ----------
console.log('\n📦 Gemini 适配器')

test('消息转换：system 提取为 systemInstruction', () => {
  const adapter = new TestableGeminiAdapter()
  const messages: UnifiedMessage[] = [
    { role: 'system', content: '你是助手' },
    { role: 'user', content: '你好' }
  ]
  const result = adapter.testConvertMessages(messages)
  assert.strictEqual(result.systemInstruction, '你是助手')
  assert.strictEqual(result.contents.length, 1)
  assert.strictEqual(result.contents[0].role, 'user')
  assert.strictEqual(result.contents[0].parts[0].text, '你好')
})

test('消息转换：assistant tool_calls 转换为 functionCall', () => {
  const adapter = new TestableGeminiAdapter()
  const messages: UnifiedMessage[] = [
    {
      role: 'assistant',
      content: '查询天气',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'get_weather', arguments: '{"city":"北京"}' }
        }
      ]
    }
  ]
  const result = adapter.testConvertMessages(messages)
  assert.strictEqual(result.contents[0].role, 'model')
  assert.strictEqual(result.contents[0].parts.length, 2) // text + functionCall
  assert.strictEqual(result.contents[0].parts[0].text, '查询天气')
  assert.strictEqual(result.contents[0].parts[1].functionCall?.name, 'get_weather')
  assert.deepStrictEqual(result.contents[0].parts[1].functionCall?.args, { city: '北京' })
})

test('响应解析：text + functionCall', () => {
  const adapter = new TestableGeminiAdapter()
  const data = {
    candidates: [
      {
        content: {
          parts: [
            { text: '查询天气' },
            { functionCall: { name: 'get_weather', args: { city: '北京' } } }
          ]
        },
        finishReason: 'STOP'
      }
    ],
    usageMetadata: {
      promptTokenCount: 10,
      candidatesTokenCount: 5,
      totalTokenCount: 15
    }
  }
  const result = adapter.testParseResponse(data)
  assert.strictEqual(result.content, '查询天气')
  assert.strictEqual(result.toolCalls?.length, 1)
  assert.strictEqual(result.toolCalls?.[0].function.name, 'get_weather')
  assert.strictEqual(result.finishReason, 'stop')
  assert.strictEqual(result.usage?.totalTokens, 15)
})

test('请求体构建：thinkingConfig', () => {
  const adapter = new TestableGeminiAdapter()
  const request: UnifiedChatRequest = {
    apiKey: 'test-key',
    apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.0-flash',
    messages: [{ role: 'user', content: '你好' }],
    thinking: { enabled: true, budgetTokens: 1024 }
  }
  const body = adapter.testBuildRequestBody(request)
  assert.strictEqual(body.generationConfig?.thinkingConfig?.includeThoughts, true)
  assert.strictEqual(body.generationConfig?.thinkingConfig?.thinkingBudget, 1024)
})

// ---------- 4. 适配器注册表 ----------
console.log('\n📦 适配器注册表')

test('注册所有内置适配器', () => {
  const registry = new AdapterRegistry()
  registry.registerAll(BUILTIN_ADAPTERS)
  const ids = registry.listProviderIds()
  assert.ok(ids.includes('openai'))
  assert.ok(ids.includes('anthropic'))
  assert.ok(ids.includes('gemini'))
  assert.ok(ids.includes('deepseek'))
  assert.ok(ids.includes('qwen'))
  assert.ok(ids.includes('agnes'))
  assert.ok(ids.length >= 9)
})

test('获取适配器实例（单例）', () => {
  const registry = new AdapterRegistry()
  registry.registerAll(BUILTIN_ADAPTERS)
  const adapter1 = registry.getAdapter('openai')
  const adapter2 = registry.getAdapter('openai')
  assert.ok(adapter1)
  assert.ok(adapter2)
  assert.strictEqual(adapter1, adapter2) // 同一实例
})

test('列出所有厂商配置', () => {
  const registry = new AdapterRegistry()
  registry.registerAll(BUILTIN_ADAPTERS)
  const configs = registry.listProviderConfigs()
  assert.ok(configs.length >= 9)
  const openai = configs.find(c => c.id === 'openai')
  assert.ok(openai)
  assert.strictEqual(openai.name, 'OpenAI')
  assert.strictEqual(openai.openaiCompatible, true)
})

// ---------- 5. 错误处理 ----------
console.log('\n📦 错误处理')

test('错误分类：401 认证失败', () => {
  const adapter = new TestableOpenAIAdapter()
  const error = (adapter as unknown as { toUnifiedError: (e: unknown, code?: number) => unknown }).toUnifiedError(new Error('Unauthorized'), 401) as { type: string; message: string }
  assert.strictEqual(error.type, 'auth')
})

test('错误分类：429 限流', () => {
  const adapter = new TestableOpenAIAdapter()
  const error = (adapter as unknown as { toUnifiedError: (e: unknown, code?: number) => unknown }).toUnifiedError(new Error('Too Many Requests'), 429) as { type: string }
  assert.strictEqual(error.type, 'rate_limit')
})

test('错误分类：500 服务端错误', () => {
  const adapter = new TestableOpenAIAdapter()
  const error = (adapter as unknown as { toUnifiedError: (e: unknown, code?: number) => unknown }).toUnifiedError(new Error('Internal Server Error'), 500) as { type: string }
  assert.strictEqual(error.type, 'server_error')
})

test('错误分类：网络错误', () => {
  const adapter = new TestableOpenAIAdapter()
  const error = (adapter as unknown as { toUnifiedError: (e: unknown, code?: number) => unknown }).toUnifiedError(new Error('ECONNREFUSED')) as { type: string }
  assert.strictEqual(error.type, 'network')
})

// ==================== 测试结果汇总 ====================

console.log('\n========================================')
console.log(`✅ 通过: ${passedCount}  ❌ 失败: ${failedCount}`)
console.log('========================================\n')

if (failedCount > 0) {
  process.exit(1)
}
