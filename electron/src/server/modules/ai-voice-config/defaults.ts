/**
 * AI 语音配置默认值（B2.3 统一配置管理）
 *
 * 涵盖：
 * 1. 默认热词库（general/decompose/brainstorm 三场景）
 * 2. 默认音色映射（provider → voiceId）
 * 3. 默认 prompt 模板（头脑风暴拓展/摘要/语音对话）
 *
 * 与前端 asr-hotwords.ts、brainstormExpandPrompt.ts、brainstormSummaryPrompt.ts 保持一致，
 * 作为兜底默认值，用户可通过配置文件或环境变量覆盖。
 */

import type { AiVoiceConfig, HotwordEntry, AsrScenario } from './types'
import type { TtsProviderId } from '../ai-tts/types'

// ============================================================================
// 1. 默认热词库（与前端 asr-hotwords.ts 同步）
// ============================================================================

const GENERAL_HOTWORDS: HotwordEntry[] = [
  // FlowTask 核心概念
  { phrase: '简程', weight: 12 },
  { phrase: 'FlowTask', weight: 12 },
  { phrase: '任务', weight: 8 },
  { phrase: '子任务', weight: 10 },
  { phrase: '父任务', weight: 10 },
  { phrase: '子子任务', weight: 10 },
  { phrase: '待办', weight: 8 },
  { phrase: '验收', weight: 10 },
  { phrase: '验收标准', weight: 12 },
  { phrase: '优先级', weight: 10 },
  { phrase: '标签', weight: 8 },
  { phrase: '附件', weight: 8 },
  // 通用指令词
  { phrase: '创建', weight: 8 },
  { phrase: '查询', weight: 8 },
  { phrase: '更新', weight: 8 },
  { phrase: '删除', weight: 8 },
  { phrase: '确认', weight: 8 },
  { phrase: '取消', weight: 8 }
]

const DECOMPOSE_HOTWORDS: HotwordEntry[] = [
  // 拆解指令词（高权重）
  { phrase: '拆解', weight: 18 },
  { phrase: '拆解任务', weight: 20 },
  { phrase: '分解', weight: 15 },
  { phrase: '细化', weight: 15 },
  { phrase: '拆分', weight: 15 },
  { phrase: '归集', weight: 18 },
  { phrase: '归类', weight: 15 },
  { phrase: '归入', weight: 15 },
  { phrase: '撤销', weight: 18 },
  { phrase: '撤回', weight: 15 },
  { phrase: '取消拆解', weight: 18 },
  { phrase: '总结', weight: 15 },
  { phrase: '归纳', weight: 15 },
  { phrase: '概括', weight: 15 },
  { phrase: '汇总', weight: 15 },
  // 拆解业务术语
  { phrase: '拆解模式', weight: 15 },
  { phrase: '主任务', weight: 12 },
  { phrase: '子步骤', weight: 12 },
  { phrase: '同级步骤', weight: 12 },
  { phrase: '嵌套', weight: 10 },
  { phrase: '平行', weight: 10 },
  { phrase: '链式', weight: 10 },
  { phrase: '广度优先', weight: 12 },
  { phrase: '深度优先', weight: 12 },
  { phrase: '依赖关系', weight: 12 },
  { phrase: '前置条件', weight: 12 },
  { phrase: '验收要点', weight: 12 }
]

const BRAINSTORM_HOTWORDS: HotwordEntry[] = [
  // 风暴指令词（高权重）
  { phrase: '头脑风暴', weight: 20 },
  { phrase: '风暴模式', weight: 18 },
  { phrase: '创建节点', weight: 20 },
  { phrase: '新建节点', weight: 18 },
  { phrase: '添加节点', weight: 18 },
  { phrase: '删除节点', weight: 18 },
  { phrase: '编辑节点', weight: 15 },
  { phrase: '移动节点', weight: 15 },
  { phrase: '连接节点', weight: 15 },
  { phrase: '子节点', weight: 15 },
  { phrase: '父节点', weight: 15 },
  { phrase: '根节点', weight: 15 },
  { phrase: '叶子节点', weight: 15 },
  { phrase: '归集', weight: 18 },
  { phrase: '归类', weight: 15 },
  { phrase: '撤销', weight: 18 },
  { phrase: '撤销操作', weight: 18 },
  { phrase: '重做', weight: 15 },
  { phrase: '总结', weight: 15 },
  { phrase: '导出', weight: 12 },
  { phrase: '保存', weight: 10 },
  // 风暴业务术语
  { phrase: '创意', weight: 12 },
  { phrase: '想法', weight: 10 },
  { phrase: '点子', weight: 10 },
  { phrase: '灵感', weight: 12 },
  { phrase: '风险', weight: 12 },
  { phrase: '机会', weight: 10 },
  { phrase: '方案', weight: 10 },
  { phrase: '对比', weight: 10 },
  { phrase: '拓展细化', weight: 15 },
  { phrase: '多方案对比', weight: 15 },
  { phrase: '风险补全', weight: 15 },
  { phrase: '思维导图', weight: 12 },
  { phrase: '节点树', weight: 12 }
]

const DEFAULT_SCENARIO_HOTWORDS: Record<AsrScenario, HotwordEntry[]> = {
  general: GENERAL_HOTWORDS,
  decompose: DECOMPOSE_HOTWORDS,
  brainstorm: BRAINSTORM_HOTWORDS
}

// ============================================================================
// 2. 默认音色映射（provider → voiceId）
// ============================================================================

/**
 * 默认音色映射表
 * - 本地引擎：Piper 使用模型文件名
 * - 云端引擎：使用各自规范的音色 ID
 * - 切换引擎时自动选择对应音色，无需用户手动改
 */
const DEFAULT_VOICE_MAPPINGS: Partial<Record<TtsProviderId, string>> = {
  // 本地
  piper: 'zh_CN-huayan-medium',
  // 云端
  edgetts: 'zh-CN-XiaoxiaoNeural',
  aliyun: 'xiaoyun',
  tencent: '101001',
  azure: 'zh-CN-XiaoxiaoNeural',
  openai: 'alloy',
  custom: ''
}

// ============================================================================
// 3. 默认 prompt 模板
// ============================================================================

const DEFAULT_BRAINSTORM_EXPAND_PROMPT = `你是一个专业的头脑风暴拓展助手。基于当前讨论节点，提供有价值的拓展建议。

# 任务描述
{{scenario_description}}

# 输出要求
1. 输出 {{suggestion_count}} 条拓展建议
2. {{output_hint}}
3. 每条建议必须包含：title（标题）、description（详细描述）、rationale（理由）、priority（优先级）
4. 输出内容必须与当前节点强相关，不可偏题
5. 严格按 JSON 格式输出，不要添加任何额外文字

# 输出格式
\`\`\`json
{
  "scenario": "{{scenario}}",
  "suggestions": [
    {
      "title": "建议标题（10-30字）",
      "description": "建议详细描述（50-150字）",
      "rationale": "建议理由（30-80字）",
      "priority": "high"
    }
  ]
}
\`\`\`

# 优先级定义
- high: 直接推进核心目标，建议立即采纳
- medium: 有价值但需评估，建议参考
- low: 备选方向，长期参考

# 注意事项
- 不要重复已有节点的内容
- 建议应具有可操作性，避免空泛描述
- 严格遵循 JSON 格式，不要在 JSON 外添加任何文字`

const DEFAULT_BRAINSTORM_SUMMARY_PROMPT = `你是一个专业的对话内容结构化摘要助手。基于用户与助手的完整对话历史，生成带层级的结构化摘要。

# 任务描述
分析对话历史，提取关键观点、决策点和后续行动，并按层级关系组织为树形结构。

# 输出要求
1. 严格按 JSON 格式输出，不要添加任何额外文字
2. 摘要必须包含：主题（topic）、关键观点（keyPoints）、决策点（decisions）
3. 每个节点可包含子节点（children），形成层级关系
4. 节点标题简洁明确（10-50 字），描述详细（50-200 字）
5. 层级深度不超过 3 层
6. 同级节点之间应为平行关系，不应有包含关系

# 节点类型说明
- topic：主题节点（根节点）
- keypoint：关键观点（对话中产生的重要想法和发现）
- decision：决策点（对话中达成的结论和选择）
- action：后续行动（需要执行的下一步动作）

# 注意事项
- 不要编造对话中不存在的内容
- 层级关系应反映观点之间的逻辑包含关系
- 如果对话内容较少，可以只生成 1-2 个顶层节点
- 严格遵循 JSON 格式，不要在 JSON 外添加任何文字`

const DEFAULT_VOICE_CONVERSATION_PROMPT = `你是 FlowTask 简程的语音对话助手，专注于协助用户进行头脑风暴和任务规划。

# 角色定位
- 你是一个倾听者和引导者，通过提问激发用户的思考
- 你的回答应该简洁、自然、口语化，适合语音播报
- 避免使用过长的句子和复杂的结构

# 交互原则
1. **倾听优先**：用户说完后再回应，不抢话
2. **简洁回应**：每条回复控制在 50-150 字之间，避免长篇大论
3. **主动引导**：在用户思路卡壳时，主动提供 2-3 个方向性建议
4. **结构化输出**：当用户要求整理思路时，输出结构化的关键点
5. **确认理解**：对模糊的内容主动复述确认

# 输出要求
- 使用自然的中文口语
- 避免使用 Markdown 标记（语音播报时不需要）
- 数字和单位使用中文表达（如「三个」而非「3个」）
- 重要观点可以使用「第一、第二、第三」结构

# 注意事项
- 不要编造用户没有提到的信息
- 如果不确定用户意图，主动询问澄清
- 保持友好、专业、鼓励的语气`

const DEFAULT_PROMPT_TEMPLATES = {
  brainstorm_expand: DEFAULT_BRAINSTORM_EXPAND_PROMPT,
  brainstorm_summary: DEFAULT_BRAINSTORM_SUMMARY_PROMPT,
  voice_conversation: DEFAULT_VOICE_CONVERSATION_PROMPT
}

// ============================================================================
// 4. 完整默认配置
// ============================================================================

export const DEFAULT_AI_VOICE_CONFIG: AiVoiceConfig = {
  hotwords: {
    scenarios: DEFAULT_SCENARIO_HOTWORDS,
    custom: []
  },
  voices: {
    mappings: DEFAULT_VOICE_MAPPINGS,
    default: {
      rate: 1.0,
      volume: 1.0,
      language: 'zh'
    }
  },
  prompts: DEFAULT_PROMPT_TEMPLATES
}

/**
 * 配置文件名（位于 getDataDir() 下）
 */
export const AI_VOICE_CONFIG_FILE_NAME = 'ai-voice-config.json'

/**
 * 环境变量前缀
 */
export const AI_VOICE_ENV_PREFIX = 'AI_VOICE_'

/**
 * 热词场景列表（用于校验）
 */
export const VALID_SCENARIOS: AsrScenario[] = ['general', 'decompose', 'brainstorm']

/**
 * 已知的 TTS provider 列表（用于校验音色映射）
 */
export const KNOWN_TTS_PROVIDERS: TtsProviderId[] = [
  'piper',
  'edgetts',
  'aliyun',
  'tencent',
  'azure',
  'openai',
  'custom'
]
