/**
 * 流式播报 Composable（A0.4 核心）
 *
 * 实现「LLM 流式输出 → 按句切分 → 逐句 TTS 合成 → 边生成边播放」流水线，
 * 支持语音打断（Barge-in）：播放中检测到用户说话时立即停止播报。
 *
 * 核心设计：
 * 1. 句子切分缓冲区：累积 LLM token，遇到句末标点时切分出完整句子
 * 2. TTS 合成队列：按顺序合成每个句子，复用同一 WebSocket 连接
 * 3. 流式播放：边合成边播放，降低首句延迟
 * 4. 语音打断：监听打断信号，立即停止播放并清空队列
 * 5. 状态机：idle → streaming → speaking → interrupted → idle
 *
 * 验收标准：
 * - 首句播报延迟<1s
 * - 打断响应<200ms
 * - 打断后对话流程无异常
 */

import { ref, readonly } from 'vue'
import { getApiBaseUrl } from '@/api/base'

/**
 * 流式播报状态
 */
export type StreamingTtsState =
  | 'idle'           // 空闲
  | 'streaming'      // LLM 输出中，正在累积句子
  | 'speaking'       // TTS 播放中
  | 'interrupted'    // 被语音打断
  | 'error'          // 错误

/**
 * 服务端控制消息
 */
interface TtsServerMessage {
  type: 'started' | 'end' | 'error' | 'stopped' | 'pong'
  synthesisId?: string
  message?: string
  code?: string
}

/**
 * 全局状态
 */
const _state = {
  /** 当前状态 */
  state: ref<StreamingTtsState>('idle'),
  /** 错误信息 */
  errorMessage: ref<string>(''),
  /** 当前正在播放的句子索引 */
  currentSentenceIndex: ref<number>(-1),
  /** 总句子数 */
  totalSentences: ref<number>(0),
  /** 是否正在播放 */
  isSpeaking: ref<boolean>(false),
  /** 是否被打断 */
  isInterrupted: ref<boolean>(false),
  /** 已播放的文本 */
  playedText: ref<string>(''),
  /** 当前正在播放的文本 */
  currentText: ref<string>(''),
  /** 打断回调（外部注册，如 ASR 检测到说话） */
  interruptCallback: ref<(() => void) | null>(null)
}

/** WebSocket 连接（持久复用） */
let _ws: WebSocket | null = null
let _wsConnecting: Promise<void> | null = null

/** AudioContext */
let _audioContext: AudioContext | null = null

/** 句子队列 */
interface SentenceTask {
  text: string
  index: number
  synthesisId?: string
  /** WAV 音频块队列（每个元素是一个完整 WAV，可独立解码） */
  audioBuffers: ArrayBuffer[]
  /** MP3 累积缓冲区（fallback：MSE 不可用时累积式解码） */
  mp3Buffer: ArrayBuffer[]
  /** 是否为 MP3 格式（由首个 chunk 头部判定，决定使用流式或累积式解码） */
  isMp3: boolean
  isFinal: boolean
  /** MSE 流式播放器（MP3 模式下使用，优先于累积式解码） */
  msePlayer?: Mp3StreamPlayer
}

/**
 * MP3 流式播放器（双模式：MSE 流式 + Blob URL 累积式）
 *
 * 实现策略：
 * 1. 优先使用 MediaSource Extensions (MSE)：边接收边播放，首句延迟低
 * 2. 不支持 MSE 或初始化失败时，fallback 到 Blob URL：累积所有 chunk 后用
 *    <audio> 元素原生 MP3 解码器播放（不依赖 decodeAudioData，更可靠）
 *
 * 兼容性：
 * - MSE + audio/mpeg：Chrome/Edge/Firefox 支持，Safari 需 audio/mp4
 * - Blob URL + audio/mpeg：所有现代浏览器支持
 *
 * 注意：不再使用 decodeAudioData 解码 MP3，因为浏览器对纯 MP3 流（无 ID3 头）
 * 的 decodeAudioData 支持有限，容易抛出 EncodingError。
 */
class Mp3StreamPlayer {
  /** 当前模式：'mse'（流式）| 'blob'（累积式）| 'pending'（未确定） */
  private mode: 'mse' | 'blob' | 'pending' = 'pending'
  private mediaSource: MediaSource | null = null
  private sourceBuffer: SourceBuffer | null = null
  private audioEl: HTMLAudioElement | null = null
  /** MSE 模式：待追加到 SourceBuffer 的 chunk 队列 */
  private pendingChunks: ArrayBuffer[] = []
  /** Blob 模式：累积所有 MP3 chunk，end() 时合并播放 */
  private blobChunks: ArrayBuffer[] = []
  private onEndedCallback: (() => void) | null = null
  private blobUrl: string | null = null
  /** 是否已开始播放 */
  private started = false
  /** 是否已触发结束回调（防止重复触发） */
  private ended = false
  /** MSE appendBuffer 连续失败计数（成功时重置为 0） */
  private mseFailureCount = 0
  /** MSE 连续失败阈值，超过则 fallback 到 Blob 模式 */
  private static readonly MSE_FALLBACK_THRESHOLD = 3
  /** end() 方法最大重试次数（每次间隔 50ms，20 次 = 1 秒兜底） */
  private static readonly END_MAX_RETRIES = 20
  /** end() 方法当前重试次数 */
  private endRetryCount = 0
  /** 是否已 fallback 到 Blob 模式（防止重复 fallback） */
  private fallbackedToBlob = false

  /**
   * 初始化播放器
   * 必须在用户交互后调用（浏览器自动播放策略）
   */
  async init(): Promise<void> {
    // 创建 audio 元素（两种模式共用）
    const audioEl = new Audio()
    audioEl.addEventListener('ended', () => {
      this.finish()
    })
    audioEl.addEventListener('error', () => {
      // 打印详细的 MediaError 信息，便于诊断
      // code: 1=ABORTED, 2=NETWORK, 3=DECODE, 4=SRC_NOT_SUPPORTED
      const err = audioEl.error
      // 空流错误（chunkCount=0）：静默处理，不调用 finish()
      // 场景：MSE 流在收到任何数据前被浏览器尝试播放（已通过延迟 play() 修复），
      // 或后端合成失败但发送了 started + end（无 audio_chunk）
      // 不 finish 的原因：让 end() 的空数据检查统一处理最终状态，
      // 避免提前 finish 导致后续 chunk 到达时被忽略
      if (this.blobChunks.length === 0) {
        console.warn(
          '[Mp3StreamPlayer] audio error (空流，静默处理): code=', err?.code,
          'mode=', this.mode
        )
        return
      }
      console.error(
        '[Mp3StreamPlayer] audio error: code=', err?.code,
        'message=', err?.message,
        'mode=', this.mode,
        'chunkCount=', this.blobChunks.length,
        'totalBytes=', this.blobChunks.reduce((s, c) => s + c.byteLength, 0)
      )
      // MSE 模式下遇到解码错误，尝试 fallback 到 Blob 模式重播
      // （MSE 的 SourceBuffer 偶发解码失败，但完整文件用 Blob URL 通常能正常播放）
      if (this.mode === 'mse' && !this.fallbackedToBlob && this.blobChunks.length > 0) {
        console.warn('[Mp3StreamPlayer] MSE 播放出错，尝试 fallback 到 Blob 模式重播')
        this.fallbackToBlobMode()
        return
      }
      // Blob 模式或无储备数据，出错只能终止
      this.finish()
    })
    this.audioEl = audioEl

    // 尝试 MSE 模式
    if (typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg')) {
      try {
        await this.initMse()
        this.mode = 'mse'
        console.log('[StreamingTTS] MP3 播放器：MSE 流式模式')
        return
      } catch (err) {
        console.warn('[StreamingTTS] MSE 初始化失败，fallback 到 Blob URL 模式:', err)
      }
    }

    // Fallback：Blob URL 模式
    this.mode = 'blob'
    console.log('[StreamingTTS] MP3 播放器：Blob URL 累积模式')
  }

  /**
   * 初始化 MSE 流式播放
   */
  private async initMse(): Promise<void> {
    if (!this.audioEl) throw new Error('audio element 未初始化')
    if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported('audio/mpeg')) {
      throw new Error('MSE + audio/mpeg 不支持')
    }

    const mediaSource = new MediaSource()
    this.mediaSource = mediaSource
    const url = URL.createObjectURL(mediaSource)
    this.audioEl.src = url

    await new Promise<void>((resolve, reject) => {
      if (!this.mediaSource) {
        reject(new Error('MediaSource 未初始化'))
        return
      }
      const onSourceOpen = () => {
        if (!this.mediaSource) return
        try {
          this.sourceBuffer = this.mediaSource.addSourceBuffer('audio/mpeg')
          this.sourceBuffer.mode = 'sequence'  // 顺序模式，自动追加到末尾
          this.sourceBuffer.addEventListener('updateend', () => {
            this.flushPending()
          })
          // 不在此处调用 play()：等第一个 chunk 追加成功后再调用，
          // 避免浏览器尝试播放空 MSE 流触发 MEDIA_ELEMENT_ERROR: Empty src
          resolve()
        } catch (err) {
          reject(err)
        }
      }
      mediaSource.addEventListener('sourceopen', onSourceOpen, { once: true })
    })
  }

  /**
   * 追加 MP3 数据块
   * - MSE 模式：同时存入 blobChunks（作为 fallback 储备）+ 尝试追加到 SourceBuffer
   * - Blob 模式：累积到 blobChunks，end() 时统一播放
   *
   * 关键设计：MSE 模式下每个 chunk 都同时存入 blobChunks，这样当 MSE
   * 连续失败或播放出错时，可以 fallback 到 Blob 模式用完整数据重播，
   * 避免因 MSE 偶发问题导致播放中断。
   */
  appendChunk(data: ArrayBuffer): void {
    if (this.ended) return

    // 所有模式都存入 blobChunks 作为 fallback 储备
    this.blobChunks.push(data)

    if (this.mode === 'mse') {
      if (!this.sourceBuffer || this.sourceBuffer.updating) {
        this.pendingChunks.push(data)
        return
      }
      try {
        // 第一个 chunk 追加成功后启动播放（避免空 MSE 流触发 MEDIA_ELEMENT_ERROR）
        const wasFirstChunk = !this.started
        this.sourceBuffer.appendBuffer(data)
        this.started = true
        this.mseFailureCount = 0
        if (wasFirstChunk && this.audioEl) {
          this.audioEl.play().catch((err) => {
            console.warn('[MSE] 首 chunk 后 play() 失败:', err)
          })
        }
      } catch (err) {
        console.error('[MSE] appendBuffer 失败:', err)
        this.mseFailureCount++
        if (this.mseFailureCount >= Mp3StreamPlayer.MSE_FALLBACK_THRESHOLD) {
          console.warn('[Mp3StreamPlayer] MSE appendBuffer 连续失败，fallback 到 Blob 模式')
          this.fallbackToBlobMode()
        }
        // 失败的 chunk 已存入 blobChunks，无需再入 pendingChunks
      }
    }
    // blob 模式和 pending 模式已在上面统一存入 blobChunks
  }

  /**
   * 刷新 MSE 待处理队列
   * 失败时不 unshift 回队列（避免同一 chunk 反复失败导致死循环），
   * 连续失败超过阈值则 fallback 到 Blob 模式。
   */
  private flushPending(): void {
    if (!this.sourceBuffer || this.sourceBuffer.updating || this.pendingChunks.length === 0) {
      return
    }
    const chunk = this.pendingChunks.shift()!
    try {
      // 第一个 chunk 追加成功后启动播放（与 appendChunk 保持一致）
      const wasFirstChunk = !this.started
      this.sourceBuffer.appendBuffer(chunk)
      this.mseFailureCount = 0
      this.started = true
      if (wasFirstChunk && this.audioEl) {
        this.audioEl.play().catch((err) => {
          console.warn('[MSE] flushPending 首 chunk 后 play() 失败:', err)
        })
      }
    } catch (err) {
      console.error('[MSE] flushPending appendBuffer 失败:', err)
      this.mseFailureCount++
      // chunk 已在 appendChunk 时存入 blobChunks，此处安全丢弃
      if (this.mseFailureCount >= Mp3StreamPlayer.MSE_FALLBACK_THRESHOLD) {
        console.warn('[Mp3StreamPlayer] flushPending 连续失败，fallback 到 Blob 模式')
        this.fallbackToBlobMode()
      }
      // 不 unshift 回队列，避免死循环；继续处理下一个 chunk
    }
  }

  /**
   * 标记流结束（所有 chunk 已追加）
   * - MSE 模式：等待所有 chunk 追加完成后调用 endOfStream（带重试上限）
   * - Blob 模式：合并所有 chunk，创建 Blob URL 播放
   */
  end(): void {
    if (this.ended) return

    // 无音频数据：直接结束，避免触发 MEDIA_ELEMENT_ERROR: Empty src
    // 场景：后端合成失败但发送了 started + end（无 audio_chunk），或所有 chunk 在 init 期间到达被丢弃
    if (this.blobChunks.length === 0) {
      console.warn('[Mp3StreamPlayer] end(): 无音频数据（blobChunks 为空），直接结束')
      this.finish()
      return
    }

    if (this.mode === 'mse') {
      const tryEndOfStream = () => {
        // 重试上限保护：避免 sourceBuffer.updating 始终为 true 时无限循环
        if (this.endRetryCount++ > Mp3StreamPlayer.END_MAX_RETRIES) {
          console.warn('[Mp3StreamPlayer] end() 重试超限，fallback 到 Blob 模式')
          this.playBlob()
          return
        }
        if (!this.mediaSource || !this.sourceBuffer) {
          // MSE 异常，转 Blob 模式播放
          this.playBlob()
          return
        }
        if (this.sourceBuffer.updating || this.pendingChunks.length > 0) {
          setTimeout(tryEndOfStream, 50)
          return
        }
        if (this.mediaSource.readyState === 'open') {
          try {
            this.mediaSource.endOfStream()
          } catch (err) {
            console.warn('[MSE] endOfStream 失败:', err)
          }
        }
        // 若 MSE 从未成功追加数据，则 fallback 到 Blob 模式
        if (!this.started) {
          console.warn('[StreamingTTS] MSE 未追加任何数据，fallback 到 Blob 模式')
          this.playBlob()
        }
      }
      tryEndOfStream()
    } else if (this.mode === 'blob') {
      this.playBlob()
    } else {
      // pending 状态：未收到任何 chunk，直接结束
      this.finish()
    }
  }

  /**
   * Fallback 到 Blob 模式
   * - 当 MSE 连续失败或播放出错时调用
   * - 切换 mode 为 'blob'，清空 pendingChunks（数据已在 blobChunks 中）
   * - 关闭 MSE（不等待 endOfStream，因为数据可能不完整）
   * - 不立即播放，等 end() 调用时统一播放（可能还有后续 chunk 到达）
   */
  private fallbackToBlobMode(): void {
    if (this.fallbackedToBlob) return
    this.fallbackedToBlob = true
    this.mode = 'blob'
    // pendingChunks 中的 chunk 已在 appendChunk 时存入 blobChunks，无需转移
    this.pendingChunks = []
    // 关闭 MSE（数据可能不完整，直接 endOfStream 让 SourceBuffer 停止）
    if (this.mediaSource && this.mediaSource.readyState === 'open') {
      try {
        this.mediaSource.endOfStream()
      } catch {
        // 忽略
      }
    }
    console.log('[Mp3StreamPlayer] 已切换到 Blob 模式，等待 end() 播放')
  }

  /**
   * Blob 模式播放：合并所有 chunk 创建 Blob URL，用 <audio> 元素播放
   * 使用浏览器原生 MP3 解码器，不依赖 decodeAudioData，避免 EncodingError
   *
   * fallback 场景：audioEl 可能正在播放 MSE 流（src 是 MediaSource URL），
   * 需要先暂停并清理旧 src，避免冲突。
   */
  private playBlob(): void {
    if (!this.audioEl) {
      this.finish()
      return
    }
    if (this.blobChunks.length === 0) {
      this.finish()
      return
    }
    // 清理旧的 MSE src（fallback 场景）
    try {
      this.audioEl.pause()
    } catch {
      // 忽略
    }
    const blob = new Blob(this.blobChunks, { type: 'audio/mpeg' })
    // 释放旧的 blobUrl（如果有）
    if (this.blobUrl) {
      try { URL.revokeObjectURL(this.blobUrl) } catch { /* 忽略 */ }
    }
    this.blobUrl = URL.createObjectURL(blob)
    this.audioEl.src = this.blobUrl
    this.audioEl.play().then(() => {
      this.started = true
    }).catch((err) => {
      console.error('[Mp3StreamPlayer] Blob URL 播放失败:', err)
      this.finish()
    })
  }

  /**
   * 触发结束回调（防止重复触发）
   */
  private finish(): void {
    if (this.ended) return
    this.ended = true
    if (this.onEndedCallback) {
      this.onEndedCallback()
    }
  }

  /**
   * 注册播放结束回调
   */
  onEnded(callback: () => void): void {
    this.onEndedCallback = callback
  }

  /**
   * 立即停止播放并释放资源
   */
  stop(): void {
    if (this.audioEl) {
      try {
        this.audioEl.pause()
        this.audioEl.src = ''
      } catch {
        // 忽略
      }
    }
    if (this.blobUrl) {
      try {
        URL.revokeObjectURL(this.blobUrl)
      } catch {
        // 忽略
      }
      this.blobUrl = null
    }
    if (this.mediaSource && this.mediaSource.readyState === 'open') {
      try {
        this.mediaSource.endOfStream()
      } catch {
        // 忽略
      }
    }
    this.audioEl = null
    this.sourceBuffer = null
    this.mediaSource = null
    this.pendingChunks = []
    this.blobChunks = []
    this.started = false
    this.ended = true
    this.mseFailureCount = 0
    this.endRetryCount = 0
    this.fallbackedToBlob = false
  }

  /** 是否已开始播放 */
  get isStarted(): boolean {
    return this.started
  }
}
let _sentenceQueue: SentenceTask[] = []
let _currentSentence: SentenceTask | null = null

/** 音频播放队列 */
let _sourceNodes: AudioBufferSourceNode[] = []
let _nextPlayTime: number = 0

/** 句子切分缓冲区 */
let _textBuffer: string = ''
/** 已切分的句子总数 */
let _sentenceCounter: number = 0
/** 是否已启动流式会话 */
let _streamingActive: boolean = false
/** 打断标记 */
let _interrupted: boolean = false
/** 用户偏好的 TTS 引擎（'edgetts' | 'piper' | ''，空表示由服务端决定） */
let _preferredProvider: 'edgetts' | 'piper' | '' = ''
/** 用户偏好的 TTS 音色（voiceId，空表示使用引擎默认音色） */
let _preferredVoice: string = ''

/**
 * 从 localStorage 加载用户偏好 TTS 引擎
 */
function loadPreferredProvider(): void {
  try {
    const stored = localStorage.getItem('tts_provider')
    if (stored === 'edgetts' || stored === 'piper') {
      _preferredProvider = stored
    } else {
      _preferredProvider = ''
    }
  } catch {
    _preferredProvider = ''
  }
}

// 模块加载时自动读取偏好
loadPreferredProvider()
try {
  const storedVoice = localStorage.getItem('tts_voice')
  if (storedVoice) _preferredVoice = storedVoice
  console.log('[StreamingTTS] 初始化偏好: provider=', _preferredProvider || '(默认)', 'voice=', _preferredVoice || '(默认)')
} catch {
  // localStorage 不可用，忽略
}

/**
 * 获取 TTS WebSocket 端点 URL
 */
async function getTtsWebSocketUrl(): Promise<string> {
  const baseUrl = await getApiBaseUrl()
  if (baseUrl.startsWith('http://') || baseUrl.startsWith('https://')) {
    return baseUrl.replace(/^http/, 'ws').replace(/\/api$/, '/tts-ws')
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/tts-ws`
}

/**
 * 确保 WebSocket 连接已建立（持久复用）
 */
async function ensureConnection(): Promise<void> {
  if (_ws && _ws.readyState === WebSocket.OPEN) {
    return
  }
  if (_wsConnecting) {
    await _wsConnecting
    return
  }

  _wsConnecting = (async () => {
    const wsUrl = await getTtsWebSocketUrl()
    console.log('[TTS-DIAG] ensureConnection: 正在连接 WebSocket:', wsUrl)
    _ws = new WebSocket(wsUrl)
    _ws.binaryType = 'arraybuffer'

    await new Promise<void>((resolve, reject) => {
      if (!_ws) {
        reject(new Error('WebSocket 创建失败'))
        return
      }
      const onOpen = () => {
        _ws?.removeEventListener('error', onErrorOnce)
        console.log('[TTS-DIAG] ensureConnection: WebSocket 连接成功')
        resolve()
      }
      const onErrorOnce = () => {
        _ws?.removeEventListener('open', onOpen)
        console.error('[TTS-DIAG] ensureConnection: WebSocket 连接失败')
        reject(new Error('WebSocket 连接失败'))
      }
      _ws.addEventListener('open', onOpen, { once: true })
      _ws.addEventListener('error', onErrorOnce, { once: true })
    })

    // 注册持久消息处理
    _ws.onmessage = handleWsMessage
    _ws.onerror = (ev) => {
      console.error('[TTS-DIAG] WebSocket onerror:', ev)
      _state.errorMessage.value = 'TTS WebSocket 连接错误'
      _state.state.value = 'error'
    }
    _ws.onclose = (ev) => {
      console.log('[TTS-DIAG] WebSocket onclose: code=', ev.code, 'reason=', ev.reason)
      _ws = null
      _wsConnecting = null
    }
  })()

  try {
    await _wsConnecting
  } catch (err) {
    console.error('[TTS-DIAG] ensureConnection: 连接异常:', err)
    throw err
  } finally {
    _wsConnecting = null
  }
}

/**
 * 处理 WebSocket 消息
 */
async function handleWsMessage(event: MessageEvent): Promise<void> {
  if (event.data instanceof ArrayBuffer) {
    // 二进制音频数据
    console.log('[TTS-DIAG] 收到音频 chunk:', event.data.byteLength, '字节, currentSentence=', !!_currentSentence)
    if (!_currentSentence) {
      console.warn('[StreamingTTS] 收到音频 chunk 但 _currentSentence 为 null, bytes=', event.data.byteLength)
    }
    await enqueueAudioChunk(event.data)
  } else {
    try {
      const msg = JSON.parse(event.data) as TtsServerMessage
      console.log('[TTS-DIAG] 收到控制消息:', msg.type, msg.synthesisId || '')
      handleServerMessage(msg)
    } catch (err) {
      console.error('[StreamingTTS] 消息解析失败:', err)
    }
  }
}

/**
 * 处理服务端控制消息
 */
function handleServerMessage(msg: TtsServerMessage): void {
  switch (msg.type) {
    case 'started':
      if (_currentSentence && !msg.synthesisId) return
      if (_currentSentence && msg.synthesisId) {
        _currentSentence.synthesisId = msg.synthesisId
      }
      break

    case 'end':
      // 当前句子合成结束，标记并尝试播放
      if (_currentSentence) {
        _currentSentence.isFinal = true
        // 诊断日志：记录句子状态（帮助排查 Empty src 问题）
        console.log('[StreamingTTS] 收到 end, isMp3=', _currentSentence.isMp3,
          'audioBuffers=', _currentSentence.audioBuffers.length,
          'mp3Buffer=', _currentSentence.mp3Buffer.length,
          'hasMsePlayer=', !!_currentSentence.msePlayer)
        if (_currentSentence.isMp3) {
          if (_currentSentence.msePlayer) {
            // Mp3StreamPlayer 处理 MP3 播放（内部自动选择 MSE 或 Blob URL 模式）
            // 播放结束后会通过 onEnded 回调触发 onSentenceFinished → processNextSentence
            _currentSentence.msePlayer.end()
          } else {
            // 极端情况：Mp3StreamPlayer 未初始化（init 失败且未走 fallback）
            // 直接跳过当前句子，避免卡死
            console.warn('[StreamingTTS] MP3 播放器未初始化，跳过当前句子')
            onSentenceFinished()
          }
        } else {
          playSentenceAudio(_currentSentence)
          // 继续下一句
          processNextSentence()
        }
      }
      break

    case 'stopped':
      // 合成被停止
      if (_currentSentence) {
        _currentSentence.isFinal = true
      }
      break

    case 'error':
      _state.errorMessage.value = msg.message || 'TTS 合成错误'
      _state.state.value = 'error'
      // 关键修复：跳过当前句子时必须清空 _currentSentence，否则 processNextSentence
      // 会因 _currentSentence 非空而直接 return，导致下一句永远无法处理。
      console.warn('[StreamingTTS] 服务端合成错误，跳过当前句子:', msg.message)
      if (_currentSentence) {
        _currentSentence.isFinal = true
        _currentSentence = null
      }
      // 清空音频缓冲区，避免播放残留数据
      if (_sourceNodes.length > 0) {
        for (const node of _sourceNodes) {
          try { node.stop() } catch { /* 忽略 */ }
        }
        _sourceNodes = []
      }
      // 继续处理下一句
      processNextSentence()
      break
  }
}

/**
 * 解码音频为 AudioBuffer
 *
 * 浏览器原生支持 WAV/MP3/Opus 等格式的解码，由 AudioContext.decodeAudioData 自动识别。
 * - Piper 输出：WAV (PCM 16bit, 22050Hz)
 * - Edge TTS 输出：MP3 (24kHz)
 *
 * 注意：不要在 AudioContext 上强制设置 sampleRate，否则会导致重采样失真。
 */
async function decodeAudio(audioData: ArrayBuffer): Promise<AudioBuffer> {
  // 关键修复：AudioContext 可能因长时间未使用或浏览器策略进入 closed 状态，
  // closed 状态下 decodeAudioData 会抛错。需检测并重新创建。
  if (!_audioContext || _audioContext.state === 'closed') {
    // 不强制 sampleRate，让 AudioContext 使用硬件默认采样率（通常 44100/48000Hz），
    // 浏览器会自动重采样解码后的音频。
    _audioContext = new AudioContext()
  }
  // suspended 状态下解码可能失败，先尝试 resume
  if (_audioContext.state === 'suspended') {
    try {
      await _audioContext.resume()
    } catch {
      // 忽略 resume 失败，继续尝试解码
    }
  }
  return await _audioContext.decodeAudioData(audioData.slice(0))
}

/**
 * 检测音频格式
 * - WAV: 文件头 "RIFF....WAVEfmt "（前 4 字节 = 0x52 0x49 0x46 0x46 = "RIFF"）
 * - MP3: 文件头 0xFF 0xFB / 0xFF 0xF3 / 0xFF 0xF2（帧同步）或 "ID3"（0x49 0x44 0x33）
 *
 * 关键：非 WAV 数据统一按 MP3 处理（让 <audio> 元素 + Blob URL 兜底解码），
 * 因为 Edge TTS 返回的 MP3 流可能没有标准帧头（如分片边界），但浏览器原生
 * 解码器仍能识别。这样避免走 decodeAudioData 路径导致 EncodingError。
 */
function detectAudioFormat(data: ArrayBuffer): 'wav' | 'mp3' {
  if (data.byteLength < 4) return 'mp3'  // 过短数据也按 MP3 兜底
  const view = new Uint8Array(data)
  // WAV: "RIFF"
  if (view[0] === 0x52 && view[1] === 0x49 && view[2] === 0x46 && view[3] === 0x46) {
    return 'wav'
  }
  // 其他一律按 MP3 处理（含 ID3、帧同步、以及非标准帧头）
  return 'mp3'
}

/**
 * 将音频块加入当前句子的缓冲区
 *
 * 格式适配：
 * - WAV (Piper): 每个 chunk 是完整 WAV，可独立解码 → 加入 audioBuffers 流式播放
 * - MP3 (Edge TTS): 统一通过 Mp3StreamPlayer 处理（内部自动选择 MSE 流式 / Blob URL 累积模式）
 */
async function enqueueAudioChunk(audioData: ArrayBuffer): Promise<void> {
  if (!_currentSentence || _interrupted) return

  // 首次接收：检测格式
  if (!_currentSentence.isMp3 && _currentSentence.audioBuffers.length === 0 && _currentSentence.mp3Buffer.length === 0 && !_currentSentence.msePlayer) {
    const fmt = detectAudioFormat(audioData)
    console.log('[TTS-DIAG] enqueueAudioChunk: 首次接收, 格式=', fmt, 'bytes=', audioData.byteLength)
    if (fmt === 'mp3') {
      _currentSentence.isMp3 = true
      // 初始化 MP3 流式播放器（内部自动选择 MSE 或 Blob URL 模式）
      // 即使 init 失败，也会 fallback 到 Blob 模式，不会抛错
      const player = new Mp3StreamPlayer()
      try {
        await player.init()
        console.log('[TTS-DIAG] Mp3StreamPlayer init 成功')
      } catch (err) {
        console.warn('[StreamingTTS] Mp3StreamPlayer init 异常，强制使用 Blob 模式:', err)
      }
      // await 期间 _currentSentence 可能被置为 null（如 interrupt/stopSpeaking 被调用）
      // 需要重新检查，避免 "Cannot set properties of null" 错误
      if (!_currentSentence || _interrupted) {
        console.log('[StreamingTTS] Mp3StreamPlayer init 完成，但句子已被中断，丢弃')
        try { player.stop() } catch { /* 忽略 */ }
        return
      }
      _currentSentence.msePlayer = player
      // 注册播放结束回调：清理资源并触发下一句处理
      player.onEnded(() => {
        if (_currentSentence && _currentSentence.msePlayer) {
          _currentSentence.msePlayer.stop()
          _currentSentence.msePlayer = undefined
        }
        onSentenceFinished()
      })
      // 将 init 期间到达的 chunk（存入 mp3Buffer）追加到 msePlayer
      // 避免 await player.init() 期间到达的后续 chunk 丢失
      if (_currentSentence.mp3Buffer.length > 0) {
        console.log('[StreamingTTS] 追加 init 期间缓存的 chunk:', _currentSentence.mp3Buffer.length)
        for (const buf of _currentSentence.mp3Buffer) {
          player.appendChunk(buf)
        }
        _currentSentence.mp3Buffer = []
      }
    }
  }

  if (_currentSentence.isMp3) {
    if (_currentSentence.msePlayer) {
      // Mp3StreamPlayer 处理 MP3 chunk（MSE 流式追加 或 Blob 累积）
      _currentSentence.msePlayer.appendChunk(audioData)
      if (_state.state.value !== 'speaking' && _state.state.value !== 'streaming') {
        _state.state.value = 'speaking'
      }
      _state.isSpeaking.value = true
    } else {
      // 极端情况：播放器未初始化，累积到 mp3Buffer 备用
      _currentSentence.mp3Buffer.push(audioData)
      if (_state.state.value !== 'speaking') {
        _state.state.value = 'streaming'
      }
    }
  } else {
    // WAV 模式：加入 audioBuffers，流式播放
    _currentSentence.audioBuffers.push(audioData)
    // 流式播放：收到第一个块就立即开始播放
    if (_sourceNodes.length === 0 && _currentSentence.audioBuffers.length === 1) {
      await playNextAudioChunk()
    }
  }
}

/**
 * 播放下一个音频块
 */
async function playNextAudioChunk(): Promise<void> {
  if (!_audioContext || !_currentSentence || _interrupted) return
  if (_currentSentence.audioBuffers.length === 0) return

  const audioData = _currentSentence.audioBuffers.shift()!
  try {
    const audioBuffer = await decodeAudio(audioData)
    const sourceNode = _audioContext.createBufferSource()
    sourceNode.buffer = audioBuffer

    const gainNode = _audioContext.createGain()
    gainNode.gain.value = 1.0
    sourceNode.connect(gainNode)
    gainNode.connect(_audioContext.destination)

    const startTime = Math.max(_nextPlayTime, _audioContext.currentTime)
    sourceNode.start(startTime)
    _nextPlayTime = startTime + audioBuffer.duration

    sourceNode.onended = () => {
      const idx = _sourceNodes.indexOf(sourceNode)
      if (idx >= 0) _sourceNodes.splice(idx, 1)

      // 继续播放当前句子的下一个块
      if (_currentSentence && _currentSentence.audioBuffers.length > 0 && !_interrupted) {
        playNextAudioChunk()
      } else if (_sourceNodes.length === 0) {
        // 当前句子播放完毕
        onSentenceFinished()
      }
    }

    _sourceNodes.push(sourceNode)
    _state.isSpeaking.value = true
    _state.state.value = 'speaking'
  } catch (err) {
    console.error('[StreamingTTS] 音频解码失败:', err)
    // 关键修复：解码失败时必须恢复流程，否则 _currentSentence 永远不会被清空，
    // 队列中的下一句永远不会被处理，导致"播报一下就断了"的卡死现象。
    // 策略：跳过当前块，继续尝试播放下一个块；若无更多块，调用 onSentenceFinished 完成当前句子。
    if (_currentSentence && _currentSentence.audioBuffers.length > 0 && !_interrupted) {
      playNextAudioChunk()
    } else {
      onSentenceFinished()
    }
  }
}

/**
 * 播放完整句子（合成结束后一次性播放）
 */
async function playSentenceAudio(sentence: SentenceTask): Promise<void> {
  if (_interrupted) return
  if (sentence.audioBuffers.length === 0) {
    onSentenceFinished()
    return
  }
  if (_sourceNodes.length === 0) {
    await playNextAudioChunk()
  }
}

/**
 * 句子播放结束
 */
function onSentenceFinished(): void {
  if (_currentSentence) {
    _state.playedText.value += _currentSentence.text
    _state.currentText.value = ''
    _currentSentence = null
  }

  _state.isSpeaking.value = false

  // 如果队列中还有句子，继续处理
  if (_sentenceQueue.length > 0 && !_interrupted) {
    processNextSentence()
  } else if (!_streamingActive) {
    // 流式会话已结束且队列空，回到 idle
    _state.state.value = 'idle'
  } else {
    // LLM 还在输出，等待更多句子
    _state.state.value = 'streaming'
  }
}

/**
 * 处理队列中的下一个句子
 */
async function processNextSentence(): Promise<void> {
  if (_interrupted) return
  if (_sentenceQueue.length === 0) {
    if (!_streamingActive && _sourceNodes.length === 0) {
      _state.state.value = 'idle'
    }
    return
  }

  // 等待当前句子播放完毕
  if (_sourceNodes.length > 0 || _currentSentence) {
    return
  }

  const sentence = _sentenceQueue.shift()!
  _currentSentence = sentence
  _state.currentSentenceIndex.value = sentence.index
  _state.currentText.value = sentence.text

  // 发送合成请求
  try {
    await ensureConnection()
  } catch (err) {
    console.error('[TTS-DIAG] processNextSentence: WebSocket 连接失败:', err)
    _state.errorMessage.value = `TTS 连接失败: ${err instanceof Error ? err.message : String(err)}`
    _state.state.value = 'error'
    // 连接失败时清理当前句子，允许后续重试
    if (_currentSentence) {
      _currentSentence = null
    }
    return
  }
  if (!_ws || _ws.readyState !== WebSocket.OPEN) {
    console.error('[TTS-DIAG] processNextSentence: WebSocket 未连接, readyState=', _ws?.readyState)
    _state.errorMessage.value = 'TTS 连接不可用'
    _state.state.value = 'error'
    return
  }

  _ws.send(JSON.stringify({
    type: 'synthesize',
    text: sentence.text,
    config: {
      language: 'zh',
      // 不指定 sampleRate 和 audioEncoding，由服务端按 provider 自身能力决定：
      // - piper: 输出 WAV (22050Hz)
      // - edgetts: 输出 MP3 (24000Hz)
      // 同时通过 providerId 字段让用户在设置中选择引擎（可选）
      providerId: _preferredProvider || undefined,
      // 音色选择（用户可在 UI 中选择，空则使用引擎默认音色）
      voice: _preferredVoice || undefined
    }
  }))
  console.log('[StreamingTTS] synthesize:', {
    sentenceIndex: sentence.index,
    textPreview: sentence.text.slice(0, 30),
    provider: _preferredProvider || '(默认)',
    voice: _preferredVoice || '(默认)'
  })
}

/**
 * 句子切分：从文本缓冲区中提取完整句子
 */
function extractSentences(text: string): { sentences: string[]; remaining: string } {
  const sentences: string[] = []
  let remaining = text

  // 按句末标点切分（中英文）
  const pattern = /[^。？！；.?!;\n]+[。？！；.?!;\n]+/g
  let match: RegExpExecArray | null
  let lastIndex = 0

  while ((match = pattern.exec(text)) !== null) {
    sentences.push(match[0].trim())
    lastIndex = pattern.lastIndex
  }

  remaining = text.slice(lastIndex)
  return { sentences, remaining }
}

/**
 * ==================== 公共 API ====================
 */

/**
 * 开始流式播报会话
 * 初始化状态，准备接收 LLM 输出
 *
 * @param sampleRate 保留参数（仅用于兼容性，不再强制设置 AudioContext 采样率）
 */
async function startStreamingSession(sampleRate?: number): Promise<void> {
  // 如果正在播放，先停止
  if (_state.isSpeaking.value || _streamingActive) {
    await interrupt()
  }

  // sampleRate 参数仅用于兼容性，不再使用（AudioContext 使用硬件默认采样率）
  void sampleRate
  _textBuffer = ''
  _sentenceCounter = 0
  _sentenceQueue = []
  _currentSentence = null
  _sourceNodes = []
  _nextPlayTime = 0
  _interrupted = false
  _streamingActive = true

  _state.state.value = 'streaming'
  _state.errorMessage.value = ''
  _state.currentSentenceIndex.value = -1
  _state.totalSentences.value = 0
  _state.isSpeaking.value = false
  _state.isInterrupted.value = false
  _state.playedText.value = ''
  _state.currentText.value = ''

  // 初始化 AudioContext
  // 关键修复：若 AudioContext 已 closed，必须重新创建，否则后续 decodeAudioData 会失败
  // 不强制 sampleRate，让 AudioContext 使用硬件默认采样率，避免 MP3/WAV 重采样失真
  if (!_audioContext || _audioContext.state === 'closed') {
    _audioContext = new AudioContext()
  }
  if (_audioContext.state === 'suspended') {
    await _audioContext.resume()
  }

  // 不预热 WebSocket 连接：后端 Gateway 在连接建立后 10s 内未收到 synthesize 消息会超时关闭。
  // LLM 流式响应需要时间积累完整句子（尤其首句），预热连接会导致超时。
  // 改为在 processNextSentence 中按需连接，连接后立即发送 synthesize，不会超时。
  console.log('[TTS-DIAG] startStreamingSession: 已就绪，等待 LLM 产出句子后按需连接 WebSocket')
}

/**
 * 喂入 LLM 流式输出的增量文本
 * 自动按句切分，完整句子加入 TTS 队列
 */
function feedChunk(chunk: string): void {
  if (!_streamingActive || _interrupted) return
  if (!chunk) return

  console.log('[TTS-DIAG] feedChunk:', chunk.slice(0, 30), 'streaming=', _streamingActive, 'queue=', _sentenceQueue.length, 'current=', !!_currentSentence)

  _textBuffer += chunk

  // 切分句子
  const { sentences, remaining } = extractSentences(_textBuffer)
  _textBuffer = remaining

  // 将完整句子加入队列
  for (const sentence of sentences) {
    if (!sentence.trim()) continue
    const task: SentenceTask = {
      text: sentence,
      index: _sentenceCounter++,
      audioBuffers: [],
      mp3Buffer: [],
      isMp3: false,
      isFinal: false
    }
    _sentenceQueue.push(task)
    _state.totalSentences.value = _sentenceCounter

    // 触发队列处理
    if (!_currentSentence && _sourceNodes.length === 0) {
      processNextSentence()
    }
  }
}

/**
 * 结束流式播报会话
 * 将缓冲区剩余文本作为最后一句处理
 */
function endStreamingSession(): void {
  _streamingActive = false

  // 处理缓冲区剩余文本
  if (_textBuffer.trim()) {
    const task: SentenceTask = {
      text: _textBuffer.trim(),
      index: _sentenceCounter++,
      audioBuffers: [],
      mp3Buffer: [],
      isMp3: false,
      isFinal: false
    }
    _sentenceQueue.push(task)
    _state.totalSentences.value = _sentenceCounter
    _textBuffer = ''
  }

  // 如果队列中还有句子，继续处理
  if (_sentenceQueue.length > 0 && !_currentSentence && _sourceNodes.length === 0) {
    processNextSentence()
  }

  // 如果没有更多句子且没在播放，回到 idle
  if (_sentenceQueue.length === 0 && _sourceNodes.length === 0 && !_currentSentence) {
    _state.state.value = 'idle'
  }
}

/**
 * 语音打断（Barge-in）
 * 立即停止 TTS 播放，清空队列，进入 interrupted 状态
 * 响应延迟 < 200ms
 */
async function interrupt(): Promise<void> {
  _interrupted = true

  // 立即停止所有音频源（< 10ms）
  for (const node of _sourceNodes) {
    try {
      node.stop()
    } catch {
      // 忽略
    }
  }
  _sourceNodes = []

  // 停止 MSE 播放器（如有）
  if (_currentSentence?.msePlayer) {
    _currentSentence.msePlayer.stop()
  }

  // 清空句子队列
  _sentenceQueue = []
  _currentSentence = null
  _textBuffer = ''
  _nextPlayTime = 0

  // 发送 stop 消息到服务端
  if (_ws && _ws.readyState === WebSocket.OPEN) {
    try {
      _ws.send(JSON.stringify({ type: 'stop' }))
    } catch {
      // 忽略
    }
  }

  // 更新状态
  _state.isSpeaking.value = false
  _state.isInterrupted.value = true
  _state.state.value = 'interrupted'
  _state.currentText.value = ''

  // 短暂延迟后回到 idle，允许新的对话
  setTimeout(() => {
    if (_state.state.value === 'interrupted') {
      _state.state.value = 'idle'
      _interrupted = false
      _state.isInterrupted.value = false
    }
  }, 300)

  // 触发外部打断回调（如启动 ASR 聆听）
  if (_state.interruptCallback.value) {
    try {
      _state.interruptCallback.value()
    } catch (err) {
      console.error('[StreamingTTS] 打断回调执行失败:', err)
    }
  }
}

/**
 * 注册打断回调
 * 当语音被打断时调用（如启动 ASR 聆听）
 */
function onInterrupt(callback: () => void): void {
  _state.interruptCallback.value = callback
}

/**
 * 设置 TTS 引擎偏好
 * @param provider 'edgetts'（微软在线，发音自然）| 'piper'（本地离线）| '' （由服务端决定）
 */
function setProvider(provider: 'edgetts' | 'piper' | ''): void {
  _preferredProvider = provider
  try {
    if (provider) {
      localStorage.setItem('tts_provider', provider)
    } else {
      localStorage.removeItem('tts_provider')
    }
  } catch (err) {
    console.warn('[StreamingTTS] 保存 TTS 引擎偏好失败:', err)
  }
}

/**
 * 获取当前 TTS 引擎偏好
 */
function getProvider(): 'edgetts' | 'piper' | '' {
  return _preferredProvider
}

/**
 * 设置 TTS 音色偏好
 * @param voice 音色 ID（如 'zh-CN-XiaoxiaoNeural'），空字符串表示使用引擎默认音色
 */
function setVoice(voice: string): void {
  _preferredVoice = voice
  try {
    if (voice) {
      localStorage.setItem('tts_voice', voice)
    } else {
      localStorage.removeItem('tts_voice')
    }
  } catch (err) {
    console.warn('[StreamingTTS] 保存 TTS 音色偏好失败:', err)
  }
}

/**
 * 获取当前 TTS 音色偏好
 */
function getVoice(): string {
  return _preferredVoice
}

/**
 * 重置错误状态
 */
function resetError(): void {
  _state.errorMessage.value = ''
  if (_state.state.value === 'error') {
    _state.state.value = 'idle'
  }
}

/**
 * 销毁：关闭 WebSocket 和 AudioContext
 */
async function destroy(): Promise<void> {
  await interrupt()
  if (_ws) {
    try {
      _ws.close()
    } catch {
      // 忽略
    }
    _ws = null
  }
  if (_audioContext) {
    try {
      await _audioContext.close()
    } catch {
      // 忽略
    }
    _audioContext = null
  }
}

/**
 * 流式播报 Composable
 */
export function useStreamingTts() {
  return {
    // 状态（只读）
    state: readonly(_state.state),
    errorMessage: readonly(_state.errorMessage),
    currentSentenceIndex: readonly(_state.currentSentenceIndex),
    totalSentences: readonly(_state.totalSentences),
    isSpeaking: readonly(_state.isSpeaking),
    isInterrupted: readonly(_state.isInterrupted),
    playedText: readonly(_state.playedText),
    currentText: readonly(_state.currentText),

    // 操作
    startStreamingSession,
    feedChunk,
    endStreamingSession,
    interrupt,
    onInterrupt,
    setProvider,
    getProvider,
    setVoice,
    getVoice,
    resetError,
    destroy
  }
}

/**
 * 全局单例
 */
export const streamingTts = useStreamingTts()
