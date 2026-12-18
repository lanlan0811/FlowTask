import { defineStore } from 'pinia'
import { useNotificationStore } from './notification'
import {
  fetchMcpConfigs,
  fetchMcpLogs,
  fetchMcpStats,
  createMcpConfig,
  updateMcpConfig,
  deleteMcpConfig,
  clearMcpLogs,
  type McpConfig,
  type McpLog,
  type McpStats,
  type CreateMcpConfigDto,
  type UpdateMcpConfigDto
} from '@/api/mcp'

/** 默认暴露的 MCP 工具列表 */
export const DEFAULT_MCP_TOOLS = [
  'create_task',
  'get_task',
  'list_tasks',
  'get_task_tree',
  'update_task',
  'update_acceptance_criteria',
  'update_execution_flow',
  'get_next_task',
  'submit_acceptance',
  'create_issue',
  'list_issues',
  'get_issue',
  'verify_issue'
]

/** 工具名 → 中文描述映射 */
export const TOOL_LABELS: Record<string, string> = {
  create_task: '创建任务',
  get_task: '获取任务详情',
  list_tasks: '列出任务',
  get_task_tree: '获取任务树',
  update_task: '更新任务',
  update_acceptance_criteria: '更新验收标准',
  update_execution_flow: '更新执行流程',
  get_next_task: '获取下一任务',
  submit_acceptance: '提交验收',
  create_issue: '创建问题清单',
  list_issues: '列出问题清单',
  get_issue: '获取问题清单详情',
  verify_issue: '验收问题清单'
}

/** 工具按功能分组（用于 UI 分区展示） */
export const TOOL_GROUPS: { label: string; tools: string[] }[] = [
  {
    label: '任务管理',
    tools: ['create_task', 'get_task', 'list_tasks', 'get_task_tree', 'update_task', 'update_acceptance_criteria', 'update_execution_flow', 'get_next_task', 'submit_acceptance']
  },
  {
    label: '问题清单',
    tools: ['create_issue', 'list_issues', 'get_issue', 'verify_issue']
  }
]

/** 工具完整定义（用于 SKILL 文档生成） */
export interface ToolParameter {
  name: string
  type: string
  required: boolean
  description: string
  enum?: string[]
  /** 参数约束说明（如互斥、依赖关系、格式限制等） */
  constraints?: string
}

/** 工具返回值字段定义 */
export interface ToolReturnField {
  field: string
  type: string
  description: string
}

/** 工具风险等级 */
export type ToolRiskLevel = 'low' | 'medium' | 'high'

export interface ToolDefinition {
  name: string
  label: string
  description: string
  /** 风险等级：low 直接执行 / medium 先提议 / high 仅查询或需明确指令 */
  riskLevel: ToolRiskLevel
  /** 是否需要用户确认（true 时 AI 必须先询问再调用） */
  requireConfirm: boolean
  parameters: ToolParameter[]
  /** 返回值结构说明 */
  returns: ToolReturnField[]
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'create_task',
    label: '创建任务',
    description: '创建一个新任务。可指定父任务 ID 实现嵌套层级，可设置标题、描述、优先级、验收标准等。验收标准为对象数组，每项含 content（必填）、status（可选，默认 pending）、notes（可选）。',
    riskLevel: 'medium',
    requireConfirm: true,
    parameters: [
      { name: 'title', type: 'string', required: true, description: '任务标题' },
      { name: 'description', type: 'string', required: false, description: '任务详细描述' },
      { name: 'parentId', type: 'string', required: false, description: '父任务 ID，不填则创建为根任务' },
      { name: 'priority', type: 'string', required: false, description: '优先级，默认 medium', enum: ['low', 'medium', 'high'] },
      { name: 'acceptanceCriteria', type: 'array', required: false, description: '验收标准列表（可选）。每项含 content（必填）、status（可选，默认 pending）、notes（可选）、requireManualReview（可选，默认 false，true 表示该标准 AI 不得代验，必须用户人工验收，适用于 UI/UX/界面/交互/视觉/布局/样式/动画/体验等 AI 无法客观判断的标准）' }
    ],
    returns: [
      { field: 'id', type: 'string', description: '新建任务 ID' },
      { field: 'title', type: 'string', description: '任务标题' },
      { field: 'parentId', type: 'string', description: '父任务 ID（根任务为空）' },
      { field: 'status', type: 'string', description: '初始状态，固定为 pending' },
      { field: 'priority', type: 'string', description: '优先级' },
      { field: 'progress', type: 'integer', description: '初始进度，固定为 0' },
      { field: 'acceptanceCriteriaList', type: 'array', description: '验收标准列表（含 criterionId/content/status/notes/requireManualReview）' },
      { field: 'createdAt', type: 'string', description: '创建时间 ISO 字符串' }
    ]
  },
  {
    name: 'get_task',
    label: '获取任务详情',
    description: '获取指定任务的详细信息，**仅返回一层直接子任务（不含孙任务）**。children 字段为精简版子任务列表，如需获取完整任务树层级结构（含所有后代节点），请使用 get_task_tree。',
    riskLevel: 'low',
    requireConfirm: false,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '任务 ID' }
    ],
    returns: [
      { field: 'id', type: 'string', description: '任务 ID' },
      { field: 'title', type: 'string', description: '任务标题' },
      { field: 'description', type: 'string', description: '任务描述' },
      { field: 'parentId', type: 'string', description: '父任务 ID（根任务为空）' },
      { field: 'status', type: 'string', description: '任务状态（pending/in_progress/completed/cancelled）' },
      { field: 'priority', type: 'string', description: '优先级（low/medium/high）' },
      { field: 'progress', type: 'integer', description: '进度（0-100）' },
      { field: 'children', type: 'array', description: '精简版直接子任务列表（仅一层，不含孙任务。含 id/title/status/progress/order/parentId）' },
      { field: 'acceptanceCriteriaList', type: 'array', description: '验收标准列表（含 criterionId/content/status/notes/requireManualReview）' },
      { field: 'executionOrder', type: 'array', description: '执行顺序数组（直接子任务 ID 有序列表）' },
      { field: 'blockDeep', type: 'boolean', description: '阻塞深入标记' },
      { field: 'acceptedAt', type: 'string', description: '验收通过时间（未验收为 null）' }
    ]
  },
  {
    name: 'list_tasks',
    label: '列出任务',
    description: '列出任务列表（仅返回一层，避免数据量过大）。不传 parentId 或传空字符串均返回所有根任务；传具体任务 ID 则返回该任务的直接子任务（不含孙任务）。如需查看单个任务详情（含描述、验收标准），请使用 get_task；如需一次性获取完整任务树层级结构（含所有后代节点），请使用 get_task_tree。',
    riskLevel: 'low',
    requireConfirm: false,
    parameters: [
      { name: 'parentId', type: 'string', required: false, description: '父任务 ID。不传或传空字符串返回根任务；传具体任务 ID 返回该任务的直接子任务（仅一层，不含孙任务）' }
    ],
    returns: [
      { field: 'data', type: 'array', description: '任务精简列表（含 id/title/status/priority/progress/order/parentId）' },
      { field: 'total', type: 'integer', description: '总数' }
    ]
  },
  {
    name: 'get_task_tree',
    label: '获取任务树',
    description: '获取指定任务的完整任务树层级结构（递归返回所有后代节点，不限制层级深度）。每个节点仅含 id/title/status/childrenCount/children 精简字段，剥离 description 等大字段以避免响应过大导致 MCP 调用失败或 AI 上下文过长。**与 get_task 区别**：get_task 仅返回一层直接子任务且含完整字段；本工具返回完整层级树但每节点仅精简字段。**使用场景**：任务合并预览、深度同步扫描、任务树全景展示、模糊需求关联性判断、判断叶子节点位置。',
    riskLevel: 'low',
    requireConfirm: false,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '任务 ID（必填，从该任务开始递归向下构建完整子树）' },
      { name: 'maxDepth', type: 'integer', required: false, description: '最大递归深度（可选，默认不限制）。1=仅直接子任务（等价于一层），2=含孙任务，3=含曾孙任务，不传=递归到所有叶子节点。建议任务树较大时主动传入以控制响应体积', constraints: '正整数；不传或非法值时不限制深度' }
    ],
    returns: [
      { field: 'root', type: 'object', description: '根任务节点（嵌套结构，含 id/title/status/childrenCount/children 数组，children 嵌套体现层级关系）' },
      { field: 'totalNodes', type: 'integer', description: '整棵树节点总数（便于 AI 判断任务树规模）' },
      { field: 'maxDepthApplied', type: 'integer', description: '实际应用的最大深度（null 表示未限制深度）' }
    ]
  },
  {
    name: 'update_task',
    label: '更新任务',
    description: '更新任务基础属性（标题、描述、状态、优先级、父任务归属）。验收标准请用 update_acceptance_criteria，执行流程请用 update_execution_flow。注意：修改 parentId 属于核心字段变更，AI 代理必须征得用户确认后才能执行。MCP 服务不可直接修改进度（progress），进度由任务状态自动联动：叶子任务标记 completed 时进度自动置 100，父任务进度由子任务自动计算。',
    riskLevel: 'medium',
    requireConfirm: true,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '任务 ID' },
      { name: 'title', type: 'string', required: false, description: '新标题（核心字段，需明确指令）', constraints: '属于核心字段，修改需用户明确指令' },
      { name: 'description', type: 'string', required: false, description: '新描述' },
      { name: 'status', type: 'string', required: false, description: '任务状态。后端安全约束：通过 MCP 标记 completed 时，后端会校验所有验收标准必须已全部 passed（无验收标准的任务允许直接标记）；若存在未通过标准，将拒绝并引导改用 submit_acceptance 提交验收。请优先使用 submit_acceptance 完成验收，而非直接设置 status=completed', enum: ['pending', 'in_progress', 'completed', 'cancelled'], constraints: 'MCP 标记 completed 时后端校验验收标准' },
      { name: 'priority', type: 'string', required: false, description: '优先级', enum: ['low', 'medium', 'high'] },
      { name: 'parentId', type: 'string', required: false, description: '新父任务 ID（核心字段，需用户明确指令）。传入空字符串将任务移为根任务，修改 parentId 时后端会自动进行环检测与进度重算', constraints: '属于核心字段，修改需用户明确指令' }
    ],
    returns: [
      { field: 'id', type: 'string', description: '任务 ID' },
      { field: 'title', type: 'string', description: '更新后的标题' },
      { field: 'status', type: 'string', description: '更新后的状态' },
      { field: 'priority', type: 'string', description: '更新后的优先级' },
      { field: 'progress', type: 'integer', description: '更新后的进度' },
      { field: 'parentId', type: 'string', description: '更新后的父任务 ID' },
      { field: 'updatedAt', type: 'string', description: '更新时间 ISO 字符串' }
    ]
  },
  {
    name: 'update_acceptance_criteria',
    label: '更新验收标准',
    description: '更新任务验收标准。支持两种互斥方式：1) acceptanceCriteria 全量替换（传入则替换全部，未传入的已有记录将被删除）；2) acceptanceCriteriaOps 增量操作数组（按顺序执行 add/update/delete，不影响未涉及记录）。两者不要同时传。',
    riskLevel: 'medium',
    requireConfirm: true,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '任务 ID' },
      { name: 'acceptanceCriteria', type: 'array', required: false, description: '验收标准列表（全量替换语义，与 acceptanceCriteriaOps 互斥）。每项含 content（必填）、status（可选，默认 pending）、notes（可选）、requireManualReview（可选，默认 false，true 表示该标准 AI 不得代验，必须用户人工验收）', constraints: '与 acceptanceCriteriaOps 互斥，不可同时传' },
      { name: 'acceptanceCriteriaOps', type: 'array', required: false, description: '验收标准增量操作（按数组顺序依次执行，与 acceptanceCriteria 互斥）。每项含 op（add/update/delete）、criterionId（update/delete 必填）、content（add 必填/update 可选）、status、notes、order、requireManualReview（add/update 可选，add 默认 false，true 表示强制人工验收）', constraints: '与 acceptanceCriteria 互斥，不可同时传' }
    ],
    returns: [
      { field: 'task', type: 'object', description: '任务更新结果（仅 acceptanceCriteria 全量替换时返回）' },
      { field: 'acceptanceCriteriaOps', type: 'array', description: '增量操作结果列表（仅 acceptanceCriteriaOps 时返回，每项含 op/criterionId/result）' }
    ]
  },
  {
    name: 'update_execution_flow',
    label: '更新执行流程',
    description: '更新任务执行流程规划（executionOrder 子任务执行顺序 + blockDeep 阻塞深入标记）。executionOrder 数组中的 ID 必须是该任务的直接子任务，后端会校验，非法 ID 调用直接失败。',
    riskLevel: 'medium',
    requireConfirm: true,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '任务 ID' },
      { name: 'executionOrder', type: 'array', required: false, description: '直接子任务 ID 的有序数组，数组顺序即执行顺序。传 null 或空数组清空，回退到 order 字段排序', constraints: '数组元素必须为当前任务直属子任务 ID，非法 ID 调用直接失败' },
      { name: 'blockDeep', type: 'boolean', required: false, description: '阻塞深入标记。true 时查找算法不深入该任务的子任务，直接返回该任务本身' }
    ],
    returns: [
      { field: 'taskId', type: 'string', description: '任务 ID' },
      { field: 'executionOrder', type: 'array', description: '更新后的执行顺序' },
      { field: 'blockDeep', type: 'boolean', description: '更新后的阻塞深入标记' }
    ]
  },
  {
    name: 'get_next_task',
    label: '获取下一任务',
    description: '获取下一个待执行的任务（混合策略：深度优先 + 支持阻塞 + 支持回溯）。从根任务逐层向下查找当前应执行的未完成叶子任务。',
    riskLevel: 'low',
    requireConfirm: false,
    parameters: [
      { name: 'parentId', type: 'string', required: false, description: '根任务 ID。从该任务开始递归查找当前应执行的叶子任务。不传时默认查找所有根任务中的第一个未完成任务作为入口' },
      { name: 'includePath', type: 'boolean', required: false, description: '是否在返回值中包含从根任务到目标任务的路径链路。默认 false' }
    ],
    returns: [
      { field: 'id', type: 'string', description: '推荐任务 ID（无可用任务时为 null）' },
      { field: 'title', type: 'string', description: '任务标题' },
      { field: 'parentId', type: 'string', description: '父任务 ID' },
      { field: 'priority', type: 'string', description: '优先级' },
      { field: 'dependencies', type: 'array', description: '依赖任务 ID 列表' },
      { field: 'reason', type: 'string', description: '推荐理由（无可用任务时返回空状态说明）' }
    ]
  },
  {
    name: 'submit_acceptance',
    label: '提交验收',
    description: '提交任务验收结果。通过则标记完成，未通过则回退为进行中并记录问题。**强制约束**：(1) 调用前必须先 get_task 获取 acceptanceCriteriaList，逐条核实每条标准是否真实达成，并传入 criteriaCheckResult；(2) 若任意一项 actualStatus 非 passed，必须传 passed=false，后端会拦截"假通过"；(3) 当 passed=false 时，AI 必须在收到返回值后立即链式调用 create_issue 创建独立问题清单（Issue，taskId 绑定当前失败任务 ID），每个未通过的问题创建一个独立 Issue，不得跳过此步骤、不得用 create_task 创建子任务替代。(4) MCP 通过验收（passed=true）时，若任务含 requireManualReview=true 的人工验收标准，必须为每条人工标准在 criteriaCheckResult 中提供非空 evidence 且 evidence 须反映人工验收反馈（包含「用户」或「人工」关键词），否则后端拒绝验收。此约束仅作用于 MCP 来源。',
    riskLevel: 'medium',
    requireConfirm: true,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '任务 ID' },
      { name: 'passed', type: 'boolean', required: true, description: '是否通过验收。注意：若传入 criteriaCheckResult 且任意 actualStatus 非 passed，则后端会拒绝 passed=true 的请求', constraints: '与 criteriaCheckResult 联动：后端硬性校验通过条件' },
      { name: 'notes', type: 'string', required: false, description: '验收说明或问题描述。passed=false 时建议在此字段记录每个未通过问题的简述' },
      { name: 'criteriaCheckResult', type: 'array', required: false, description: '验收标准逐条核查结果（强烈建议传入以触发后端硬性校验）。每项含 criterionId（验收标准ID）、actualStatus（passed/rejected/pending）、evidence（验证依据，客观事实陈述）。若传入且任意 actualStatus 非 passed，后端将拒绝 passed=true 的验收请求，强制触发问题清单流程。MCP passed=true 时，requireManualReview=true 的人工验收标准必须提供非空 evidence 且须反映人工验收反馈（包含「用户」或「人工」关键词），否则后端拒绝验收。', constraints: '一旦传入，后端将进行硬性校验：actualStatus 全部为 passed 才允许 passed=true。MCP passed=true 时 requireManualReview=true 的标准 evidence 必须非空且含「用户」或「人工」关键词' },
      { name: 'acceptanceMode', type: 'string', required: false, description: '验收模式', enum: ['ai_self', 'user_spot', 'user_manual'], constraints: '写入 task.acceptanceMode 字段，记录最近一次验收使用的模式。fatal/serious 级别问题建议使用 user_manual' }
    ],
    returns: [
      { field: 'taskId', type: 'string', description: '任务 ID' },
      { field: 'passed', type: 'boolean', description: '验收结果' },
      { field: 'needCreateIssueList', type: 'boolean', description: '是否必须立即创建独立问题清单 Issue（passed=false 时为 true，AI 必须立即链式调用 create_issue；passed=true 时为 false）' },
      { field: 'failedTaskId', type: 'string', description: '验收失败的任务 ID（仅 passed=false 时返回，直接用作 create_issue 的 taskId 绑定）' },
      { field: 'nextAction', type: 'string', description: '下一步强制指令（仅 passed=false 时返回，AI 必须按此指令链式调用 create_issue 创建独立 Issue）' },
      { field: 'message', type: 'string', description: '结果消息（passed=true 时为"验收通过"；passed=false 时含链式调用指令，AI 必须按 nextAction 字段执行）' }
    ]
  },
  {
    name: 'create_issue',
    label: '创建问题清单',
    description: '创建独立问题清单（Issue），绑定到指定任务用于追踪验收缺陷或修复项。**使用场景**：submit_acceptance(passed=false) 后必须立即链式调用本工具，每个未通过的验收标准创建一个独立 Issue（不要用 create_task 创建子任务替代）。Issue 拥有独立的状态流转（pending→fixing→verified→completed）和验收机制，不污染任务树。',
    riskLevel: 'medium',
    requireConfirm: true,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '关联任务 ID（必填，通常为 submit_acceptance 返回值的 failedTaskId）', constraints: 'Issue 通过 taskId 绑定到任务，不进入任务树' },
      { name: 'title', type: 'string', required: true, description: '问题简要描述' },
      { name: 'description', type: 'string', required: false, description: '问题完整上下文（包含未通过验收标准的 criterionId、evidence、具体缺陷说明）' },
      { name: 'severity', type: 'string', required: false, description: '严重级别', enum: ['fatal', 'serious', 'normal', 'suggestion'], constraints: 'fatal/serious 级别强制人工验收（user_manual）' },
      { name: 'acceptanceCriteria', type: 'array', required: true, description: '问题验收标准数组（必填，用于判定修复是否成功）。每项含 content（必填）、status（可选，默认 pending）、notes（可选）。与 create_task/update_task 的 acceptanceCriteria 数组类型统一。', constraints: '必须是非空数组，每项含 content 字段' },
      { name: 'acceptanceMode', type: 'string', required: false, description: '验收模式', enum: ['ai_self', 'user_spot', 'user_manual'], constraints: 'fatal/serious 级别问题必须使用 user_manual' }
    ],
    returns: [
      { field: 'id', type: 'string', description: '新建 Issue ID' },
      { field: 'taskId', type: 'string', description: '关联任务 ID' },
      { field: 'title', type: 'string', description: '问题标题' },
      { field: 'severity', type: 'string', description: '严重级别' },
      { field: 'status', type: 'string', description: '初始状态，固定为 pending' },
      { field: 'accepted', type: 'boolean', description: '初始验收标记，固定为 false' },
      { field: 'acceptanceMode', type: 'string', description: '验收模式' },
      { field: 'acceptanceCriteriaList', type: 'array', description: '验收标准列表（含 content/status/notes/order）' },
      { field: 'createdAt', type: 'string', description: '创建时间 ISO 字符串' }
    ]
  },
  {
    name: 'list_issues',
    label: '列出问题清单',
    description: '查询指定任务下的所有问题清单（Issue），按严重级别排序返回。**使用场景**：(1) 提交父任务验收前，先调用本工具检查子任务是否有未解决问题；(2) 修复 Issue 后查询确认状态；(3) 任务深度同步时扫描缺陷清单。',
    riskLevel: 'low',
    requireConfirm: false,
    parameters: [
      { name: 'taskId', type: 'string', required: true, description: '任务 ID' }
    ],
    returns: [
      { field: 'data', type: 'array', description: 'Issue 列表（含 id/title/severity/status/accepted/order）' },
      { field: 'total', type: 'integer', description: '问题总数' }
    ]
  },
  {
    name: 'get_issue',
    label: '获取问题清单详情',
    description: '获取指定问题清单（Issue）的详细信息，含完整上下文、验收标准、状态、上下文历史等。**使用场景**：修复 Issue 前查询完整信息、检查 contextHistory 累积的失败上下文。',
    riskLevel: 'low',
    requireConfirm: false,
    parameters: [
      { name: 'issueId', type: 'string', required: true, description: '问题 ID' }
    ],
    returns: [
      { field: 'id', type: 'string', description: 'Issue ID' },
      { field: 'taskId', type: 'string', description: '关联任务 ID' },
      { field: 'title', type: 'string', description: '问题标题' },
      { field: 'description', type: 'string', description: '问题完整上下文' },
      { field: 'severity', type: 'string', description: '严重级别' },
      { field: 'status', type: 'string', description: '状态（pending/fixing/verified/completed）' },
      { field: 'acceptanceCriteriaList', type: 'array', description: '验收标准列表（含 content/status/notes/order）' },
      { field: 'acceptanceMode', type: 'string', description: '验收模式' },
      { field: 'accepted', type: 'boolean', description: '是否已通过验收' },
      { field: 'contextHistory', type: 'string', description: '上下文历史 JSON（修复失败时累积）' },
      { field: 'fixedAt', type: 'string', description: '修复完成时间（未修复为 null）' },
      { field: 'createdAt', type: 'string', description: '创建时间' },
      { field: 'updatedAt', type: 'string', description: '更新时间' }
    ]
  },
  {
    name: 'verify_issue',
    label: '验收问题清单',
    description: '提交问题清单（Issue）的修复验收结果。**强制约束**：(1) fatal/serious 级别问题必须使用 mode=user_manual（人工验收），ai_self 模式会被后端拒绝；(2) passed=false 时建议通过 contextAppend 补充失败上下文，便于下次修复；(3) passed=true 时 Issue 状态进入 verified，accepted 标记为 true。**使用场景**：AI 修复 Issue 后自验、用户抽查确认、核心问题人工验收。',
    riskLevel: 'medium',
    requireConfirm: true,
    parameters: [
      { name: 'issueId', type: 'string', required: true, description: '问题 ID' },
      { name: 'passed', type: 'boolean', required: true, description: '是否通过验收' },
      { name: 'notes', type: 'string', required: false, description: '验收说明' },
      { name: 'mode', type: 'string', required: false, description: '验收模式', enum: ['ai_self', 'user_spot', 'user_manual'], constraints: 'fatal/serious 级别问题强制使用 user_manual' },
      { name: 'contextAppend', type: 'string', required: false, description: '修复失败时补充的上下文信息（passed=false 时使用，会追加到 contextHistory）' }
    ],
    returns: [
      { field: 'id', type: 'string', description: 'Issue ID' },
      { field: 'taskId', type: 'string', description: '关联任务 ID' },
      { field: 'title', type: 'string', description: '问题标题' },
      { field: 'status', type: 'string', description: '验收后状态（passed=true → verified；passed=false → fixing）' },
      { field: 'accepted', type: 'boolean', description: '是否通过验收（passed=true 时为 true）' },
      { field: 'acceptanceMode', type: 'string', description: '验收模式' },
      { field: 'fixedAt', type: 'string', description: '修复完成时间（passed=true 时返回）' },
      { field: 'updatedAt', type: 'string', description: '更新时间' }
    ]
  }
]

/** 日志类型映射 */
export const LOG_TYPE_LABELS: Record<string, string> = {
  connection: '连接',
  tool_call: '工具调用',
  error: '错误',
  info: '信息'
}

interface McpState {
  configs: McpConfig[]
  logs: McpLog[]
  stats: McpStats
  logsTotal: number
  loading: boolean
  logsLoading: boolean
  /** 运行中的 MCP 进程状态：configId → { running, startedAt, listenPort } */
  processStatus: Record<string, { running: boolean; startedAt: number | null; listenPort: number | null }>
}

export const useMcpStore = defineStore('mcp', {
  state: (): McpState => ({
    configs: [],
    logs: [],
    stats: {
      totalConfigs: 0,
      enabledConfigs: 0,
      totalCalls: 0,
      errorCount: 0
    },
    logsTotal: 0,
    loading: false,
    logsLoading: false,
    processStatus: {}
  }),

  actions: {
    async loadConfigs() {
      this.loading = true
      try {
        this.configs = await fetchMcpConfigs()
        // 加载配置后同步进程状态
        await this.refreshAllProcessStatus()
      } finally {
        this.loading = false
      }
    },

    async loadStats() {
      this.stats = await fetchMcpStats()
    },

    async loadLogs(configId?: string, logType?: string, limit = 100, offset = 0) {
      this.logsLoading = true
      try {
        const result = await fetchMcpLogs(configId, logType, limit, offset)
        this.logs = result.data
        this.logsTotal = result.total
      } finally {
        this.logsLoading = false
      }
    },

    async createConfig(dto: CreateMcpConfigDto) {
      const config = await createMcpConfig(dto)
      this.configs.push(config)
      return config
    },

    async updateConfig(id: string, dto: UpdateMcpConfigDto) {
      const config = await updateMcpConfig(id, dto)
      const idx = this.configs.findIndex((c) => c.id === id)
      if (idx !== -1) this.configs[idx] = config
      return config
    },

    async deleteConfig(id: string) {
      // 先停止可能仍在运行的 MCP 子进程（进程管理只在主进程）
      try {
        await window.api.mcpStop(id)
      } catch {
        // 未运行时忽略
      }
      delete this.processStatus[id]
      await deleteMcpConfig(id)
      this.configs = this.configs.filter((c) => c.id !== id)
      // 删除关联日志
      this.logs = this.logs.filter((l) => l.configId !== id)
    },

    async clearLogs(configId?: string) {
      await clearMcpLogs(configId)
      if (configId) {
        this.logs = this.logs.filter((l) => l.configId !== configId)
      } else {
        this.logs = []
      }
      this.logsTotal = 0
    },

    /** 启动 MCP 服务 */
    async startProcess(config: McpConfig, serverPort: number) {
      const exposedTools = JSON.parse(config.exposedTools || '[]') as string[]
      const success = await window.api.mcpStart({
        configId: config.id,
        transport: config.transport,
        host: config.host,
        port: config.port,
        lastListenPort: config.lastListenPort,
        serverPort,
        exposedTools,
        rateLimit: config.rateLimit,
        logEnabled: config.logEnabled,
        useWhitelist: config.useWhitelist
      })
      if (success) {
        this.processStatus[config.id] = { running: true, startedAt: Date.now(), listenPort: config.port }
        // 自动分配端口模式下，需轮询后端 status 接口获取实际监听端口
        // 子进程启动 → 加载 Node.js → 初始化 MCP server → listen 回调输出端口到 stderr
        // 整个流程通常 200~800ms，但冷启动或低配机器可能需要 2~3 秒
        // 因此采用轮询策略：最多 10 次 × 300ms = 3 秒，拿到端口立即提前退出
        if (config.port === null) {
          for (let i = 0; i < 10; i++) {
            await new Promise((resolve) => setTimeout(resolve, 300))
            try {
              await this.refreshProcessStatus(config.id)
              if (this.processStatus[config.id]?.listenPort) {
                break // 已拿到实际端口，提前退出
              }
            } catch {
              // 忽略刷新失败，继续重试
            }
          }
        } else {
          // 用户指定端口：短暂等待 300ms 让状态同步即可
          await new Promise((resolve) => setTimeout(resolve, 300))
          try {
            await this.refreshProcessStatus(config.id)
          } catch {
            // 忽略刷新失败
          }
        }
      }
      // 添加通知：显示实际监听端口
      // 优先级：config.port（用户指定）> processStatus.listenPort（后端实际捕获）
      const notificationStore = useNotificationStore()
      const actualPort = config.port ?? this.processStatus[config.id]?.listenPort ?? null
      notificationStore.notifyMcpCall(
        `MCP 服务启动 [${config.name}]`,
        success,
        success
          ? `传输方式: ${config.transport}，端口: ${actualPort ?? '自动分配中...'}`
          : '启动失败，请检查配置'
      )
      return success
    },

    /** 停止 MCP 服务 */
    async stopProcess(configId: string) {
      const success = await window.api.mcpStop(configId)
      if (success) {
        this.processStatus[configId] = { running: false, startedAt: null, listenPort: null }
      }
      // 添加通知
      const notificationStore = useNotificationStore()
      const configName = this.configs.find(c => c.id === configId)?.name || configId
      notificationStore.notifyMcpCall(
        `MCP 服务停止 [${configName}]`,
        success,
        success ? '服务已停止' : '停止失败'
      )
      return success
    },

    /** 刷新单个 MCP 进程状态 */
    async refreshProcessStatus(configId: string) {
      const status = await window.api.mcpStatus(configId)
      this.processStatus[configId] = status
    },

    /** 刷新所有 MCP 进程状态 */
    async refreshAllProcessStatus() {
      for (const config of this.configs) {
        const status = await window.api.mcpStatus(config.id)
        this.processStatus[config.id] = status
      }
    },

    /** 生成 AI IDE 配置 JSON */
    async generateIdeConfig(config: McpConfig) {
      const exposedTools = JSON.parse(config.exposedTools || '[]') as string[]
      return await window.api.mcpGenerateConfig({
        transport: config.transport,
        host: config.host,
        publicHost: config.publicHost,
        port: config.port,
        exposePort: config.exposePort,
        exposedTools,
        rateLimit: config.rateLimit,
        logEnabled: config.logEnabled,
        useWhitelist: config.useWhitelist,
        configId: config.id,
        configName: config.name
      })
    }
  }
})
