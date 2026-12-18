/**
 * MCP Server 核心 - 基于 JSON-RPC 2.0 的轻量级 MCP 协议实现
 * 支持三种传输方式：stdio / http / sse
 *
 * 协议参考：https://spec.modelcontextprotocol.io/
 * 支持的方法：
 * - initialize: 初始化握手
 * - notifications/initialized: 客户端通知初始化完成
 * - tools/list: 列出可用工具
 * - tools/call: 调用工具
 * - shutdown: 关闭服务
 *
 * 传输方式：
 * - stdio: 通过 stdin/stdout 传输（默认）
 * - http:  双端点 POST /mcp + GET /mcp（长轮询获取服务端推送）
 * - sse:   标准 MCP SSE 协议 GET /sse + POST /messages
 */

import * as readline from 'readline'
import * as http from 'http'
import { PendingRequestRegistry } from './pending-registry'
import { evaluateMcpRequestGuard, isAllowedMcpOrigin } from './transport-guard'

// Node.js 18+ 内置全局 fetch，无需额外导入

// ===== 类型定义 =====

interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: string | number | null
  method: string
  params?: Record<string, unknown>
}

interface JsonRpcNotification {
  jsonrpc: '2.0'
  method: string
  params?: Record<string, unknown>
}

interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

interface McpTool {
  name: string
  description: string
  inputSchema: {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
  }
}

interface McpConfig {
  configId: string
  transport: string // stdio | http | sse
  host: string
  port: number | null // null 表示自动分配
  preferredPort: number | null // 上次使用的端口（仅 port=null 时生效，被占用则自动分配新端口）
  serverPort: number
  exposedTools: string[]
  rateLimit: number
  logEnabled: boolean
  useWhitelist: boolean
}

// ===== 工具定义 =====

const ALL_TOOLS: McpTool[] = [
  {
    name: 'create_task',
    description: '创建一个新任务。可指定父任务 ID 实现嵌套层级，可设置标题、描述、优先级、验收标准等。验收标准为对象数组，每项含 content（必填）、status（可选，默认 pending）、notes（可选）、requireManualReview（可选，默认 false，标记为 true 时 AI 不可代验，必须用户人工验收，适用于 UI/UX/界面/交互/视觉/布局等 AI 无法客观判断的标准）。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '任务标题（必填）' },
        description: { type: 'string', description: '任务详细描述' },
        parentId: { type: 'string', description: '父任务 ID，不填则创建为根任务' },
        priority: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: '优先级：low/medium/high，默认 medium'
        },
        acceptanceCriteria: {
          type: 'array',
          description: '验收标准列表（可选）。每项是一条可独立验收的标准，创建任务时一并写入。',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string', description: '验收标准内容（必填）' },
              status: { type: 'string', enum: ['pending', 'passed', 'rejected'], description: '初始状态，默认 pending' },
              notes: { type: 'string', description: '备注（可选）' },
              requireManualReview: { type: 'boolean', description: '是否强制人工验收（可选，默认 false）。true 表示该标准 AI 不可代验，必须用户人工验收。AI 自动判断规则：验收标准内容含 UI/UX/界面/交互/视觉/布局/样式/动画/体验/外观/显示/排版/配色/图标/按钮/弹窗/动画效果等关键词时，应自动标记为 true' }
            },
            required: ['content']
          }
        }
      },
      required: ['title']
    }
  },
  {
    name: 'get_task',
    description:
      '获取指定任务的详细信息，包含精简版子任务列表（children: id/title/status/progress/priority/order）和验收标准列表（acceptanceCriteriaList）。调用方可通过 children 判断是否有子任务及子任务完成情况，决定执行流程。**选择建议**：仅需一层子任务列表且不需要任务本身详情时，优先用 list_tasks(parentId=taskId) 以避免拉取 description 等大字段；需要看完整任务树（多层）时用 get_task_tree；本工具适合「需要单任务完整详情（描述、验收标准）+ 子任务概况」的场景。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: '任务 ID' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'list_tasks',
    description:
      '列出任务列表（仅返回一层，避免数据量过大）。不传 parentId 或传空字符串均返回所有根任务；传具体任务 ID 则返回该任务的直接子任务。**选择建议**：(1) 浏览根任务列表——不传 parentId，本工具是唯一支持此场景的工具；(2) 仅需一层子任务——优先用本工具(parentId=X)，比 get_task(X) 更轻量（不含 description 等大字段），比 get_task_tree(X, maxDepth=1) 字段更全（含 startTime/endTime/duration 等时间字段）；(3) 需要任务本身详情——用 get_task；(4) 需要多层树——用 get_task_tree。',
    inputSchema: {
      type: 'object',
      properties: {
        parentId: {
          type: 'string',
          description:
            '父任务 ID。不传或传空字符串返回根任务；传具体任务 ID 返回该任务的直接子任务（仅一层，不含孙任务）'
        }
      }
    }
  },
  {
    name: 'get_task_tree',
    description:
      '获取指定任务的完整任务树层级结构（递归返回所有后代节点，不限制层级深度）。每个节点仅含 id/title/status/childrenCount/children 字段，剥离 description 等大字段以避免响应过大导致 MCP 调用失败或 AI 上下文过长。与 get_task 区别：get_task 仅返回一层直接子任务且含完整字段；本工具返回完整层级树但每节点仅精简字段。**使用场景**：任务合并预览、深度同步扫描、任务树全景展示、模糊需求关联性判断。**选择建议**：需要多层树结构（≥2层）或需要节点统计（totalNodes/hasDeeper）时用本工具；仅需一层子任务时优先用 list_tasks(parentId=X)（字段更全、含时间字段）或 get_task(X)（含任务详情与验收标准）；本工具剥离了 description/progress/priority 等字段，不适合需要这些字段的场景。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: {
          type: 'string',
          description: '任务 ID（必填，从该任务开始递归向下构建完整子树）'
        },
        maxDepth: {
          type: 'integer',
          description: '最大递归深度（可选，默认不限制）。1=仅直接子任务（等价于一层），2=含孙任务，3=含曾孙任务，不传=递归到所有叶子节点。建议任务树较大时主动传入以控制响应体积'
        }
      },
      required: ['taskId']
    }
  },
  {
    name: 'update_task',
    description: '更新任务基础属性（标题、描述、状态、优先级、父任务归属）。验收标准请用 update_acceptance_criteria，执行流程请用 update_execution_flow。注意：修改 parentId 属于核心字段变更，AI 代理必须征得用户确认后才能执行。MCP 服务不可直接修改进度（progress），进度由任务状态自动联动：叶子任务标记 completed 时进度自动置 100，父任务进度由子任务自动计算。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: '任务 ID' },
        title: { type: 'string', description: '新标题（核心字段，需明确指令）' },
        description: { type: 'string', description: '新描述' },
        status: {
          type: 'string',
          enum: ['pending', 'in_progress', 'completed', 'cancelled'],
          description: '任务状态。后端安全约束：通过 MCP 标记 completed 时，后端会校验所有验收标准必须已全部 passed（无验收标准的任务允许直接标记）；若存在未通过标准，将拒绝并引导改用 submit_acceptance 提交验收。请优先使用 submit_acceptance 完成验收，而非直接设置 status=completed。'
        },
        priority: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: '优先级'
        },
        parentId: {
          type: 'string',
          description: '新父任务 ID（核心字段，需用户明确指令）。传入空字符串或 null 将任务移为根任务。修改 parentId 时后端会自动进行环检测与进度重算。'
        }
      },
      required: ['taskId']
    }
  },
  {
    name: 'update_acceptance_criteria',
    description: '更新任务验收标准。支持两种互斥方式：1) acceptanceCriteria 全量替换（传入则替换全部，未传入的已有记录将被删除）；2) acceptanceCriteriaOps 增量操作数组（按顺序执行 add/update/delete，不影响未涉及记录）。两者不要同时传。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: '任务 ID' },
        acceptanceCriteria: {
          type: 'array',
          description: '验收标准列表（全量替换语义，与 acceptanceCriteriaOps 互斥）。每项含 content（必填）、status（可选，默认 pending）、notes（可选）、requireManualReview（可选，默认 false，true 表示强制人工验收）。',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string', description: '验收标准内容（必填）' },
              status: { type: 'string', enum: ['pending', 'passed', 'rejected'], description: '状态，默认 pending' },
              notes: { type: 'string', description: '备注（可选）' },
              requireManualReview: { type: 'boolean', description: '是否强制人工验收（可选，默认 false）。true 表示该标准 AI 不可代验，必须用户人工验收' }
            },
            required: ['content']
          }
        },
        acceptanceCriteriaOps: {
          type: 'array',
          description: '验收标准增量操作（按数组顺序依次执行，与 acceptanceCriteria 互斥）。用于新增/更新/删除单条记录，不影响未涉及记录。',
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['add', 'update', 'delete'], description: '操作类型：add 新增、update 更新、delete 删除' },
              criterionId: { type: 'string', description: '验收标准 ID（update/delete 必填）' },
              content: { type: 'string', description: '验收标准内容（add 必填，update 可选）' },
              status: { type: 'string', enum: ['pending', 'passed', 'rejected'], description: '状态（add/update 可选，add 默认 pending）' },
              notes: { type: 'string', description: '备注（add/update 可选）' },
              order: { type: 'integer', description: '排序值（update 可选）' },
              requireManualReview: { type: 'boolean', description: '是否强制人工验收（add/update 可选，add 默认 false）。true 表示该标准 AI 不可代验，必须用户人工验收' }
            },
            required: ['op']
          }
        }
      },
      required: ['taskId']
    }
  },
  {
    name: 'update_execution_flow',
    description: '更新任务执行流程规划（executionOrder 子任务执行顺序 + blockDeep 阻塞深入标记）。executionOrder 数组中的 ID 必须是该任务的直接子任务，后端会校验，非法 ID 调用直接失败。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: '任务 ID' },
        executionOrder: {
          type: 'array',
          items: { type: 'string' },
          description: '直接子任务 ID 的有序数组，数组顺序即执行顺序。传 null 或空数组清空，回退到 order 字段排序。数组中的 ID 必须是该任务的直接子任务'
        },
        blockDeep: {
          type: 'boolean',
          description: '阻塞深入标记。true 时查找算法不深入该任务的子任务，直接返回该任务本身'
        }
      },
      required: ['taskId']
    }
  },
  {
    name: 'get_next_task',
    description: '获取下一个待执行的任务（混合策略：深度优先 + 支持阻塞 + 支持回溯）。从根任务逐层向下查找当前应执行的未完成叶子任务。',
    inputSchema: {
      type: 'object',
      properties: {
        parentId: {
          type: 'string',
          description: '根任务 ID。从该任务开始递归查找当前应执行的叶子任务。不传时默认查找所有根任务中的第一个未完成任务作为入口'
        },
        includePath: {
          type: 'boolean',
          description: '是否在返回值中包含从根任务到目标任务的路径链路。默认 false',
          default: false
        }
      }
    }
  },
  {
    name: 'submit_acceptance',
    description: '提交任务验收结果。通过则标记完成，未通过则回退为进行中并记录问题。**强制约束**：(1) 调用前必须先 get_task 获取 acceptanceCriteriaList，逐条核实每条标准是否真实达成，并传入 criteriaCheckResult；(2) 若任意一项 actualStatus 非 passed，必须传 passed=false，后端会拦截"假通过"；(3) 当 passed=false 时，AI 必须在收到返回值后立即链式调用 create_issue 创建独立问题清单（Issue，taskId 绑定当前失败任务 ID），每个未通过的问题创建一个独立 Issue，不得跳过此步骤、不得用 create_task 创建子任务替代。(4) MCP 通过验收（passed=true）时，若任务含 requireManualReview=true 的人工验收标准，必须为每条人工标准在 criteriaCheckResult 中提供非空 evidence 且 evidence 须反映人工验收反馈（包含「用户」或「人工」关键词），否则后端拒绝验收。此约束仅作用于 MCP 来源。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: '任务 ID' },
        passed: { type: 'boolean', description: '是否通过验收。注意：若传入 criteriaCheckResult 且任意 actualStatus 非 passed，则后端会拒绝 passed=true 的请求' },
        notes: { type: 'string', description: '验收说明或问题描述。passed=false 时建议在此字段记录每个未通过问题的简述' },
        criteriaCheckResult: {
          type: 'array',
          description: '验收标准逐条核查结果（强烈建议传入以触发后端硬性校验）。每项含 criterionId（验收标准ID）、actualStatus（passed/rejected/pending）、evidence（验证依据，客观事实陈述）。若传入且任意 actualStatus 非 passed，后端将拒绝 passed=true 的验收请求，强制触发问题清单流程。MCP passed=true 时，requireManualReview=true 的人工验收标准必须提供非空 evidence 且须反映人工验收反馈（包含「用户」或「人工」关键词），否则后端拒绝验收。',
          items: {
            type: 'object',
            properties: {
              criterionId: { type: 'string', description: '验收标准 ID' },
              actualStatus: { type: 'string', enum: ['passed', 'rejected', 'pending'], description: '该条标准的实际达成状态' },
              evidence: { type: 'string', description: '验证依据：基于客观事实的判定理由，不得为主观感受' }
            }
          }
        },
        acceptanceMode: {
          type: 'string',
          enum: ['ai_self', 'user_spot', 'user_manual'],
          description: '验收模式：ai_self=AI自验（默认）/ user_spot=用户抽查 / user_manual=人工验收。会写入 task.acceptanceMode 字段，记录最近一次验收使用的模式。fatal/serious 级别问题建议使用 user_manual。'
        }
      },
      required: ['taskId', 'passed']
    }
  },
  {
    name: 'create_issue',
    description: '创建独立问题清单（Issue），绑定到指定任务用于追踪验收缺陷或修复项。**使用场景**：submit_acceptance(passed=false) 后必须立即链式调用本工具，每个未通过的验收标准创建一个独立 Issue（不要用 create_task 创建子任务替代）。Issue 拥有独立的状态流转（pending→fixing→verified→completed）和验收机制，不污染任务树。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: '关联任务 ID（必填，通常为 submit_acceptance 返回值的 failedTaskId）' },
        title: { type: 'string', description: '问题简要描述（必填）' },
        description: { type: 'string', description: '问题完整上下文（包含未通过验收标准的 criterionId、evidence、具体缺陷说明）' },
        severity: {
          type: 'string',
          enum: ['fatal', 'serious', 'normal', 'suggestion'],
          description: '严重级别：fatal=致命（阻断核心流程）/ serious=严重（影响核心功能）/ normal=一般（影响次要功能）/ suggestion=建议（改进性建议）。默认 normal'
        },
        acceptanceCriteria: {
          type: 'array',
          description: '问题验收标准数组（必填，用于判定修复是否成功）。每项含 content（必填）、status（可选，默认 pending）、notes（可选）。与 create_task/update_task 的 acceptanceCriteria 数组类型统一。',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string', description: '验收标准内容（必填）' },
              status: { type: 'string', enum: ['pending', 'passed', 'failed'], description: '初始状态，默认 pending' },
              notes: { type: 'string', description: '备注（可选）' }
            },
            required: ['content']
          }
        },
        acceptanceMode: {
          type: 'string',
          enum: ['ai_self', 'user_spot', 'user_manual'],
          description: '验收模式：ai_self=AI自验（默认）/ user_spot=用户抽查 / user_manual=人工验收（fatal/serious 级别强制使用）'
        }
      },
      required: ['taskId', 'title', 'acceptanceCriteria']
    }
  },
  {
    name: 'list_issues',
    description: '查询指定任务下的所有问题清单（Issue），按严重级别排序返回。**使用场景**：(1) 提交父任务验收前，先调用本工具检查子任务是否有未解决问题；(2) 修复 Issue 后查询确认状态；(3) 任务深度同步时扫描缺陷清单。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: '任务 ID（必填）' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'get_issue',
    description: '获取指定问题清单（Issue）的详细信息，含完整上下文、验收标准、状态、上下文历史等。**使用场景**：修复 Issue 前查询完整信息、检查 contextHistory 累积的失败上下文。',
    inputSchema: {
      type: 'object',
      properties: {
        issueId: { type: 'string', description: '问题 ID（必填）' }
      },
      required: ['issueId']
    }
  },
  {
    name: 'verify_issue',
    description: '提交问题清单（Issue）的修复验收结果。**强制约束**：(1) fatal/serious 级别问题必须使用 mode=user_manual（人工验收），ai_self 模式会被后端拒绝；(2) passed=false 时建议通过 contextAppend 补充失败上下文，便于下次修复；(3) passed=true 时 Issue 状态进入 verified，accepted 标记为 true。**使用场景**：AI 修复 Issue 后自验、用户抽查确认、核心问题人工验收。',
    inputSchema: {
      type: 'object',
      properties: {
        issueId: { type: 'string', description: '问题 ID（必填）' },
        passed: { type: 'boolean', description: '是否通过验收（必填）' },
        notes: { type: 'string', description: '验收说明' },
        mode: {
          type: 'string',
          enum: ['ai_self', 'user_spot', 'user_manual'],
          description: '验收模式：ai_self=AI自验 / user_spot=用户抽查 / user_manual=人工验收（fatal/serious 强制使用）'
        },
        contextAppend: { type: 'string', description: '修复失败时补充的上下文信息（passed=false 时使用，会追加到 contextHistory）' }
      },
      required: ['issueId', 'passed']
    }
  }
]

/** 工具名 → 工具定义映射 */
const TOOL_MAP: Record<string, McpTool> = Object.fromEntries(
  ALL_TOOLS.map((t) => [t.name, t])
)

// ===== 传输层抽象 =====

/**
 * 传输层接口
 * 负责接收客户端消息、发送服务端响应
 */
interface Transport {
  /** 启动传输 */
  start(handler: (message: JsonRpcRequest | JsonRpcNotification) => void): void
  /** 发送响应给客户端 */
  send(response: JsonRpcResponse): void
  /** 停止传输 */
  stop(): void
}

// ===== Stdio 传输 =====

class StdioTransport implements Transport {
  private rl: readline.Interface | null = null

  start(handler: (message: JsonRpcRequest | JsonRpcNotification) => void): void {
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: false
    })

    this.rl.on('line', (line: string) => {
      try {
        const message = JSON.parse(line)
        handler(message)
      } catch {
        this.send({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: 无效的 JSON' }
        })
      }
    })
  }

  send(response: JsonRpcResponse): void {
    process.stdout.write(JSON.stringify(response) + '\n')
  }

  stop(): void {
    if (this.rl) {
      this.rl.close()
      this.rl = null
    }
  }
}

// ===== HTTP 传输（双端点 POST /mcp + GET /mcp） =====

/**
 * HTTP 传输：
 * - POST /mcp：客户端发送 JSON-RPC 请求，服务端同步返回响应
 * - GET /mcp：长轮询获取服务端推送消息（30 秒超时）
 */
class HttpTransport implements Transport {
  private server: http.Server | null = null
  private handler: ((message: JsonRpcRequest | JsonRpcNotification) => void) | null = null
  /** 待推送给客户端的消息队列（服务端主动推送） */
  private pendingPushes: JsonRpcResponse[] = []
  /** 等待中的长轮询响应回调 */
  private waitingLongPolls: Array<{
    resolve: (messages: JsonRpcResponse[]) => void
    timer: NodeJS.Timeout
  }> = []
  /** 并发 JSON-RPC 请求注册表：内部 key → 原始请求 id（避免并发请求互相覆盖） */
  private readonly pending = new PendingRequestRegistry<{
    resolve: (result: { response: JsonRpcResponse; timedOut: boolean }) => void
  }>(30000, (entry) => {
    entry.context.resolve({
      response: {
        jsonrpc: '2.0',
        id: entry.originalId,
        error: { code: -32000, message: 'Request timeout' }
      },
      timedOut: true
    })
  })
  private actualPort: number | null = null

  constructor(
    private host: string,
    private port: number | null,
    private preferredPort: number | null,
    private onLog: (level: 'connection' | 'error' | 'info', message: string) => void
  ) {}

  start(handler: (message: JsonRpcRequest | JsonRpcNotification) => void): void {
    this.handler = handler
    this.server = http.createServer((req, res) => this.handleRequest(req, res))

    // 端口选择优先级：port（用户指定） > preferredPort（上次使用） > 0（自动分配）
    // - port 有值时直接 listen，失败报错（用户指定端口不可用应明确告知）
    // - port 为 null 时优先尝试 preferredPort，EADDRINUSE 则回退到 0（自动分配）
    const listenPort = this.port ?? this.preferredPort ?? 0
    this.server.on('error', (err: NodeJS.ErrnoException) => {
      if (
        err.code === 'EADDRINUSE' &&
        this.port === null &&
        this.preferredPort !== null &&
        listenPort === this.preferredPort
      ) {
        // preferredPort 被占用，回退到自动分配
        this.onLog('info', `端口 ${this.preferredPort} 被占用，回退到自动分配`)
        try { this.server?.close() } catch { /* ignore */ }
        this.preferredPort = null // 避免重复回退
        // 重新创建 server 并 listen(0)
        this.server = http.createServer((req, res) => this.handleRequest(req, res))
        this.server.on('error', (e) => this.onLog('error', `HTTP 服务错误: ${e.message}`))
        this.server.listen(0, this.host, () => this.onListenSuccess('HTTP MCP 服务已监听'))
        return
      }
      this.onLog('error', `HTTP 服务错误: ${err.message}`)
    })
    this.server.listen(listenPort, this.host, () => this.onListenSuccess('HTTP MCP 服务已监听'))
  }

  /** listen 成功回调：记录实际端口并输出到 stderr（供父进程捕获） */
  private onListenSuccess(prefix: string): void {
    const addr = this.server?.address()
    this.actualPort = typeof addr === 'object' && addr ? addr.port : null
    this.onLog('connection', `${prefix} ${this.host}:${this.actualPort}`)
    // 同步输出到 stderr，让父进程能通过正则 /已监听\s+\S+:(\d+)/ 捕获实际端口
    //（log() 方法走 HTTP 异步写入，不会输出到 stderr，端口自动分配时父进程无法获知实际端口）
    if (this.actualPort) {
      process.stderr.write(`${prefix} ${this.host}:${this.actualPort}\n`)
    }
  }

  /** 获取实际监听端口 */
  getActualPort(): number | null {
    return this.actualPort
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const originHeader = req.headers.origin
    const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader
    const guard = evaluateMcpRequestGuard(origin, req.headers.host, this.host)
    if (!guard.allowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: guard.reason || 'Forbidden' }))
      return
    }

    // 仅反射允许的本地 loopback Origin，不再输出通配 CORS 头
    if (origin && isAllowedMcpOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const url = req.url || ''

    // POST /mcp - 接收客户端请求，同步返回响应
    if (req.method === 'POST' && (url === '/mcp' || url === '/')) {
      this.handlePost(req, res)
      return
    }

    // GET /mcp - 长轮询获取服务端推送消息
    if (req.method === 'GET' && (url === '/mcp' || url === '/')) {
      this.handleLongPoll(res)
      return
    }

    // 健康检查
    if (req.method === 'GET' && url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok', transport: 'http' }))
      return
    }

    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not found' }))
  }

  private handlePost(req: http.IncomingMessage, res: http.ServerResponse): void {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk.toString()
      // 防止大请求体攻击
      if (body.length > 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Payload too large' }))
        req.destroy()
      }
    })

    req.on('end', () => {
      if (!this.handler) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Server not ready' }))
        return
      }

      let message: JsonRpcRequest | JsonRpcNotification
      try {
        message = JSON.parse(body)
      } catch {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error: 无效的 JSON' }
          })
        )
        return
      }

      // 通知消息（无 id）：处理但不返回响应
      if (!('id' in message) || message.id === null || message.id === undefined) {
        this.handler!(message)
        res.writeHead(202, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ accepted: true }))
        return
      }

      // 请求消息：等待处理结果后同步返回
      const originalId = message.id as string | number
      let resolvePromise!: (result: { response: JsonRpcResponse; timedOut: boolean }) => void
      const responsePromise = new Promise<{ response: JsonRpcResponse; timedOut: boolean }>((resolve) => {
        resolvePromise = resolve
      })

      const internalKey = this.pending.register(originalId, { resolve: resolvePromise })
      const forwardMessage = { ...message, id: internalKey } as JsonRpcRequest

      let completed = false
      res.on('close', () => {
        if (!completed) {
          this.pending.remove(internalKey)
        }
      })

      // 触发异步处理
      this.handler!(forwardMessage)

      // 等待响应或超时
      responsePromise
        .then(({ response, timedOut }) => {
          completed = true
          if (!res.writableEnded) {
            res.writeHead(timedOut ? 504 : 200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(response))
          }
        })
        .catch(() => {
          completed = true
          if (!res.writableEnded) {
            res.writeHead(500, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Internal error' }))
          }
        })
    })
  }

  /** 长轮询：等待服务端推送消息，30 秒超时 */
  private handleLongPoll(res: http.ServerResponse): void {
    // 如果队列中已有消息，立即返回
    if (this.pendingPushes.length > 0) {
      const messages = this.pendingPushes.splice(0)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ messages }))
      return
    }

    // 否则等待 30 秒
    const timer = setTimeout(() => {
      const idx = this.waitingLongPolls.findIndex((w) => w.timer === timer)
      if (idx !== -1) this.waitingLongPolls.splice(idx, 1)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ messages: [] }))
    }, 30000)

    this.waitingLongPolls.push({
      resolve: (messages) => {
        clearTimeout(timer)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ messages }))
      },
      timer
    })
  }

  send(response: JsonRpcResponse): void {
    // 优先：按内部请求 key 精确匹配等待中的 POST 请求并还原原始 id
    const entry = this.pending.take(String(response.id))
    if (entry) {
      response.id = entry.originalId
      entry.context.resolve({ response, timedOut: false })
      return
    }

    // 否则：作为服务端推送消息，通过长轮询或队列返回
    if (this.waitingLongPolls.length > 0) {
      const waiter = this.waitingLongPolls.shift()!
      waiter.resolve([response])
    } else {
      this.pendingPushes.push(response)
    }
  }

  stop(): void {
    // 清理等待中的长轮询
    for (const waiter of this.waitingLongPolls) {
      clearTimeout(waiter.timer)
    }
    this.waitingLongPolls = []
    this.pendingPushes = []
    this.pending.clear()

    if (this.server) {
      this.server.close()
      this.server = null
    }
    this.handler = null
  }
}

// ===== SSE 传输（标准 MCP SSE 协议：GET /sse + POST /messages） =====

/**
 * SSE 传输（符合 MCP 2024-11-05 旧版 SSE 传输规范）：
 * - GET /sse：建立 SSE 长连接，服务端通过 event stream 推送消息（响应和通知）
 *   首条消息为 endpoint 事件，告知客户端 POST 端点地址
 * - POST /messages?sessionId=xxx：接收客户端请求，处理后将响应通过 SSE 连接推送
 */
class SseTransport implements Transport {
  private server: http.Server | null = null
  private handler: ((message: JsonRpcRequest | JsonRpcNotification) => void) | null = null
  /** SSE 客户端连接映射：sessionId → 响应对象 */
  private clients: Map<string, http.ServerResponse> = new Map()
  /** 并发 JSON-RPC 请求注册表：内部 key → 目标 SSE 会话 */
  private readonly pending = new PendingRequestRegistry<{ sessionId: string | null }>(
    30000,
    (entry) => {
      this.pushToClient(entry.context.sessionId, {
        jsonrpc: '2.0',
        id: entry.originalId,
        error: { code: -32000, message: 'Request timeout' }
      })
    }
  )
  private actualPort: number | null = null

  constructor(
    private host: string,
    private port: number | null,
    private preferredPort: number | null,
    private onLog: (level: 'connection' | 'error' | 'info', message: string) => void
  ) {}

  start(handler: (message: JsonRpcRequest | JsonRpcNotification) => void): void {
    this.handler = handler
    this.server = http.createServer((req, res) => this.handleRequest(req, res))

    // 端口选择优先级：port（用户指定） > preferredPort（上次使用） > 0（自动分配）
    // - port 有值时直接 listen，失败报错（用户指定端口不可用应明确告知）
    // - port 为 null 时优先尝试 preferredPort，EADDRINUSE 则回退到 0（自动分配）
    const listenPort = this.port ?? this.preferredPort ?? 0
    this.server.on('error', (err: NodeJS.ErrnoException) => {
      if (
        err.code === 'EADDRINUSE' &&
        this.port === null &&
        this.preferredPort !== null &&
        listenPort === this.preferredPort
      ) {
        // preferredPort 被占用，回退到自动分配
        this.onLog('info', `端口 ${this.preferredPort} 被占用，回退到自动分配`)
        try { this.server?.close() } catch { /* ignore */ }
        this.preferredPort = null // 避免重复回退
        // 重新创建 server 并 listen(0)
        this.server = http.createServer((req, res) => this.handleRequest(req, res))
        this.server.on('error', (e) => this.onLog('error', `SSE 服务错误: ${e.message}`))
        this.server.listen(0, this.host, () => this.onListenSuccess('SSE MCP 服务已监听'))
        return
      }
      this.onLog('error', `SSE 服务错误: ${err.message}`)
    })
    this.server.listen(listenPort, this.host, () => this.onListenSuccess('SSE MCP 服务已监听'))
  }

  /** listen 成功回调：记录实际端口并输出到 stderr（供父进程捕获） */
  private onListenSuccess(prefix: string): void {
    const addr = this.server?.address()
    this.actualPort = typeof addr === 'object' && addr ? addr.port : null
    this.onLog('connection', `${prefix} ${this.host}:${this.actualPort}`)
    // 同步输出到 stderr，让父进程能通过正则 /已监听\s+\S+:(\d+)/ 捕获实际端口
    //（log() 方法走 HTTP 异步写入，不会输出到 stderr，端口自动分配时父进程无法获知实际端口）
    if (this.actualPort) {
      process.stderr.write(`${prefix} ${this.host}:${this.actualPort}\n`)
    }
  }

  /** 获取实际监听端口 */
  getActualPort(): number | null {
    return this.actualPort
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const originHeader = req.headers.origin
    const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader
    const guard = evaluateMcpRequestGuard(origin, req.headers.host, this.host)
    if (!guard.allowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: guard.reason || 'Forbidden' }))
      return
    }

    if (origin && isAllowedMcpOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const url = req.url || ''

    // GET /sse - 建立 SSE 长连接
    if (req.method === 'GET' && url.startsWith('/sse')) {
      this.handleSse(req, res)
      return
    }

    // POST /messages - 接收客户端请求
    if (req.method === 'POST' && url.startsWith('/messages')) {
      this.handlePost(req, res)
      return
    }

    // 健康检查
    if (req.method === 'GET' && url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok', transport: 'sse' }))
      return
    }

    // 调试日志：404 时输出真实请求方法和 URL，便于排查客户端请求路径
    process.stderr.write(`[404] ${req.method} ${url}\n`)

    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not found' }))
  }

  /** 处理 SSE 连接 */
  private handleSse(req: http.IncomingMessage, res: http.ServerResponse): void {
    const sessionId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    })

    // 首条消息：告知客户端 POST 端点地址（含 sessionId）
    // SSE data 字段格式：直接写字符串值，不使用 JSON.stringify（避免外层双引号被客户端
    // 当作路径的一部分）。
    //
    // 关键：endpoint URL 必须使用相对路径（/messages?sessionId=xxx），不能使用绝对路径。
    // 原因：不同客户端对绝对 URL 的解析行为不一致：
    //   - 规范客户端：识别为绝对 URL，直接 POST 到该 URL（正常工作）
    //   - trae 等部分客户端：会将整个 data 字段值当作相对路径，与 baseUrl 拼接
    //     例如：baseUrl=http://127.0.0.1:61201/sse
    //          endpointUrl=http://127.0.0.1:61201/messages?sessionId=xxx
    //          实际 POST 到：http://127.0.0.1:61201/http://127.0.0.1:61201/messages?sessionId=xxx
    //          → 404 Not found
    // 使用相对路径后，所有客户端都会基于 baseUrl 拼接，结果一致：
    //   POST 到 http://127.0.0.1:61201/messages?sessionId=xxx
    //
    // 参考：
    // - SSE 规范：https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events
    // - MCP 协议：https://spec.modelcontextprotocol.io/specification/2024-11-05/basic/transports/
    const endpointUrl = `/messages?sessionId=${sessionId}`
    res.write(`event: endpoint\ndata: ${endpointUrl}\n\n`)

    this.clients.set(sessionId, res)
    this.onLog('connection', `SSE 客户端已连接: ${sessionId}`)

    // 心跳保活
    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat\n\n`)
      } catch {
        clearInterval(heartbeat)
      }
    }, 30000)

    req.on('close', () => {
      clearInterval(heartbeat)
      this.clients.delete(sessionId)
      this.onLog('connection', `SSE 客户端已断开: ${sessionId}`)
    })
  }

  /** 处理 POST 请求 */
  private handlePost(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url || '', 'http://localhost')
    const sessionId = url.searchParams.get('sessionId')

    let body = ''
    req.on('data', (chunk) => {
      body += chunk.toString()
      if (body.length > 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Payload too large' }))
        req.destroy()
      }
    })

    req.on('end', () => {
      if (!this.handler) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Server not ready' }))
        return
      }

      let message: JsonRpcRequest | JsonRpcNotification
      try {
        message = JSON.parse(body)
      } catch {
        // 解析错误通过 SSE 推送
        this.pushToClient(sessionId, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: 无效的 JSON' }
        })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ accepted: true }))
        return
      }

      // 通知消息：处理并返回 202
      if (!('id' in message) || message.id === null || message.id === undefined) {
        this.handler!(message)
        res.writeHead(202, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ accepted: true }))
        return
      }

      // 请求消息：设置 pendingResponse，等待 send 被调用后通过 SSE 推送
      const requestId = message.id as string | number
      const targetSessionId = sessionId || null

      const internalKey = this.pending.register(requestId, { sessionId: targetSessionId })
      const forwardMessage = { ...message, id: internalKey } as JsonRpcRequest

      // 触发异步处理
      this.handler!(forwardMessage)

      // POST 请求立即返回 202，响应通过 SSE 推送
      res.writeHead(202, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ accepted: true }))
    })
  }

  /** 通过 SSE 推送消息给客户端 */
  private pushToClient(sessionId: string | null, response: JsonRpcResponse): void {
    // 如果指定了 sessionId，只推送给该客户端
    if (sessionId && this.clients.has(sessionId)) {
      const client = this.clients.get(sessionId)!
      try {
        client.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`)
      } catch {
        this.clients.delete(sessionId)
      }
      return
    }

    // 否则推送给所有连接的客户端
    for (const [sid, client] of this.clients) {
      try {
        client.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`)
      } catch {
        this.clients.delete(sid)
      }
    }
  }

  send(response: JsonRpcResponse): void {
    // 按内部请求 key 精确匹配等待中的请求并还原原始 id，推送到对应 SSE 会话
    const entry = this.pending.take(String(response.id))
    if (entry) {
      response.id = entry.originalId
      this.pushToClient(entry.context.sessionId, response)
      return
    }

    // 否则作为服务端主动推送，推送给所有客户端
    this.pushToClient(null, response)
  }

  stop(): void {
    // 关闭所有 SSE 连接
    for (const [, client] of this.clients) {
      try {
        client.end()
      } catch {
        // 忽略
      }
    }
    this.clients.clear()
    this.pending.clear()

    if (this.server) {
      this.server.close()
      this.server = null
    }
    this.handler = null
  }
}

// ===== MCP Server =====

export class McpServer {
  private config: McpConfig
  private initialized = false
  private transport: Transport | null = null
  // 简易限流：记录每分钟调用次数
  private callTimestamps: number[] = []
  /** 实际监听端口（HTTP/SSE 模式） */
  private actualPort: number | null = null

  constructor(config: McpConfig) {
    this.config = config
  }

  /** 启动 MCP Server */
  start(): void {
    const transport = this.createTransport()
    this.transport = transport

    transport.start((message) => {
      this.handleMessage(message).catch((err) => {
        this.log('error', `消息处理异常: ${err?.message || String(err)}`)
      })
    })

    this.log('connection', `MCP 服务已启动（传输方式: ${this.config.transport}）`)
  }

  /** 创建传输层实例 */
  private createTransport(): Transport {
    switch (this.config.transport) {
      case 'http':
        return this.wrapTransport(
          new HttpTransport(this.config.host, this.config.port, this.config.preferredPort, (level, msg) =>
            this.log(level as 'connection' | 'error' | 'info', msg)
          )
        )
      case 'sse':
        return this.wrapTransport(
          new SseTransport(this.config.host, this.config.port, this.config.preferredPort, (level, msg) =>
            this.log(level as 'connection' | 'error' | 'info', msg)
          )
        )
      case 'stdio':
      default:
        return new StdioTransport()
    }
  }

  /** 包装 HTTP/SSE 传输，记录实际端口 */
  private wrapTransport<T extends Transport & { getActualPort?: () => number | null }>(t: T): T {
    // 在启动后异步读取实际端口
    setTimeout(() => {
      if (typeof t.getActualPort === 'function') {
        this.actualPort = t.getActualPort()
      }
    }, 100)
    return t
  }

  /** 获取实际监听端口（HTTP/SSE 模式） */
  getActualPort(): number | null {
    return this.actualPort
  }

  /** 停止服务 */
  stop(): void {
    if (this.transport) {
      this.transport.stop()
      this.transport = null
    }
    this.initialized = false
  }

  /** 处理消息（请求或通知） */
  private async handleMessage(message: JsonRpcRequest | JsonRpcNotification): Promise<void> {
    // 通知消息（无 id，无需响应）
    if (!('id' in message) || message.id === null || message.id === undefined) {
      await this.handleNotification(message as JsonRpcNotification)
      return
    }

    // 请求消息（有 id，需要响应）
    await this.handleRequest(message as JsonRpcRequest)
  }

  /** 处理通知消息 */
  private async handleNotification(msg: JsonRpcNotification): Promise<void> {
    switch (msg.method) {
      case 'notifications/initialized':
        this.initialized = true
        this.log('connection', 'MCP 客户端已完成初始化握手')
        break
      case 'notifications/cancelled':
        this.log('info', `客户端取消请求: ${JSON.stringify(msg.params)}`)
        break
      default:
        // 忽略未知通知
        break
    }
  }

  /** 处理请求消息 */
  private async handleRequest(req: JsonRpcRequest): Promise<void> {
    try {
      // initialize 方法无需检查初始化状态
      if (req.method === 'initialize') {
        const result = this.handleInitialize(req.params)
        this.sendResponse(req.id, result)
        return
      }

      // 其他方法需要先初始化
      if (!this.initialized) {
        this.sendResponse(req.id, {
          code: -32002,
          message: '服务尚未初始化，请先调用 initialize 方法'
        })
        return
      }

      let result: unknown
      switch (req.method) {
        case 'tools/list':
          result = this.handleToolsList()
          break
        case 'tools/call':
          result = await this.handleToolsCall(req.params || {})
          break
        case 'shutdown':
          result = {}
          this.log('connection', '客户端请求关闭服务')
          break
        case 'ping':
          result = {}
          break
        default:
          this.sendResponse(req.id, {
            code: -32601,
            message: `Method not found: ${req.method}`
          })
          return
      }

      this.sendResponse(req.id, result)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.sendResponse(req.id, {
        code: -32603,
        message: `Internal error: ${message}`
      })
      this.log('error', `处理请求 ${req.method} 失败: ${message}`)
    }
  }

  /** 处理 initialize 方法 */
  private handleInitialize(params?: Record<string, unknown>): unknown {
    const clientInfo = (params?.clientInfo as { name?: string; version?: string }) || {}
    if (clientInfo.name) {
      this.log(
        'connection',
        `客户端信息: ${clientInfo.name} ${clientInfo.version || ''}`
      )
    }

    return {
      protocolVersion: '2024-11-05',
      capabilities: {
        tools: { listChanged: false }
      },
      serverInfo: {
        name: 'flowtask-mcp-server',
        version: '0.1.0'
      }
    }
  }

  /** 处理 tools/list 方法 */
  private handleToolsList(): unknown {
    const tools = this.config.exposedTools
      .map((name) => TOOL_MAP[name])
      .filter(Boolean)

    return { tools }
  }

  /** 处理 tools/call 方法 */
  private async handleToolsCall(params: Record<string, unknown>): Promise<unknown> {
    const toolName = params.name as string
    // arguments 可能是 JSON 字符串（部分 AI 客户端按 MCP 协议以字符串传递），也可能是已解析的对象
    let args: Record<string, unknown>
    if (typeof params.arguments === 'string') {
      try {
        args = JSON.parse(params.arguments) as Record<string, unknown>
      } catch {
        args = {}
      }
    } else {
      args = (params.arguments as Record<string, unknown>) || {}
    }

    const startTime = Date.now()
    this.log('tool_call', `调用工具: ${toolName}`, JSON.stringify(args))

    try {
      // 检查工具是否在暴露列表中
      if (!this.config.exposedTools.includes(toolName)) {
        const available = this.config.exposedTools.join(', ')
        throw new Error(
          `工具 "${toolName}" 未在暴露列表中。当前可用工具: ${available || '（无）'}`
        )
      }

      const tool = TOOL_MAP[toolName]
      if (!tool) {
        throw new Error(
          `未知工具: ${toolName}。该工具可能在配置中已暴露但尚未实现，请联系开发者。当前可用工具: ${this.config.exposedTools.join(', ')}`
        )
      }

      // 限流检查
      this.checkRateLimit()

      const result = await this.executeTool(toolName, args)
      const duration = Date.now() - startTime

      this.log(
        'tool_call',
        `工具 ${toolName} 调用成功 (${duration}ms)`,
        JSON.stringify(args),
        duration
      )

      // 通知由 task.service.ts 同进程 emit MCP_NOTIFICATION 触发，无需 MCP Server 再通过 HTTP 通知

      return {
        content: [
          {
            type: 'text',
            text: typeof result === 'string' ? result : JSON.stringify(result, null, 2)
          }
        ]
      }
    } catch (err) {
      const duration = Date.now() - startTime
      const message = err instanceof Error ? err.message : String(err)
      this.log('error', `工具 ${toolName} 调用失败: ${message}`, JSON.stringify(args), duration)

      // 通知由 task.service.ts 同进程 emit MCP_NOTIFICATION 触发，无需 MCP Server 再通过 HTTP 通知

      return {
        content: [
          {
            type: 'text',
            text: `错误: ${message}`
          }
        ],
        isError: true
      }
    }
  }

  /** 限流检查 */
  private checkRateLimit(): void {
    const now = Date.now()
    const oneMinuteAgo = now - 60000
    this.callTimestamps = this.callTimestamps.filter((t) => t > oneMinuteAgo)

    if (this.callTimestamps.length >= this.config.rateLimit) {
      throw new Error(
        `调用频率超限：每分钟最多 ${this.config.rateLimit} 次，请稍后重试`
      )
    }
    this.callTimestamps.push(now)
  }

  /** 实际执行工具调用，通过 HTTP 调用内嵌 NestJS 服务 */
  private async executeTool(
    toolName: string,
    args: Record<string, unknown>
  ): Promise<unknown> {
    const baseUrl = `http://localhost:${this.config.serverPort}/api`

    switch (toolName) {
      case 'create_task': {
        const body: Record<string, unknown> = {
          title: args.title,
          description: args.description ?? null,
          parentId: args.parentId ?? null,
          priority: args.priority ?? 'medium'
        }
        // 验收标准作为独立实体随任务一并创建（数组对象格式）
        if (Array.isArray(args.acceptanceCriteria) && args.acceptanceCriteria.length > 0) {
          body.acceptanceCriteria = args.acceptanceCriteria
        }
        return this.httpRequest(`${baseUrl}/tasks`, 'POST', body)
      }

      case 'get_task': {
        const taskId = args.taskId
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        // 返回任务详情，保留精简版 children（id/title/status/progress/priority/order）
        // 让调用方能够判断是否有子任务、子任务完成情况，决定执行流程
        const task = (await this.httpRequest(
          `${baseUrl}/tasks/${taskId}`,
          'GET',
          null
        )) as Record<string, unknown> & { children?: Array<Record<string, unknown>> }
        if (task && Array.isArray(task.children)) {
          task.children = task.children.map((c) => ({
            id: c.id,
            title: c.title,
            status: c.status,
            priority: c.priority,
            progress: c.progress,
            order: c.order,
            parentId: c.parentId
          }))
        }
        return task
      }

      case 'list_tasks': {
        // 始终传 parentId：不传或空字符串 → 根任务；具体 ID → 该任务的直接子任务
        const parentId =
          args.parentId !== undefined && args.parentId !== null
            ? String(args.parentId)
            : ''
        // 后端返回分页对象 { items, total, page, pageSize }，取 items 字段
        const resp = (await this.httpRequest(
          `${baseUrl}/tasks?parentId=${encodeURIComponent(parentId)}`,
          'GET',
          null
        )) as { items?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>
        const tasks: Array<Record<string, unknown>> = Array.isArray(resp)
          ? resp
          : resp.items || []

        // 精简返回字段，避免数据量过大（description 等大字段通过 get_task 获取）
        return tasks.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          progress: t.progress,
          order: t.order,
          parentId: t.parentId,
          startTime: t.startTime,
          endTime: t.endTime,
          actualStartTime: t.actualStartTime,
          actualEndTime: t.actualEndTime,
          duration: t.duration,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt
        }))
      }

      case 'get_task_tree': {
        const taskId = args.taskId
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        // maxDepth 可选：不传=不限制；正整数=最大递归深度（1=仅直接子任务，2=含孙任务...）
        const maxDepthRaw = args.maxDepth
        const maxDepth =
          typeof maxDepthRaw === 'number' && Number.isInteger(maxDepthRaw) && maxDepthRaw > 0
            ? maxDepthRaw
            : Number.MAX_SAFE_INTEGER // 不传或非法值时不限制深度

        // 递归构建精简版任务树（仅含 id/title/status/childrenCount/children）
        // 为避免无限循环（理论上 parentId 环检测已防止），加入 visited 集合记录已访问节点
        const buildTreeNode = async (
          currentId: string,
          depth: number,
          visited: Set<string>
        ): Promise<Record<string, unknown>> => {
          if (visited.has(currentId)) {
            // 环检测：理论不应发生，但作为兜底保护
            return { id: currentId, title: '[循环引用已截断]', status: 'unknown', childrenCount: 0, children: [] }
          }
          visited.add(currentId)

          // 获取当前任务详情（包含直接子任务一层）
          const task = (await this.httpRequest(
            `${baseUrl}/tasks/${currentId}`,
            'GET',
            null
          )) as Record<string, unknown> & {
            children?: Array<Record<string, unknown>>
          }

          // 当前节点精简结构
          const node: Record<string, unknown> = {
            id: task.id,
            title: task.title,
            status: task.status,
            childrenCount: Array.isArray(task.children) ? task.children.length : 0,
            children: [] as Array<Record<string, unknown>>
          }

          // 若已达最大深度，不再递归（childrenCount 仍保留用于 AI 判断是否还有更深节点）
          if (depth >= maxDepth) {
            // 标记是否还有更深节点（用于 AI 判断是否需要继续展开）
            if (Array.isArray(task.children) && task.children.length > 0) {
              ;(node as Record<string, unknown>).hasDeeper = true
            }
            return node
          }

          // 递归构建子节点
          if (Array.isArray(task.children) && task.children.length > 0) {
            const childNodes = await Promise.all(
              task.children.map((child) =>
                buildTreeNode(child.id as string, depth + 1, visited)
              )
            )
            ;(node as Record<string, unknown>).children = childNodes
          }

          return node
        }

        // 从根节点开始递归构建，初始深度=0，根节点本身不计入深度
        // depth=0 表示根节点；depth=1 时构建根的直接子任务（对应 maxDepth=1 仅返回直接子任务）
        const tree = await buildTreeNode(taskId, 0, new Set<string>())

        // 统计整棵树的节点数（便于 AI 判断任务树规模）
        const countNodes = (node: Record<string, unknown>): number => {
          const children = (node.children as Array<Record<string, unknown>>) || []
          return 1 + children.reduce((sum, child) => sum + countNodes(child), 0)
        }
        const totalNodes = countNodes(tree)

        // 返回精简结构：根节点 + 统计信息
        return {
          root: tree,
          totalNodes,
          maxDepthApplied: maxDepth === Number.MAX_SAFE_INTEGER ? null : maxDepth
        }
      }

      case 'update_task': {
        const taskId = args.taskId
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        // progress 不再开放给 MCP：进度由 status 自动联动，避免 AI 绕过状态机直接刷进度
        if (args.progress !== undefined) {
          throw new Error('MCP 服务不允许直接修改任务进度（progress）。进度由任务状态自动联动：叶子任务标记 completed 时进度自动置 100，父任务进度由子任务自动计算。')
        }
        const body: Record<string, unknown> = {}
        if (args.title !== undefined) body.title = args.title
        if (args.description !== undefined) body.description = args.description
        if (args.status !== undefined) body.status = args.status
        if (args.priority !== undefined) body.priority = args.priority
        if (args.parentId !== undefined) {
          body.parentId = args.parentId === '' ? null : args.parentId
        }
        if (Object.keys(body).length === 0) {
          throw new Error('未传入任何更新字段。验收标准请用 update_acceptance_criteria，执行流程请用 update_execution_flow')
        }
        return this.httpRequest(`${baseUrl}/tasks/${taskId}`, 'PUT', body)
      }

      case 'update_acceptance_criteria': {
        const taskId = args.taskId
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        // 校验：acceptanceCriteria（全量替换）与 acceptanceCriteriaOps（增量操作）互斥
        if (args.acceptanceCriteria !== undefined && args.acceptanceCriteriaOps !== undefined) {
          throw new Error('acceptanceCriteria 与 acceptanceCriteriaOps 互斥，请勿同时传入')
        }

        const results: Record<string, unknown> = {}

        // 1. 验收标准全量替换（走 PUT /tasks/:id，body 含 acceptanceCriteria）
        if (args.acceptanceCriteria !== undefined) {
          results.task = await this.httpRequest(`${baseUrl}/tasks/${taskId}`, 'PUT', {
            acceptanceCriteria: args.acceptanceCriteria
          })
        }

        // 2. 验收标准增量操作（按数组顺序依次执行）
        if (Array.isArray(args.acceptanceCriteriaOps) && args.acceptanceCriteriaOps.length > 0) {
          const opsResults: Array<Record<string, unknown>> = []
          for (const op of args.acceptanceCriteriaOps as Array<Record<string, unknown>>) {
            const opType = op.op as string
            const criterionId = op.criterionId as string | undefined
            let opResult: unknown
            if (opType === 'add') {
              const addBody: Record<string, unknown> = { content: op.content }
              if (op.status !== undefined) addBody.status = op.status
              if (op.notes !== undefined) addBody.notes = op.notes
              if (op.requireManualReview !== undefined) addBody.requireManualReview = op.requireManualReview
              opResult = await this.httpRequest(
                `${baseUrl}/tasks/${taskId}/acceptance-criteria`,
                'POST',
                addBody
              )
            } else if (opType === 'update') {
              if (!criterionId) {
                throw new Error('update 操作必须提供 criterionId')
              }
              const updateBody: Record<string, unknown> = {}
              if (op.content !== undefined) updateBody.content = op.content
              if (op.status !== undefined) updateBody.status = op.status
              if (op.notes !== undefined) updateBody.notes = op.notes
              if (op.order !== undefined) updateBody.order = op.order
              if (op.requireManualReview !== undefined) updateBody.requireManualReview = op.requireManualReview
              opResult = await this.httpRequest(
                `${baseUrl}/acceptance-criteria/${criterionId}`,
                'PUT',
                updateBody
              )
            } else if (opType === 'delete') {
              if (!criterionId) {
                throw new Error('delete 操作必须提供 criterionId')
              }
              opResult = await this.httpRequest(
                `${baseUrl}/acceptance-criteria/${criterionId}`,
                'DELETE',
                null
              )
            } else {
              throw new Error(`未知的验收标准操作类型: ${opType}`)
            }
            opsResults.push({ op: opType, criterionId: criterionId || null, result: opResult })
          }
          results.acceptanceCriteriaOps = opsResults
        }

        if (Object.keys(results).length === 0) {
          throw new Error('未传入 acceptanceCriteria 或 acceptanceCriteriaOps')
        }

        // 单一操作时直接返回其结果，多种操作时返回汇总对象
        const resultKeys = Object.keys(results)
        if (resultKeys.length === 1) {
          return results[resultKeys[0]]
        }
        return results
      }

      case 'update_execution_flow': {
        const taskId = args.taskId
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        const body: Record<string, unknown> = {}
        if (args.executionOrder !== undefined) {
          body.executionOrder = args.executionOrder
        }
        if (args.blockDeep !== undefined) {
          body.blockDeep = args.blockDeep
        }
        if (Object.keys(body).length === 0) {
          throw new Error('未传入 executionOrder 或 blockDeep')
        }
        return this.httpRequest(`${baseUrl}/tasks/${taskId}/execution-flow`, 'PUT', body)
      }

      case 'get_next_task': {
        // 混合策略递归查找：调用后端 /api/tasks/next 端点
        const rootTaskId = (args.parentId as string) || ''
        const includePath = args.includePath === true
        const query = `?rootTaskId=${encodeURIComponent(rootTaskId)}&includePath=${includePath}`
        const result = (await this.httpRequest(
          `${baseUrl}/tasks/next${query}`,
          'GET',
          null
        )) as {
          message: string
          task: {
            id: string
            title: string
            description?: string
            status: string
            priority: string
            progress: number
            parentId: string | null
            order: number
            blockDeep: boolean
          } | null
          path?: Array<{ id: string; title: string; status: string }>
        }
        return result
      }

      case 'submit_acceptance': {
        const taskId = args.taskId as string
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        const passed = args.passed as boolean
        const notes = (args.notes as string) || ''
        const criteriaCheckResult = Array.isArray(args.criteriaCheckResult)
          ? args.criteriaCheckResult
          : undefined

        // 调用专用验收端点 /api/tasks/:id/acceptance
        // 后端通过 operationType='accept'（通过）或 'accept_reject'（打回）记录语义化日志
        // 避免旧实现通过 GET+PUT 组合触发的 status_change 日志类型混淆
        // 当传入 criteriaCheckResult 时，后端会进行硬性校验：任意 actualStatus 非 passed 时拒绝 passed=true
        const acceptanceMode = (args.acceptanceMode as string) || undefined
        await this.httpRequest(
          `${baseUrl}/tasks/${taskId}/acceptance`,
          'POST',
          { passed, notes, criteriaCheckResult, acceptanceMode }
        )

        // 验收失败时返回机器可读的链式调用指令，强制 AI 立即创建独立问题清单（Issue）
        if (!passed) {
          return {
            taskId,
            passed: false,
            needCreateIssueList: true,
            failedTaskId: taskId,
            nextAction: `必须立即调用 create_issue 创建独立问题清单（Issue）：taskId="${taskId}"（绑定至当前验收失败的任务）、title="修复【任务名】验收缺陷-<问题项简述>"、severity 根据严重程度设置（fatal/serious/normal/suggestion）、acceptanceCriteria=[{"content":"修复 XX 缺陷并验证 YY 场景通过"}]（数组结构，每项含 content 必填、status/notes 可选）、acceptanceMode 根据严重程度设置（fatal/serious 强制 user_manual）。每个未通过的问题创建一个独立 Issue，不得跳过、不得询问用户是否创建、不得用 create_task 创建子任务替代。完成后向用户汇报已创建的问题清单 Issue ID 列表。`,
            message: '验收未通过，任务状态已回退。**必须立即调用 create_issue 创建独立问题清单（Issue）**（needCreateIssueList=true，详见 nextAction 字段），用于追踪每个未通过的问题。不得用 create_task 创建子任务替代。'
          }
        }

        return {
          taskId,
          passed: true,
          needCreateIssueList: false,
          message: '验收通过，任务已标记完成'
        }
      }

      case 'create_issue': {
        const taskId = args.taskId as string
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        const title = args.title as string
        if (!title || typeof title !== 'string') {
          throw new Error('缺少必填参数: title')
        }
        const acceptanceCriteria = args.acceptanceCriteria
        if (!Array.isArray(acceptanceCriteria) || acceptanceCriteria.length === 0) {
          throw new Error('缺少必填参数: acceptanceCriteria（必须是非空数组，每项含 content 字段）')
        }
        // 校验每项 content 必填
        for (const item of acceptanceCriteria as Array<Record<string, unknown>>) {
          if (!item.content || typeof item.content !== 'string') {
            throw new Error('acceptanceCriteria 每项必须含 content 字段')
          }
        }
        const body = {
          taskId,
          title,
          description: (args.description as string) || '',
          severity: (args.severity as string) || 'normal',
          acceptanceCriteria,
          acceptanceMode: (args.acceptanceMode as string) || 'ai_self'
        }
        const result = await this.httpRequest(`${baseUrl}/issues`, 'POST', body)
        return result
      }

      case 'list_issues': {
        const taskId = args.taskId as string
        if (!taskId || typeof taskId !== 'string') {
          throw new Error('缺少必填参数: taskId')
        }
        const result = await this.httpRequest(
          `${baseUrl}/tasks/${taskId}/issues`,
          'GET',
          null
        )
        return result
      }

      case 'get_issue': {
        const issueId = args.issueId as string
        if (!issueId || typeof issueId !== 'string') {
          throw new Error('缺少必填参数: issueId')
        }
        const result = await this.httpRequest(`${baseUrl}/issues/${issueId}`, 'GET', null)
        return result
      }

      case 'verify_issue': {
        const issueId = args.issueId as string
        if (!issueId || typeof issueId !== 'string') {
          throw new Error('缺少必填参数: issueId')
        }
        const passed = args.passed as boolean
        const body = {
          passed,
          notes: (args.notes as string) || '',
          mode: (args.mode as string) || 'ai_self',
          contextAppend: (args.contextAppend as string) || ''
        }
        const result = await this.httpRequest(
          `${baseUrl}/issues/${issueId}/verify`,
          'POST',
          body
        )
        return result
      }

      default:
        throw new Error(
          `工具 "${toolName}" 尚未实现。当前已实现的工具: ${Object.keys(TOOL_MAP).join(', ')}`
        )
    }
  }

  /** 发起 HTTP 请求到内嵌服务（通过 x-mcp-source 标识 MCP 调用来源） */
  private async httpRequest(
    url: string,
    method: string,
    body: Record<string, unknown> | null
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      // 标记本次请求来源为 MCP，供后端区分通知来源（手动创建/更新不显示为 MCP 通知）
      'x-mcp-source': 'true',
      'x-flowtask-token': process.env.FLOWTASK_API_TOKEN || ''
    }

    const options: RequestInit = {
      method,
      headers
    }
    if (body !== null) {
      options.body = JSON.stringify(body)
    }

    const response = await fetch(url, options)
    const text = await response.text()

    if (!response.ok) {
      throw new Error(`API ${response.status}: ${text}`)
    }

    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }

  /** 发送 JSON-RPC 响应 */
  private sendResponse(id: string | number | null, resultOrError: unknown): void {
    const isError = (
      r: unknown
    ): r is { code: number; message: string; data?: unknown } =>
      typeof r === 'object' &&
      r !== null &&
      'code' in r &&
      'message' in r

    const response: JsonRpcResponse = { jsonrpc: '2.0', id }
    if (isError(resultOrError)) {
      response.error = resultOrError
    } else {
      response.result = resultOrError
    }

    if (this.transport) {
      this.transport.send(response)
    } else {
      // 降级：直接写入 stdout
      process.stdout.write(JSON.stringify(response) + '\n')
    }
  }

  /** 记录日志，通过 HTTP 写入数据库 */
  private async log(
    level: 'connection' | 'tool_call' | 'error' | 'info',
    message: string,
    details?: string,
    duration?: number
  ): Promise<void> {
    if (!this.config.logEnabled && level !== 'error') return

    const logEntry = {
      configId: this.config.configId,
      logType: level,
      level: level === 'error' ? 'error' : level === 'connection' ? 'info' : 'info',
      message,
      details: details || null,
      duration: duration || null
    }

    try {
      // 通过 HTTP 写入 NestJS 服务的日志接口
      await fetch(`http://localhost:${this.config.serverPort}/api/mcp/logs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-flowtask-token': process.env.FLOWTASK_API_TOKEN || ''
        },
        body: JSON.stringify(logEntry)
      })
    } catch {
      // 日志写入失败时输出到 stderr（不干扰 stdout 协议）
      process.stderr.write(`[MCP Log Error] ${JSON.stringify(logEntry)}\n`)
    }
  }
}

// ===== 入口 =====

/**
 * MCP Server 入口点
 * 从环境变量读取配置，启动服务
 * 环境变量：
 * - MCP_CONFIG_ID: 配置 ID
 * - MCP_TRANSPORT: 传输方式（stdio | http | sse）
 * - MCP_HOST: HTTP/SSE 监听地址（默认 127.0.0.1）
 * - MCP_PORT: HTTP/SSE 监听端口（空则自动分配）
 * - MCP_SERVER_PORT: NestJS 服务端口
 * - MCP_EXPOSED_TOOLS: 暴露的工具列表（逗号分隔字符串，如 create_task,get_task）
 * - MCP_RATE_LIMIT: 每分钟调用次数上限
 * - MCP_LOG_ENABLED: 是否记录日志
 * - MCP_USE_WHITELIST: 是否启用白名单
 */
function main(): void {
  const configId = process.env.MCP_CONFIG_ID
  if (!configId) {
    process.stderr.write('MCP_CONFIG_ID 环境变量未设置\n')
    process.exit(1)
  }

  const transport = process.env.MCP_TRANSPORT || 'stdio'
  const host = process.env.MCP_HOST || '127.0.0.1'
  const portStr = process.env.MCP_PORT
  const port = portStr ? parseInt(portStr, 10) : null
  // preferredPort: 上次使用的端口（仅 port=null 时生效，被占用则自动分配新端口）
  // 由父进程通过 MCP_PREFERRED_PORT 环境变量传入，用于端口持久化复用
  const preferredPortStr = process.env.MCP_PREFERRED_PORT
  const preferredPort = preferredPortStr ? parseInt(preferredPortStr, 10) : null
  const serverPort = parseInt(process.env.MCP_SERVER_PORT || '3456', 10)
  // 白名单支持逗号分隔字符串（兼容旧版 JSON 数组字符串格式）
  const exposedToolsRaw = process.env.MCP_EXPOSED_TOOLS || ''
  const exposedTools = exposedToolsRaw.trim().startsWith('[')
    ? (JSON.parse(exposedToolsRaw) as string[])
    : exposedToolsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
  const rateLimit = parseInt(process.env.MCP_RATE_LIMIT || '100', 10)
  const logEnabled = process.env.MCP_LOG_ENABLED !== 'false'
  const useWhitelist = process.env.MCP_USE_WHITELIST !== 'false'

  const server = new McpServer({
    configId,
    transport,
    host,
    port,
    preferredPort,
    serverPort,
    exposedTools,
    rateLimit,
    logEnabled,
    useWhitelist
  })

  server.start()

  // 优雅退出
  process.on('SIGTERM', () => {
    server.stop()
    process.exit(0)
  })

  process.on('SIGINT', () => {
    server.stop()
    process.exit(0)
  })
}

// 仅在直接执行时运行入口
if (require.main === module) {
  main()
}
