import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { INestApplication, ValidationPipe } from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'
import { loadServerConfig, resolveListenHost } from './server-config'
import { isAllowedRendererOrigin } from './common/cors-origin'

export { taskEventEmitter, TASK_EVENTS } from './modules/task/task-event-emitter'

let serverPort: number | null = null
let serverHost: string | null = null
let nestApp: INestApplication | null = null

/**
 * 获取监听地址
 * 从 server-config.json 读取，支持动态切换 127.0.0.1 / 0.0.0.0
 */
function getListenHost(): string {
  const config = loadServerConfig()
  return resolveListenHost(config)
}

/**
 * 启动内嵌 NestJS 服务
 */
export async function startServer(port = 3456): Promise<number> {
  // 若已有实例运行，先关闭
  if (nestApp) {
    await stopServer()
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log']
  })
  nestApp = app

  // 增大 JSON 请求体大小限制（支持项目导入的大文件）
  app.useBodyParser('json', { limit: '10mb' })
  app.useBodyParser('urlencoded', { limit: '10mb', extended: true })

  // 全局请求体校验：白名单过滤未知字段并做类型/枚举约束
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true
    })
  )

  // CORS 白名单：仅打包渲染页(file:// -> null)、无 Origin 的内部调用与开发模式渲染地址
  const devRendererUrl = process.env['ELECTRON_RENDERER_URL']
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void
    ) => {
      callback(null, isAllowedRendererOrigin(origin, devRendererUrl))
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-flowtask-token', 'x-mcp-source', 'x-operator'],
    credentials: false
  })

  const host = getListenHost()
  await app.listen(port, host)

  serverPort = port
  serverHost = host
  console.log(`[FlowTask] NestJS server started on http://${host}:${port}`)

  return port
}

/**
 * 停止 NestJS 服务并释放数据源连接
 */
export async function stopServer(): Promise<void> {
  if (!nestApp) return

  try {
    await nestApp.close()
    console.log('[FlowTask] NestJS server stopped')
  } catch (err) {
    console.error('[FlowTask] Failed to stop NestJS server:', err)
  } finally {
    nestApp = null
    serverPort = null
    serverHost = null
  }
}

/**
 * 快速切换监听地址（不重启 NestJS 应用）
 *
 * 仅关闭底层 HTTP 服务器的监听并重新 listen 新地址，
 * 不销毁 NestJS 应用实例，避免模块重新初始化和数据库重连。
 * 比 restartServer 快几个数量级（毫秒级 vs 秒级）。
 *
 * @param port 监听端口
 * @param host 新的监听地址（'127.0.0.1' 或 '0.0.0.0'）
 */
export async function switchListenHost(port: number, host: string): Promise<void> {
  if (!nestApp) {
    throw new Error('NestJS app is not running, cannot switch listen host')
  }

  const httpServer = nestApp.getHttpServer()
  if (!httpServer) {
    throw new Error('HTTP server not available')
  }

  console.log(`[FlowTask] 快速切换监听地址 → http://${host}:${port}`)

  // 关闭所有现有连接（Node 18.2+ 支持 closeAllConnections）
  if (typeof (httpServer as any).closeAllConnections === 'function') {
    ;(httpServer as any).closeAllConnections()
  }

  // 停止监听（异步，等待所有连接关闭）
  await new Promise<void>((resolve) => {
    if (httpServer.listening) {
      httpServer.close(() => resolve())
    } else {
      resolve()
    }
  })

  // 重新监听新地址
  await new Promise<void>((resolve, reject) => {
    const errorHandler = (e: Error): void => reject(e)
    httpServer.once('error', errorHandler)
    httpServer.listen(port, host, () => {
      httpServer.removeListener('error', errorHandler)
      resolve()
    })
  })

  serverHost = host
  console.log(`[FlowTask] NestJS server now listening on http://${host}:${port}`)
}

export function getServerPort(): number | null {
  return serverPort
}

/**
 * 获取当前服务监听地址
 * @returns 监听地址（如 '127.0.0.1' / '0.0.0.0'），服务未启动时为 null
 */
export function getServerHost(): string | null {
  return serverHost
}
