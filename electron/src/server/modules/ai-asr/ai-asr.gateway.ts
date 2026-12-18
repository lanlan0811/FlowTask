/**
 * ASR WebSocket 网关
 *
 * 负责与前端建立 WebSocket 连接，接收麦克风音频流，回传识别结果。
 *
 * 协议设计：
 *
 * 1. 客户端 → 服务端（JSON 控制消息）：
 *    { "type": "start", "sessionId": "...", "config": {...} }  开始会话
 *    { "type": "stop", "sessionId": "..." }                    停止会话
 *    { "type": "ping" }                                        心跳
 *
 * 2. 客户端 → 服务端（二进制音频数据）：
 *    直接发送 PCM 16bit 16kHz 单声道音频块
 *
 * 3. 服务端 → 客户端（JSON 消息）：
 *    { "type": "started", "sessionId": "..." }                 会话已启动
 *    { "type": "asr_result", "payload": AsrResultChunk }       识别结果
 *    { "type": "error", "message": "...", "code": "..." }      错误
 *    { "type": "stopped", "sessionId": "..." }                 会话已停止
 *    { "type": "pong" }                                        心跳响应
 *
 * 4. 关闭流程：
 *    - 客户端主动关闭：触发 stopSession
 *    - 服务端超时：5 分钟无音频数据自动清理
 *    - 错误关闭：发送 error 消息后关闭
 */

import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit
} from '@nestjs/websockets'
import { Logger } from '@nestjs/common'
import type { Server, WebSocket } from 'ws'
import { AiAsrService } from './ai-asr.service'
import type { AsrSessionConfig, AsrResultChunk } from './types'

/**
 * WebSocket 端点：/asr-ws
 *
 * 使用 @nestjs/platform-ws 的 WsAdapter（原生 ws 库），轻量且原生支持二进制流。
 *
 * 重要说明（基于 @nestjs/platform-ws 源码事实）：
 * - ws 平台不支持 socket.io 的 namespace / cors 选项，跨域由 ws 库的 verifyClient 钩子处理
 *   （默认接受所有连接，因此本网关省略 cors 配置）
 * - ws 平台的 WsAdapter 默认 messageParser 使用 JSON.parse(data.toString())，
 *   期望消息格式为 { event, data }，非此格式的 JSON 消息会被静默丢弃
 * - @SubscribeMessage 装饰器依赖 messageParser，无法处理二进制帧，
 *   也不兼容本网关自定义的 { type, sessionId, config } 控制帧格式
 *
 * 因此本网关绕过 @SubscribeMessage，改为在 handleConnection 中直接注册
 * client.on('message', ...) 监听器，根据 isBinary 参数路由：
 * - 文本消息：JSON 控制帧（start/stop/ping）
 * - 二进制消息：PCM 音频数据
 *
 * 路由路径：ws://host:port/asr-ws
 */
@WebSocketGateway({
  path: '/asr-ws'
  // ws 平台忽略 cors / namespace / binary 等 socket.io 选项
  // 跨域与二进制传输由 ws 库原生支持（默认接受所有连接，二进制帧自动识别）
})
export class AiAsrGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(AiAsrGateway.name)

  @WebSocketServer()
  server!: Server

  /** 连接 → 会话 ID 映射（一个连接同一时刻仅持有一个活动会话） */
  private readonly connectionSessions: Map<WebSocket, string> = new Map()

  /** 定时清理器 */
  private cleanupTimer!: NodeJS.Timeout

  constructor(private readonly asrService: AiAsrService) {}

  /**
   * 网关初始化后启动定时清理
   */
  afterInit(): void {
    this.logger.log('ASR WebSocket 网关已启动，端点: /asr-ws')
    // 每 60 秒清理一次超时会话
    this.cleanupTimer = setInterval(() => {
      const cleaned = this.asrService.cleanupStaleSessions()
      if (cleaned > 0) {
        this.logger.log(`清理 ${cleaned} 个超时 ASR 会话`)
      }
    }, 60 * 1000)
  }

  /**
   * 新连接建立
   *
   * 注册原始 message 事件监听器，根据消息类型路由：
   * - 文本消息：尝试解析为 JSON 控制帧，按 type 字段分发（start/stop/ping）
   * - 二进制消息：作为 PCM 音频数据直接转发到 ASR 服务
   *
   * 注意：@nestjs/websockets 的 @SubscribeMessage 装饰器在 ws 平台下
   * 对二进制帧支持有限，因此此处通过直接监听 message 事件实现统一处理。
   */
  handleConnection(client: WebSocket): void {
    this.logger.debug(`新 WebSocket 连接: ${client.url || '(unknown)'}`)
    // 设置连接级超时（10s 内必须收到 start 消息，否则关闭）
    const timer = setTimeout(() => {
      if (!this.connectionSessions.has(client)) {
        this.logger.warn('WebSocket 连接 10s 内未启动 ASR 会话，关闭连接')
        this.sendJson(client, {
          type: 'error',
          code: 'CONNECTION_TIMEOUT',
          message: '连接超时：10s 内未启动 ASR 会话'
        })
        client.close()
      }
    }, 10 * 1000)
    ;(client as any)._startTimer = timer

    // 注册原始 message 事件，统一处理文本/二进制消息
    client.on('message', (raw: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      // 二进制消息：PCM 音频数据
      if (isBinary) {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer)
        void this.handleBinaryAudio(client, buf)
        return
      }
      // 文本消息：JSON 控制帧
      try {
        const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw)
        const msg = JSON.parse(text)
        this.handleControlMessage(client, msg).catch((err) => {
          this.logger.error(`控制消息处理失败: ${err.message}`, err.stack)
          this.sendJson(client, {
            type: 'error',
            code: 'CONTROL_MESSAGE_FAILED',
            message: err.message
          })
        })
      } catch (err: any) {
        this.logger.warn(`消息解析失败: ${err.message}`)
        this.sendJson(client, {
          type: 'error',
          code: 'INVALID_MESSAGE_FORMAT',
          message: '消息格式错误，需为 JSON 控制帧或二进制音频数据'
        })
      }
    })
  }

  /**
   * 统一控制消息分发（替代 @SubscribeMessage 装饰器）
   * 支持的消息类型：start / stop / ping
   */
  private async handleControlMessage(
    client: WebSocket,
    msg: { type: string; sessionId?: string; config?: Partial<AsrSessionConfig> }
  ): Promise<void> {
    switch (msg.type) {
      case 'start':
        await this.handleStart(client, {
          sessionId: msg.sessionId,
          config: msg.config
        })
        break
      case 'stop':
        await this.handleStop(client, { sessionId: msg.sessionId })
        break
      case 'ping':
        this.handlePing(client)
        break
      default:
        this.sendJson(client, {
          type: 'error',
          code: 'UNKNOWN_MESSAGE_TYPE',
          message: `未知消息类型: ${msg.type}`
        })
    }
  }

  /**
   * 连接断开
   */
  handleDisconnect(client: WebSocket): void {
    // 清除启动定时器
    const startTimer = (client as any)._startTimer as NodeJS.Timeout | undefined
    if (startTimer) {
      clearTimeout(startTimer)
    }
    // 主动停止会话
    const sessionId = this.connectionSessions.get(client)
    if (sessionId) {
      this.logger.debug(`连接断开，停止 ASR 会话: ${sessionId}`)
      this.asrService.stopSession(sessionId).catch((err) => {
        this.logger.error(`停止会话失败: ${sessionId}`, err)
      })
      this.connectionSessions.delete(client)
    }
  }

  /**
   * 处理 start 消息：创建 ASR 会话
   *
   * 注：本方法不使用 @SubscribeMessage 装饰器，而是通过 handleConnection
   * 中注册的 client.on('message') 监听器调用。原因详见类注释。
   */
  private async handleStart(
    client: WebSocket,
    data: { sessionId?: string; config?: Partial<AsrSessionConfig> }
  ): Promise<void> {
    // 清除启动定时器
    const startTimer = (client as any)._startTimer as NodeJS.Timeout | undefined
    if (startTimer) {
      clearTimeout(startTimer)
      ;(client as any)._startTimer = undefined
    }

    // 一个连接同时只允许一个会话
    const existingSessionId = this.connectionSessions.get(client)
    if (existingSessionId) {
      await this.asrService.stopSession(existingSessionId)
      this.connectionSessions.delete(client)
    }

    // 构建会话配置（...data.config 展开后 sessionId 必须最后赋值以覆盖客户端传入值）
    const sessionId = data.sessionId || randomUUIDCompat()
    const config: AsrSessionConfig = {
      sampleRate: data.config?.sampleRate ?? 16000,
      enableVad: data.config?.enableVad ?? true,
      enablePunctuation: data.config?.enablePunctuation ?? true,
      enableItn: data.config?.enableItn ?? true,
      hotwords: data.config?.hotwords ?? [],
      language: data.config?.language ?? 'zh',
      vadSilenceMs: data.config?.vadSilenceMs ?? 800,
      vadSpeechMaxMs: data.config?.vadSpeechMaxMs ?? 20000,
      mode: data.config?.mode ?? '2pass',
      ...data.config,
      sessionId
    }

    try {
      // 创建会话，注册结果/错误回调
      await this.asrService.createSession(
        config,
        (chunk: AsrResultChunk) => {
          // 识别结果回传客户端
          this.sendJson(client, {
            type: 'asr_result',
            payload: chunk
          })
        },
        (err) => {
          // 错误回传客户端
          this.sendJson(client, {
            type: 'error',
            code: err.type,
            message: err.message
          })
        }
      )

      this.connectionSessions.set(client, sessionId)
      this.sendJson(client, {
        type: 'started',
        sessionId,
        config
      })
      this.logger.log(`ASR 会话已启动: sessionId=${sessionId}`)
    } catch (err: any) {
      this.logger.error(`ASR 会话创建失败: ${err.message}`, err.stack)
      this.sendJson(client, {
        type: 'error',
        code: 'SESSION_CREATE_FAILED',
        message: err.message || 'ASR 会话创建失败'
      })
    }
  }

  /**
   * 处理 stop 消息：主动停止会话
   */
  private async handleStop(
    client: WebSocket,
    data: { sessionId?: string }
  ): Promise<void> {
    const sessionId = data.sessionId || this.connectionSessions.get(client)
    if (!sessionId) {
      this.sendJson(client, {
        type: 'error',
        code: 'NO_SESSION',
        message: '未指定 sessionId 且当前连接无活动会话'
      })
      return
    }
    await this.asrService.stopSession(sessionId)
    this.connectionSessions.delete(client)
    this.sendJson(client, {
      type: 'stopped',
      sessionId
    })
  }

  /**
   * 处理心跳
   */
  private handlePing(client: WebSocket): void {
    this.sendJson(client, { type: 'pong' })
  }

  /**
   * 处理二进制消息（音频数据）
   *
   * 由 handleConnection 中注册的 client.on('message') 监听器在
   * isBinary=true 时调用，直接转发 PCM 数据到 ASR 服务。
   */
  private async handleBinaryAudio(client: WebSocket, data: Buffer): Promise<void> {
    const sessionId = this.connectionSessions.get(client)
    if (!sessionId) {
      this.sendJson(client, {
        type: 'error',
        code: 'NO_SESSION',
        message: '未启动 ASR 会话即发送音频数据'
      })
      return
    }

    try {
      // 判断是否为最后一块（约定：长度为 0 的二进制帧表示音频流结束）
      const isLast = data.length === 0
      await this.asrService.sendAudio(sessionId, data, isLast)
      if (isLast) {
        this.connectionSessions.delete(client)
      }
    } catch (err: any) {
      this.logger.error(`音频处理失败: sessionId=${sessionId}, error=${err.message}`)
      this.sendJson(client, {
        type: 'error',
        code: 'AUDIO_PROCESS_FAILED',
        message: err.message
      })
    }
  }

  /**
   * 发送 JSON 消息到客户端
   */
  private sendJson(client: WebSocket, payload: unknown): void {
    if (client.readyState === client.OPEN) {
      client.send(JSON.stringify(payload))
    }
  }

  /**
   * 模块销毁时清理定时器
   */
  onModuleDestroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer)
    }
  }
}

/**
 * 兼容性 UUID 生成（避免全局 crypto.randomUUID 不可用）
 */
function randomUUIDCompat(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  // 简易 UUID v4 实现
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}
