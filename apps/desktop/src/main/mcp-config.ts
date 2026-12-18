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

export function buildMcpConfig(options: McpConfigOptions): McpConfigResult {
  if (options.transport === 'stdio') {
    const config = {
      mcpServers: {
        flowtask: {
          command: options.executablePath,
          args: [options.bridgePath],
          env: {
            ELECTRON_RUN_AS_NODE: '1',
            FLOWTASK_DATA_DIR: options.dataDir,
            FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
          }
        }
      }
    }
    return { transport: 'stdio', json: `${JSON.stringify(config, null, 2)}\n` }
  }
  const config = {
    mcpServers: {
      flowtask: {
        type: 'http',
        url: `http://127.0.0.1:${options.port}/mcp`,
        headers: {
          Authorization: `Bearer ${options.token}`
        }
      }
    }
  }
  return { transport: 'http', json: `${JSON.stringify(config, null, 2)}\n` }
}
