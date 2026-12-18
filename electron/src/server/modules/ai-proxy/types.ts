/**
 * 统一大模型 API 适配层类型定义
 *
 * 设计原则：
 * 1. 以 OpenAI Chat Completions 格式为事实标准（国内厂商基本兼容）
 * 2. 扩展 reasoning_content 字段统一思考链输出
 * 3. 统一工具调用格式（function calling）
 * 4. 统一流式 chunk 格式，屏蔽各厂商差异
 */

// ==================== 基础类型 ====================

/** 角色类型 */
export type UnifiedRole = 'system' | 'user' | 'assistant' | 'tool'

/** 厂商标识 */
export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'qwen' // 通义千问
  | 'wenxin' // 文心一言
  | 'deepseek'
  | 'zhipu' // 智谱 GLM
  | 'moonshot' // 月之暗面 Kimi
  | 'openmodel' // OpenModel 聚合网关（Anthropic Messages API 格式）
  | 'agnes' // Agnes AI（默认）
  | 'custom' // 自定义兼容 OpenAI 格式

/** 工具调用函数定义 */
export interface UnifiedToolFunction {
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** 工具定义 */
export interface UnifiedTool {
  type: 'function'
  function: UnifiedToolFunction
}

/** 工具调用请求（assistant 发起） */
export interface UnifiedToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

// ==================== 统一消息格式 ====================

/**
 * 统一消息格式
 * 兼容 OpenAI / Claude / Gemini
 * - system 消息：role='system'，content 为系统提示词
 * - user 消息：role='user'，content 为用户输入
 * - assistant 消息：role='assistant'，content 为回复内容，可含 tool_calls
 * - tool 消息：role='tool'，content 为工具执行结果，含 tool_call_id
 */
export interface UnifiedMessage {
  role: UnifiedRole
  content: string
  /** assistant 消息携带的工具调用 */
  tool_calls?: UnifiedToolCall[]
  /** tool 消息对应的工具调用 ID */
  tool_call_id?: string
}

// ==================== 统一请求参数 ====================

/** 思考链配置 */
export interface ThinkingConfig {
  /** 是否启用思考链 */
  enabled: boolean
  /** 思考预算（token 数，Claude/Gemini 使用） */
  budgetTokens?: number
  /** 推理强度（OpenAI reasoning models 使用：low/medium/high） */
  effort?: 'low' | 'medium' | 'high'
}

/** 统一请求参数 */
export interface UnifiedChatRequest {
  /** API Key */
  apiKey: string
  /** API 端点（不含 /chat/completions 等路径后缀） */
  apiEndpoint: string
  /** 模型名称 */
  model: string
  /** 消息列表 */
  messages: UnifiedMessage[]
  /** 工具定义列表 */
  tools?: UnifiedTool[]
  /** 工具选择策略：'auto' | 'none' | 'required' | { type: 'function', function: { name: string } } */
  toolChoice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } }
  /** 是否流式响应 */
  stream?: boolean
  /** 思考链配置 */
  thinking?: ThinkingConfig
  /** 温度参数 */
  temperature?: number
  /** 最大输出 token 数 */
  maxTokens?: number
  /** 超时时间（毫秒） */
  timeout?: number
  /** 中止信号 */
  abortSignal?: AbortSignal
}

// ==================== 统一响应格式 ====================

/** token 使用统计 */
export interface UnifiedUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** 完成原因 */
export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'error'

/** 统一非流式响应 */
export interface UnifiedChatResponse {
  /** 回复文本内容 */
  content: string
  /** 思考链内容（reasoning_content） */
  reasoning?: string
  /** 工具调用列表 */
  toolCalls?: UnifiedToolCall[]
  /** 完成原因 */
  finishReason: FinishReason
  /** token 使用统计 */
  usage?: UnifiedUsage
  /** 原始响应（调试用） */
  raw?: unknown
}

// ==================== 统一流式 chunk ====================

/**
 * 统一流式 chunk
 * 每个 chunk 只包含增量内容，字段可选
 */
export interface UnifiedStreamChunk {
  /** 增量文本内容 */
  content?: string
  /** 增量思考链内容 */
  reasoning?: string
  /** 工具调用增量（首个 chunk 含 id 和 name，后续只含 arguments 增量） */
  toolCall?: {
    index: number
    id?: string
    name?: string
    argumentsDelta?: string
  }
  /** 完成原因（仅最后一个 chunk） */
  finishReason?: FinishReason
  /** token 使用统计（仅最后一个 chunk） */
  usage?: UnifiedUsage
  /** 错误信息（流式过程中发生错误） */
  error?: UnifiedAIError
}

// ==================== 统一错误处理 ====================

/** 错误类型枚举 */
export type AIErrorType =
  | 'auth' // 认证失败 (401)
  | 'rate_limit' // 限流 (429)
  | 'invalid_request' // 请求参数错误 (400)
  | 'server_error' // 服务端错误 (5xx)
  | 'timeout' // 请求超时
  | 'network' // 网络错误
  | 'aborted' // 用户中止
  | 'unknown' // 未知错误

/** 统一错误 */
export interface UnifiedAIError {
  type: AIErrorType
  message: string
  /** HTTP 状态码 */
  statusCode?: number
  /** 原始错误对象 */
  raw?: unknown
}

// ==================== 厂商配置 ====================

/** 厂商默认配置 */
export interface ProviderConfig {
  /** 厂商标识 */
  id: ProviderId
  /** 厂商显示名称 */
  name: string
  /** 默认 API 端点 */
  defaultEndpoint: string
  /** 默认模型 */
  defaultModel: string
  /** 可用模型列表 */
  availableModels: Array<{ label: string; value: string }>
  /** 是否支持思考链 */
  supportsThinking: boolean
  /** 是否支持工具调用 */
  supportsTools: boolean
  /** 是否兼容 OpenAI 格式（直接透传，无需转换） */
  openaiCompatible: boolean
  /** 文档链接 */
  docsUrl?: string
}

// ==================== 适配器能力描述 ====================

/** 适配器能力声明 */
export interface AdapterCapabilities {
  /** 支持流式响应 */
  streaming: boolean
  /** 支持思考链 */
  thinking: boolean
  /** 支持工具调用 */
  toolCalling: boolean
  /** 支持系统消息 */
  systemMessage: boolean
  /** 支持多模态（图片输入） */
  multimodal: boolean
  /** 最大上下文长度 */
  maxContextLength?: number
}

// ==================== 模型参数配置 ====================

/** 模型参数配置（全局通用） */
export interface ModelParams {
  /** 温度参数 */
  temperature?: number
  /** 最大输出 token 数 */
  maxTokens?: number
  /** Top-P 采样 */
  topP?: number
  /** 是否启用思考链 */
  enableThinking?: boolean
}
