import type { McpTransport } from '@flowtask/contracts'

export interface McpConfigOptions {
  transport: McpTransport
  token: string
  port: number
  dataDir: string
  bridgePath: string
  executablePath: string
}

export interface McpConfigResult {
  transport: McpTransport
  json: string
}

export type McpServerConnection =
  | {
      transport: 'stdio'
      command: string
      args: string[]
      env: Record<string, string>
    }
  | {
      transport: 'http'
      url: string
      headers: Record<string, string>
    }

export function buildMcpServerConnection(options: McpConfigOptions): McpServerConnection {
  if (options.transport === 'stdio') {
    return {
      transport: 'stdio',
      command: options.executablePath,
      args: [options.bridgePath],
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        FLOWTASK_DATA_DIR: options.dataDir,
        FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
      }
    }
  }
  return {
    transport: 'http',
    url: `http://127.0.0.1:${options.port}/mcp`,
    headers: {
      Authorization: `Bearer ${options.token}`
    }
  }
}

export function buildMcpConfig(options: McpConfigOptions): McpConfigResult {
  const connection = buildMcpServerConnection(options)
  if (connection.transport === 'stdio') {
    const config = {
      mcpServers: {
        flowtask: {
          command: connection.command,
          args: connection.args,
          env: connection.env
        }
      }
    }
    return { transport: 'stdio', json: `${JSON.stringify(config, null, 2)}\n` }
  }
  const config = {
    mcpServers: {
      flowtask: {
        type: 'http',
        url: connection.url,
        headers: connection.headers
      }
    }
  }
  return { transport: 'http', json: `${JSON.stringify(config, null, 2)}\n` }
}
