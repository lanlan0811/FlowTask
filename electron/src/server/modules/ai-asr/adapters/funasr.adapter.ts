/**
 * FunASR 本地适配器
 *
 * 对接 FunASR runtime WebSocket 服务（默认 ws://localhost:10095），
 * 基于 paraformer 流式模型实现实时语音识别，内置 VAD 与标点恢复。
 *
 * 部署文档：https://github.com/alibaba-damo-academy/FunASR/tree/main/runtime
 * 协议参考：https://github.com/alibaba-damo-academy/FunASR/blob/main/runtime/docs/websocket_protocol.md
 *
 * 关键能力：
 * - 流式 ASR（2pass 模式：online 实时 + offline 修正）
 * - VAD 自动端点检测（silence / speech_max 阈值可配置）
 * - 热词增强（业务术语、指令词识别率提升）
 * - 标点恢复 + ITN 逆文本归一化
 *
 * 音频要求：
 * - 采样率：16000 Hz
 * - 位深度：16bit
 * - 声道数：1（单声道）
 * - 编码：PCM（小端序）
 * - 切片：每帧 100-300ms（1600-4800 samples）
 */

import WebSocket from 'ws'
import { randomUUID } from 'crypto'
import { BaseAsrAdapter, type AsrResultCallback, type AsrErrorCallback } from '../asr-adapter.interface'
import type {
  AsrProviderId,
  AsrAdapterCapabilities,
  AsrSessionConfig,
  AsrResultChunk,
  AsrProviderConfig
} from '../types'

/**
 * FunASR 会话上下文
 */
interface FunAsrSessionContext {
  /** WebSocket 连接 */
  ws: WebSocket
  /** 会话配置 */
  config: AsrSessionConfig
  /** 识别结果回调 */
  onResult: AsrResultCallback
  /** 错误回调 */
  onError: AsrErrorCallback
  /** 当前句子序号 */
  currentSentenceId: number
  /** 累计接收音频字节数 */
  receivedBytes: number
  /** 累计接收音频时长（ms） */
  receivedAudioMs: number
  /** 创建时间戳 */
  createdAt: number
  /** 最后活动时间戳 */
  lastActiveAt: number
  /** 是否已发送开始帧 */
  started: boolean
  /** 是否已发送结束帧 */
  finished: boolean
  /** 是否已关闭 */
  closed: boolean
  /**
   * 最终识别结果 Promise（stopSession 发送结束帧后，等待 FunASR 返回 is_final=True 结果）
   * - resolveFinalResult: 在 handleMessage 收到 is_final=True 时调用
   * - 用于 stopSession 等待最终结果返回后再关闭 WebSocket，避免丢失最终识别文本
   */
  finalResultPromise?: Promise<void>
  resolveFinalResult?: () => void
}

/**
 * FunASR 协议：开始帧 chunk_size（ms）
 * - [5, 10, 5] 表示 2pass 模式：online 模型每次处理 5*60=300ms 数据，
 *   offline 模型每次处理 10*60=600ms 数据，回溯窗口 5*60=300ms
 */
const FUNASR_CHUNK_SIZE_MS = [5, 10, 5]

/**
 * FunASR 协议：chunk_size 转换为采样数
 * 采样率 16000 Hz，每 60ms = 960 samples
 */
const SAMPLES_PER_60MS = 960

/**
 * FunASR 本地适配器实现
 */
export class FunAsrAdapter extends BaseAsrAdapter {
  readonly providerId: AsrProviderId = 'funasr'

  private readonly capabilities: AsrAdapterCapabilities = {
    supportsStreaming: true,
    supportsVad: true,
    supportsHotwords: true,
    supportsPunctuation: true,
    supportedLanguages: ['zh', 'en', 'ja', 'ko', 'de'],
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
   * - 建立 WebSocket 连接到 FunASR runtime
   * - 连接成功后发送开始帧（含配置参数）
   * - 注册消息回调处理识别结果
   */
  async createSession(
    config: AsrSessionConfig,
    onResult: AsrResultCallback,
    onError: AsrErrorCallback
  ): Promise<string> {
    const sessionId = config.sessionId || randomUUID()

    // 校验 FunASR 服务端点
    const endpoint = this.config.endpoint
    if (!endpoint) {
      throw this.toUnifiedError(new Error('FunASR endpoint 未配置'))
    }

    // 建立 WebSocket 连接
    let ws: WebSocket
    try {
      ws = new WebSocket(endpoint, {
        // FunASR runtime 默认无鉴权；本地服务建议绑定 127.0.0.1
        perMessageDeflate: false,
        // 等待连接建立的最长时间（5s）
        handshakeTimeout: 5000
      })
    } catch (err) {
      throw this.toUnifiedError(err)
    }

    const ctx: FunAsrSessionContext = {
      ws,
      config,
      onResult,
      onError,
      currentSentenceId: 0,
      receivedBytes: 0,
      receivedAudioMs: 0,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      started: false,
      finished: false,
      closed: false
    }

    this.sessions.set(sessionId, ctx)

    // 等待连接建立
    await new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        ws.removeListener('error', onErrorOnce)
        // 连接建立后发送开始帧
        try {
          this.sendStartFrame(ctx)
          ctx.started = true
          resolve()
        } catch (err) {
          reject(this.toUnifiedError(err))
        }
      }
      const onErrorOnce = (err: Error) => {
        ws.removeListener('open', onOpen)
        reject(this.toUnifiedError(err))
      }
      ws.once('open', onOpen)
      ws.once('error', onErrorOnce)
    })

    // 注册消息处理
    ws.on('message', (data: WebSocket.RawData) => this.handleMessage(ctx, sessionId, data))
    ws.on('error', (err: Error) => {
      if (!ctx.closed) {
        ctx.onError(this.toUnifiedError(err))
      }
    })
    ws.on('close', () => {
      if (!ctx.closed && !ctx.finished) {
        ctx.onError({
          type: 'network',
          message: 'FunASR 服务连接已关闭（未正常结束）',
          raw: null
        })
      }
    })

    return sessionId
  }

  /**
   * 发送音频数据
   * - 音频块以二进制帧发送
   * - isLast=true 时发送结束帧（JSON）
   */
  async sendAudio(sessionId: string, audioChunk: Buffer, isLast: boolean = false): Promise<void> {
    const ctx = this.sessions.get(sessionId) as FunAsrSessionContext | undefined
    if (!ctx) {
      throw this.toUnifiedError(new Error(`会话不存在: ${sessionId}`))
    }
    if (ctx.closed) {
      throw this.toUnifiedError(new Error(`会话已关闭: ${sessionId}`))
    }
    if (!ctx.started) {
      throw this.toUnifiedError(new Error(`会话尚未启动: ${sessionId}`))
    }
    if (ctx.finished) {
      // 已发送结束帧后忽略后续音频
      return
    }

    // 发送音频二进制帧
    if (audioChunk.length > 0) {
      await this.sendBinary(ctx.ws, audioChunk)
      ctx.receivedBytes += audioChunk.length
      // PCM 16bit 16kHz 单声道：每 3200 bytes = 100ms 音频
      ctx.receivedAudioMs += (audioChunk.length / (16000 * 2)) * 1000
      ctx.lastActiveAt = Date.now()
    }

    // 发送结束帧
    if (isLast) {
      this.sendEndFrame(ctx)
      ctx.finished = true
    }
  }

  /**
   * 主动停止会话
   * - 发送结束帧（如尚未发送）
   * - 等待 FunASR 返回最终识别结果（is_final=True 的 sentence_end）
   * - 标记会话已关闭，并关闭与 FunASR 服务的 WebSocket 连接
   *
   * 关键修复：
   * 1. 之前发送结束帧后立即关闭 WebSocket，导致 FunASR 服务端
   *    处理剩余缓冲区返回的最终结果无法到达前端，造成"语音输入内容不完整"。
   *    现在等待最终结果（或超时 1.5s）后再返回，让 Gateway 能发送 stopped 消息。
   *
   * 2. 连接泄漏修复：之前 stopSession 不关闭 ctx.ws（后端 → FunASR 的 WebSocket），
   *    错误地认为"ws 由前端 cleanupResources 主动关闭"。但前端 cleanupResources
   *    关闭的是前端 → 后端 Gateway 的 WebSocket，不是后端 → FunASR 的 WebSocket。
   *    这导致持续对话循环中每次会话结束都泄漏一个后端 → FunASR 的连接，
   *    累积后 FunASR 服务拒绝新连接，前端报"WebSocket 连接错误"。
   *    现在在等待最终结果后主动关闭 ctx.ws。
   *
   * 注意：关闭 ctx.ws 不影响 Gateway 向前端发送 {type:'stopped'} 消息，
   * 因为 stopped 消息通过前端 → Gateway 的 WebSocket 发送，与 ctx.ws 无关。
   */
  async stopSession(sessionId: string): Promise<void> {
    const ctx = this.sessions.get(sessionId) as FunAsrSessionContext | undefined
    if (!ctx) {
      return
    }
    if (!ctx.finished) {
      try {
        // 准备最终结果 Promise（在 handleMessage 中 resolve）
        ctx.finalResultPromise = new Promise<void>((resolve) => {
          ctx.resolveFinalResult = resolve
        })
        this.sendEndFrame(ctx)
        ctx.finished = true
      } catch {
        // 忽略结束帧发送失败
        ctx.finished = true
      }
    }

    // 等待 FunASR 返回最终识别结果（is_final=True），最多等 1.5s
    // FunASR 服务端收到结束帧后会处理剩余缓冲区（约 300-1000ms），
    // 然后返回 is_final=True 的 offline 结果，handleMessage 会 resolve 此 Promise
    if (ctx.finalResultPromise && !ctx.closed) {
      try {
        await Promise.race([
          ctx.finalResultPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 1500))
        ])
      } catch {
        // 忽略等待错误
      }
    }

    // 标记会话已关闭（后续 sendAudio 会拒绝）
    ctx.closed = true
    this.sessions.delete(sessionId)

    // 关闭与 FunASR 服务的 WebSocket 连接，避免连接泄漏
    // 必须在等待最终结果后关闭，否则 FunASR 无法返回剩余缓冲区的识别结果
    try {
      ctx.ws.removeAllListeners('message')
      ctx.ws.removeAllListeners('error')
      ctx.ws.removeAllListeners('close')
      if (ctx.ws.readyState === WebSocket.OPEN || ctx.ws.readyState === WebSocket.CONNECTING) {
        ctx.ws.close()
      }
    } catch {
      // 忽略关闭错误
    }
  }

  /**
   * 发送 FunASR 协议开始帧
   * - mode: 2pass（流式 + 修正）
   * - chunk_size: [5, 10, 5]（2pass 标准配置）
   * - chunk_interval: 10（每帧间隔 10*60=600ms）
   * - wav_name: 虚拟文件名
   * - wav_format: pcm
   * - is_speaking: true（开启 VAD 时由服务端检测端点）
   * - hotwords: 热词 JSON（id -> weight）
   * - itn: 启用逆文本归一化
   */
  private sendStartFrame(ctx: FunAsrSessionContext): void {
    const cfg = ctx.config
    const mode = cfg.mode || '2pass'

    // 构建热词表（FunASR 协议：{"phrase1": 8.0, "phrase2": 6.0}）
    // 权重范围 -99 ~ 99，业务建议 6-20
    let hotwordsJson = ''
    if (cfg.hotwords && cfg.hotwords.length > 0) {
      const hotwordMap: Record<string, number> = {}
      cfg.hotwords.forEach((word, idx) => {
        // 避免热词冲突，每个热词分配固定权重
        hotwordMap[word] = 12.0
      })
      hotwordsJson = JSON.stringify(hotwordMap)
    }

    const startFrame = {
      mode, // 2pass / online / offline
      chunk_size: FUNASR_CHUNK_SIZE_MS,
      chunk_interval: 10,
      wav_name: `session_${ctx.config.sessionId}.pcm`,
      wav_format: 'pcm',
      is_speaking: true, // 开启 VAD 时由服务端检测；如关闭 VAD 则需客户端管理
      hotwords: hotwordsJson,
      itn: cfg.enableItn !== false, // 默认启用 ITN
      audio_fs: cfg.sampleRate || 16000, // 音频采样率
      // VAD 相关参数（FunASR 自动应用，无需显式声明，但可定制）
      // vad_silence: cfg.vadSilenceMs, // 可选：覆盖默认静音阈值
      // vad_speech_max: cfg.vadSpeechMaxMs // 可选：覆盖最大语音时长
    }

    this.sendJson(ctx.ws, startFrame)
  }

  /**
   * 发送 FunASR 协议结束帧
   * - is_speaking: false 通知服务端语音结束
   */
  private sendEndFrame(ctx: FunAsrSessionContext): void {
    const endFrame = {
      is_speaking: false
    }
    this.sendJson(ctx.ws, endFrame)
  }

  /**
   * 处理 FunASR 服务端返回的识别结果
   * 协议参考：https://github.com/alibaba-damo-academy/FunASR/blob/main/runtime/docs/websocket_protocol.md
   *
   * 返回数据结构示例：
   * {
   *   "mode": "2pass-online" | "2pass-offline" | "online" | "offline",
   *   "text": "识别文本",
   *   "idx": 1, // 句子序号
   *   "is_final": false, // online 模式总是 false，offline 模式总是 true
   *   "timestamp": "230-870", // 句子时间戳
   *   "ctx": [...] // 上下文，可忽略
   * }
   *
   * 2pass 模式下会先返回 online 结果（实时增量），
   * 然后返回 offline 结果（修正后的最终结果）。
   */
  private handleMessage(ctx: FunAsrSessionContext, sessionId: string, data: WebSocket.RawData): void {
    ctx.lastActiveAt = Date.now()
    let payload: any
    try {
      payload = JSON.parse(data.toString())
    } catch (err) {
      ctx.onError({
        type: 'invalid_request',
        message: `FunASR 返回数据解析失败: ${(err as Error).message}`,
        raw: data.toString()
      })
      return
    }

    // 关键修复：处理 FunASR Python 服务端的 {status: 'finished'} 消息
    // 该消息不含 mode 字段，之前被误判为 offline 模式但 text 为空，
    // 不触发 sentence_end 也不 resolveFinalResult，导致 stopSession 只能靠 1.5s 超时返回。
    // 现在检测到 status='finished' 时立即 resolve finalResultPromise，
    // 让 stopSession 尽快返回，避免前端 2s 超时。
    if (payload.status === 'finished') {
      if (ctx.resolveFinalResult) {
        ctx.resolveFinalResult()
        ctx.resolveFinalResult = undefined
        ctx.finalResultPromise = undefined
      }
      return
    }

    // 提取字段
    const mode = payload.mode as string | undefined
    const text = (payload.text as string) || ''
    const idx = (payload.idx as number) || 0
    const isFinal = payload.is_final === true
    const timestamp = payload.timestamp as string | undefined

    // 解析时间戳（格式："start-end"，单位 ms）
    let startTime: number | undefined
    let endTime: number | undefined
    if (timestamp && timestamp.includes('-')) {
      const [s, e] = timestamp.split('-').map(Number)
      if (!isNaN(s)) startTime = s
      if (!isNaN(e)) endTime = e
    }

    // 2pass 模式下：
    // - 2pass-online: 实时增量结果（is_final=false），触发 result_changed
    // - 2pass-offline: 句子修正结果（is_final=true），触发 sentence_end
    // - online: 实时增量结果，触发 result_changed
    // - offline: 句子最终结果，触发 sentence_end
    let resultType: AsrResultChunk['type']
    if (mode === '2pass-online' || mode === 'online') {
      // online 模式：流式增量结果
      // 若 idx 变化（新句子开始）则发送 sentence_begin
      if (idx > ctx.currentSentenceId) {
        ctx.currentSentenceId = idx
        const beginChunk: AsrResultChunk = {
          sessionId,
          type: 'sentence_begin',
          text: '',
          sentenceId: idx,
          startTime,
          isFinal: false
        }
        ctx.onResult(beginChunk)
      }
      resultType = 'result_changed'
    } else {
      // offline 模式：句子最终结果
      ctx.currentSentenceId = idx
      resultType = 'sentence_end'
    }

    // 仅在 text 非空或 isFinal 时回调，避免无效空消息
    if (text.length > 0 || isFinal) {
      const chunk: AsrResultChunk = {
        sessionId,
        type: resultType,
        text,
        sentenceId: idx,
        startTime,
        endTime,
        isFinal: isFinal || resultType === 'sentence_end',
        confidence: payload.confidence
      }
      ctx.onResult(chunk)
    }

    // 收到最终结果（is_final=True）时 resolve finalResultPromise
    // 让 stopSession 不再阻塞，可以关闭 WebSocket
    if (isFinal && ctx.resolveFinalResult) {
      ctx.resolveFinalResult()
      ctx.resolveFinalResult = undefined
      ctx.finalResultPromise = undefined
    }
  }

  /**
   * 发送 JSON 帧（控制帧）
   */
  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState !== WebSocket.OPEN) {
      throw this.toUnifiedError(new Error('WebSocket 未就绪，无法发送控制帧'))
    }
    ws.send(JSON.stringify(payload))
  }

  /**
   * 发送二进制帧（音频数据）
   */
  private sendBinary(ws: WebSocket, data: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) {
        reject(this.toUnifiedError(new Error('WebSocket 未就绪，无法发送音频数据')))
        return
      }
      ws.send(data, (err) => {
        if (err) {
          reject(this.toUnifiedError(err))
          return
        }
        resolve()
      })
    })
  }

  /**
   * 重写 hasSession（继承自 BaseAsrAdapter 的默认实现已可用，此处显式实现以便添加日志）
   */
  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }
}
