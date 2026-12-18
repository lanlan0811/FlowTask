import { defineStore } from 'pinia'
import { useTaskStore } from './task'
import { useRequestLogStore } from './request-log'
import { useNotificationStore } from './notification'
import { getApiBaseUrl } from '@/api/base'
import {
  type ToolCall,
  type ToolResult,
  getToolSchemas,
  TOOL_MAP,
  TOOL_ASK_CLARIFICATION,
  TOOL_CREATE_TASK,
  isToolRequireConfirmation
} from './tools'
import {
  type SimpleMessage,
  shouldCompressHistory,
  buildCompressionMessages,
  parseCompressionSummary,
  buildCompressedMessages,
  buildFocusNodeInjection,
  estimateMessagesTokens,
  COMPRESSION_CONFIG
} from '@/utils/contextCompression'

// ===== 附件类型 =====
export interface Attachment {
  id: string
  name: string
  size: number
  type: string // 'text' | 'word' | 'excel' | 'powerpoint' | 'image' | 'unknown'
  mimeType: string
  content: string // 文本内容或 base64 data URL
  previewUrl?: string // 图片预览 URL
  status: 'pending' | 'parsing' | 'ready' | 'error'
  error?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  timestamp: number
  tool_calls?: ToolCall[]
  tool_call_id?: string
  question?: QuestionData
  attachments?: Attachment[] // 用户消息中携带的附件
  reasoning?: string // AI 思考过程内容（reasoning_content）
  reasoningStreaming?: boolean // 是否正在流式接收思考内容
}

export interface QuestionOption {
  id: string
  label: string
  multiple?: boolean
}

export interface QuestionData {
  question: string
  options: QuestionOption[]
  allowMultiple: boolean
  selectedOptions: string[]
  customInput?: string
  answered?: boolean
  answerText?: string
  continueFollowup?: boolean
}

/** 任务树节点（用于确认卡片的树形展示） */
export interface SubtaskNode {
  id: string
  title: string
  children: SubtaskNode[]
}

/** 待确认的创建任务（Human-in-the-Loop 拦截） */
export interface PendingCreateTask {
  toolCallId: string
  args: Record<string, unknown>
  messageId: string // 触发拦截的 assistant 消息 ID
  parsedSubtasks: SubtaskNode[] // 解析后的树形子任务列表
}

/**
 * 待确认的通用工具调用（A6.1 二次确认机制）
 *
 * 用于 create_task 之外的写操作（update_task_progress、create/update/delete_brainstorm_node、
 * batch_create_brainstorm_nodes）。AI 先口头复述内容，用户确认后再执行。
 */
export interface PendingToolConfirmation {
  toolCallId: string
  toolName: string // 工具名称（如 update_task_progress）
  args: Record<string, unknown> // 工具参数
  messageId: string // 触发拦截的 assistant 消息 ID
  /** 简短复述文本（AI 口头复述给用户的内容，显示在确认卡片上） */
  summary: string
}

/** 待澄清的提问（Tool Call 拦截，等待用户回答） */
export interface PendingClarify {
  toolCallId: string
  messageId: string // 显示问题的 assistant 消息 ID
  clarifyRound: number // 当前澄清轮次
}

/** 对话模式：拆解 / 风暴 */
export type ChatMode = 'decompose' | 'brainstorm'

/** 风暴子模式：拓展细化 / 多方案对比 / 风险补全 */
export type BrainstormMode = 'expand_refine' | 'multi_compare' | 'risk_complete'

/** 持久化的对话历史记录 */
export interface Conversation {
  id: string
  title: string
  messages: ChatMessage[]
  mode: ChatMode
  brainstormMode?: BrainstormMode
  createdAt: string
  updatedAt: string
  // ===== A6.3：长对话上下文管理 =====
  /** 对话历史摘要（达到压缩阈值后异步生成，替代早期消息） */
  summary?: string
  /** 摘要覆盖到的消息索引（不含此索引及之后的消息） */
  summaryUpToIndex?: number
  /** 摘要生成的时间戳（ISO 字符串），用于判断是否需要重新生成 */
  summaryGeneratedAt?: string
}

/** 默认最大允许的澄清轮次 */
const DEFAULT_MAX_CLARIFY_ROUNDS = 20

/** 单个父任务下允许的最大子任务数 */
const MAX_SUBTASKS = 10

const STORAGE_KEYS = {
  apiKey: 'ai-api-key',
  maxClarifyRounds: 'ai-max-clarify-rounds',
  conversations: 'flowtask_conversations',
  currentConversationId: 'flowtask_current_conversation_id',
  chatMode: 'flowtask_chat_mode',
  brainstormMode: 'flowtask_brainstorm_mode'
}

/** 默认 Agnes AI 端点与模型（兜底用） */
const API_ENDPOINT = 'https://apihub.agnes-ai.com/v1'
const AI_MODEL = 'agnes-2.0-flash'

/** 厂商标识类型 */
export type ProviderId =
  | 'openai' | 'anthropic' | 'gemini' | 'qwen' | 'wenxin'
  | 'deepseek' | 'zhipu' | 'moonshot' | 'openmodel' | 'agnes' | 'custom'

/** 厂商配置（前端展示用，API Key 脱敏） */
export interface ProviderConfig {
  id: ProviderId
  name: string
  defaultEndpoint: string
  defaultModel: string
  availableModels: Array<{ label: string; value: string }>
  supportsThinking: boolean
  supportsTools: boolean
  openaiCompatible: boolean
  docsUrl?: string
}

/** 厂商 Key 配置（持久化存储） */
export interface ProviderKeyConfig {
  providerId: ProviderId
  apiKey: string
  apiEndpoint?: string
  model: string
  enabled: boolean
}

/** 模型参数配置 */
export interface ModelParams {
  temperature?: number
  maxTokens?: number
  topP?: number
  enableThinking?: boolean
}

/** 完整配置文件结构 */
export interface AiProviderConfig {
  defaultProvider: ProviderId
  providers: Record<string, ProviderKeyConfig>
  modelParams: ModelParams
  updatedAt: string
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8)
}

/** 默认欢迎消息（每个新对话的第一条 AI 消息） */
const WELCOME_MESSAGE = '你好！我是 FlowTask AI 助手，可以帮你管理任务。你可以让我：\n\n- **创建任务**：告诉我你要做什么，我会帮你创建父任务和子任务\n- **查询任务**：问我今天的待办、进行中的任务等\n- **拆解任务**：让我帮你把大任务拆成可执行的子步骤\n- **提供建议**：关于任务优先级、时间安排等\n\n有什么可以帮你的吗？'

/** 根据对话模式生成系统提示词 */
function buildSystemPrompt(mode: ChatMode, brainstormMode: BrainstormMode, taskSummary: string, maxClarifyRounds: number, continueFollowup: boolean): string {
  if (mode === 'brainstorm') {
    // 风暴模式：根据子模式使用不同提示词
    const subModeIntro: Record<BrainstormMode, string> = {
      expand_refine: `你正在「拓展细化」模式下工作。引导用户拓展和细化想法：
1. 帮用户从模糊想法中识别核心目标和关键维度
2. 围绕核心目标提出 3-5 个可拓展的方向
3. 对每个方向给出具体的细化建议（可执行步骤、所需资源、预期产出）
4. 主动追问用户的偏好与约束，逐步收敛到清晰方案
5. 必要时调用 create_task 将细化结果落地为可执行任务`,
      multi_compare: `你正在「多方案对比」模式下工作。生成多个方案并对比优劣：
1. 针对用户提出的目标，给出至少 3 个差异化的候选方案
2. 每个方案包含：核心思路、关键步骤、所需资源、潜在风险
3. 用表格或列表形式对比各方案在「成本/速度/风险/收益」上的优劣
4. 给出明确的推荐方案及推荐理由
5. 用户确认后调用 create_task 创建对应任务`,
      risk_complete: `你正在「风险补全」模式下工作。识别风险并补全遗漏点：
1. 分析用户描述中的潜在风险（技术、资源、时间、依赖等）
2. 列出 3-6 个关键风险点，并标注严重程度（高/中/低）
3. 针对每个风险给出应对策略和预防措施
4. 检查用户思路中的遗漏点，补全缺失的环节
5. 必要时调用 create_task 创建风险跟踪任务`
    }
    return `你是 FlowTask 智能任务管理助手，当前处于「风暴模式」。\n\n${subModeIntro[brainstormMode]}\n\n通用规则：\n1. 如果用户需求不明确，调用 ask_clarification 工具发起澄清提问\n2. 最多进行 ${maxClarifyRounds} 轮澄清追问\n3. 调用工具后，根据返回结果生成简洁友好的回答\n4. 不要编造数据，基于工具返回的事实回答${continueFollowup ? '\n5. 如果回答完后用户意图仍不明确，请用简洁的方式追问' : ''}\n${taskSummary}`
  }
  // 拆解模式（默认）
  return `你是 FlowTask 智能任务管理助手。你可以通过工具调用（Tool Call）来帮用户管理任务。\n\n规则：\n1. 当用户要求创建任务时，必须调用 create_task 工具，将所有相关内容作为子任务（subtasks）组织。subtasks 是嵌套数组格式：每个内层数组是一条从第一层子任务到叶子的路径链（如 ["需求分析", "用户调研"]），**不要包含主任务名称**，直接从第一级子任务开始。任意深度都支持。\n2. 优先采用广度分解策略：首次创建时最多生成 2 层嵌套（子任务 → 子子任务），先拆出高层次的大步骤，后续通过用户的「拆解」操作再进一步细化。不要一次性创建过深的链式嵌套。**特别注意：子子任务必须是多个平行的同级步骤**，正确的 subtasks 示例：\n   [["需求分析","用户调研"], ["需求分析","需求整理"], ["系统设计","架构设计"], ["系统设计","数据库设计"]]\n   ✅ 多个内层数组共享前缀 = 平行结构\n   ❌ 错误示例：[["需求分析","用户调研","设计问卷"]]（这是单链，不是平行）\n3. **创建任务时必须同时提供验收标准（acceptanceCriteria）**：根据任务内容生成 2-6 条具体、可检验的验收标准。每条验收标准应描述可明确判断任务完成与否的条件，避免模糊表述。示例：\n   - ✅ "用户调研覆盖至少 50 个样本，输出调研报告"\n   - ✅ "API 接口响应时间 < 200ms，通过压力测试"\n   - ❌ "做好用户调研"（太模糊）\n   - ❌ "完成任务"（无意义）\n4. 当用户要求查询任务时，必须调用 query_tasks 工具\n5. 当用户要求更新进度时，必须调用 update_task_progress 工具（先查询获取任务 ID）\n6. 当用户要求拆解任务时，先调用 decompose_task，然后再调用 create_task 创建（拆解时同样需要提供验收标准）\n7. 如果用户需求不明确、信息不足、存在歧义，必须先调用 ask_clarification 工具向用户发起澄清提问，而不是直接要求用户提供信息\n8. ask_clarification 工具的参数：title（清晰的问题标题）、options（3-5个互斥选项）、allowCustomInput（是否允许自定义）、reason（提问原因）\n9. 最多进行${maxClarifyRounds}轮澄清追问，${maxClarifyRounds}轮后基于已有信息继续执行\n10. 调用工具后，根据工具返回结果生成简洁友好的回答\n11. 不要编造数据，基于工具返回的事实回答\n12. 合理使用多层嵌套来组织子任务，不要将所有子任务都放在同一层级，应该根据任务的逻辑结构进行层层分解\n${continueFollowup ? '13. 如果回答完当前问题后用户意图仍不明确，请用简洁的方式追问，获取更多细节' : ''}\n${taskSummary}`
}

/** 将子任务嵌套数组解析为树形结构（合并相同前缀节点）
 *  [["学基础", "了解JSX", "学习组件"], ["学基础", "环境搭建", "安装Node"]]
 *  → { id, title:"学基础", children:[
 *      {id, title:"了解JSX", children:[{id, title:"学习组件", children:[]}]},
 *      {id, title:"环境搭建", children:[{id, title:"安装Node", children:[]}]}
 *    ]}
 *  每个父节点下最多 MAX_SUBTASKS 个子节点
 */
function parseSubtasks(subtaskArrays: (string | string[])[]): SubtaskNode[] {
  const roots: SubtaskNode[] = []
  // 用完整路径作为 key 追踪已创建的节点，支持合并相同前缀
  const pathMap = new Map<string, SubtaskNode>()

  const chains = subtaskArrays.slice(0, MAX_SUBTASKS)
  for (const item of chains) {
    // 兼容老格式：如果是字符串，按 → 分割
    const parts = Array.isArray(item)
      ? item.map(p => String(p).trim()).filter(Boolean)
      : String(item).split('→').map(p => p.trim()).filter(Boolean)
    if (parts.length === 0) continue

    // 找到或创建根节点
    let parentNode: SubtaskNode | undefined
    let currentPath = parts[0]

    if (pathMap.has(currentPath)) {
      parentNode = pathMap.get(currentPath)!
    } else {
      parentNode = { id: generateId(), title: parts[0], children: [] }
      pathMap.set(currentPath, parentNode)
      roots.push(parentNode)
    }

    // 逐级向下创建/复用节点
    for (let i = 1; i < parts.length; i++) {
      currentPath = currentPath + '→' + parts[i]

      let childNode: SubtaskNode | undefined
      if (pathMap.has(currentPath)) {
        childNode = pathMap.get(currentPath)!
      } else {
        childNode = { id: generateId(), title: parts[i], children: [] }
        pathMap.set(currentPath, childNode)
        // 限制每个父节点下最多 MAX_SUBTASKS 个直接子节点
        if (parentNode!.children.length < MAX_SUBTASKS) {
          parentNode!.children.push(childNode)
        }
      }
      parentNode = childNode
    }
  }

  return roots
}

function loadFromStorage(key: string, fallback: string): string {
  return localStorage.getItem(key) || fallback
}

function saveToStorage(key: string, value: string): void {
  localStorage.setItem(key, value)
}

// 兼容 Electron 桌面端和浏览器开发环境
// - Electron 中：通过 window.api.getServerPort() 获取端口
// - 浏览器中（如 agent-browser 测试时）：直接使用默认端口 3456
async function getServerPortSafe(): Promise<number | null> {
  if (typeof window !== 'undefined' && (window as any).api && typeof (window as any).api.getServerPort === 'function') {
    try {
      return await (window as any).api.getServerPort()
    } catch {
      return 3456
    }
  }
  return 3456
}

// ===== 对话历史持久化辅助函数 =====

/** 从 localStorage 加载对话历史列表 */
function loadConversationsFromStorage(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.conversations)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    // 基本字段校验，过滤掉损坏的记录
    return parsed.filter((c: unknown): c is Conversation => {
      if (typeof c !== 'object' || c === null) return false
      const obj = c as Record<string, unknown>
      return typeof obj.id === 'string' &&
        typeof obj.title === 'string' &&
        Array.isArray(obj.messages)
    })
  } catch {
    return []
  }
}

/** 保存对话历史列表到 localStorage */
function saveConversationsToStorage(conversations: Conversation[]): void {
  try {
    // 限制最多保留 50 条对话，避免 localStorage 溢出
    const trimmed = conversations.slice(0, 50)
    localStorage.setItem(STORAGE_KEYS.conversations, JSON.stringify(trimmed))
  } catch {
    // 存储失败（如空间不足）忽略，不影响主流程
  }
}

/** 序列化当前对话消息（清除不可序列化的字段，如 AbortController） */
function serializeMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map(m => ({
    id: m.id,
    role: m.role,
    content: m.content,
    timestamp: m.timestamp,
    tool_calls: m.tool_calls,
    tool_call_id: m.tool_call_id,
    question: m.question,
    attachments: m.attachments,
    reasoning: m.reasoning,
    // 不持久化 reasoningStreaming 标记
    reasoningStreaming: false
  }))
}

// ===== 流式播报回调（A0.4 流式播报流水线） =====
// 模块级回调变量，外部（如 AIChatView.vue）通过 setStreamCallbacks 注册，
// ai store 在 LLM 流式输出时触发回调，实现「LLM 输出 → 按句切分 → TTS 合成 → 播放」流水线。
// 使用模块级变量而非 state 字段，因为函数不适合放入 Pinia state（不可序列化）。
interface StreamCallbacks {
  /** LLM 流式输出开始（每轮对话调用一次） */
  onStreamStart?: () => void
  /** LLM 流式输出增量 chunk（content 文本片段） */
  onStreamChunk?: (chunk: string) => void
  /** LLM 流式输出结束（无论成功/失败/中止） */
  onStreamEnd?: () => void
}
let _streamCallbacks: StreamCallbacks = {}

export const useAIStore = defineStore('ai', {
  state: () => {
    // 从 localStorage 加载对话历史
    const savedConversations = loadConversationsFromStorage()
    const savedCurrentId = localStorage.getItem(STORAGE_KEYS.currentConversationId) || ''
    const savedChatMode = (localStorage.getItem(STORAGE_KEYS.chatMode) as ChatMode) || 'decompose'
    const savedBrainstormMode = (localStorage.getItem(STORAGE_KEYS.brainstormMode) as BrainstormMode) || 'expand_refine'

    // 确定当前对话：优先使用 savedCurrentId 对应的对话，否则取列表第一个，否则创建新对话
    let currentId = ''
    let currentMessages: ChatMessage[] = []
    if (savedConversations.length > 0) {
      const found = savedConversations.find(c => c.id === savedCurrentId)
      if (found) {
        currentId = found.id
        currentMessages = found.messages
      } else {
        currentId = savedConversations[0].id
        currentMessages = savedConversations[0].messages
      }
    }

    // 如果没有历史对话，创建一个新对话
    if (!currentId) {
      const newConv: Conversation = {
        id: generateId(),
        title: '新对话',
        messages: [{
          id: generateId(),
          role: 'assistant',
          content: WELCOME_MESSAGE,
          timestamp: Date.now()
        }],
        mode: savedChatMode,
        brainstormMode: savedBrainstormMode,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
      savedConversations.unshift(newConv)
      currentId = newConv.id
      currentMessages = newConv.messages
      saveConversationsToStorage(savedConversations)
      localStorage.setItem(STORAGE_KEYS.currentConversationId, currentId)
    }

    return {
      // 当前对话的消息列表（向后兼容：组件继续使用 conversations 作为当前消息）
      conversations: currentMessages as ChatMessage[],
      loading: false,
      apiKey: loadFromStorage(STORAGE_KEYS.apiKey, ''),
      apiEndpoint: API_ENDPOINT,
      currentModel: AI_MODEL,
      currentAttachments: [] as Attachment[], // 当前待发送的附件
      pendingCreateTask: null as PendingCreateTask | null,
      // ===== A6.1：通用工具二次确认状态 =====
      pendingToolConfirmation: null as PendingToolConfirmation | null,
      pendingClarify: null as PendingClarify | null,
      clarifyRound: 0,
      maxClarifyRounds: Number(loadFromStorage(STORAGE_KEYS.maxClarifyRounds, String(DEFAULT_MAX_CLARIFY_ROUNDS))),
      abortController: null as AbortController | null,
      _aborted: false,
      _timedOut: false,
      // ===== 新增：对话模式 =====
      chatMode: savedChatMode as ChatMode,
      brainstormMode: savedBrainstormMode as BrainstormMode,
      // ===== 新增：对话历史持久化 =====
      conversationList: savedConversations as Conversation[],
      currentConversationId: currentId,
      // ===== 新增：多厂商配置 =====
      providers: [] as ProviderConfig[],          // 后端返回的厂商元信息列表
      providerConfig: null as AiProviderConfig | null,  // 持久化配置（API Key 脱敏）
      currentProvider: (localStorage.getItem('ai-current-provider') || 'agnes') as ProviderId,
      modelParams: { enableThinking: true } as ModelParams,
      // ===== A5：对话摘要生成状态 =====
      /** 是否正在生成对话摘要（后台异步执行，不阻塞对话切换） */
      summarizingConversation: false,
      /** 已生成过摘要的对话 ID 集合（避免重复触发） */
      summarizedConversationIds: [] as string[],
      /** 摘要生成进度提示文本 */
      summaryStatusText: ''
    }
  },

  getters: {
    hasApiKey(state): boolean {
      return state.apiKey.trim().length > 0
    },
    /** 当前可用模型列表：优先返回当前厂商的模型列表，兜底返回 Agnes */
    availableModels(state): Array<{ label: string; value: string }> {
      const current = state.providers.find(p => p.id === state.currentProvider)
      if (current && current.availableModels.length > 0) {
        return current.availableModels
      }
      return [{ label: 'Agnes 2.0 Flash', value: AI_MODEL }]
    },
    /** 获取当前厂商配置 */
    currentProviderConfig(state): ProviderConfig | undefined {
      return state.providers.find(p => p.id === state.currentProvider)
    },
    /** 获取当前厂商的 Key 配置（脱敏） */
    currentProviderKeyConfig(state): ProviderKeyConfig | undefined {
      return state.providerConfig?.providers?.[state.currentProvider]
    }
  },

  actions: {
    // ===== 流式播报回调注册（A0.4 流式播报流水线） =====
    /**
     * 注册 LLM 流式输出回调
     * 外部（如 AIChatView.vue）通过此方法注册回调，实现流式 TTS 播报。
     * 传 null 清除回调。
     */
    setStreamCallbacks(callbacks: StreamCallbacks | null): void {
      _streamCallbacks = callbacks || {}
    },

    // ===== AI 请求封装（带 X-AI-Request 头） =====
    async aiRequest<T>(url: string, options?: RequestInit): Promise<T> {
      const baseURL = await getApiBaseUrl()
      const response = await fetch(`${baseURL}${url}`, {
        headers: {
          'Content-Type': 'application/json',
          'X-AI-Request': 'true',
          ...(options?.headers || {})
        },
        ...options
      })
      if (!response.ok) {
        const text = await response.text()
        throw new Error(`API Error ${response.status}: ${text}`)
      }
      return response.json()
    },

    // ===== 核心：AI 工具调用对话 =====
    async sendMessage(content: string, retries = 0, skipEmptyCheck = false, skipUserMsg = false, continueFollowup = false) {
      if (!this.apiKey.trim()) return

      // 发送新消息时清除待确认/待澄清状态
      this.pendingCreateTask = null
      this.pendingToolConfirmation = null
      this.pendingClarify = null
      this.clarifyRound = 0

      const readyAttachments = this.currentAttachments.filter(a => a.status === 'ready')

      let userMsgId = ''
      if (!skipUserMsg) {
        const userMsg: ChatMessage = {
          id: generateId(),
          role: 'user',
          content: content, // 仅显示用户输入文本，附件内容在发送给 AI 时由 _streamWithTools 追加
          timestamp: Date.now(),
          attachments: readyAttachments.length > 0 ? [...readyAttachments] : undefined
        }
        this.conversations.push(userMsg)
        userMsgId = userMsg.id

        // 如果当前对话标题还是默认的"新对话"，用用户消息内容更新标题
        const current = this.conversationList.find(c => c.id === this.currentConversationId)
        if (current && (current.title === '新对话' || !current.title)) {
          const text = content.trim().replace(/\s+/g, ' ')
          current.title = text.length > 20 ? text.slice(0, 20) + '...' : text
        }
      }

      // 清除待发送附件
      this.currentAttachments = []

      const assistantMsg: ChatMessage = { id: generateId(), role: 'assistant', content: '', timestamp: Date.now() }
      this.conversations.push(assistantMsg)
      const msgIndex = this.conversations.length - 1
      this.loading = true
      this._aborted = false
      this._timedOut = false
      this.abortController = new AbortController()

      // 设置请求超时（120 秒），超时时自动中止并显示提示
      const REQUEST_TIMEOUT_MS = 120000
      const timeoutId = setTimeout(() => {
        this._timedOut = true
        this.abortController?.abort()
      }, REQUEST_TIMEOUT_MS)

      try {
        // 触发流式播报开始回调（A0.4）
        _streamCallbacks.onStreamStart?.()
        await this._streamWithTools(msgIndex, continueFollowup)
      } catch (e: unknown) {
        // 请求超时：显示超时提示
        if (this._timedOut) {
          this.conversations[msgIndex].content = '⏱️ 请求超时，服务器未响应，请稍后重试'
          return
        }
        // 用户主动停止：不显示错误，保留已有内容，跳过空内容检查
        if (e instanceof DOMException && e.name === 'AbortError') {
          if (!this.conversations[msgIndex].content) {
            this.conversations[msgIndex].content = ''
          }
          return
        }
        // A6.2：错误识别 + 友好提示
        const errMsg = e instanceof Error ? e.message : '请求失败，请检查网络连接'

        // A6.2：HTTP 429 速率限制 - 指数退避重试（1s/2s）
        if (errMsg.includes('HTTP 429') && !skipEmptyCheck && retries < 2) {
          const backoffMs = Math.pow(2, retries) * 1000 // 1s, 2s
          this.conversations[msgIndex].content = `⏳ 请求过于频繁，${backoffMs / 1000} 秒后自动重试（第 ${retries + 1}/2 次）...`
          await new Promise(resolve => setTimeout(resolve, backoffMs))
          // 移除当前空白的 assistant 消息，重新发送
          this.conversations.splice(msgIndex, 1)
          return this.sendMessage(content, retries + 1, true, true, continueFollowup)
        }

        // 其他错误：显示错误信息到对话框
        this.conversations[msgIndex].content = `❌ ${errMsg}`
        if (!skipEmptyCheck && retries < 2) {
          return this.sendMessage(content, retries + 1, true, true)
        }

        // A6.2：retries 用完，追加友好诊断建议（连续失败友好提示）
        if (retries >= 2) {
          const friendlyTips = this._buildFriendlyErrorTips(errMsg)
          this.conversations[msgIndex].content = `❌ ${errMsg}\n\n💡 ${friendlyTips}`
        }
      } finally {
        clearTimeout(timeoutId)
        this.loading = false
        this.abortController = null
        // 确保异常退出时清除思考流式标记，避免卡在"思考中"状态
        if (this.conversations[msgIndex]?.reasoningStreaming) {
          this.conversations[msgIndex].reasoningStreaming = false
        }
        // 持久化当前对话（覆盖超时、中止、错误等提前退出情况）
        this.saveCurrentConversation()
        // 触发流式播报结束回调（A0.4）
        _streamCallbacks.onStreamEnd?.()
      }

      // 空内容兜底
      if (!skipEmptyCheck) {
        const hasContent = this.conversations[msgIndex].content.length > 5
        const hasToolCalls = this.conversations[msgIndex].tool_calls && this.conversations[msgIndex].tool_calls!.length > 0
        const hasQuestion = this.conversations[msgIndex].question !== undefined
        if (!hasContent && !hasToolCalls && !hasQuestion) {
          if (retries < 2) {
            this.conversations.splice(msgIndex, 1)
            if (userMsgId) this.conversations = this.conversations.filter(m => m.id !== userMsgId)
            return this.sendMessage(content, retries + 1, true)
          } else {
            this.conversations[msgIndex].content = 'AI 未返回有效内容，请稍后重试'
          }
        }
      }
      // 正常完成或兜底后再次保存（覆盖兜底修改的内容）
      this.saveCurrentConversation()
    },

    // ===== 核心 SSE 流式请求 + 工具调用循环 =====
    async _streamWithTools(msgIndex: number, continueFollowup = false, maxToolRounds = 5) {
      // demo 模式下服务始终就绪，Electron 模式下检查端口
      const isDemo = (import.meta as any).env?.VITE_DEMO_MODE === 'true'
      if (!isDemo) {
        const port = await getServerPortSafe()
        if (!port) {
          this.conversations[msgIndex].content = '本地服务未启动，请稍后重试'
          this.loading = false
          return
        }
      }

      const taskStore = useTaskStore()
      const taskSummary = taskStore.tasks.length > 0
        ? `\n\n当前任务列表（共 ${taskStore.tasks.length} 个）：\n${
          taskStore.tasks.slice(0, 20).map(t =>
            `- [${t.id}] ${t.title} | 状态:${t.status} | 优先级:${t.priority} | 进度:${t.progress || 0}%${t.parentId ? ' (子任务)' : ''}`
          ).join('\n')
        }`
        : '\n\n当前暂无任务。'

      const messages: Array<{ role: string; content: string; tool_calls?: ToolCall[]; tool_call_id?: string }> = []

      // ===== A6.3：焦点节点跟踪（brainstorm 模式下注入当前选中节点）=====
      let focusNodeInjection = ''
      if (this.chatMode === 'brainstorm') {
        try {
          const { useBrainstormStore } = await import('@/stores/brainstorm')
          const brainstormStore = useBrainstormStore()
          const selectedNode = brainstormStore.selectedNode
          if (selectedNode) {
            // 构造节点路径（从根到当前节点）
            const nodePath: string[] = []
            let current: { id: string; content: string; parentId?: string | null } | undefined = selectedNode
            while (current) {
              nodePath.unshift(current.content)
              if (!current.parentId) break
              current = brainstormStore.nodes.find(n => n.id === current!.parentId)
            }
            focusNodeInjection = buildFocusNodeInjection(selectedNode.content, nodePath)
          }
        } catch {
          // brainstorm store 不可用时跳过焦点节点注入
        }
      }

      messages.push({
        role: 'system',
        content: buildSystemPrompt(this.chatMode, this.brainstormMode, taskSummary, this.maxClarifyRounds, continueFollowup) + focusNodeInjection
      })

      for (const msg of this.conversations) {
        if (msg.role === 'system') continue
        const idx = this.conversations.indexOf(msg)
        if (idx === msgIndex && msg.content === '') continue
        if (msg.role === 'tool') {
          if (msg.tool_call_id) messages.push({ role: 'tool', tool_call_id: msg.tool_call_id, content: msg.content })
        } else if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
          messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls })
          // 修复：为被拦截的 tool_calls（如 create_task / ask_clarification）补充虚拟 tool 回填消息
          // 否则对话历史中会出现"悬空的 tool_calls"，导致 AI 模型困惑、不调用工具或响应异常缓慢
          for (const tc of msg.tool_calls) {
            const hasToolMsg = this.conversations.some(m => m.role === 'tool' && m.tool_call_id === tc.id)
            if (!hasToolMsg) {
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: '工具调用已拦截，等待用户确认。请根据用户的后续指令继续操作。'
              })
            }
          }
        } else {
          if (msg.question && !msg.content) continue
          // 如果是用户消息且有附件，将附件内容追加到 AI 上下文中（不显示在气泡里）
          let aiContent = msg.content
          if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
            aiContent += '\n\n【附件内容】\n'
            for (const att of msg.attachments) {
              if (att.type === 'image') {
                aiContent += `\n[图片: ${att.name}]\n`
              } else {
                const maxLen = 8000
                const text = att.content.length > maxLen
                  ? att.content.substring(0, maxLen) + `\n...(内容过长，已截断，共 ${att.content.length} 字符)`
                  : att.content
                aiContent += `\n[文件: ${att.name} (${att.type})]\n${text}\n`
              }
            }
          }
          messages.push({ role: msg.role, content: aiContent })
        }
      }

      // ===== A6.3：长对话历史压缩 =====
      // system prompt 在 messages[0]，其余是历史消息
      const currentConversation = this.conversationList.find(c => c.id === this.currentConversationId)
      const systemMsg = messages[0]
      const historyMessages = messages.slice(1)
      const compressedHistory = buildCompressedMessages(
        historyMessages as unknown as SimpleMessage[],
        currentConversation?.summary,
        currentConversation?.summaryUpToIndex
      ) as unknown as typeof messages
      const finalMessages = systemMsg ? [systemMsg, ...compressedHistory] : compressedHistory

      // A6.3：异步触发历史摘要生成（如果达到阈值且尚未生成摘要）
      // fire-and-forget，不阻塞当前请求
      this._compressHistoryInBackground()

      const requestLogStore = useRequestLogStore()
      const requestBody = {
        apiKey: this.apiKey,
        apiEndpoint: this.apiEndpoint,
        model: this.currentModel,
        provider: this.currentProvider,
        messages: finalMessages,
        tools: getToolSchemas(),
        tool_choice: 'auto',
        enableThinking: this.modelParams.enableThinking !== false,
        temperature: this.modelParams.temperature,
        maxTokens: this.modelParams.maxTokens
      }
      const requestUrl = `${await getApiBaseUrl()}/ai/chat/stream`
      const reqLogId = requestLogStore.createLog({
        url: requestUrl,
        method: 'POST',
        category: this.chatMode === 'brainstorm' ? 'brainstorm' : 'ai_chat',
        requestBody: { messages: finalMessages.map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content.substring(0, 500) : m.content })), tools: 'auto' }
      })
      const reqStartTime = Date.now()

      const response = await fetch(requestUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: this.abortController?.signal
      })

      if (!response.ok) {
        const text = await response.text()
        requestLogStore.markError(reqLogId, `HTTP ${response.status}: ${text.substring(0, 200)}`, Date.now() - reqStartTime)
        throw new Error(`HTTP ${response.status}: ${text}`)
      }

      // 标记 HTTP 成功（流式响应开始）
      requestLogStore.updateLog(reqLogId, { statusCode: response.status })

      const reader = response.body?.getReader()
      if (!reader) throw new Error('无法获取响应流')

      // 当 abort 时取消 reader，使流式读取立即停止
      if (this.abortController) {
        this.abortController.signal.addEventListener('abort', () => {
          try { reader.cancel() } catch { /* reader may already be released */ }
        }, { once: true })
      }

      const decoder = new TextDecoder()
      let buffer = ''
      const toolCallAccum: Map<number, ToolCall> = new Map()

      while (true) {
        if (this.abortController?.signal.aborted) break
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || !trimmed.startsWith('data:')) continue
          const data = trimmed.startsWith('data: ') ? trimmed.slice(6) : trimmed.slice(5)
          if (data === '[DONE]') continue

          try {
            const parsed = JSON.parse(data)
            if (parsed.error) {
              let errMsg = ''
              if (typeof parsed.error === 'string') errMsg = parsed.error
              else if (typeof parsed.error === 'object' && parsed.error !== null) {
                errMsg = parsed.error.message || parsed.error.code || ''
              }
              if (!errMsg && typeof parsed.body === 'string') {
                try {
                  const bodyObj = JSON.parse(parsed.body)
                  errMsg = bodyObj?.error?.message || bodyObj?.message || ''
                } catch { errMsg = parsed.body.slice(0, 200) }
              }
              if (!errMsg) {
                if (parsed.statusCode === 401) errMsg = '❌ 认证失败，请检查 API Key 是否有效'
                else if (parsed.statusCode === 429) errMsg = '❌ 请求过于频繁，请稍后重试'
                else errMsg = '❌ 请求出错，请稍后重试'
              } else {
                errMsg = `❌ ${errMsg}`
              }
              requestLogStore.markError(reqLogId, errMsg, Date.now() - reqStartTime)
              this.conversations[msgIndex].content = errMsg
              this.conversations[msgIndex].reasoningStreaming = false
              this.loading = false
              reader.cancel()
              return
            }
            if (parsed.content) {
              this.conversations[msgIndex].content += parsed.content
              // 触发流式播报 chunk 回调（A0.4）
              _streamCallbacks.onStreamChunk?.(parsed.content)
            }
            if (parsed.reasoning) {
              // 累加思考内容，并标记为流式接收中
              if (!this.conversations[msgIndex].reasoning) {
                this.conversations[msgIndex].reasoning = ''
              }
              this.conversations[msgIndex].reasoning += parsed.reasoning
              this.conversations[msgIndex].reasoningStreaming = true
            }
            if (parsed.tool_call) {
              const tc = parsed.tool_call
              toolCallAccum.set(tc.index, { id: tc.id, type: 'function', function: { name: tc.function.name, arguments: tc.function.arguments || '' } })
            }
            if (parsed.tool_call_args) {
              const idx = parsed.tool_call_args.index
              const existing = toolCallAccum.get(idx)
              if (existing) existing.function.arguments += parsed.tool_call_args.arguments
            }
          } catch { /* skip malformed */ }
        }
      }

      // 用户中止：抛出 AbortError 让上层处理
      if (this._aborted) {
        // 清除思考流式标记
        if (this.conversations[msgIndex]?.reasoningStreaming) {
          this.conversations[msgIndex].reasoningStreaming = false
        }
        // 超时导致的中止
        if (this._timedOut) {
          requestLogStore.markTimeout(reqLogId, Date.now() - reqStartTime)
        }
        throw new DOMException('Aborted', 'AbortError')
      }

      // 流式响应完成，标记成功
      // 思考内容接收完成，清除流式标记
      if (this.conversations[msgIndex].reasoningStreaming) {
        this.conversations[msgIndex].reasoningStreaming = false
      }
      const toolCallNames = toolCallAccum.size > 0
        ? Array.from(toolCallAccum.values()).map(tc => tc.function.name)
        : undefined
      requestLogStore.markSuccess(
        reqLogId,
        response.status,
        { content: this.conversations[msgIndex].content.substring(0, 500) },
        Date.now() - reqStartTime,
        toolCallNames
      )

      // 处理工具调用
      if (toolCallAccum.size > 0) {
        const toolCalls = Array.from(toolCallAccum.values())
        this.conversations[msgIndex].tool_calls = toolCalls

        // 分离需要拦截的特殊工具和普通工具
        const clarifyCall = toolCalls.find(tc => tc.function.name === TOOL_ASK_CLARIFICATION)
        const createTaskCall = toolCalls.find(tc => tc.function.name === TOOL_CREATE_TASK)
        const otherCalls = toolCalls.filter(tc =>
          tc.function.name !== TOOL_ASK_CLARIFICATION &&
          tc.function.name !== TOOL_CREATE_TASK
        )

        // ===== A6.1：将 otherCalls 进一步拆分为"直接执行"和"需二次确认"两类 =====
        const directCalls = otherCalls.filter(tc => !isToolRequireConfirmation(tc.function.name))
        const confirmCalls = otherCalls.filter(tc => isToolRequireConfirmation(tc.function.name))

        // 先执行不需要确认的普通工具（如查询）
        if (directCalls.length > 0) {
          const toolResults: ToolResult[] = []
          const notificationStore = useNotificationStore()
          for (const tc of directCalls) {
            const tool = TOOL_MAP.get(tc.function.name)
            if (!tool) {
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: `未知工具: ${tc.function.name}` })
              notificationStore.notifyMcpCall(tc.function.name, false, `未知工具: ${tc.function.name}`)
              continue
            }
            let args: Record<string, unknown> = {}
            try { args = JSON.parse(tc.function.arguments || '{}') } catch {
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: `工具参数解析失败: ${tc.function.arguments}` })
              notificationStore.notifyMcpCall(tc.function.name, false, `工具参数解析失败`)
              continue
            }
            try {
              const result = await tool.execute(args)
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: result.content })
              notificationStore.notifyMcpCall(tc.function.name, result.success, result.content.substring(0, 100))
            } catch (e: unknown) {
              const errMsg = e instanceof Error ? e.message : '未知错误'
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: `工具执行异常: ${errMsg}` })
              notificationStore.notifyMcpCall(tc.function.name, false, errMsg)
            }
          }
          for (const tr of toolResults) {
            this.conversations.push({ id: generateId(), role: 'tool', content: tr.content, timestamp: Date.now(), tool_call_id: tr.tool_call_id })
          }
        }

        // ===== A6.1：拦截需要二次确认的写操作，进入待确认状态 =====
        if (confirmCalls.length > 0 && !this.pendingToolConfirmation) {
          // 一次只确认一个写操作，避免 UI 复杂；其余的当作"已跳过"回填给 AI
          const primary = confirmCalls[0]
          let parsedArgs: Record<string, unknown> = {}
          try { parsedArgs = JSON.parse(primary.function.arguments || '{}') } catch {}

          // 生成简短复述（基于工具名和参数）
          const summary = this._buildToolConfirmationSummary(primary.function.name, parsedArgs)

          this.pendingToolConfirmation = {
            toolCallId: primary.id,
            toolName: primary.function.name,
            args: parsedArgs,
            messageId: this.conversations[msgIndex].id,
            summary
          }

          // 复述内容显示在当前 assistant 消息中
          this.conversations[msgIndex].content = `🔔 **写操作待确认**：${summary}`

          // 其余被跳过的 confirmCalls（如果有）回填"已跳过"消息
          const notificationStore = useNotificationStore()
          for (let i = 1; i < confirmCalls.length; i++) {
            const skipped = confirmCalls[i]
            this.conversations.push({
              id: generateId(),
              role: 'tool',
              content: '该写操作已跳过（一次仅确认一个写操作，请在确认完当前操作后重新发起）',
              timestamp: Date.now(),
              tool_call_id: skipped.id
            })
            notificationStore.notifyMcpCall(skipped.function.name, false, '已跳过（等待前一个确认完成）')
          }

          // 不再继续流，等待用户确认
          return
        }

        // ===== 拦截1: ask_clarification → 显示澄清提问卡片 =====
        if (clarifyCall) {
          // 检查是否已达最大澄清轮次
          if (this.clarifyRound >= this.maxClarifyRounds) {
            // 强制跳过，让 AI 基于已有信息回答
            this.conversations.push({
              id: generateId(),
              role: 'tool',
              content: `已达到最大澄清次数（${this.maxClarifyRounds}轮），请基于已有信息直接回答用户。`,
              timestamp: Date.now(),
              tool_call_id: clarifyCall.id
            })
            // 继续下一轮推理
            if (maxToolRounds > 1) {
              const followupMsg: ChatMessage = { id: generateId(), role: 'assistant', content: '', timestamp: Date.now() }
              this.conversations.push(followupMsg)
              const newMsgIndex = this.conversations.length - 1
              await this._streamWithTools(newMsgIndex, false, maxToolRounds - 1)
            }
            return
          }

          // 解析工具参数
          let args: Record<string, unknown> = {}
          try { args = JSON.parse(clarifyCall.function.arguments || '{}') } catch {
            this.conversations[msgIndex].content = 'AI 生成澄清问题时出错，请重新描述'
            return
          }

          const title = String(args.title || '需要确认')
          const options = Array.isArray(args.options) ? args.options.map(String) : ['是', '否']
          const reason = String(args.reason || '')

          // 存储待澄清信息
          this.pendingClarify = {
            toolCallId: clarifyCall.id,
            messageId: this.conversations[msgIndex].id,
            clarifyRound: this.clarifyRound + 1
          }
          this.clarifyRound++

          // 在消息中显示提问原因
          let clarifyText = `**需要确认**\n\n${title}`
          if (reason) {
            clarifyText += `\n\n> 💡 ${reason}`
          }
          this.conversations[msgIndex].content = clarifyText

          // 使用现有的 askQuestion 机制显示选项卡片（单选模式）
          this.askQuestion(this.conversations[msgIndex].id, title, options, false)

          // 不再继续流，等待用户回答
          return
        }

        // ===== 拦截2: create_task → 进入待确认状态 =====
        if (createTaskCall) {
          let args: Record<string, unknown> = {}
          try { args = JSON.parse(createTaskCall.function.arguments || '{}') } catch {}

          const title = String(args.title || '').trim()
          if (!title) {
            this.conversations[msgIndex].content = 'AI 未能生成有效的任务标题，请重新描述您的需求'
            return
          }

          const subtaskStrings = Array.isArray(args.subtasks) ? args.subtasks : []
          // 统一为 (string | string[])[] 格式，兼容新旧
          const normalizedSubtasks = subtaskStrings.map((s: unknown) => {
            if (Array.isArray(s)) return s.map(String)
            return String(s)
          })
          let parsedSubtasks = parseSubtasks(normalizedSubtasks)
          // 去除与主任务标题重复的顶层节点（AI 有时会把主任务名也放在路径里）
          if (title && parsedSubtasks.length === 1 && parsedSubtasks[0].title === title) {
            parsedSubtasks = parsedSubtasks[0].children
          }

          if (this.pendingCreateTask) {
            // 拆解场景：原地更新现有卡片，保留原 messageId 使卡片不消失
            // 使用展开创建新对象引用，确保 Vue 响应式触发更新
            this.pendingCreateTask = {
              ...this.pendingCreateTask,
              args,
              parsedSubtasks,
              toolCallId: createTaskCall.id
            }
            // 更新原卡片所在消息的显示文本
            const origMsg = this.conversations.find(m => m.id === this.pendingCreateTask!.messageId)
            if (origMsg) {
              origMsg.content = `📋 **任务确认**：${title}`
            }
            // 清除当前消息的 tool_calls（拆解流程的新消息不需要显示工具调用信息）
            this.conversations[msgIndex].tool_calls = undefined
            // 修复：根据拆解结果更新当前消息内容，避免保留 AI 的原始描述文本让用户误以为卡住
            if (parsedSubtasks.length === 0) {
              this.conversations[msgIndex].content = '⚠️ AI 未生成有效的子任务，请点击"拆解"按钮重试'
            } else {
              this.conversations[msgIndex].content = '✅ 拆解完成，请查看上方卡片'
            }
          } else {
            // 新建场景：创建新的待确认卡片
            this.pendingCreateTask = {
              toolCallId: createTaskCall.id,
              args,
              messageId: this.conversations[msgIndex].id,
              parsedSubtasks
            }
            this.conversations[msgIndex].content = `📋 **任务确认**：${title}`
          }
          return
        }

        // 没有需要拦截的工具：正常执行所有工具
        if (otherCalls.length === 0) {
          // 纯其他工具的情况（不应出现，但兜底）
          const toolResults: ToolResult[] = []
          const notificationStore = useNotificationStore()
          for (const tc of toolCalls) {
            const tool = TOOL_MAP.get(tc.function.name)
            if (!tool) {
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: `未知工具: ${tc.function.name}` })
              notificationStore.notifyMcpCall(tc.function.name, false, `未知工具: ${tc.function.name}`)
              continue
            }
            let args: Record<string, unknown> = {}
            try { args = JSON.parse(tc.function.arguments || '{}') } catch {
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: `工具参数解析失败: ${tc.function.arguments}` })
              notificationStore.notifyMcpCall(tc.function.name, false, `工具参数解析失败`)
              continue
            }
            try {
              const result = await tool.execute(args)
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: result.content })
              notificationStore.notifyMcpCall(tc.function.name, result.success, result.content.substring(0, 100))
            } catch (e: unknown) {
              const errMsg = e instanceof Error ? e.message : '未知错误'
              toolResults.push({ tool_call_id: tc.id, role: 'tool', content: `工具执行异常: ${errMsg}` })
              notificationStore.notifyMcpCall(tc.function.name, false, errMsg)
            }
          }
          for (const tr of toolResults) {
            this.conversations.push({ id: generateId(), role: 'tool', content: tr.content, timestamp: Date.now(), tool_call_id: tr.tool_call_id })
          }
        }

        // 没有拦截工具时，继续下一轮推理
        if (maxToolRounds > 1) {
          const followupMsg: ChatMessage = { id: generateId(), role: 'assistant', content: '', timestamp: Date.now() }
          this.conversations.push(followupMsg)
          const newMsgIndex = this.conversations.length - 1
          await this._streamWithTools(newMsgIndex, false, maxToolRounds - 1)
        }
      } else {
        // 纯文本回答 - 检查追问
        if (continueFollowup && this.conversations[msgIndex].content.length > 5) {
          const followup = this._parseFollowupQuestion(this.conversations[msgIndex].content)
          if (followup) {
            this.askQuestion(this.conversations[msgIndex].id, followup.question, followup.options, followup.allowMultiple)
          }
        }
      }
    },

    _parseFollowupQuestion(content: string): { question: string; options: string[]; allowMultiple: boolean } | null {
      const regex = /```followup-question\s*\n?([\s\S]*?)```/
      const match = regex.exec(content)
      if (!match) return null
      try {
        const parsed = JSON.parse(match[1].trim())
        if (parsed.question && Array.isArray(parsed.options)) {
          return {
            question: String(parsed.question),
            options: parsed.options.map((o: unknown) => String(o)),
            allowMultiple: Boolean(parsed.allowMultiple)
          }
        }
      } catch { /* skip */ }
      return null
    },

    // ===== 生成提问（创建消息并同步设置 question） =====
    askQuestion(messageId: string, question: string, options: string[], allowMultiple: boolean) {
      // 如果该 id 已存在消息则复用，否则新建
      let msg = this.conversations.find((m) => m.id === messageId)
      if (!msg) {
        msg = {
          id: messageId,
          role: 'assistant',
          content: '',
          timestamp: Date.now()
        } as ChatMessage
        this.conversations.push(msg)
      }
      msg.question = {
        question,
        options: options.map((label, idx) => ({
          id: `opt_${idx}`,
          label,
          multiple: allowMultiple
        })),
        allowMultiple,
        selectedOptions: [],
        customInput: '',
        continueFollowup: true
      }
    },

    // ===== 切换选项 =====
    toggleOption(messageId: string, optionId: string, allowMultiple: boolean) {
      const msg = this.conversations.find((m) => m.id === messageId)
      if (!msg || !msg.question) return

      if (allowMultiple) {
        // 多选：切换选中状态
        const index = msg.question.selectedOptions.indexOf(optionId)
        if (index > -1) {
          msg.question.selectedOptions.splice(index, 1)
        } else {
          msg.question.selectedOptions.push(optionId)
        }
      } else {
        // 单选：再次点击取消选中，否则选中当前选项
        if (msg.question.selectedOptions.includes(optionId)) {
          msg.question.selectedOptions = []
        } else {
          msg.question.selectedOptions = [optionId]
        }
      }
    },

    // ===== 设置自定义输入 =====
    setCustomInput(messageId: string, value: string) {
      const msg = this.conversations.find((m) => m.id === messageId)
      if (msg && msg.question) {
        msg.question.customInput = value
      }
    },

    // ===== 回答提问 =====
    async answerQuestion(messageId: string, selectedOptionIds: string[], customInput?: string) {
      const msg = this.conversations.find((m) => m.id === messageId)
      if (!msg || !msg.question || msg.question.answered) return

      // 获取选中的选项标签
      const selectedLabels: string[] = []
      for (const optId of selectedOptionIds) {
        if (optId === 'other' && customInput?.trim()) {
          selectedLabels.push(customInput.trim())
        } else {
          const option = msg.question.options.find((opt) => opt.id === optId)
          if (option) {
            selectedLabels.push(option.label)
          }
        }
      }

      // 构建用户回答内容 - 确保永远不为空
      let answerText: string
      if (selectedLabels.length > 0) {
        answerText = selectedLabels.join('、')
      } else if (customInput?.trim()) {
        answerText = customInput.trim()
      } else {
        answerText = '用户已回答'
      }

      // 立即标记为已回答，防止重复提交
      msg.question.answered = true
      msg.question.answerText = answerText

      // ===== 判断是工具调用的澄清提问还是传统的继续追问 =====
      if (this.pendingClarify && this.pendingClarify.messageId === messageId) {
        // ===== 工具调用回填流程 =====
        const toolCallId = this.pendingClarify.toolCallId
        this.pendingClarify = null

        // 把用户的回答作为 ToolMessage 回填到上下文
        this.conversations.push({
          id: generateId(),
          role: 'tool',
          content: answerText,
          timestamp: Date.now(),
          tool_call_id: toolCallId
        })

        // 创建新的 assistant 消息继续流式推理
        const followupMsg: ChatMessage = {
          id: generateId(),
          role: 'assistant',
          content: '',
          timestamp: Date.now()
        }
        this.conversations.push(followupMsg)

        this.loading = true
        this._aborted = false
        this.abortController = new AbortController()
        try {
          await this._streamWithTools(this.conversations.length - 1)
        } catch (e: unknown) {
          if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
        } finally {
          this.loading = false
          this.abortController = null
        }
      } else {
        // ===== 传统继续追问流程（向后兼容） =====
        const userAnswerMsg: ChatMessage = {
          id: generateId(),
          role: 'user',
          content: answerText,
          timestamp: Date.now()
        }
        this.conversations.push(userAnswerMsg)

        // 继续 AI 对话（跳过空内容检查和用户消息添加）
        this.sendMessage(answerText, 0, true, true, msg.question.continueFollowup !== false)
      }
    },

    // ===== 附件管理 =====
    async addAttachment(file: File): Promise<Attachment | null> {
      const att: Attachment = {
        id: generateId(),
        name: file.name,
        size: file.size,
        type: 'unknown',
        mimeType: file.type || 'application/octet-stream',
        content: '',
        previewUrl: undefined,
        status: 'pending'
      }

      // 图片文件：客户端直接生成预览和 base64
      if (file.type.startsWith('image/')) {
        att.type = 'image'
        att.status = 'parsing'
        try {
          const dataUrl = await this._readFileAsDataURL(file)
          att.content = dataUrl
          att.previewUrl = dataUrl
          att.status = 'ready'
        } catch {
          att.status = 'error'
          att.error = '图片读取失败'
        }
        this.currentAttachments.push(att)
        return att
      }

      // 文本文件：客户端直接读取
      const textExts = ['.txt', '.json', '.md', '.csv', '.xml', '.yaml', '.yml', '.log', '.js', '.ts', '.py', '.html', '.css']
      const ext = '.' + file.name.split('.').pop()?.toLowerCase()
      if (textExts.includes(ext)) {
        att.type = 'text'
        att.status = 'parsing'
        try {
          att.content = await this._readFileAsText(file)
          att.status = 'ready'
        } catch {
          att.status = 'error'
          att.error = '文件读取失败'
        }
        this.currentAttachments.push(att)
        return att
      }

      // Office 文件：通过后端解析
      att.status = 'parsing'
      this.currentAttachments.push(att)
      try {
        const result = await this._parseFileOnServer(file)
        if (result.success) {
          att.content = result.content
          att.type = result.fileType
          att.status = 'ready'
        } else {
          att.status = 'error'
          att.error = result.error || '解析失败'
        }
      } catch (e: unknown) {
        att.status = 'error'
        att.error = e instanceof Error ? e.message : '上传解析失败'
      }
      return att
    },

    removeAttachment(id: string) {
      this.currentAttachments = this.currentAttachments.filter(a => a.id !== id)
    },

    clearAttachments() {
      this.currentAttachments = []
    },

    async _readFileAsText(file: File): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(new Error('读取失败'))
        reader.readAsText(file)
      })
    },

    async _readFileAsDataURL(file: File): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(new Error('读取失败'))
        reader.readAsDataURL(file)
      })
    },

    async _parseFileOnServer(file: File): Promise<{ success: boolean; content: string; fileType: string; error?: string }> {
      const baseURL = await getApiBaseUrl()
      const formData = new FormData()
      formData.append('file', file)
      const response = await fetch(`${baseURL}/files/parse`, {
        method: 'POST',
        body: formData
      })
      if (!response.ok) {
        const text = await response.text()
        throw new Error(`上传失败: ${response.status} ${text}`)
      }
      return response.json()
    },

    // ===== 任务创建确认（Human-in-the-Loop） =====

    /** 确认创建任务：执行待确认的 create_task */
    async confirmCreateTask() {
      const pending = this.pendingCreateTask
      if (!pending) return

      // 确保 args.subtasks 与当前树形结构同步（含限制和 → 链格式）
      this._syncParsedSubtasksToArgs()

      this.pendingCreateTask = null

      // 执行工具
      const tool = TOOL_MAP.get('create_task')
      if (!tool) return

      // 再次校验空标题
      const title = String(pending.args.title || '').trim()
      if (!title) {
        // 找到原消息并更新
        const msg = this.conversations.find(m => m.id === pending.messageId)
        if (msg) msg.content = '无法创建空任务，请重新发送请求'
        return
      }

      try {
        const result = await tool.execute(pending.args)
        this.conversations.push({
          id: generateId(),
          role: 'tool',
          content: result.content,
          timestamp: Date.now(),
          tool_call_id: pending.toolCallId
        })

        // 添加工具调用通知
        const notificationStore = useNotificationStore()
        notificationStore.notifyMcpCall('create_task', result.success, result.content.substring(0, 100))

        // 创建跟进消息，让 AI 基于工具结果生成回答
        const followupMsg: ChatMessage = {
          id: generateId(),
          role: 'assistant',
          content: '',
          timestamp: Date.now()
        }
        this.conversations.push(followupMsg)

        this.loading = true
        this._aborted = false
        this.abortController = new AbortController()
        try {
          await this._streamWithTools(this.conversations.length - 1)
        } catch (e: unknown) {
          if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
        } finally {
          this.loading = false
          this.abortController = null
        }
      } catch (e: unknown) {
        const errMsg = e instanceof Error ? e.message : '任务创建失败'
        const msg = this.conversations.find(m => m.id === pending.messageId)
        if (msg) msg.content = `任务创建失败：${errMsg}`
      }
    },

    /** 重试：让 AI 重新生成任务计划 */
    async retryCreateTask() {
      const pending = this.pendingCreateTask
      if (!pending) return

      this.pendingCreateTask = null

      // 清空原 assistant 消息内容
      const triggerMsg = this.conversations.find(m => m.id === pending.messageId)
      if (triggerMsg) {
        triggerMsg.content = '已取消，正在重新规划...'
        triggerMsg.tool_calls = undefined
      }

      // 添加重试指令
      this.conversations.push({
        id: generateId(),
        role: 'user',
        content: '请重新规划任务，给出更合理的任务标题和子任务分解',
        timestamp: Date.now()
      })

      const newMsg: ChatMessage = {
        id: generateId(),
        role: 'assistant',
        content: '',
        timestamp: Date.now()
      }
      this.conversations.push(newMsg)

      this.loading = true
      this._aborted = false
      this.abortController = new AbortController()
      try {
        await this._streamWithTools(this.conversations.length - 1)
      } catch (e: unknown) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
      } finally {
        this.loading = false
        this.abortController = null
      }
    },

    // ===== A6.1：通用工具二次确认（confirmToolCall / cancelToolCall / _buildToolConfirmationSummary）=====

    /**
     * 根据错误信息生成友好的诊断建议（A6.2）
     *
     * 在连续 2 次重试都失败后，向用户追加诊断建议，帮助用户快速定位问题。
     */
    _buildFriendlyErrorTips(errMsg: string): string {
      const tips: string[] = []
      const lowerMsg = errMsg.toLowerCase()

      if (errMsg.includes('401') || errMsg.includes('认证') || lowerMsg.includes('unauthorized') || lowerMsg.includes('api key')) {
        tips.push('API Key 可能无效或已过期，请到「设置 → AI 厂商」页面检查')
      }
      if (errMsg.includes('429') || lowerMsg.includes('rate limit') || lowerMsg.includes('too many requests')) {
        tips.push('请求频率过高，请稍后再试或更换模型厂商')
      }
      if (errMsg.includes('500') || errMsg.includes('502') || errMsg.includes('503') || errMsg.includes('504')) {
        tips.push('服务端临时异常，请稍后重试')
      }
      if (lowerMsg.includes('failed to fetch') || lowerMsg.includes('networkerror') || lowerMsg.includes('err_connection') || lowerMsg.includes('econnrefused')) {
        tips.push('网络连接异常，请检查本地服务是否启动、网络是否可达')
      }
      if (lowerMsg.includes('timeout') || lowerMsg.includes('timed out')) {
        tips.push('请求超时，可能是网络延迟或服务负载过高')
      }
      if (lowerMsg.includes('model') && (lowerMsg.includes('not found') || lowerMsg.includes('invalid') || lowerMsg.includes('does not exist'))) {
        tips.push('模型名可能错误，请到「设置 → AI 厂商」页面确认模型名')
      }

      if (tips.length === 0) {
        tips.push('请检查 API Key、网络连接、模型名是否正确配置')
      }
      return tips.join('；')
    },

    /**
     * 后台异步生成对话历史摘要（A6.3）
     *
     * 触发条件：
     * 1. 当前对话存在
     * 2. 历史消息数超过阈值（MESSAGE_COUNT_THRESHOLD）
     * 3. 尚未生成摘要，或摘要已过期（新增消息数超过 KEEP_RECENT_N）
     *
     * 执行流程：
     * 1. 收集需要摘要的早期消息（保留最近 KEEP_RECENT_N 条）
     * 2. 调用 LLM 生成摘要
     * 3. 将摘要缓存到 conversation.summary 和 summaryUpToIndex
     * 4. 下次构造 messages 时自动使用摘要替代早期消息
     *
     * 注意：fire-and-forget，不阻塞当前请求，失败不影响主流程。
     */
    async _compressHistoryInBackground() {
      try {
        const conversation = this.conversationList.find(c => c.id === this.currentConversationId)
        if (!conversation) return

        // 仅处理非空消息（排除空 assistant 消息、纯 question 消息）
        const validMessages = conversation.messages.filter(m =>
          m.content && m.content.trim().length > 0
        )
        if (!shouldCompressHistory(validMessages as unknown as SimpleMessage[])) return

        // 计算需要摘要的消息范围
        const keepRecentN = COMPRESSION_CONFIG.KEEP_RECENT_N
        const summaryUpToIndex = Math.max(0, validMessages.length - keepRecentN)

        // 如果摘要已存在且覆盖范围未变化，跳过
        if (
          conversation.summary &&
          conversation.summaryUpToIndex === summaryUpToIndex &&
          conversation.summaryGeneratedAt
        ) {
          // 摘要生成后新增消息数 < KEEP_RECENT_N/2 时不重新生成
          const generatedTime = new Date(conversation.summaryGeneratedAt).getTime()
          const lastMsgTime = validMessages[validMessages.length - 1]?.timestamp || 0
          if (lastMsgTime - generatedTime < 5 * 60 * 1000) return // 5 分钟内不重新生成
        }

        // 收集需要摘要的消息
        const messagesToSummarize = validMessages.slice(0, summaryUpToIndex)
        if (messagesToSummarize.length < 5) return // 太少不值得摘要

        // 构造 LLM 请求
        const compressionMessages = buildCompressionMessages(
          messagesToSummarize as unknown as SimpleMessage[],
          conversation.title
        )

        const requestUrl = `${await getApiBaseUrl()}/ai/chat/stream`
        const requestBody = {
          apiKey: this.apiKey,
          apiEndpoint: this.apiEndpoint,
          model: this.currentModel,
          messages: compressionMessages,
          tools: [],
          tool_choice: 'none'
        }

        const response = await fetch(requestUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody)
        })

        if (!response.ok) return

        const reader = response.body?.getReader()
        if (!reader) return

        const decoder = new TextDecoder()
        let buffer = ''
        let fullContent = ''

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() || ''
          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed || !trimmed.startsWith('data:')) continue
            const data = trimmed.startsWith('data: ') ? trimmed.slice(6) : trimmed.slice(5)
            if (data === '[DONE]') continue
            try {
              const parsed = JSON.parse(data)
              if (parsed.error) return // 错误时静默退出
              if (parsed.content) fullContent += parsed.content
            } catch {
              // skip malformed
            }
          }
        }

        const summary = parseCompressionSummary(fullContent)
        if (!summary) return

        // 缓存摘要到当前对话
        conversation.summary = summary
        conversation.summaryUpToIndex = summaryUpToIndex
        conversation.summaryGeneratedAt = new Date().toISOString()

        // 持久化（直接调用 storage 函数，避免 saveCurrentConversation 不保存 summary 字段）
        saveConversationsToStorage(this.conversationList)

        console.log(`[A6.3] 对话历史摘要已生成：覆盖 ${summaryUpToIndex} 条消息，摘要 token 估算 ${estimateMessagesTokens([{ role: 'system', content: summary }])}`)
      } catch (err) {
        // 压缩失败不影响主流程，仅记录日志
        console.warn('[A6.3] 对话历史压缩失败:', err)
      }
    },

    /**
     * 生成工具调用的简短复述文本（A6.1）
     *
     * 根据工具名和参数，生成易于用户理解的复述内容。
     * 例如：update_task_progress → "将任务 abc123 的进度更新为 80%"
     */
    _buildToolConfirmationSummary(toolName: string, args: Record<string, unknown>): string {
      try {
        switch (toolName) {
          case 'update_task_progress': {
            const taskId = String(args.taskId || '').slice(0, 8)
            const progress = args.progress
            const reason = args.reason ? `（理由：${String(args.reason).slice(0, 50)}）` : ''
            return `将任务 ${taskId}... 的进度更新为 ${progress}%${reason}`
          }
          case 'create_brainstorm_node': {
            const brainstormId = String(args.brainstormId || '').slice(0, 8)
            const content = String(args.content || '').slice(0, 50)
            const parent = args.parentNodeId ? `（父节点：${String(args.parentNodeId).slice(0, 8)}...）` : '（根节点下）'
            return `在风暴 ${brainstormId}... ${parent} 创建节点：「${content}」`
          }
          case 'update_brainstorm_node': {
            const brainstormId = String(args.brainstormId || '').slice(0, 8)
            const nodeId = String(args.nodeId || '').slice(0, 8)
            const parts: string[] = []
            if (args.content) parts.push(`内容改为「${String(args.content).slice(0, 50)}」`)
            if (args.status) parts.push(`状态改为 ${args.status}`)
            return `更新风暴 ${brainstormId}... 的节点 ${nodeId}...：${parts.join('，') || '无变更'}`
          }
          case 'delete_brainstorm_node': {
            const brainstormId = String(args.brainstormId || '').slice(0, 8)
            const nodeId = String(args.nodeId || '').slice(0, 8)
            return `删除风暴 ${brainstormId}... 的节点 ${nodeId}...（含所有子孙节点，不可撤销）`
          }
          case 'batch_create_brainstorm_nodes': {
            const brainstormId = String(args.brainstormId || '').slice(0, 8)
            const nodes = Array.isArray(args.nodes) ? args.nodes : []
            const count = nodes.length
            return `批量在风暴 ${brainstormId}... 创建 ${count} 个节点（含子孙节点）`
          }
          default:
            return `执行写操作：${toolName}`
        }
      } catch {
        return `执行写操作：${toolName}`
      }
    },

    /**
     * 用户确认执行待确认的工具调用（A6.1）
     *
     * 流程：
     * 1. 从 pendingToolConfirmation 取出工具信息
     * 2. 调用对应工具的 execute
     * 3. 将结果回填为 tool 消息
     * 4. 触发下一轮 AI 推理，让 AI 基于结果继续对话
     */
    async confirmToolCall() {
      const pending = this.pendingToolConfirmation
      if (!pending) return

      this.pendingToolConfirmation = null

      const tool = TOOL_MAP.get(pending.toolName)
      if (!tool) {
        this.conversations.push({
          id: generateId(),
          role: 'tool',
          content: `未知工具: ${pending.toolName}`,
          timestamp: Date.now(),
          tool_call_id: pending.toolCallId
        })
        return
      }

      try {
        const result = await tool.execute(pending.args)
        this.conversations.push({
          id: generateId(),
          role: 'tool',
          content: result.content,
          timestamp: Date.now(),
          tool_call_id: pending.toolCallId
        })

        // 添加工具调用通知
        const notificationStore = useNotificationStore()
        notificationStore.notifyMcpCall(pending.toolName, result.success, result.content.substring(0, 100))

        // 创建跟进消息，让 AI 基于工具结果生成回答
        const followupMsg: ChatMessage = {
          id: generateId(),
          role: 'assistant',
          content: '',
          timestamp: Date.now()
        }
        this.conversations.push(followupMsg)

        this.loading = true
        this._aborted = false
        this.abortController = new AbortController()
        try {
          await this._streamWithTools(this.conversations.length - 1)
        } catch (e: unknown) {
          if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
        } finally {
          this.loading = false
          this.abortController = null
        }
      } catch (e: unknown) {
        const errMsg = e instanceof Error ? e.message : '工具执行失败'
        this.conversations.push({
          id: generateId(),
          role: 'tool',
          content: `工具执行异常: ${errMsg}`,
          timestamp: Date.now(),
          tool_call_id: pending.toolCallId
        })
        // 更新原消息内容
        const msg = this.conversations.find(m => m.id === pending.messageId)
        if (msg) msg.content = `❌ 工具执行失败：${errMsg}`
      }
    },

    /**
     * 用户取消待确认的工具调用（A6.1）
     *
     * 回填"已取消"消息给 AI，让 AI 知道用户拒绝了这次写操作。
     */
    async cancelToolCall() {
      const pending = this.pendingToolConfirmation
      if (!pending) return

      this.pendingToolConfirmation = null

      // 回填"已取消"消息
      this.conversations.push({
        id: generateId(),
        role: 'tool',
        content: '用户已取消该写操作。请向用户确认是否需要调整参数或换一种方式。',
        timestamp: Date.now(),
        tool_call_id: pending.toolCallId
      })

      // 更新原消息内容
      const msg = this.conversations.find(m => m.id === pending.messageId)
      if (msg) msg.content = `🚫 已取消：${pending.summary}`

      // 创建跟进消息，让 AI 基于取消结果继续对话
      const followupMsg: ChatMessage = {
        id: generateId(),
        role: 'assistant',
        content: '',
        timestamp: Date.now()
      }
      this.conversations.push(followupMsg)

      this.loading = true
      this._aborted = false
      this.abortController = new AbortController()
      try {
        await this._streamWithTools(this.conversations.length - 1)
      } catch (e: unknown) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
      } finally {
        this.loading = false
        this.abortController = null
      }
    },

    /** 拆解：将子任务二次拆解为子子任务 */
    async decomposePendingTask(targetNodePath?: string) {
      const pending = this.pendingCreateTask
      if (!pending) return

      const title = String(pending.args.title || '')
      const subtasks = Array.isArray(pending.args.subtasks) ? pending.args.subtasks : []
      // 不清空 pendingCreateTask，让原卡片在拆解过程中保持可见

      // 记录拆解前的 toolCallId，用于检测 AI 是否调用了 create_task
      const originalToolCallId = pending.toolCallId

      // 构建子任务列表文本（格式化为数组形式展示给 AI）
      const formatSubtask = (s: unknown): string => {
        if (Array.isArray(s)) return JSON.stringify(s.map(String))
        return JSON.stringify([String(s)])
      }
      let subtaskListText = ''
      if (subtasks.length > 0) {
        subtaskListText = `\n\n当前所有子任务路径：\n${subtasks.map((s, i) => `  ${i + 1}. ${formatSubtask(s)}`).join('\n')}`
      }

      const desc = String(pending.args.description || '')

      let instruction: string
      if (targetNodePath) {
        // 针对单个子任务的拆解
        instruction = `请对任务「${title}」${desc ? `（${desc}）` : ''}中的子任务「${targetNodePath}」进行拆解，将其展开为 2-4 个**平行的**子步骤。${subtaskListText}\n\n要求：
1. **必须调用 create_task 工具**来完成拆解，不要只返回文本说明
2. **只拆解子任务「${targetNodePath}」**，为它新增 2-4 个**同级平行的**子步骤，其他所有已有子任务路径保持原样不动
3. 每个父节点下直接子节点不超过 10 个
4. **只调用一次 create_task 工具**，将所有子任务（已有 + 新增）放在一个 subtasks 数组中，不要调用其他任何工具
5. subtasks 的格式是嵌套数组：每个内层数组是一条从第一层子任务到叶子的路径链，**不要包含主任务「${title}」名称**，直接从子任务开始
6. 务必为每条路径都生成完整链，共享相同前缀的节点会自动归类到同一父节点下
7. **重要：拆解出的子步骤必须是平行的同级节点**，例如对「需求分析」拆解应输出：
   [["需求分析","用户调研"], ["需求分析","需求整理"], ["需求分析","编写文档"]]
   ✅ 三个内层数组共享前缀 "需求分析" = 平行结构
   ❌ 错误：[["需求分析","用户调研","设计问卷"]]（只有一条路径 = 单链）`
      } else {
        // 对所有叶子子任务拆解
        instruction = `请对任务「${title}」${desc ? `（${desc}）` : ''}的每个叶子子任务，仅拆解一层为 2-3 个**平行的**子步骤。${subtaskListText}\n\n要求：
1. **必须调用 create_task 工具**来完成拆解，不要只返回文本说明
2. 仅对每个叶子子任务（即没有子节点的任务）拆解一层，拆解为 2-3 个**同级平行的**子步骤
3. 所有非叶子节点保持原样不动
4. 每个父节点下直接子节点不超过 10 个
5. **只调用一次 create_task 工具**，将所有子任务放在一个 subtasks 数组中，不要调用其他任何工具
6. subtasks 的格式是嵌套数组：每个内层数组是一条从第一层子任务到叶子的路径链，**不要包含主任务名称**，直接从子任务开始
7. **重要：拆解出的子步骤必须是平行的同级节点**，示例（假设已有 [["学基础","了解JSX"], ["配置环境"]]）：
   ✅ 正确（多个平行子步骤）：
   [["学基础","了解JSX","JSX语法"], ["学基础","了解JSX","组件化"], ["学基础","了解JSX","Props"]]
   ❌ 错误（单链向下延伸）：
   [["学基础","了解JSX","JSX语法","深入JSX"]]（只有一条路径且太长 = 链式嵌套）
8. 务必为每条路径都生成完整链，共享相同前缀的节点会自动归类到同一父节点下`
      }

      this.conversations.push({
        id: generateId(),
        role: 'user',
        content: instruction,
        timestamp: Date.now()
      })

      const newMsg: ChatMessage = {
        id: generateId(),
        role: 'assistant',
        content: '',
        timestamp: Date.now()
      }
      this.conversations.push(newMsg)

      this.loading = true
      this._aborted = false
      this.abortController = new AbortController()
      try {
        await this._streamWithTools(this.conversations.length - 1)

        // 兜底：检查 AI 是否调用了 create_task 工具
        // 如果 pendingCreateTask 的 toolCallId 没有变化，说明 AI 没有完成拆解
        const currentPending = this.pendingCreateTask
        if (currentPending && currentPending.toolCallId === originalToolCallId) {
          // AI 没有调用 create_task，更新消息提示用户重试
          const finalMsg = this.conversations[this.conversations.length - 1]
          if (finalMsg && finalMsg.role === 'assistant' && !finalMsg.tool_calls?.length) {
            finalMsg.content = '⚠️ AI 未生成拆解结果，请点击"拆解"按钮重试'
          }
        }
      } catch (e: unknown) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
      } finally {
        this.loading = false
        this.abortController = null
      }
    },

    // ===== 确认卡片编辑/删除方法 =====

    /** 更新待确认任务的字段 */
    updatePendingTaskField(field: 'title' | 'description' | 'priority', value: string) {
      if (!this.pendingCreateTask) return
      this.pendingCreateTask.args[field] = value
    },

    /** 删除一个子任务节点（及其全部子节点） */
    removePendingSubtask(targetId: string) {
      if (!this.pendingCreateTask) return
      const removeRecursive = (nodes: SubtaskNode[]): boolean => {
        for (let i = nodes.length - 1; i >= 0; i--) {
          if (nodes[i].id === targetId) { nodes.splice(i, 1); return true }
          if (removeRecursive(nodes[i].children)) return true
        }
        return false
      }
      removeRecursive(this.pendingCreateTask.parsedSubtasks)
      // 同步更新 args.subtasks
      this._syncParsedSubtasksToArgs()
    },

    /** 添加一个子任务（如果 parentId 为空则添加到根级别） */
    addPendingSubtask(parentId: string | null, title: string) {
      if (!this.pendingCreateTask || !title.trim()) return
      const newNode: SubtaskNode = { id: generateId(), title: title.trim(), children: [] }

      if (!parentId) {
        // 根级别：限制最多 MAX_SUBTASKS 个
        if (this.pendingCreateTask.parsedSubtasks.length >= MAX_SUBTASKS) return
        this.pendingCreateTask.parsedSubtasks.push(newNode)
      } else {
        const findParent = (nodes: SubtaskNode[]): SubtaskNode | undefined => {
          for (const n of nodes) {
            if (n.id === parentId) return n
            const found = findParent(n.children)
            if (found) return found
          }
          return undefined
        }
        const parent = findParent(this.pendingCreateTask.parsedSubtasks)
        if (parent) {
          // 子节点：限制最多 MAX_SUBTASKS 个
          if (parent.children.length >= MAX_SUBTASKS) return
          parent.children.push(newNode)
        }
        else this.pendingCreateTask.parsedSubtasks.push(newNode)
      }
      this._syncParsedSubtasksToArgs()
    },

    /** 更新一个子任务节点的标题 */
    updatePendingSubtask(id: string, title: string) {
      if (!this.pendingCreateTask) return
      const findNode = (nodes: SubtaskNode[]): SubtaskNode | undefined => {
        for (const n of nodes) {
          if (n.id === id) return n
          const found = findNode(n.children)
          if (found) return found
        }
        return undefined
      }
      const node = findNode(this.pendingCreateTask.parsedSubtasks)
      if (node) {
        node.title = title
        this._syncParsedSubtasksToArgs()
      }
    },

    /** 将 parsedSubtasks 树形结构同步回 args.subtasks（扁平化为嵌套数组）
     *  每个条目为从根到叶的完整路径数组
     *  例如：[["学基础", "了解JSX", "学习组件"], ["配置环境"]]
     */
    _syncParsedSubtasksToArgs() {
      if (!this.pendingCreateTask) return
      const flatten = (nodes: SubtaskNode[]): (string | string[])[] => {
        const result: (string | string[])[] = []
        for (const n of nodes) {
          if (n.children.length > 0) {
            const childChains = flatten(n.children)
            for (const chain of childChains) {
              result.push([n.title, ...(Array.isArray(chain) ? chain : [chain])])
            }
          } else {
            result.push(n.title)
          }
        }
        return result
      }
      this.pendingCreateTask.args.subtasks = flatten(this.pendingCreateTask.parsedSubtasks)
    },

    // ===== 停止对话 =====
    stopConversation() {
      this._aborted = true
      this.abortController?.abort()
      this.loading = false
      this.abortController = null
    },

    // ===== 清空对话 =====
    clearConversation() {
      // 立刻终止所有加载状态和待处理请求
      this._aborted = true
      this.abortController?.abort()
      this.loading = false
      this.pendingCreateTask = null
      this.pendingClarify = null
      this.clarifyRound = 0
      this.conversations = [
        {
          id: generateId(),
          role: 'assistant',
          content: WELCOME_MESSAGE,
          timestamp: Date.now()
        }
      ]
      // 同步到当前对话并持久化
      this.saveCurrentConversation()
    },

    // ===== 对话模式切换 =====

    /** 设置对话模式（拆解 / 风暴） */
    setChatMode(mode: ChatMode) {
      this.chatMode = mode
      localStorage.setItem(STORAGE_KEYS.chatMode, mode)
      // 同步到当前对话
      const current = this.conversationList.find(c => c.id === this.currentConversationId)
      if (current) {
        current.mode = mode
        this.saveCurrentConversation()
      }
    },

    /** 设置风暴子模式 */
    setBrainstormMode(mode: BrainstormMode) {
      this.brainstormMode = mode
      localStorage.setItem(STORAGE_KEYS.brainstormMode, mode)
      // 同步到当前对话
      const current = this.conversationList.find(c => c.id === this.currentConversationId)
      if (current) {
        current.brainstormMode = mode
        this.saveCurrentConversation()
      }
    },

    // ===== 对话历史管理 =====

    /** 保存当前对话到 conversationList 并持久化到 localStorage */
    saveCurrentConversation() {
      const currentId = this.currentConversationId
      if (!currentId) return
      const idx = this.conversationList.findIndex(c => c.id === currentId)
      const serializedMessages = serializeMessages(this.conversations)
      const now = new Date().toISOString()
      if (idx >= 0) {
        // 更新现有对话
        this.conversationList[idx].messages = serializedMessages
        this.conversationList[idx].mode = this.chatMode
        this.conversationList[idx].brainstormMode = this.brainstormMode
        this.conversationList[idx].updatedAt = now
      } else {
        // 当前对话不在列表中，创建新条目
        const newConv: Conversation = {
          id: currentId,
          title: this._deriveConversationTitle(),
          messages: serializedMessages,
          mode: this.chatMode,
          brainstormMode: this.brainstormMode,
          createdAt: now,
          updatedAt: now
        }
        this.conversationList.unshift(newConv)
      }
      saveConversationsToStorage(this.conversationList)
    },

    /** 从对话消息中推导标题（取第一条用户消息前 20 字） */
    _deriveConversationTitle(): string {
      const firstUserMsg = this.conversations.find(m => m.role === 'user' && m.content.trim())
      if (firstUserMsg) {
        const text = firstUserMsg.content.trim().replace(/\s+/g, ' ')
        return text.length > 20 ? text.slice(0, 20) + '...' : text
      }
      return '新对话'
    },

    /** 加载对话历史列表（从 localStorage） */
    loadConversations(): Conversation[] {
      const list = loadConversationsFromStorage()
      this.conversationList = list
      return list
    },

    // ===== A5：对话摘要生成与节点归集 =====

    /**
     * 判断当前对话是否满足自动摘要触发条件
     * - 必须配置了 API Key
     * - 当前对话模式为 brainstorm
     * - 当前对话至少有 4 条非空消息（含用户和助手各 2 条以上）
     * - 当前对话未被生成过摘要
     */
    _shouldAutoSummarize(): boolean {
      if (!this.apiKey.trim()) return false
      if (this.chatMode !== 'brainstorm') return false
      if (this.summarizedConversationIds.includes(this.currentConversationId)) return false
      const validMsgs = this.conversations.filter(
        m => m.content && m.content.trim().length > 10 && m.role !== 'system'
      )
      return validMsgs.length >= 4
    },

    /**
     * 生成当前对话的结构化摘要并导入到头脑风暴系统（A5.1 + A5.2）
     *
     * 流程：
     * 1. 拉取完整对话历史
     * 2. 调用 LLM 生成带层级的结构化摘要（关键观点、决策点、层级关系）
     * 3. 将摘要按层级映射为 BrainstormNode 树
     * 4. 批量写入头脑风暴系统（创建新风暴或追加到现有风暴）
     *
     * @param opts 导入选项（brainstormId 指定目标风暴，不传则创建新风暴；conversationId 指定对话，不传则用当前对话）
     * @returns 摘要结果和写入的头脑风暴 ID，失败返回 null
     */
    async summarizeAndImportCurrentConversation(
      opts: { brainstormId?: string; includeActions?: boolean; conversationId?: string } = {}
    ): Promise<{ summary: import('@/utils/brainstormSummaryPrompt').ConversationSummary; brainstormId: string; nodeCount: number } | null> {
      const conversationId = opts.conversationId || this.currentConversationId
      if (!conversationId) return null

      // 构造完整的 Conversation 对象
      // 优先从 conversationList 获取（包含完整元数据），否则用当前 conversations 构造
      const current = this.conversationList.find(c => c.id === conversationId)
      const isCurrent = conversationId === this.currentConversationId
      const messages = isCurrent
        ? serializeMessages(this.conversations)
        : (current?.messages || [])
      const conversation: Conversation = {
        id: conversationId,
        title: current?.title || this._deriveConversationTitle(),
        messages,
        mode: current?.mode || this.chatMode,
        brainstormMode: current?.brainstormMode || this.brainstormMode,
        createdAt: current?.createdAt || new Date().toISOString(),
        updatedAt: current?.updatedAt || new Date().toISOString()
      }

      this.summarizingConversation = true
      this.summaryStatusText = '正在生成对话摘要...'

      try {
        // 动态导入避免循环依赖
        const { useConversationSummary } = await import('@/composables/useConversationSummary')
        const { summarizeAndImport } = useConversationSummary({
          onSummary: () => {
            this.summaryStatusText = '正在映射为节点并写入头脑风暴...'
          },
          onImported: (_brainstormId, nodeCount) => {
            this.summaryStatusText = `已导入 ${nodeCount} 个节点到头脑风暴`
          },
          onError: (err) => {
            this.summaryStatusText = `摘要生成失败：${err.message}`
          }
        })

        const result = await summarizeAndImport(conversation, opts)
        if (result) {
          // 标记已生成摘要，避免重复触发
          if (!this.summarizedConversationIds.includes(conversationId)) {
            this.summarizedConversationIds.push(conversationId)
          }
        }
        return result
      } catch (err) {
        console.warn('[AI] 对话摘要生成失败:', err)
        return null
      } finally {
        this.summarizingConversation = false
        // 3 秒后清除状态提示
        setTimeout(() => {
          this.summaryStatusText = ''
        }, 3000)
      }
    },

    /**
     * 后台异步触发对话的摘要生成（不阻塞对话切换）
     * 仅在满足自动摘要条件时触发
     * @param conversationId 要摘要的对话 ID（不传则用当前对话，用于切换前触发）
     */
    _triggerAutoSummaryInBackground(conversationId?: string): void {
      const targetId = conversationId || this.currentConversationId
      if (!targetId) return
      // 检查触发条件
      if (!this.apiKey.trim()) return
      // 检查模式：指定对话时从 conversationList 读取模式，当前对话用 chatMode
      const targetConv = this.conversationList.find(c => c.id === targetId)
      const targetMode = conversationId ? (targetConv?.mode || '') : this.chatMode
      if (targetMode !== 'brainstorm') return
      if (this.summarizedConversationIds.includes(targetId)) return
      // 检查消息数量
      const messages = conversationId
        ? (targetConv?.messages || [])
        : this.conversations
      const validMsgs = messages.filter(
        m => m.content && m.content.trim().length > 10 && m.role !== 'system'
      )
      if (validMsgs.length < 4) return

      // fire-and-forget，不阻塞当前操作
      this.summarizeAndImportCurrentConversation({ conversationId: targetId }).catch((err) => {
        console.warn('[AI] 后台摘要生成异常:', err)
      })
    },

    /** 创建新对话 */
    createConversation(): string {
      // A5：新建对话前，先保存当前对话并后台触发自动摘要（不阻塞切换）
      const previousConversationId = this.currentConversationId
      if (previousConversationId) {
        this.saveCurrentConversation()
        this._triggerAutoSummaryInBackground(previousConversationId)
      }

      // 立刻终止当前加载状态
      this._aborted = true
      this.abortController?.abort()
      this.loading = false
      this.pendingCreateTask = null
      this.pendingClarify = null
      this.clarifyRound = 0

      const newId = generateId()
      const now = new Date().toISOString()
      const welcomeMsg: ChatMessage = {
        id: generateId(),
        role: 'assistant',
        content: WELCOME_MESSAGE,
        timestamp: Date.now()
      }
      const newConv: Conversation = {
        id: newId,
        title: '新对话',
        messages: [welcomeMsg],
        mode: this.chatMode,
        brainstormMode: this.brainstormMode,
        createdAt: now,
        updatedAt: now
      }
      this.conversationList.unshift(newConv)
      this.currentConversationId = newId
      this.conversations = [welcomeMsg]
      localStorage.setItem(STORAGE_KEYS.currentConversationId, newId)
      saveConversationsToStorage(this.conversationList)
      return newId
    },

    /** 切换到指定对话 */
    switchConversation(id: string) {
      if (id === this.currentConversationId) return
      // 先保存当前对话
      this.saveCurrentConversation()

      // A5：切换前后台触发当前对话的自动摘要（不阻塞切换）
      const previousConversationId = this.currentConversationId
      if (previousConversationId) {
        this._triggerAutoSummaryInBackground(previousConversationId)
      }

      const target = this.conversationList.find(c => c.id === id)
      if (!target) return

      // 立刻终止当前加载状态
      this._aborted = true
      this.abortController?.abort()
      this.loading = false
      this.pendingCreateTask = null
      this.pendingClarify = null
      this.clarifyRound = 0

      this.currentConversationId = id
      // 深拷贝消息，避免双向绑定导致意外修改
      this.conversations = target.messages.map(m => ({ ...m }))
      // 同步模式状态
      this.chatMode = target.mode
      this.brainstormMode = target.brainstormMode || 'expand_refine'
      localStorage.setItem(STORAGE_KEYS.currentConversationId, id)
      localStorage.setItem(STORAGE_KEYS.chatMode, this.chatMode)
      localStorage.setItem(STORAGE_KEYS.brainstormMode, this.brainstormMode)
    },

    /** 删除指定对话 */
    deleteConversation(id: string) {
      const idx = this.conversationList.findIndex(c => c.id === id)
      if (idx < 0) return

      this.conversationList.splice(idx, 1)
      saveConversationsToStorage(this.conversationList)

      // 如果删除的是当前对话，切换到第一个或创建新对话
      if (id === this.currentConversationId) {
        if (this.conversationList.length > 0) {
          this.switchConversation(this.conversationList[0].id)
        } else {
          this.createConversation()
        }
      }
    },

    /** 重命名指定对话 */
    renameConversation(id: string, title: string) {
      const target = this.conversationList.find(c => c.id === id)
      if (!target) return
      const trimmed = title.trim()
      if (!trimmed) return
      target.title = trimmed
      target.updatedAt = new Date().toISOString()
      saveConversationsToStorage(this.conversationList)
    },

    setApiKey(key: string) {
      this.apiKey = key
      saveToStorage(STORAGE_KEYS.apiKey, key)
    },

    setApiEndpoint(endpoint: string) {
      this.apiEndpoint = endpoint.trim() || API_ENDPOINT
    },

    setModel(model: string) {
      this.currentModel = model || AI_MODEL
    },

    // ===== 多厂商配置管理 =====

    /**
     * 从后端加载厂商配置（厂商元信息 + 持久化 Key 配置）
     * 应用启动时调用一次
     */
    async loadProviderConfig() {
      try {
        const baseURL = await getApiBaseUrl()
        const response = await fetch(`${baseURL}/ai/provider-config`)
        if (!response.ok) return
        const data = await response.json()
        this.providers = data.providers || []
        this.providerConfig = data.config || null

        // 同步当前选中厂商的配置到 state（向后兼容 apiKey/apiEndpoint/currentModel）
        if (this.providerConfig) {
          // 如果当前厂商在配置中存在，使用配置中的值
          const keyCfg = this.providerConfig.providers?.[this.currentProvider]
          if (keyCfg) {
            // 注意：配置中的 apiKey 是脱敏的，不能直接覆盖 state.apiKey
            // state.apiKey 仍由用户在设置界面输入并保存到 localStorage
            if (keyCfg.apiEndpoint) this.apiEndpoint = keyCfg.apiEndpoint
            if (keyCfg.model) this.currentModel = keyCfg.model
          }
          // 同步模型参数
          if (this.providerConfig.modelParams) {
            this.modelParams = { ...this.modelParams, ...this.providerConfig.modelParams }
          }
        }
      } catch {
        // 加载失败静默处理，使用默认配置
      }
    },

    /**
     * 切换当前厂商
     * 会自动同步 apiEndpoint 和 currentModel 到 state
     */
    async setProvider(providerId: ProviderId) {
      this.currentProvider = providerId
      localStorage.setItem('ai-current-provider', providerId)

      // 同步厂商默认配置
      const provider = this.providers.find(p => p.id === providerId)
      if (provider) {
        this.apiEndpoint = provider.defaultEndpoint
        this.currentModel = provider.defaultModel
      }

      // 如果有持久化配置，使用配置中的值
      if (this.providerConfig) {
        const keyCfg = this.providerConfig.providers?.[providerId]
        if (keyCfg) {
          if (keyCfg.apiEndpoint) this.apiEndpoint = keyCfg.apiEndpoint
          if (keyCfg.model) this.currentModel = keyCfg.model
        }
      }

      // 通知后端设置默认厂商
      try {
        const baseURL = await getApiBaseUrl()
        await fetch(`${baseURL}/ai/provider-config/default`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ providerId })
        })
      } catch {
        // 后端设置失败静默处理
      }
    },

    /**
     * 保存厂商配置到后端
     * @param providerId 厂商标识
     * @param config 配置（apiKey / apiEndpoint / model / enabled）
     */
    async saveProviderKeyConfig(
      providerId: ProviderId,
      config: { apiKey?: string; apiEndpoint?: string; model?: string; enabled?: boolean }
    ) {
      const baseURL = await getApiBaseUrl()
      const response = await fetch(`${baseURL}/ai/provider-config/${providerId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config)
      })
      if (!response.ok) {
        const text = await response.text()
        throw new Error(`保存失败: ${text}`)
      }
      // 重新加载配置
      await this.loadProviderConfig()

      // 如果保存的是当前厂商，同步到 state
      if (providerId === this.currentProvider) {
        if (config.apiKey) this.setApiKey(config.apiKey)
        if (config.apiEndpoint) this.setApiEndpoint(config.apiEndpoint)
        if (config.model) this.setModel(config.model)
      }
    },

    /**
     * 测试厂商连接
     */
    async testProviderConnection(
      providerId: ProviderId,
      apiKey: string,
      apiEndpoint?: string,
      model?: string
    ): Promise<{ success: boolean; message: string }> {
      const baseURL = await getApiBaseUrl()
      const response = await fetch(`${baseURL}/ai/provider-config/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId, apiKey, apiEndpoint, model })
      })
      if (!response.ok) {
        return { success: false, message: `HTTP ${response.status}` }
      }
      return response.json()
    },

    /**
     * 更新模型参数
     */
    async updateModelParams(params: ModelParams) {
      this.modelParams = { ...this.modelParams, ...params }
      const baseURL = await getApiBaseUrl()
      await fetch(`${baseURL}/ai/provider-config/params`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.modelParams)
      })
    },

    setMaxClarifyRounds(value: number) {
      const clamped = Math.max(1, Math.min(50, Math.round(value)))
      this.maxClarifyRounds = clamped
      saveToStorage(STORAGE_KEYS.maxClarifyRounds, String(clamped))
    }
  }
})