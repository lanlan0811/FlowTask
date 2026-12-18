/**
 * Piper TTS 本地适配器
 *
 * 对接 Piper WebSocket 服务（默认 ws://localhost:10096），
 * 基于 VITS 神经网络模型实现本地文本转语音合成。
 *
 * Piper 项目：https://github.com/rhasspy/piper
 * Piper Python SDK：pip install piper-tts
 *
 * 关键能力：
 * - 本地神经网络合成（CPU 即可运行，无需 GPU）
 * - 流式音频输出（边合成边播放，降低首字延迟）
 * - 语速调节（length_scale 参数）
 * - 音量调节（后处理增益）
 * - 多音色支持（切换不同 .onnx 模型文件）
 * - 多语言支持（中文 zh_CN、英文 en_US 等）
 *
 * 音频格式：
 * - 采样率：22050 Hz（Piper 默认，部分模型 16000 Hz）
 * - 位深度：16bit
 * - 声道数：1（单声道）
 * - 编码：PCM（小端序）/ WAV
 */

import WebSocket from 'ws'
import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import { BaseTtsAdapter, type TtsResultCallback, type TtsErrorCallback } from './tts-adapter.interface'
import type {
  TtsProviderId,
  TtsAdapterCapabilities,
  TtsSynthesisConfig,
  TtsResultChunk,
  TtsProviderConfig,
  TtsVoiceInfo,
  UnifiedTtsError
} from '../types'

/**
 * Piper 合成会话上下文
 */
interface PiperSynthesisContext {
  /** WebSocket 连接 */
  ws: WebSocket
  /** 合成配置 */
  config: TtsSynthesisConfig
  /** 结果回调 */
  onResult: TtsResultCallback
  /** 错误回调 */
  onError: TtsErrorCallback
  /** 输入文本 */
  inputText: string
  /** 累计合成音频字节数 */
  synthesizedBytes: number
  /** 累计合成音频时长（ms） */
  synthesizedAudioMs: number
  /** 创建时间戳 */
  createdAt: number
  /** 最后活动时间戳 */
  lastActiveAt: number
  /** 是否已完成 */
  finished: boolean
  /** 是否已关闭 */
  closed: boolean
}

/**
 * Piper 本地适配器实现
 */
export class PiperAdapter extends BaseTtsAdapter {
  readonly providerId: TtsProviderId = 'piper'

  private readonly capabilities: TtsAdapterCapabilities = {
    supportsStreaming: true,
    supportsRate: true,
    supportsVolume: true,
    supportsVoice: true,
    supportsSsml: false,
    audioEncoding: 'wav',
    sampleRate: 22050,
    bitDepth: 16,
    channels: 1,
    supportedLanguages: ['zh', 'en', 'ja', 'ko', 'fr', 'de', 'es']
  }

  constructor(config: TtsProviderConfig) {
    super(config)
  }

  getProviderConfig(): TtsProviderConfig {
    return { ...this.config }
  }

  getCapabilities(): TtsAdapterCapabilities {
    return { ...this.capabilities }
  }

  /**
   * 合成语音（流式）
   * - 建立 WebSocket 连接到 Piper 服务
   * - 发送合成请求（文本 + 配置）
   * - 流式接收音频块（PCM/WAV）
   * - 通过 onResult 回调返回给调用方
   */
  async synthesize(
    text: string,
    config: TtsSynthesisConfig,
    onResult: TtsResultCallback,
    onError: TtsErrorCallback
  ): Promise<string> {
    const synthesisId = randomUUID()

    // 校验 Piper 服务端点
    const endpoint = this.config.endpoint
    if (!endpoint) {
      throw this.toUnifiedError(new Error('Piper endpoint 未配置'))
    }

    // 建立 WebSocket 连接
    let ws: WebSocket
    try {
      ws = new WebSocket(endpoint, {
        perMessageDeflate: false,
        handshakeTimeout: 5000
      })
    } catch (err) {
      throw this.toUnifiedError(err)
    }

    const ctx: PiperSynthesisContext = {
      ws,
      config,
      onResult,
      onError,
      inputText: text,
      synthesizedBytes: 0,
      synthesizedAudioMs: 0,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      finished: false,
      closed: false
    }

    this.syntheses.set(synthesisId, ctx)

    // 等待连接建立 + 发送合成请求
    await new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        ws.removeListener('error', onErrorOnce)
        // 发送合成请求
        // Piper 服务端协议：
        // {
        //   "type": "synthesize",
        //   "text": "待合成文本",
        //   "config": {
        //     "voice": "zh_CN-huayan-medium",
        //     "length_scale": 1.0,  // 语速（越小越快）
        //     "volume": 1.0,        // 音量（0.0-1.0）
        //     "sample_rate": 22050,
        //     "audio_format": "wav"
        //   }
        // }
        const voice = config.voice || this.config.defaultVoice || 'zh_CN-huayan-medium'
        // Piper length_scale：语速反比，1.0 为正常，0.5 为 2 倍速，2.0 为半速
        // 前端 rate：1.0 为正常，2.0 为 2 倍速，0.5 为半速
        // 转换：length_scale = 1.0 / rate
        const lengthScale = config.rate ? 1.0 / config.rate : 1.0

        ws.send(JSON.stringify({
          type: 'synthesize',
          text,
          synthesisId,
          config: {
            voice,
            length_scale: lengthScale,
            volume: config.volume ?? 1.0,
            sample_rate: config.sampleRate || 22050,
            audio_format: config.audioEncoding || 'wav'
          }
        }))
        resolve()
      }
      const onErrorOnce = (err: Error) => {
        ws.removeListener('open', onOpen)
        reject(this.toUnifiedError(err))
      }
      ws.once('open', onOpen)
      ws.once('error', onErrorOnce)
    })

    // 注册消息处理
    ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      this.handleMessage(ctx, synthesisId, data, isBinary)
    })
    ws.on('error', (err: Error) => {
      if (!ctx.closed) {
        ctx.onError(this.toUnifiedError(err))
      }
    })
    ws.on('close', () => {
      if (!ctx.closed && !ctx.finished) {
        ctx.onError({
          type: 'network',
          message: 'Piper 服务连接已关闭（未正常结束）',
          raw: null
        })
      }
    })

    // 发送合成开始事件
    onResult({
      synthesisId,
      type: 'start',
      isFinal: false
    })

    return synthesisId
  }

  /**
   * 停止合成任务
   */
  async stopSynthesis(synthesisId: string): Promise<void> {
    const ctx = this.syntheses.get(synthesisId) as PiperSynthesisContext | undefined
    if (!ctx) {
      return
    }

    // 发送停止帧
    if (!ctx.finished && ctx.ws.readyState === WebSocket.OPEN) {
      try {
        ctx.ws.send(JSON.stringify({ type: 'stop', synthesisId }))
      } catch {
        // 忽略发送失败
      }
    }

    ctx.closed = true
    this.syntheses.delete(synthesisId)

    // 主动关闭 WebSocket
    try {
      if (ctx.ws.readyState === WebSocket.OPEN || ctx.ws.readyState === WebSocket.CONNECTING) {
        ctx.ws.close()
      }
    } catch {
      // 忽略关闭错误
    }
  }

  /**
   * 列出可用音色
   * 扫描本地 Piper 模型目录（.onnx 文件）
   */
  async listVoices(language?: string): Promise<TtsVoiceInfo[]> {
    const voices: TtsVoiceInfo[] = []

    // Piper 模型目录：默认为项目根目录下的 piper-models/
    // 也可通过环境变量 PIPER_MODELS_DIR 配置
    const modelsDir = process.env.PIPER_MODELS_DIR || path.join(process.cwd(), 'piper-models')

    try {
      const entries = await fs.readdir(modelsDir)
      for (const entry of entries) {
        if (!entry.endsWith('.onnx')) continue
        // 文件名格式：<lang>_<region>-<speaker>-<quality>.onnx
        // 例如：zh_CN-huayan-medium.onnx, en_US-lessac-medium.onnx
        const baseName = entry.replace(/\.onnx$/, '')
        const match = baseName.match(/^([a-z]{2})_([A-Z]{2})-([a-z]+)-([a-z]+)$/)
        if (!match) continue

        const [, lang, region, speaker, quality] = match
        if (language && !lang.startsWith(language.toLowerCase())) continue

        const filePath = path.join(modelsDir, entry)
        const stat = await fs.stat(filePath)
        const configPath = filePath + '.json'

        // 尝试读取配置文件获取采样率
        let sampleRate = 22050
        try {
          const configContent = await fs.readFile(configPath, 'utf8')
          const config = JSON.parse(configContent)
          sampleRate = config.audio?.sample_rate || 22050
        } catch {
          // 配置文件不存在或解析失败，使用默认值
        }

        voices.push({
          voiceId: baseName,
          name: `${speaker} (${quality})`,
          language: `${lang}_${region}`,
          gender: 'unknown', // Piper 模型通常不标注性别
          sampleRate,
          quality: quality as 'low' | 'medium' | 'high',
          modelPath: filePath,
          configPath,
          fileSize: stat.size
        })
      }
    } catch {
      // 目录不存在或读取失败，返回空列表
    }

    return voices
  }

  /**
   * 健康检查：测试 Piper 服务连通性
   */
  async healthCheck(): Promise<{ available: boolean; latency?: number; error?: string }> {
    const start = Date.now()
    try {
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(this.config.endpoint, {
          handshakeTimeout: 3000
        })
        const timer = setTimeout(() => {
          ws.terminate()
          reject(new Error('连接超时（3s）'))
        }, 3000)
        ws.once('open', () => {
          clearTimeout(timer)
          ws.close()
          resolve()
        })
        ws.once('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
      })
      return {
        available: true,
        latency: Date.now() - start
      }
    } catch (err: any) {
      return {
        available: false,
        latency: Date.now() - start,
        error: err.message || String(err)
      }
    }
  }

  /**
   * 处理 Piper 服务端返回的消息
   *
   * 协议：
   * - 文本消息（JSON）：合成开始/结束/错误
   *   { "type": "started", "synthesisId": "..." }
   *   { "type": "end", "synthesisId": "..." }
   *   { "type": "error", "message": "...", "code": "..." }
   * - 二进制消息：音频数据块（PCM/WAV）
   */
  private handleMessage(
    ctx: PiperSynthesisContext,
    synthesisId: string,
    data: WebSocket.RawData,
    isBinary: boolean
  ): void {
    ctx.lastActiveAt = Date.now()

    // 二进制消息：音频数据块
    if (isBinary) {
      const audioData = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
      ctx.synthesizedBytes += audioData.length
      // 估算音频时长：22050Hz * 2bytes * 1channel = 44100 bytes/s
      const sampleRate = ctx.config.sampleRate || 22050
      ctx.synthesizedAudioMs += (audioData.length / (sampleRate * 2)) * 1000

      const chunk: TtsResultChunk = {
        synthesisId,
        type: 'audio_chunk',
        audioData,
        isFinal: false
      }
      ctx.onResult(chunk)
      return
    }

    // 文本消息：JSON 控制帧
    let payload: any
    try {
      payload = JSON.parse(data.toString())
    } catch (err) {
      ctx.onError({
        type: 'invalid_request',
        message: `Piper 返回数据解析失败: ${(err as Error).message}`,
        raw: data.toString()
      })
      return
    }

    const msgType = payload.type as string | undefined
    if (msgType === 'started') {
      // 合成已开始，无需特殊处理（已在 synthesize 中发送 start 事件）
      return
    }

    if (msgType === 'end') {
      // 合成结束
      ctx.finished = true
      const chunk: TtsResultChunk = {
        synthesisId,
        type: 'end',
        isFinal: true
      }
      ctx.onResult(chunk)
      // 标记关闭，避免 onclose 误报
      ctx.closed = true
      this.syntheses.delete(synthesisId)
      // 主动关闭 WebSocket（合成已完成）
      try {
        if (ctx.ws.readyState === WebSocket.OPEN) {
          ctx.ws.close()
        }
      } catch {
        // 忽略关闭错误
      }
      return
    }

    if (msgType === 'error') {
      ctx.onError({
        type: 'server_error',
        message: payload.message || 'Piper 合成错误',
        code: payload.code,
        raw: payload
      })
      ctx.closed = true
      this.syntheses.delete(synthesisId)
    }
  }

  /**
   * 重写 hasSynthesis
   */
  hasSynthesis(synthesisId: string): boolean {
    return this.syntheses.has(synthesisId)
  }
}
