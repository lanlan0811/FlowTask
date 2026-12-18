export interface McpConfigGenerateParams {
  transport: string
  host: string
  publicHost?: string | null
  port: number | null
  exposePort?: boolean
  exposedTools: string[]
  rateLimit: number
  logEnabled: boolean
  useWhitelist: boolean
  configId?: string
  configName?: string
}

export interface McpConfigGenerateContext {
  /** MCP server 脚本绝对路径（已解析，打包后指向 app.asar.unpacked） */
  mcpScriptPath: string
  /** FlowTask 内嵌服务端口 */
  serverPort: number
  /** 访问内嵌服务所需令牌，写入 stdio 配置的 env */
  apiToken: string
}

/**
 * 生成 AI IDE 使用的 MCP 配置 JSON 字符串
 *
 * - stdio：command=node，args=[mcpScriptPath]，env 携带运行参数与 FLOWTASK_API_TOKEN
 * - sse/http：返回对应 URL，凭证由 FlowTask 启动 MCP 子进程时通过 env 注入
 */
export function generateMcpConfigJson(
  params: McpConfigGenerateParams,
  context: McpConfigGenerateContext
): string {
  // IDE 配置中的服务名称：flowtask-{configName}
  const serviceName = `flowtask-${params.configName || 'default'}`

  const baseEnv = {
    MCP_CONFIG_ID: params.configId || serviceName,
    MCP_TRANSPORT: params.transport,
    MCP_SERVER_PORT: String(context.serverPort),
    MCP_EXPOSED_TOOLS: params.exposedTools.join(','),
    MCP_RATE_LIMIT: String(params.rateLimit),
    MCP_LOG_ENABLED: String(params.logEnabled),
    MCP_USE_WHITELIST: String(params.useWhitelist),
    FLOWTASK_API_TOKEN: context.apiToken
  }

  // publicHost 存在时用于生成 IDE 配置 URL，host 仍用于服务端监听绑定
  const urlHost = params.publicHost || params.host

  let config: Record<string, unknown>

  if (params.transport === 'stdio') {
    config = {
      mcpServers: {
        [serviceName]: {
          command: 'node',
          args: [context.mcpScriptPath],
          env: baseEnv
        }
      }
    }
  } else if (params.transport === 'sse') {
    const port = params.port ?? 3100
    config = {
      mcpServers: {
        [serviceName]: {
          url: `http://${urlHost}:${port}/sse`,
          transport: 'sse'
        }
      }
    }
  } else {
    const port = params.port ?? 3200
    config = {
      mcpServers: {
        [serviceName]: {
          url: `http://${urlHost}:${port}/mcp`,
          transport: 'http'
        }
      }
    }
  }

  return JSON.stringify(config, null, 2)
}
