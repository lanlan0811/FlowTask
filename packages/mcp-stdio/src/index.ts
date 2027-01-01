import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult
} from '@modelcontextprotocol/sdk/types.js'
import { watchInstallerStop } from './installer-guard'
import {
  FLOWTASK_MCP_BRAINSTORM_CREATE_RULE,
  FLOWTASK_MCP_SERIAL_RULE
} from '@flowtask/contracts'

const BRIDGE_INSTANCE_ID = randomUUID()

const INSTRUCTIONS = [
  'FlowTask 是本地优先的任务调度中心。推荐工作流：get_next_task → query_tasks → manage_tasks → submit_acceptance → manage_issues。',
  '任务置为 in_progress 后必须立即用 manage_tasks(action=report_progress) 上报起步进度；执行期间每完成一个步骤立即再次上报 percent（0–99）和 note，长耗时命令前后也要上报，禁止等到结束时一次性补报。',
  '调度顺序由同级 position 唯一决定；blockDeep 任务先完成自身，依赖未满足的任务及其子树会被跳过。',
  '所有写操作都会审计。需要人工复核的验收标准、fatal/serious 问题的人工验收，以及头脑风暴提议的采纳/拒绝/定稿/生成任务，只能由界面中的用户完成。',
  FLOWTASK_MCP_BRAINSTORM_CREATE_RULE,
  FLOWTASK_MCP_SERIAL_RULE,
  '任务完成前必须通过任务级验收；验收失败会根据失败标准自动生成问题。',
  'AI 正常调用现有 8 个 MCP 工具即可，无需也不能通过额外工具显式开启、接管、交还或关闭 FCVM。用户开启自动触发开关（默认开启）且任务树处于自动模式时，任务相关的成功写入会先轻量注册自动会话，首轮认知周期由桌面运行时异步启动；自动触发不抢占人工接管会话。get_next_task 非空结果可能附带只读 cognitiveGuidance（最后决策/理由/等待原因/requiresHuman，以及 controller/automationMode/goalEpoch）：它只是建议，不是任务状态或控制命令，读取不推进周期；requiresHuman=true 或人工控制时等待用户处理，不尝试绕过。',
  'FCVM Delivery Gate 默认自动强制：任务树达到任务级完成条件后，Core 自动安装默认策略、创建并开始验证。先读取业务写操作返回的 deliveryGate，再调用 manage_delivery_gate(action=get_request, runId) 获取完整必检清单并提交证据；只有当前 status=passed、completionAllowed=true 且快照有效时才能报告最终交付完成。无工作区时，如用户明确给出绝对项目路径，可调用 manage_delivery_gate(action=bind_workspace, rootTaskId, workspaceRoot)；任务仓库可用 manage_tasks(action=bind_git_repo, taskId, path) 绑定。不得猜路径、遍历磁盘、修改检查/命令/强制配置或绕过门禁。',
  '门禁通过或用户手动取消后，当前完成周期有终态锁，文件、普通元数据、重复事件、刷新或重启都不会后台自动重开；旧 PASS 失效后须由桌面用户主动“重新验证”。外部 AI 只能提交 ai_review/regression 结构化报告；不得伪造 deterministic 执行证据、不得代替用户人工审核、不得直接设置 PASS。失败后按关联问题/修复任务修复，再等待新的验证请求。',
  'stdio 桥不保存令牌；每次调用从 FLOWTASK_DATA_DIR/config.json 读取访问令牌，并通过本地 REST 转发到主进程。'
].join('\n')

interface BridgeConfig {
  apiToken: string
  port: number
}

interface BridgeRuntime {
  port: number
}

function readJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
}

function dataDir(): string {
  const raw = process.env.FLOWTASK_DATA_DIR?.trim()
  if (!raw) {
    throw new Error('缺少 FLOWTASK_DATA_DIR，无法定位 FlowTask 数据目录')
  }
  return path.resolve(raw)
}

function readConnection(): { baseUrl: string; token: string; client: string } {
  const dir = dataDir()
  const config = readJsonFile<BridgeConfig>(path.join(dir, 'config.json'))
  if (!config.apiToken || typeof config.apiToken !== 'string') {
    throw new Error('config.json 缺少有效的 apiToken')
  }
  let port = config.port
  const runtimePath = path.join(dir, 'server.json')
  if (fs.existsSync(runtimePath)) {
    try {
      const runtime = readJsonFile<BridgeRuntime>(runtimePath)
      if (Number.isInteger(runtime.port) && runtime.port > 0 && runtime.port <= 65535) {
        port = runtime.port
      }
    } catch {
      // 使用 config.json 中的端口回退
    }
  }
  const client = (process.env.FLOWTASK_CLIENT?.trim() || 'mcp-stdio').slice(0, 200)
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    token: config.apiToken,
    client
  }
}

async function requestJson<T>(url: string, token: string, client: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      'x-flowtask-client': client,
      'x-flowtask-mcp-instance': BRIDGE_INSTANCE_ID,
      'content-type': 'application/json',
      ...(init?.headers ?? {})
    },
    signal: AbortSignal.timeout(35000)
  })
  if (!response.ok) {
    let text: string
    try {
      text = await response.text()
    } catch {
      text = ''
    }
    throw new Error(`FlowTask 本地服务返回 HTTP ${response.status}${text ? `：${text.slice(0, 300)}` : ''}`)
  }
  return (await response.json()) as T
}

function errorResult(code: string, message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: { code, message } }) }]
  }
}

async function main(): Promise<void> {
  watchInstallerStop()
  const server = new Server(
      { name: 'flowtask-stdio', version: '2.5.3' },
    {
      capabilities: { tools: {} },
      instructions: INSTRUCTIONS
    }
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const connection = readConnection()
    const payload = await requestJson<{ tools: unknown[] }>(
      `${connection.baseUrl}/api/mcp/tools`,
      connection.token,
      connection.client,
      { method: 'GET' }
    )
    return { tools: payload.tools }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const connection = readConnection()
      return await requestJson<CallToolResult>(
        `${connection.baseUrl}/api/mcp/call`,
        connection.token,
        connection.client,
        {
          method: 'POST',
          body: JSON.stringify({
            name: request.params.name,
            arguments: request.params.arguments ?? {}
          })
        }
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'stdio 桥调用失败'
      process.stderr.write(`[flowtask-mcp-stdio] ${message}\n`)
      return errorResult('INTERNAL_ERROR', message)
    }
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
  // DSH owns this child over stdio. When DSH closes the pipe during app
  // shutdown/update, exit explicitly so an idle bridge cannot keep the parent
  // host waiting for its children.
  const exitOnParentClose = (): void => process.exit(0)
  process.stdin.once('end', exitOnParentClose)
  process.stdin.once('close', exitOnParentClose)
}

main().catch((error: unknown) => {
  process.stderr.write(
    `[flowtask-mcp-stdio] 启动失败：${error instanceof Error ? error.message : String(error)}\n`
  )
  process.exit(1)
})
