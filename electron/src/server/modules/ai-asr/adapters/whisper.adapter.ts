/**
 * OpenAI Whisper 云端适配器
 *
 * 对接 OpenAI Whisper API（POST https://api.openai.com/v1/audio/transcriptions），
 * 基于 whisper-1 模型实现语音识别。
 *
 * 与 FunAsrAdapter 的关键差异：
 * - Whisper API 为 REST 模式，不支持真正的流式识别
 * - 本适配器通过累积 PCM 音频 → stopSession 时一次性发送识别 → 回调返回结果
 * - 适用于「VAD 切句 + 每句独立识别」的场景（前端 VAD 检测到句子结束后调用 stopSession）
 * - 不支持 VAD、热词、ITN（Whisper 内置标点恢复和多语言支持）
 *
 * 官方文档：https://platform.openai.com/docs/api-reference/audio/createTranscription
 *
 * 音频要求：
 * - 支持格式：mp3、mp4、mpeg、mpga、m4a、wav、webm
 * - 文件大小上限：25MB
 * - 本适配器将累积的 PCM 16bit 16kHz 单声道数据封装为 WAV 格式发送
 *
 * 成本：$0.006/分钟（whisper-1 模型，2024 年定价）
 */

import { BaseAsrAdapter, type AsrResultCallback, type AsrErrorCallback } from '../asr-adapter.interface'
import type {
  AsrProviderId,
  AsrAdapterCapabilities,
  AsrSessionConfig,
  AsrResultChunk,
  AsrProviderConfig
} from '../types'

/**
 * Whisper 会话上下文
 */
interface WhisperSessionContext {
  /** 会话 ID */
  sessionId: string
  /** 会话配置 */
  config: AsrSessionConfig
  /** 识别结果回调 */
  onResult: AsrResultCallback
  /** 错误回调 */
  onError: AsrErrorCallback
  /** 累积的 PCM 音频数据 */
  audioBuffer: Buffer[]
  /** 累计音频字节数 */
  receivedBytes: number
  /** 当前句子序号（Whisper 一次识别一个句子） */
  currentSentenceId: number
  /** 创建时间戳 */
  createdAt: number
  /** 最后活动时间戳 */
  lastActiveAt: number
  /** 是否已开始接收音频 */
  started: boolean
  /** 是否已发送识别请求 */
  finished: boolean
  /** 是否已关闭 */
  closed: boolean
  /** 识别结果 Promise（stopSession 等待识别完成后返回） */
  recognitionPromise?: Promise<void>
  resolveRecognition?: () => void
}

/**
 * Whisper API 响应格式
 */
interface WhisperTranscriptionResponse {
  text: string
}

/**
 * OpenAI Whisper 云端适配器实现
 *
 * 通过累积 PCM 音频 → WAV 封装 → POST /v1/audio/transcriptions 实现语音识别。
 * 由于 Whisper API 不支持流式，本适配器在 stopSession 时一次性返回识别结果，
 * 模拟 sentence_begin → result_changed → sentence_end 的事件流。
 */
export class WhisperAdapter extends BaseAsrAdapter {
  readonly providerId: AsrProviderId = 'whisper'

  private readonly capabilities: AsrAdapterCapabilities = {
    supportsStreaming: false, // Whisper API 不支持真流式
    supportsVad: false,       // 由前端 VAD 处理
    supportsHotwords: false,  // Whisper 不支持热词
    supportsPunctuation: true, // Whisper 内置标点恢复
    supportedLanguages: ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'pt', 'ru', 'ar', 'hi'],
    sampleRate: 16000,
    audioEncoding: 'pcm',
    bitDepth: 16,
    channels: 1
  }

  constructor(config: AsrProviderConfig) {
    super(config)
  }

  getProviderConfig(): AsrProviderConfig {
    return { ...this.config }
  }

  getCapabilities(): AsrAdapterCapabilities {
    return { ...this.capabilities }
  }

  /**
   * 创建识别会话
   * - 初始化会话上下文（累积音频缓冲区）
   * - 不建立网络连接（Whisper 为 REST，连接在 stopSession 时建立）
   */
  async createSession(
    config: AsrSessionConfig,
    onResult: AsrResultCallback,
    onError: AsrErrorCallback
  ): Promise<string> {
    const sessionId = config.sessionId

    // 校验 API Key
    if (!this.config.apiKey) {
      throw this.toUnifiedError(new Error('OpenAI API Key 未配置（请设置 OPENAI_API_KEY 环境变量）'))
    }

    // 校验端点
    const endpoint = this.config.endpoint || 'https://api.openai.com/v1/audio/transcriptions'
    if (!endpoint) {
      throw this.toUnifiedError(new Error('Whisper endpoint 未配置'))
    }

    const ctx: WhisperSessionContext = {
      sessionId,
      config,
      onResult,
      onError,
      audioBuffer: [],
      receivedBytes: 0,
      currentSentenceId: 0,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      started: false,
      finished: false,
      closed: false
    }

    this.sessions.set(sessionId, ctx)
    return sessionId
  }

  /**
   * 发送音频数据（累积到缓冲区）
   * - Whisper 为 REST 模式，音频在 stopSession 时一次性发送
   * - isLast=true 时触发 stopSession 识别流程
   */
  async sendAudio(sessionId: string, audioChunk: Buffer, isLast: boolean = false): Promise<void> {
    const ctx = this.sessions.get(sessionId) as WhisperSessionContext | undefined
    if (!ctx) {
      throw this.toUnifiedError(new Error(`会话不存在: ${sessionId}`))
    }
    if (ctx.closed) {
      throw this.toUnifiedError(new Error(`会话已关闭: ${sessionId}`))
    }
    if (ctx.finished) {
      // 已触发识别后忽略后续音频
      return
    }

    // 累积音频数据
    if (audioChunk.length > 0) {
      ctx.audioBuffer.push(audioChunk)
      ctx.receivedBytes += audioChunk.length
      ctx.lastActiveAt = Date.now()
      ctx.started = true
    }

    // 收到结束标记，触发识别
    if (isLast) {
      await this.recognize(ctx)
    }
  }

  /**
   * 主动停止会话
   * - 如尚未触发识别，则立即触发
   * - 等待识别结果返回（或超时）
   * - 清理会话上下文
   */
  async stopSession(sessionId: string): Promise<void> {
    const ctx = this.sessions.get(sessionId) as WhisperSessionContext | undefined
    if (!ctx) {
      return
    }

    // 如尚未完成识别，立即触发
    if (!ctx.finished && ctx.started) {
      try {
        await this.recognize(ctx)
      } catch {
        // 忽略识别错误（已在 recognize 中通过 onError 回调）
      }
    }

    // 等待识别结果返回（最多 2s，让 onResult 回调有机会执行）
    if (ctx.recognitionPromise && !ctx.closed) {
      try {
        await Promise.race([
          ctx.recognitionPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 2000))
        ])
      } catch {
        // 忽略等待错误
      }
    }

    ctx.closed = true
    this.sessions.delete(sessionId)
  }

  /**
   * 执行 Whisper API 识别
   * - 将累积的 PCM 数据封装为 WAV
   * - POST 到 OpenAI API
   * - 解析返回的文本，通过 onResult 回调返回
   */
  private async recognize(ctx: WhisperSessionContext): Promise<void> {
    if (ctx.finished) return
    ctx.finished = true

    // 准备识别 Promise（让 stopSession 可等待结果返回）
    ctx.recognitionPromise = new Promise<void>((resolve) => {
      ctx.resolveRecognition = resolve
    })

    // 无音频数据，直接返回空结果
    if (ctx.receivedBytes === 0) {
      this.emitEmptyResult(ctx)
      this.resolveRecognition(ctx)
      return
    }

    // 校验音频时长（Whisper 限制 25MB，约 13 分钟 16kHz PCM）
    const audioDurationMs = (ctx.receivedBytes / (16000 * 2)) * 1000
    if (ctx.receivedBytes > 25 * 1024 * 1024) {
      ctx.onError({
        type: 'invalid_request',
        message: `音频文件过大（${(ctx.receivedBytes / 1024 / 1024).toFixed(2)}MB），Whisper API 上限 25MB`
      })
      this.resolveRecognition(ctx)
      return
    }

    // 合并 PCM 数据并封装为 WAV
    const pcmData = Buffer.concat(ctx.audioBuffer)
    const wavBuffer = this.encodeWav(pcmData, 16000, 16, 1)

    // 发送 sentence_begin 事件
    ctx.currentSentenceId += 1
    const beginChunk: AsrResultChunk = {
      sessionId: ctx.sessionId,
      type: 'sentence_begin',
      text: '',
      sentenceId: ctx.currentSentenceId,
      startTime: 0,
      isFinal: false
    }
    ctx.onResult(beginChunk)

    // 调用 Whisper API
    try {
      const text = await this.callWhisperApi(wavBuffer, ctx.config.language || 'zh')

      // 发送 result_changed（中间结果）
      if (text) {
        const changedChunk: AsrResultChunk = {
          sessionId: ctx.sessionId,
          type: 'result_changed',
          text,
          sentenceId: ctx.currentSentenceId,
          startTime: 0,
          endTime: audioDurationMs,
          isFinal: false
        }
        ctx.onResult(changedChunk)
      }

      // 发送 sentence_end（最终结果）
      const endChunk: AsrResultChunk = {
        sessionId: ctx.sessionId,
        type: 'sentence_end',
        text,
        sentenceId: ctx.currentSentenceId,
        startTime: 0,
        endTime: audioDurationMs,
        isFinal: true,
        confidence: undefined
      }
      ctx.onResult(endChunk)
    } catch (err: any) {
      ctx.onError(this.toUnifiedError(err, err.statusCode))
    } finally {
      this.resolveRecognition(ctx)
    }
  }

  /**
   * 调用 OpenAI Whisper API
   */
  private async callWhisperApi(wavBuffer: Buffer, language: string): Promise<string> {
    const endpoint = this.config.endpoint || 'https://api.openai.com/v1/audio/transcriptions'
    const model = this.config.model || 'whisper-1'
    const apiKey = this.config.apiKey

    if (!apiKey) {
      throw this.toUnifiedError(new Error('OpenAI API Key 未配置'))
    }

    // 构建 multipart/form-data
    const boundary = `----FlowTaskBoundary${Date.now()}${Math.random().toString(16).slice(2)}`
    const parts: Buffer[] = []

    // model 字段
    parts.push(this.encodeFormField(boundary, 'model', model))
    // language 字段（提示语言，提高识别准确率）
    parts.push(this.encodeFormField(boundary, 'language', language))
    // response_format 字段（json 返回 {text: "..."}）
    parts.push(this.encodeFormField(boundary, 'response_format', 'json'))
    // file 字段（音频文件）
    parts.push(this.encodeFileField(boundary, 'file', 'audio.wav', 'audio/wav', wavBuffer))
    // 结束边界
    parts.push(Buffer.from(`--${boundary}--\r\n`))

    const body = Buffer.concat(parts)

    // 发起请求
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`
      },
      body
    })

    if (!response.ok) {
      let errMsg = `Whisper API 请求失败 (${response.status})`
      try {
        const errBody = await response.json() as { error?: { message?: string } }
        if (errBody?.error?.message) {
          errMsg = `Whisper API 错误: ${errBody.error.message}`
        }
      } catch {
        // 忽略 JSON 解析失败
      }
      const error = new Error(errMsg) as Error & { statusCode?: number }
      error.statusCode = response.status
      throw error
    }

    const result = await response.json() as WhisperTranscriptionResponse
    return (result.text || '').trim()
  }

  /**
   * 编码 multipart/form-data 文本字段
   */
  private encodeFormField(boundary: string, name: string, value: string): Buffer {
    return Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${name}"\r\n\r\n` +
      `${value}\r\n`
    )
  }

  /**
   * 编码 multipart/form-data 文件字段
   */
  private encodeFileField(
    boundary: string,
    name: string,
    filename: string,
    contentType: string,
    data: Buffer
  ): Buffer {
    const header = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${name}"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`
    )
    const tail = Buffer.from('\r\n')
    return Buffer.concat([header, data, tail])
  }

  /**
   * 将 PCM 数据封装为 WAV 格式
   * - PCM 16bit 16kHz 单声道
   * - 添加 44 字节 WAV 头
   */
  private encodeWav(pcmData: Buffer, sampleRate: number, bitDepth: 8 | 16, channels: 1 | 2): Buffer {
    const bytesPerSample = bitDepth / 8
    const blockAlign = channels * bytesPerSample
    const dataSize = pcmData.length
    const fileSize = 44 + dataSize

    const header = Buffer.alloc(44)
    let offset = 0

    // RIFF chunk descriptor
    header.write('RIFF', offset); offset += 4
    header.writeUInt32LE(fileSize - 8, offset); offset += 4
    header.write('WAVE', offset); offset += 4

    // fmt sub-chunk
    header.write('fmt ', offset); offset += 4
    header.writeUInt32LE(16, offset); offset += 4           // Subchunk1Size (PCM = 16)
    header.writeUInt16LE(1, offset); offset += 2            // AudioFormat (PCM = 1)
    header.writeUInt16LE(channels, offset); offset += 2
    header.writeUInt32LE(sampleRate, offset); offset += 4
    header.writeUInt32LE(sampleRate * blockAlign, offset); offset += 4  // ByteRate
    header.writeUInt16LE(blockAlign, offset); offset += 2
    header.writeUInt16LE(bitDepth, offset); offset += 2

    // data sub-chunk
    header.write('data', offset); offset += 4
    header.writeUInt32LE(dataSize, offset); offset += 4

    return Buffer.concat([header, pcmData])
  }

  /**
   * 发送空识别结果（无音频数据时）
   */
  private emitEmptyResult(ctx: WhisperSessionContext): void {
    ctx.currentSentenceId += 1
    ctx.onResult({
      sessionId: ctx.sessionId,
      type: 'sentence_begin',
      text: '',
      sentenceId: ctx.currentSentenceId,
      isFinal: false
    })
    ctx.onResult({
      sessionId: ctx.sessionId,
      type: 'sentence_end',
      text: '',
      sentenceId: ctx.currentSentenceId,
      isFinal: true
    })
  }

  /**
   * resolve 识别 Promise
   */
  private resolveRecognition(ctx: WhisperSessionContext): void {
    if (ctx.resolveRecognition) {
      ctx.resolveRecognition()
      ctx.resolveRecognition = undefined
      ctx.recognitionPromise = undefined
    }
  }

  /**
   * 重写 hasSession
   */
  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }
}
