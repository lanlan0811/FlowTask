import { Injectable, Logger } from '@nestjs/common'
import { spawn, ChildProcess } from 'child_process'
import { join } from 'path'
import { McpService } from './mcp.service'

interface McpProcessInfo {
  configId: string
  process: ChildProcess
  startedAt: number
  listenPort: number | null
}

/**
 * MCP 进程管理服务（demo 模式专用）
 *
 * 替代 Electron 主进程中的 IPC 接口：
 * - mcp-start → POST /api/mcp/services/:id/start
 * - mcp-stop → POST /api/mcp/services/:id/stop
 * - mcp-status → GET /api/mcp/services/:id/status
 * - mcp-generate-config → POST /api/mcp/generate-config
 */
@Injectable()
export class McpProcessService {
  private readonly logger = new Logger(McpProcessService.name)
  private processes: Map<string, McpProcessInfo> = new Map()

  constructor(private readonly mcpService: McpService) {}

  /**
   * 启动 MCP Server 子进程
   */
  async startProcess(configId: string, serverPort: number): Promise<boolean> {
    // 已存在则先停止
    this.stopProcess(configId)

    const config = await this.mcpService.findOneConfig(configId)
    if (!config) {
      throw new Error(`MCP config "${configId}" not found`)
    }

    const exposedTools = JSON.parse(config.exposedTools || '[]') as string[]

    // MCP server 脚本路径
    const mcpScriptPath = join(__dirname, '..', '..', '..', 'mcp', 'mcp-server.js')

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      MCP_CONFIG_ID: config.id,
      MCP_TRANSPORT: config.transport,
      MCP_SERVER_PORT: String(serverPort),
      MCP_EXPOSED_TOOLS: exposedTools.join(','),
      MCP_RATE_LIMIT: String(config.rateLimit),
      MCP_LOG_ENABLED: String(config.logEnabled),
      MCP_USE_WHITELIST: String(config.useWhitelist)
    }

    if (config.transport !== 'stdio') {
      env.MCP_HOST = config.host
      env.MCP_PORT = config.port ? String(config.port) : ''
      // 端口持久化复用：port=null 时子进程优先尝试 lastListenPort，被占用则自动分配新端口
      env.MCP_PREFERRED_PORT = config.lastListenPort ? String(config.lastListenPort) : ''
    }

    let child: ChildProcess
    try {
      child = spawn(process.execPath, [mcpScriptPath], {
        env,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch (err) {
      this.logger.error(`启动 MCP 进程失败 (${configId}): ${err}`)
      return false
    }

    const info: McpProcessInfo = {
      configId,
      process: child,
      startedAt: Date.now(),
      listenPort: null
    }
    this.processes.set(configId, info)

    child.on('error', (err) => {
      this.logger.error(`MCP 进程错误 (${configId}): ${err}`)
      this.processes.delete(configId)
    })

    child.on('exit', (code) => {
      this.logger.log(`MCP 进程退出 (${configId}), code: ${code}`)
      this.processes.delete(configId)
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      if (text) {
        this.logger.log(`[MCP ${configId}] ${text}`)
        const portMatch = text.match(/已监听\s+\S+:(\d+)/)
        if (portMatch) {
          const actualPort = parseInt(portMatch[1], 10)
          info.listenPort = actualPort
          // 端口持久化：将实际监听端口写回数据库 lastListenPort 字段
          // 仅在 port=null（自动分配模式）时写入，避免覆盖用户指定端口
          if (config.port === null) {
            this.mcpService.updateConfig(configId, { lastListenPort: actualPort }).catch(() => { /* 忽略写入失败 */ })
          }
        }
      }
    })

    // 更新 lastRunning 状态
    await this.mcpService.updateConfig(configId, { lastRunning: true })

    return true
  }

  /**
   * 停止 MCP Server 子进程
   */
  async stopProcess(configId: string): Promise<boolean> {
    const info = this.processes.get(configId)
    if (!info) return false

    try {
      info.process.kill()
    } catch {
      // ignore
    }
    this.processes.delete(configId)

    // 更新 lastRunning 状态
    try {
      await this.mcpService.updateConfig(configId, { lastRunning: false })
    } catch {
      // ignore
    }

    return true
  }

  /**
   * 查询 MCP 进程状态
   */
  getStatus(configId: string): { running: boolean; startedAt: number | null; listenPort: number | null } {
    const info = this.processes.get(configId)
    if (!info) return { running: false, startedAt: null, listenPort: null }
    return { running: true, startedAt: info.startedAt, listenPort: info.listenPort }
  }

  /**
   * 生成 AI IDE 配置 JSON
   */
  generateConfigJson(params: {
    transport: string
    host: string
    publicHost?: string | null
    port: number | null
    exposePort?: boolean
    exposedTools: string[]
    rateLimit: number
    logEnabled: boolean
    useWhitelist: boolean
    serverPort: number
    configId?: string
    configName?: string
  }): string {
    const mcpScriptPath = join(__dirname, '..', '..', '..', 'mcp', 'mcp-server.js')

    // IDE 配置中的服务名称：flowtask-{configName}
    // configName 缺省时回退为 "default"，保证向后兼容
    const serviceName = `flowtask-${params.configName || 'default'}`

    const baseEnv = {
      MCP_CONFIG_ID: params.configId || serviceName,
      MCP_TRANSPORT: params.transport,
      MCP_SERVER_PORT: String(params.serverPort),
      MCP_EXPOSED_TOOLS: params.exposedTools.join(','),
      MCP_RATE_LIMIT: String(params.rateLimit),
      MCP_LOG_ENABLED: String(params.logEnabled),
      MCP_USE_WHITELIST: String(params.useWhitelist)
    }

    // publicHost 存在时用于生成 IDE 配置 URL，host 仍用于服务端监听绑定
    const urlHost = params.publicHost || params.host

    let config: Record<string, unknown>

    if (params.transport === 'stdio') {
      config = {
        mcpServers: {
          [serviceName]: {
            command: 'node',
            args: [mcpScriptPath],
            env: baseEnv
          }
        }
      }
    } else if (params.transport === 'sse') {
      // SSE 模式：URL 形式
      // IDE 直连场景必须含端口：自动分配端口 / 非 80 端口均需显式指定
      // exposePort=false 仅适用于反向代理场景（Nginx 转发 80/443），不适用于 IDE 配置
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
      // HTTP 模式：URL 形式（同上，IDE 配置始终含端口）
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

  /**
   * 停止所有 MCP 进程（应用退出时调用）
   */
  stopAll(): void {
    for (const configId of this.processes.keys()) {
      this.stopProcess(configId)
    }
  }
}
