/**
 * TTS WebSocket 网关
 *
 * 负责与前端建立 WebSocket 连接，接收合成请求，流式回传音频数据。
 *
 * 协议设计（与 ai-asr/ai-asr.gateway.ts 对齐）：
 *
 * 1. 客户端 → 服务端（JSON 控制消息）：
 *    { "type": "synthesize", "text": "...", "config": {...} }  开始合成
 *    { "type": "stop", "synthesisId": "..." }                  停止合成
 *    { "type": "ping" }                                        心跳
 *
 * 2. 服务端 → 客户端（JSON 控制消息）：
 *    { "type": "started", "synthesisId": "..." }               合成已开始
 *    { "type": "end", "synthesisId": "..." }                   合成已结束
 *    { "type": "error", "message": "...", "code": "..." }      错误
 *    { "type": "stopped", "synthesisId": "..." }               合成已停止
 *    { "type": "pong" }                                        心跳响应
 *
 * 3. 服务端 → 客户端（二进制音频数据）：
 *    直接发送 WAV/PCM 音频块（流式）
 *
 * 路由路径：ws://host:port/tts-ws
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
import { AiTtsService } from './ai-tts.service'
import type { TtsSynthesisConfig, TtsResultChunk } from './types'

@WebSocketGateway({
  path: '/tts-ws'
})
export class AiTtsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(AiTtsGateway.name)

  @WebSocketServer()
  server!: Server

  /** 连接 → 合成任务 ID 映射 */
  private readonly connectionSyntheses: Map<WebSocket, string> = new Map()

  /** 定时清理器 */
  private cleanupTimer!: NodeJS.Timeout

  constructor(private readonly ttsService: AiTtsService) {}

  afterInit(): void {
    this.logger.log('TTS WebSocket 网关已启动，端点: /tts-ws')
    this.cleanupTimer = setInterval(() => {
      const cleaned = this.ttsService.cleanupStaleSyntheses()
      if (cleaned > 0) {
        this.logger.log(`清理 ${cleaned} 个超时 TTS 合成任务`)
      }
    }, 60 * 1000)
  }

  handleConnection(client: WebSocket): void {
    this.logger.debug(`新 WebSocket 连接: ${client.url || '(unknown)'}`)
    // 设置连接级超时（60s 内必须收到 synthesize 消息）
    // 10s 太短：LLM 流式响应需要时间积累完整句子（尤其首句），预热连接场景下容易超时
    const timer = setTimeout(() => {
      if (!this.connectionSyntheses.has(client)) {
        this.logger.warn('WebSocket 连接 60s 内未启动 TTS 合成，关闭连接')
        this.sendJson(client, {
          type: 'error',
          code: 'CONNECTION_TIMEOUT',
          message: '连接超时：60s 内未启动 TTS 合成'
        })
        client.close()
      }
    }, 60 * 1000)
    ;(client as any)._startTimer = timer

    // 注册原始 message 事件
    client.on('message', (raw: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (isBinary) {
        // TTS 网关不接收二进制消息
        this.sendJson(client, {
          type: 'error',
          code: 'BINARY_NOT_SUPPORTED',
          message: 'TTS 网关不接收二进制消息，请发送 JSON 控制帧'
        })
        return
      }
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
          message: '消息格式错误，需为 JSON 控制帧'
        })
      }
    })
  }

  private async handleControlMessage(
    client: WebSocket,
    msg: { type: string; text?: string; synthesisId?: string; config?: Partial<TtsSynthesisConfig> }
  ): Promise<void> {
    switch (msg.type) {
      case 'synthesize':
        await this.handleSynthesize(client, {
          text: msg.text || '',
          config: msg.config
        })
        break
      case 'stop':
        await this.handleStop(client, { synthesisId: msg.synthesisId })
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

  handleDisconnect(client: WebSocket): void {
    const startTimer = (client as any)._startTimer as NodeJS.Timeout | undefined
    if (startTimer) {
      clearTimeout(startTimer)
    }
    const synthesisId = this.connectionSyntheses.get(client)
    if (synthesisId) {
      this.logger.debug(`连接断开，停止 TTS 合成: ${synthesisId}`)
      this.ttsService.stopSynthesis(synthesisId).catch((err) => {
        this.logger.error(`停止合成失败: ${synthesisId}`, err)
      })
      this.connectionSyntheses.delete(client)
    }
  }

  /**
   * 处理 synthesize 消息：启动合成任务
   */
  private async handleSynthesize(
    client: WebSocket,
    payload: { text: string; config?: Partial<TtsSynthesisConfig> }
  ): Promise<void> {
    const text = payload.text?.trim()
    if (!text) {
      this.sendJson(client, {
        type: 'error',
        code: 'EMPTY_TEXT',
        message: '合成文本不能为空'
      })
      return
    }

    // 清除启动定时器
    const startTimer = (client as any)._startTimer as NodeJS.Timeout | undefined
    if (startTimer) {
      clearTimeout(startTimer)
    }

    const config: TtsSynthesisConfig = {
      // 优先使用客户端传入的 providerId，未指定时由 service 层根据环境变量决定默认值（edgetts）
      providerId: payload.config?.providerId,
      voice: payload.config?.voice,
      rate: payload.config?.rate,
      volume: payload.config?.volume,
      pitch: payload.config?.pitch,
      language: payload.config?.language || 'zh',
      // edgetts 输出 mp3（24kHz），piper 输出 wav（22.05kHz）；
      // 由适配器按自身能力覆盖实际输出格式，这里仅作默认值
      sampleRate: payload.config?.sampleRate,
      audioEncoding: payload.config?.audioEncoding,
      streaming: true
    }

    // 结果回调：流式发送音频块到前端
    const onResult = (chunk: TtsResultChunk) => {
      if (client.readyState !== client.OPEN) return
      switch (chunk.type) {
        case 'start':
          this.sendJson(client, {
            type: 'started',
            synthesisId: chunk.synthesisId
          })
          this.connectionSyntheses.set(client, chunk.synthesisId)
          break
        case 'audio_chunk':
          if (chunk.audioData) {
            // 二进制发送音频数据
            client.send(chunk.audioData)
          }
          break
        case 'end':
          this.sendJson(client, {
            type: 'end',
            synthesisId: chunk.synthesisId
          })
          this.connectionSyntheses.delete(client)
          break
      }
    }

    const onError = (err: any) => {
      this.logger.error(`TTS 合成失败: [${err.type}] ${err.message}`)
      this.sendJson(client, {
        type: 'error',
        code: err.type || 'SYNTHESIS_FAILED',
        message: err.message || '合成失败'
      })
      this.connectionSyntheses.delete(client)
    }

    try {
      const synthesisId = await this.ttsService.synthesize(text, config, onResult, onError)
      this.logger.log(`TTS 合成已启动: synthesisId=${synthesisId}, textLen=${text.length}`)
    } catch (err: any) {
      this.logger.error(`TTS 合成启动失败: ${err.message}`, err.stack)
      this.sendJson(client, {
        type: 'error',
        code: 'SYNTHESIS_START_FAILED',
        message: err.message || '合成启动失败'
      })
    }
  }

  /**
   * 处理 stop 消息：停止合成
   */
  private async handleStop(
    client: WebSocket,
    payload: { synthesisId?: string }
  ): Promise<void> {
    const synthesisId = payload.synthesisId || this.connectionSyntheses.get(client)
    if (!synthesisId) {
      this.sendJson(client, {
        type: 'error',
        code: 'NO_SYNTHESIS',
        message: '未找到活动合成任务'
      })
      return
    }
    await this.ttsService.stopSynthesis(synthesisId)
    this.connectionSyntheses.delete(client)
    this.sendJson(client, {
      type: 'stopped',
      synthesisId
    })
  }

  private handlePing(client: WebSocket): void {
    this.sendJson(client, { type: 'pong' })
  }

  private sendJson(client: WebSocket, payload: unknown): void {
    if (client.readyState !== client.OPEN) return
    try {
      client.send(JSON.stringify(payload))
    } catch (err) {
      this.logger.warn(`发送消息失败: ${(err as Error).message}`)
    }
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer)
    }
    this.logger.log('TTS WebSocket 网关已销毁')
  }
}