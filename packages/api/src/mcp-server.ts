import { randomUUID } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult
} from '@modelcontextprotocol/sdk/types.js'
import type { FlowTaskCore } from '@flowtask/core'
import {
  FLOWTASK_MCP_BRAINSTORM_CREATE_RULE,
  FLOWTASK_MCP_SERIAL_RULE
} from '@flowtask/contracts'
import {
  executeTool,
  listToolDefinitions,
  type ToolDefinition
} from './tool-registry'

export const MCP_INSTRUCTIONS = [
  'FlowTask 是本地优先的任务调度中心。推荐工作流：get_next_task → query_tasks → manage_tasks → submit_acceptance → manage_issues。',
  '任务置为 in_progress 后必须立即用 manage_tasks(action=report_progress) 上报起步进度；执行期间每完成一个步骤立即再次上报 percent（0–99）和 note，长耗时命令前后也要上报，禁止等到结束时一次性补报。',
  '调度顺序由同级 position 唯一决定；blockDeep 任务先完成自身，依赖未满足的任务及其子树会被跳过。',
  '所有写操作都会审计。需要人工复核的验收标准、fatal/serious 问题的人工验收，以及头脑风暴提议的采纳/拒绝/定稿/生成任务，只能由界面中的用户完成。',
  FLOWTASK_MCP_BRAINSTORM_CREATE_RULE,
  FLOWTASK_MCP_SERIAL_RULE,
  '任务完成前必须通过任务级验收；验收失败会根据失败标准自动生成问题。',
  'AI 正常调用现有 8 个 MCP 工具即可，无需也不能通过额外工具显式开启、接管、交还或关闭 FCVM。用户开启自动触发开关（默认开启）且任务树处于自动模式时，任务相关的成功写入会先轻量注册自动会话，首轮认知周期由桌面运行时异步启动；自动触发不抢占人工接管会话。get_next_task 非空结果可能附带只读 cognitiveGuidance（最后决策/理由/等待原因/requiresHuman，以及 controller/automationMode/goalEpoch）：它只是建议，不是任务状态或控制命令，读取不推进周期；requiresHuman=true 或人工控制时等待用户处理，不尝试绕过。',
  'FCVM Delivery Gate 默认自动强制：任务树达到任务级完成条件后，Core 自动安装默认策略、创建并开始验证。先读取业务写操作返回的 deliveryGate，再调用 manage_delivery_gate(action=get_request, runId) 获取完整必检清单并提交证据；只有当前 status=passed、completionAllowed=true 且快照有效时才能报告最终交付完成。无工作区时，如用户明确给出绝对项目路径，可调用 manage_delivery_gate(action=bind_workspace, rootTaskId, workspaceRoot)；任务仓库可用 manage_tasks(action=bind_git_repo, taskId, path) 绑定。不得猜路径、遍历磁盘、修改检查/命令/强制配置或绕过门禁。',
  '门禁通过或用户手动取消后，当前完成周期有终态锁，文件、普通元数据、重复事件、刷新或重启都不会后台自动重开；旧 PASS 失效后须由桌面用户主动“重新验证”。外部 AI 只能提交 ai_review/regression 结构化报告；不得伪造 deterministic 执行证据、不得代替用户人工审核、不得直接设置 PASS。失败后按关联问题/修复任务修复，再等待新的验证请求。'
].join('\n')

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lower) continue
    if (Array.isArray(value)) return value[0]
    return value
  }
  return undefined
}

function clientFromHeaders(headers: Record<string, string | string[] | undefined> | undefined): string {
  if (!headers) return 'mcp-http'
  const explicit = headerValue(headers, 'x-flowtask-client')?.trim()
  if (explicit) return explicit.slice(0, 200)
  const userAgent = headerValue(headers, 'user-agent')?.trim()
  if (userAgent) return userAgent.slice(0, 200)
  return 'mcp-http'
}

export function createMcpServer(
  core: FlowTaskCore,
  tools: ToolDefinition[] = [],
  options: { version?: string } = {}
): Server {
  const connectionKey = `mcp-session:${randomUUID()}`
  const server = new Server(
        { name: 'flowtask', version: options.version ?? '2.5.3' },
    {
      capabilities: { tools: {} },
      instructions: MCP_INSTRUCTIONS
    }
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: listToolDefinitions(tools) as unknown as Array<{
        name: string
        title?: string
        description?: string
        inputSchema: { type: 'object'; properties?: Record<string, object>; required?: string[] }
        annotations?: {
          title?: string
          readOnlyHint?: boolean
          destructiveHint?: boolean
          idempotentHint?: boolean
          openWorldHint?: boolean
        }
      }>
    }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
    const result = await executeTool(
      core,
      tools,
      request.params.name,
      request.params.arguments ?? {},
      { client: clientFromHeaders(extra.requestInfo?.headers), connectionKey }
    )
    return result as CallToolResult
  })

  return server
}
