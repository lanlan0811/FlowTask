import { generateMcpConfigJson } from './config-generator'

const context = {
  mcpScriptPath: 'C:/app/out/mcp/mcp-server.js',
  serverPort: 3456,
  apiToken: 'secret-token'
}

const baseParams = {
  transport: 'stdio',
  host: '127.0.0.1',
  port: null,
  exposedTools: ['create_task', 'get_task'],
  rateLimit: 100,
  logEnabled: true,
  useWhitelist: true,
  configId: 'cfg-1',
  configName: 'demo'
}

describe('generateMcpConfigJson', () => {
  test('stdio 配置注入脚本路径与 API 令牌', () => {
    const parsed = JSON.parse(generateMcpConfigJson(baseParams, context))
    const server = parsed.mcpServers['flowtask-demo']
    expect(server.command).toBe('node')
    expect(server.args).toEqual(['C:/app/out/mcp/mcp-server.js'])
    expect(server.env.FLOWTASK_API_TOKEN).toBe('secret-token')
    expect(server.env.MCP_SERVER_PORT).toBe('3456')
    expect(server.env.MCP_TRANSPORT).toBe('stdio')
  })

  test('http/sse 生成对应 URL', () => {
    const http = JSON.parse(
      generateMcpConfigJson({ ...baseParams, transport: 'http', port: 3201 }, context)
    )
    expect(http.mcpServers['flowtask-demo'].url).toBe('http://127.0.0.1:3201/mcp')

    const sse = JSON.parse(
      generateMcpConfigJson(
        { ...baseParams, transport: 'sse', port: null, publicHost: 'lan.test' },
        context
      )
    )
    expect(sse.mcpServers['flowtask-demo'].url).toBe('http://lan.test:3100/sse')
  })
})
