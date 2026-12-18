/**
 * ASR（语音识别）前端 Composable
 *
 * 基于 AudioWorklet 采集 PCM 16bit 16kHz 单声道音频，通过 WebSocket
 * 实时流式发送到后端 /asr-ws 端点，接收识别结果。
 *
 * 核心流程：
 * 1. 申请麦克风权限 → 创建 AudioContext + AudioWorkletNode
 * 2. AudioWorklet 处理器将浮点采样重采样为 16kHz，转 PCM 16bit
 * 3. 处理器通过 port.postMessage 将 PCM 块回传主线程
 * 4. 主线程将 PCM 块通过 WebSocket 二进制帧发送到后端
 * 5. 后端返回 JSON 控制消息 { type: 'asr_result', payload: AsrResultChunk }
 * 6. 主线程根据结果类型实时更新输入文本
 *
 * 后端依赖：
 * - WebSocket 端点：/asr-ws
 * - REST API：GET /api/asr/health（健康检查）
 *
 * 验收标准（A0.1）：
 * - 实时语音转文字端到端延迟 < 300ms
 * - 自动识别语音起止，无长时间静音占用
 */

import { ref, readonly } from 'vue'
import { getApiBaseUrl } from '@/api/base'
import { getHotwordsByScenario, type AsrScenario } from '@/composables/asr-hotwords'

// ====================================================================
// A6.2：ASR 识别质量检测
// ====================================================================

/**
 * 判断 ASR 识别结果是否为低质量文本（应被过滤）
 *
 * 由于 FunASR 协议不返回置信度字段，本函数基于文本特征做启发式判断：
 * 1. 过短（<2 字符）：可能是噪声或误触发
 * 2. 全是重复字符（如"啊啊啊"、"嗯嗯嗯嗯"）：通常是语气词或噪声
 * 3. 全是标点或空白：无意义内容
 *
 * @param text 已 trim 的识别文本
 * @returns true 表示低质量，应过滤
 */
function isLowQualityAsrText(text: string): boolean {
  if (!text) return true
  // 1. 过短（<2 字符）
  if (text.length < 2) return true
  // 2. 全是重复字符（如"啊啊啊"、"嗯嗯嗯嗯"）：去掉所有重复后为空
  //    正则 (.+)\1* 匹配由同一字符（含多字节中文）连续重复组成的字符串
  const deduped = text.replace(/(.+)\1+/g, '$1')
  if (deduped.length === 1 && text.length >= 3) return true
  // 3. 全是标点或空白
  if (/^[\s\p{P}\p{S}]+$/u.test(text)) return true
  return false
}

// ====================================================================
// 类型定义
// ====================================================================

/** ASR 连接状态 */
export type AsrConnectionState = 'idle' | 'connecting' | 'connected' | 'listening' | 'error'

/** ASR 结果块类型（与后端 types.ts 保持一致） */
export type AsrResultType =
  | 'sentence_begin'
  | 'result_changed'
  | 'sentence_end'
  | 'sentence_end_force'
  | 'error'

/** ASR 结果块（与后端 types.ts 保持一致） */
export interface AsrResultChunk {
  sessionId: string
  type: AsrResultType
  text: string
  sentenceId: number
  startTime?: number
  endTime?: number
  isFinal: boolean
  confidence?: number
  error?: { code: string; message: string }
}

/** ASR 会话配置 */
export interface AsrSessionConfig {
  /** 采样率，默认 16000 */
  sampleRate?: number
  /** 是否启用 VAD，默认 true */
  enableVad?: boolean
  /** 是否启用标点恢复，默认 true */
  enablePunctuation?: boolean
  /** 是否启用 ITN（逆文本归一化），默认 true */
  enableItn?: boolean
  /** 热词列表（提升业务术语识别率） */
  hotwords?: string[]
  /**
   * 场景类型（自动注入预设热词，与 hotwords 字段合并）
   * - general: 通用场景（默认）
   * - decompose: 拆解模式（任务规划与拆解）
   * - brainstorm: 风暴模式（头脑风暴创意生成）
   */
  scenario?: AsrScenario
  /** 语言，默认 zh */
  language?: string
  /** VAD 静音阈值（ms），默认 800 */
  vadSilenceMs?: number
  /** VAD 最大语音时长（ms），默认 20000 */
  vadSpeechMaxMs?: number
  /** 识别模式，默认 2pass */
  mode?: '2pass' | 'online' | 'offline'
  /**
   * ASR 服务商标识（可选）
   * - 'funasr': 本地 FunASR（默认，离线可用）
   * - 'whisper': OpenAI Whisper 云端（需 API Key）
   * - 未指定: 由服务端根据环境变量 ASR_DEFAULT_PROVIDER 决定
   */
  providerId?: 'funasr' | 'whisper'
}

/** 服务端 → 客户端消息联合类型 */
type ServerMessage =
  | { type: 'started'; sessionId: string; config: AsrSessionConfig }
  | { type: 'asr_result'; payload: AsrResultChunk }
  | { type: 'error'; code: string; message: string }
  | { type: 'stopped'; sessionId: string }
  | { type: 'pong' }

// ====================================================================
// AudioWorklet 处理器源码（通过 Blob URL 加载）
// ====================================================================

/**
 * AudioWorklet 处理器：PCM 重采样 + 编码
 *
 * 输入：浏览器 AudioContext 的浮点采样（通常 44100Hz 或 48000Hz）
 * 输出：PCM 16bit 16kHz 单声道，通过 port.postMessage 回传主线程
 *
 * 工作机制：
 * - 累积输入采样至 16kHz 缓冲区
 * - 使用线性插值进行降采样
 * - 将 Float32 转为 Int16（PCM 16bit 小端序）
 * - 每累积 100ms（1600 samples）发送一次
 */
const AUDIO_WORKLET_SOURCE = `
class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    // 目标采样率
    this.targetSampleRate = 16000
    // 输入采样率（由 AudioContext 提供，在 process 中通过 currentTime 推算）
    this.inputSampleRate = sampleRate
    // 重采样缓冲区（Float32）
    this.resampleBuffer = []
    // PCM 16bit 累积缓冲区
    this.pcmBuffer = []
    // 每次发送的采样数（100ms = 1600 samples @ 16kHz）
    this.chunkSize = 1600
    // 静音检测：连续静音采样计数
    this.silenceSampleCount = 0
    // 静音阈值（RMS < 0.01 视为静音）
    this.silenceThreshold = 0.01
    // 已发送的总采样数
    this.totalSamplesSent = 0
  }

  /**
   * 处理输入音频
   * inputs[0] 是输入通道数组，inputs[0][0] 是 Float32Array（128 samples）
   */
  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) {
      return true
    }
    // 仅处理第一个通道（单声道）
    const channel = input[0]
    if (!channel || channel.length === 0) {
      return true
    }

    // 降采样到 16kHz
    const ratio = this.inputSampleRate / this.targetSampleRate
    for (let i = 0; i < channel.length; i++) {
      // 简单降采样：每 ratio 个采样取一个
      // 注意：实际 AudioContext sampleRate 在 Processor 中通过全局变量 sampleRate 获取
      // 此处使用线性插值提升质量
      const sourceIdx = i * ratio
      const sourceIdxFloor = Math.floor(sourceIdx)
      const sourceIdxCeil = Math.min(sourceIdxFloor + 1, channel.length - 1)
      const fraction = sourceIdx - sourceIdxFloor
      const sample = channel[sourceIdxFloor] * (1 - fraction) + channel[sourceIdxCeil] * fraction
      this.resampleBuffer.push(sample)

      // 静音检测
      if (Math.abs(sample) < this.silenceThreshold) {
        this.silenceSampleCount++
      } else {
        this.silenceSampleCount = 0
      }
    }

    // 累积到 chunkSize 后发送
    while (this.resampleBuffer.length >= this.chunkSize) {
      const chunk = this.resampleBuffer.splice(0, this.chunkSize)
      // Float32 → Int16 (PCM 16bit)
      const pcm16 = new Int16Array(chunk.length)
      for (let i = 0; i < chunk.length; i++) {
        const s = Math.max(-1, Math.min(1, chunk[i]))
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF
      }
      // 通过 port 发送（Int16Array buffer）
      this.port.postMessage(pcm16.buffer, [pcm16.buffer])
      this.totalSamplesSent += chunk.length
    }

    return true
  }
}

registerProcessor('pcm-recorder-processor', PcmRecorderProcessor)
`

// ====================================================================
// ASR Composable 实现
// ====================================================================

/** 单例状态（多个组件共享同一 ASR 实例） */
const _state = {
  connectionState: ref<AsrConnectionState>('idle'),
  errorMessage: ref<string>(''),
  sessionId: ref<string>(''),
  /** 当前累积的实时识别文本（2pass-online 增量结果） */
  currentText: ref<string>(''),
  /** 已确认的句子列表（2pass-offline 句子结束结果） */
  sentences: ref<string[]>([]),
  /** 当前正在识别的句子文本（未结束） */
  currentSentence: ref<string>(''),
  /** 是否检测到语音活动（避免长时间静音占用） */
  voiceActive: ref<boolean>(false),
  /** 最后一次活动时间戳（用于检测静音超时） */
  lastVoiceActiveAt: ref<number>(0)
}

/** WebSocket 实例 */
let _ws: WebSocket | null = null

/** AudioContext 实例 */
let _audioContext: AudioContext | null = null

/** AudioWorkletNode 实例 */
let _workletNode: AudioWorkletNode | null = null

/** AnalyserNode 实例（用于实时音量检测，支持 Barge-in 语音打断） */
let _analyserNode: AnalyserNode | null = null

/** 媒体流（用于停止时关闭轨道） */
let _mediaStream: MediaStream | null = null

/** AudioWorklet Blob URL（复用） */
let _workletUrl: string | null = null

/** 静音检测定时器 */
let _silenceTimer: NodeJS.Timeout | null = null

/** 静音自动停止阈值（ms）—— 用户长时间不说话时自动停止录音 */
const SILENCE_AUTO_STOP_MS = 5000

/**
 * 获取 ASR WebSocket 端点 URL
 * 复用 base.ts 的 baseUrl 配置，将 /api 后缀替换为 /asr-ws
 */
async function getAsrWebSocketUrl(): Promise<string> {
  const baseUrl = await getApiBaseUrl()
  // baseUrl 形如 "/api" 或 "http://localhost:3456/api"
  // 需要替换为 "/asr-ws" 或 "ws://localhost:3456/asr-ws"
  if (baseUrl.startsWith('http://') || baseUrl.startsWith('https://')) {
    return baseUrl.replace(/^http/, 'ws').replace(/\/api$/, '/asr-ws')
  }
  // 相对路径模式（demo 模式）
  // 使用当前页面协议
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/asr-ws`
}

/**
 * 获取 AudioWorklet Blob URL（懒加载，复用）
 */
function getWorkletUrl(): string {
  if (!_workletUrl) {
    const blob = new Blob([AUDIO_WORKLET_SOURCE], { type: 'application/javascript' })
    _workletUrl = URL.createObjectURL(blob)
  }
  return _workletUrl
}

/**
 * 处理服务端消息
 */
function handleServerMessage(msg: ServerMessage): void {
  switch (msg.type) {
    case 'started':
      _state.sessionId.value = msg.sessionId
      _state.connectionState.value = 'listening'
      _state.errorMessage.value = ''
      _state.lastVoiceActiveAt.value = Date.now()
      break

    case 'asr_result': {
      const chunk = msg.payload
      // 收到任何结果都视为语音活动
      _state.voiceActive.value = true
      _state.lastVoiceActiveAt.value = Date.now()

      switch (chunk.type) {
        case 'sentence_begin':
          // 新句子开始：保留之前的累积，开始新句子
          _state.currentSentence.value = ''
          break

        case 'result_changed':
          // 2pass-online 实时增量：更新当前句子文本
          _state.currentSentence.value = chunk.text
          break

        case 'sentence_end':
        case 'sentence_end_force':
          // 2pass-offline 句子结束：固化到 sentences 列表
          if (chunk.text) {
            const trimmed = chunk.text.trim()
            // A6.2：ASR 识别质量检测——过滤明显无效的识别结果
            if (isLowQualityAsrText(trimmed)) {
              // 低质量文本（过短 / 全重复字符 / 全标点）：不加入 sentences，避免污染输入
              // 不报错打断对话，仅记录警告
              console.warn('[ASR] 低质量识别结果已过滤:', trimmed)
            } else {
              _state.sentences.value.push(trimmed)
            }
          }
          _state.currentSentence.value = ''
          break

        case 'error':
          _state.errorMessage.value = chunk.error?.message || '识别错误'
          _state.connectionState.value = 'error'
          break
      }

      // 拼接完整的当前识别文本（已确认句子 + 当前句子）
      const parts = [..._state.sentences.value]
      if (_state.currentSentence.value) {
        parts.push(_state.currentSentence.value)
      }
      _state.currentText.value = parts.join('')
      break
    }

    case 'error':
      _state.errorMessage.value = msg.message
      _state.connectionState.value = 'error'
      break

    case 'stopped':
      _state.connectionState.value = 'connected'
      break

    case 'pong':
      // 心跳响应，无需处理
      break
  }
}

/**
 * 启动静音检测定时器
 * 长时间无语音活动时自动停止录音，避免占用资源
 */
function startSilenceDetection(onSilenceTimeout: () => void): void {
  stopSilenceDetection()
  _silenceTimer = setInterval(() => {
    const idle = Date.now() - _state.lastVoiceActiveAt.value
    if (idle > SILENCE_AUTO_STOP_MS && _state.connectionState.value === 'listening') {
      onSilenceTimeout()
    }
  }, 1000)
}

/**
 * 停止静音检测定时器
 */
function stopSilenceDetection(): void {
  if (_silenceTimer) {
    clearInterval(_silenceTimer)
    _silenceTimer = null
  }
}

/**
 * 启动语音识别
 *
 * @param config ASR 会话配置
 * @param onResult 可选的回调，每次识别结果更新时调用（参数为当前累积文本）
 */
async function startListening(
  config: AsrSessionConfig = {},
  onResult?: (text: string) => void
): Promise<void> {
  if (_state.connectionState.value === 'listening' || _state.connectionState.value === 'connecting') {
    return
  }

  // 重置状态
  _state.errorMessage.value = ''
  _state.currentText.value = ''
  _state.sentences.value = []
  _state.currentSentence.value = ''
  _state.voiceActive.value = false
  _state.connectionState.value = 'connecting'

  try {
    // 1. 申请麦克风权限
    _mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    })

    // 竞态保护：await 期间若被 stopListening/cancelListening 中断，直接清理返回
    // （stopListening 会把 connectionState 从 'connecting' 改为 'connected'/'idle'）
    if (_state.connectionState.value !== 'connecting') {
      await cleanupResources()
      return
    }

    // 2. 创建 AudioContext + 加载 AudioWorklet
    // 使用局部变量 audioContext 保存引用，避免 _audioContext 在 await 期间
    // 被 cleanupResources 置为 null 导致后续 createMediaStreamSource 报错
    const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext
    const audioContext = new AudioContextCtor({ sampleRate: 16000 })
    _audioContext = audioContext
    await audioContext.audioWorklet.addModule(getWorkletUrl())

    // 竞态保护：addModule 期间若被中断，清理返回
    if (_state.connectionState.value !== 'connecting') {
      await cleanupResources()
      return
    }

    // 3. 创建 AudioWorkletNode
    // 关键：AudioWorkletNode 必须连接到 destination 才能让 process() 被调用。
    // Web Audio API 规范：未连接到 destination（直接或间接）的 AudioNode 不会被
    // "拉取"音频，process() 永远不会执行，导致音频数据无法通过 port.postMessage 回传。
    // 通过 GainNode(gain=0) 连接到 destination，既能让 process() 运行，
    // 又能避免麦克风音频直接回放造成回声。
    const sourceNode = audioContext.createMediaStreamSource(_mediaStream)
    _workletNode = new AudioWorkletNode(audioContext, 'pcm-recorder-processor')
    sourceNode.connect(_workletNode)
    const silentGain = audioContext.createGain()
    silentGain.gain.value = 0
    _workletNode.connect(silentGain)
    silentGain.connect(audioContext.destination)

    // 创建 AnalyserNode（并行连接到 sourceNode，用于实时音量检测）
    // 用于 Barge-in 语音打断：TTS 播放期间通过音量检测判断用户是否在说话，
    // 不依赖 ASR 识别结果，避免浏览器 AEC 过滤掉用户声音导致 Barge-in 失效。
    _analyserNode = audioContext.createAnalyser()
    _analyserNode.fftSize = 512
    _analyserNode.smoothingTimeConstant = 0.3
    sourceNode.connect(_analyserNode)

    // 4. 建立 WebSocket 连接
    const wsUrl = await getAsrWebSocketUrl()
    _ws = new WebSocket(wsUrl)
    _ws.binaryType = 'arraybuffer' // 接收二进制（虽然后端仅发送 JSON，但设置以防万一）

    // 注册 onResult 回调监听
    if (onResult) {
      const unsubscribe = subscribeResult(onResult)
      // 存储以便 stopListening 时清理（简化实现：使用全局变量）
      _unsubscribeResult = unsubscribe
    }

    // 关键修复：必须先注册 onmessage，再发送 start 帧；
    // 并且要等到收到服务端 {type:'started'} 确认后才能启动 AudioWorklet 发送音频，
    // 否则 Gateway 会因 connectionSessions 中无 sessionId 而报错
    // "未启动 ASR 会话即发送音频数据"（NO_SESSION）。
    let startResolve: (() => void) | null = null
    let startReject: ((err: Error) => void) | null = null
    const startedPromise = new Promise<void>((resolve, reject) => {
      startResolve = resolve
      startReject = reject
    })

    // 5. 注册 WebSocket 消息处理（在发送 start 帧之前注册，避免错过 started 消息）
    _ws.onmessage = (ev: MessageEvent) => {
      try {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '') as ServerMessage
        // 收到 started 消息时 resolve 启动 Promise（解除 AudioWorklet 启动阻塞）
        if (msg.type === 'started' && startResolve) {
          startResolve()
          startResolve = null
          startReject = null
        }
        handleServerMessage(msg)
      } catch (err) {
        console.warn('[ASR] 消息解析失败:', err)
      }
    }
    _ws.onerror = () => {
      _state.errorMessage.value = 'WebSocket 连接错误'
      _state.connectionState.value = 'error'
      if (startReject) {
        startReject(new Error('WebSocket 连接错误'))
        startResolve = null
        startReject = null
      }
    }
    _ws.onclose = () => {
      if (_state.connectionState.value === 'listening') {
        // 异常关闭
        _state.connectionState.value = 'error'
        _state.errorMessage.value = '连接已关闭'
      } else if (_state.connectionState.value !== 'error') {
        _state.connectionState.value = 'idle'
      }
      if (startReject) {
        startReject(new Error('WebSocket 在会话启动前关闭'))
        startResolve = null
        startReject = null
      }
    }

    // 等待 WebSocket 连接建立 + 发送 start 帧
    // 注意：此处 resolve 仅表示 WebSocket 已 open 且 start 帧已发送；
    // 后续通过 startedPromise 等待服务端 {type:'started'} 确认。
    await new Promise<void>((resolve, reject) => {
      if (!_ws) {
        reject(new Error('WebSocket 创建失败'))
        return
      }
      const onOpen = () => {
        _ws?.removeEventListener('error', onErrorOnce)
        _state.connectionState.value = 'connected'
        // B2.3 统一配置管理：热词由后端统一注入
        // - 前端只传 scenario 字段，后端从 ai-voice-config 服务查询场景热词 + 自定义热词
        // - 用户传入的 hotwords 依然会被合并到后端（场景热词兜底，用户传入优先）
        // - 保障配置变更只在后端生效，避免前后端配置不一致
        // - 网络故障时前端兜底：本地默认热词作为兜底（仅当后端配置不可用时）
        const scenario = config.scenario || 'general'
        const userHotwords = config.hotwords || []
        // 本地兜底：若后端配置服务异常，前端仍能注入基础热词
        const fallbackHotwords = getHotwordsByScenario(scenario)
        const mergedHotwords = Array.from(new Set([...userHotwords, ...fallbackHotwords]))

        // 发送 start 控制帧
        // 注：hotwords 与 scenario 同时传递，后端会再次合并场景热词（去重后结果一致）
        _ws?.send(JSON.stringify({
          type: 'start',
          config: {
            sampleRate: 16000,
            enableVad: true,
            enablePunctuation: true,
            enableItn: true,
            language: 'zh',
            mode: '2pass',
            ...config,
            scenario,
            hotwords: mergedHotwords
          }
        }))
        // 立即 resolve，让下方 startedPromise 接管等待服务端确认
        resolve()
      }
      const onErrorOnce = () => {
        _ws?.removeEventListener('open', onOpen)
        _state.errorMessage.value = 'WebSocket 连接失败'
        _state.connectionState.value = 'error'
        reject(new Error('WebSocket 连接失败'))
      }
      _ws.addEventListener('open', onOpen, { once: true })
      _ws.addEventListener('error', onErrorOnce, { once: true })
    })

    // 等待服务端 started 确认（带 5s 超时，避免永久阻塞）
    // 服务端 handleStart 创建会话成功后会发送 {type:'started'}，
    // onmessage 收到后 resolve startedPromise，解除阻塞以启动 AudioWorklet
    await Promise.race([
      startedPromise,
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('等待 ASR 会话启动确认超时（5s）')), 5000)
      )
    ])

    // 6. 收到 started 确认后再注册 AudioWorklet 消息处理（避免在会话未启动时发送音频）
    _workletNode.port.onmessage = (ev: MessageEvent) => {
      if (_ws && _ws.readyState === WebSocket.OPEN) {
        // ev.data 是 ArrayBuffer（PCM 16bit 数据）
        _ws.send(ev.data)
      }
    }

    // 7. 启动静音检测
    startSilenceDetection(() => {
      // 静音超时自动停止录音
      console.log('[ASR] 检测到长时间静音，自动停止录音')
      stopListening()
    })
  } catch (err: any) {
    // 竞态保护：如果 await 期间被 stopListening/cancelListening 中断
    // （connectionState 已变为 'idle' 或 'connected'），不报错、不覆盖状态
    // 使用 as string 避免 TS 控制流将类型收窄为 'connecting'
    const currentState = _state.connectionState.value as string
    if (currentState === 'idle' || currentState === 'connected') {
      await cleanupResources()
      return
    }
    _state.errorMessage.value = err?.message || '启动语音识别失败'
    _state.connectionState.value = 'error'
    // 清理已创建的资源
    await cleanupResources()
  }
}

/** onResult 回调订阅列表 */
const _resultSubscribers: Array<(text: string) => void> = []
let _unsubscribeResult: (() => void) | null = null

/**
 * 订阅识别结果更新
 * @returns 取消订阅函数
 */
function subscribeResult(callback: (text: string) => void): () => void {
  _resultSubscribers.push(callback)
  return () => {
    const idx = _resultSubscribers.indexOf(callback)
    if (idx >= 0) _resultSubscribers.splice(idx, 1)
  }
}

// 监听 currentText 变化，触发订阅者回调
import { watch } from 'vue'
watch(_state.currentText, (text) => {
  for (const cb of _resultSubscribers) {
    try {
      cb(text)
    } catch (err) {
      console.warn('[ASR] 订阅者回调异常:', err)
    }
  }
})

/**
 * 停止语音识别
 *
 * 关键修复：
 * 1. 发送结束帧后，等待服务端 {type:'stopped'} 确认（或超时 2s），
 *    确保最终识别结果（sentence_end）完整返回；
 *    之前只等 300ms 就关闭 WebSocket，FunASR 一帧 300ms + 网络延迟，
 *    最终结果可能丢失，导致"语音输入内容不完整"。
 * 2. 在等待期间不取消 onResult 订阅，确保最终结果能触发回调更新 currentText。
 *
 * @returns 最终的识别文本
 */
async function stopListening(): Promise<string> {
  stopSilenceDetection()

  // 标记正在停止（避免 onclose 误报为异常关闭）
  const wasListening = _state.connectionState.value === 'listening'
  _state.connectionState.value = 'connected'

  try {
    // 1. 发送 stop 控制帧（让 Gateway 主动调用 stopSession，返回 {type:'stopped'}）
    if (_ws && _ws.readyState === WebSocket.OPEN) {
      try {
        _ws.send(JSON.stringify({ type: 'stop' }))
      } catch (err) {
        console.warn('[ASR] 发送 stop 帧失败:', err)
      }
    }

    // 2. 等待服务端 {type:'stopped'} 确认（带 2s 超时）
    //    FunASR 处理剩余音频 + 返回最终结果需要约 300-1000ms
    if (wasListening && _ws && _ws.readyState === WebSocket.OPEN) {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          console.warn('[ASR] 等待 stopped 确认超时（2s），强制停止')
          resolve()
        }, 2000)

        const originalOnMessage = _ws?.onmessage
        if (_ws && originalOnMessage) {
          _ws.onmessage = (ev: MessageEvent) => {
            try {
              const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '') as ServerMessage
              handleServerMessage(msg)
              if (msg.type === 'stopped') {
                clearTimeout(timeout)
                resolve()
              }
            } catch (err) {
              console.warn('[ASR] 消息解析失败:', err)
            }
          }
        } else {
          // 无 onmessage，直接超时
        }
      })
    }

    // 3. 取消 onResult 订阅（在收到最终结果后取消）
    if (_unsubscribeResult) {
      _unsubscribeResult()
      _unsubscribeResult = null
    }

    // 4. 清理资源
    await cleanupResources()
  } catch (err) {
    console.warn('[ASR] stopListening 过程中出错:', err)
    // 确保资源被清理
    await cleanupResources()
  } finally {
    // 关键修复：无论上面步骤是否出错，都必须把状态重置为 'idle'
    // 否则 isRecording 会一直为 true，导致后续 startContinuousListening 被阻止
    _state.connectionState.value = 'idle'
  }
  return _state.currentText.value
}

/**
 * 清理所有资源（AudioContext / MediaStream / WebSocket / WorkletNode）
 */
async function cleanupResources(): Promise<void> {
  // 断开 AudioWorkletNode
  if (_workletNode) {
    try {
      _workletNode.port.onmessage = null
      _workletNode.disconnect()
    } catch {
      // 忽略断开错误
    }
    _workletNode = null
  }

  // 断开 AnalyserNode
  if (_analyserNode) {
    try {
      _analyserNode.disconnect()
    } catch {
      // 忽略断开错误
    }
    _analyserNode = null
  }

  // 关闭 AudioContext
  if (_audioContext) {
    try {
      await _audioContext.close()
    } catch {
      // 忽略关闭错误
    }
    _audioContext = null
  }

  // 关闭 MediaStream 轨道
  if (_mediaStream) {
    _mediaStream.getTracks().forEach((t) => t.stop())
    _mediaStream = null
  }

  // 关闭 WebSocket
  if (_ws) {
    try {
      _ws.onmessage = null
      _ws.onerror = null
      _ws.onclose = null
      if (_ws.readyState === WebSocket.OPEN || _ws.readyState === WebSocket.CONNECTING) {
        _ws.close()
      }
    } catch {
      // 忽略关闭错误
    }
    _ws = null
  }
}

/**
 * 取消识别（不返回结果，直接清理）
 */
async function cancelListening(): Promise<void> {
  stopSilenceDetection()
  _state.currentText.value = ''
  _state.sentences.value = []
  _state.currentSentence.value = ''
  if (_unsubscribeResult) {
    _unsubscribeResult()
    _unsubscribeResult = null
  }
  await cleanupResources()
  _state.connectionState.value = 'idle'
}

/**
 * 健康检查：探测后端 ASR 服务是否可用
 */
async function healthCheck(): Promise<{ available: boolean; message: string }> {
  try {
    const baseUrl = await getApiBaseUrl()
    const resp = await fetch(`${baseUrl}/asr/health`)
    if (!resp.ok) {
      return { available: false, message: `HTTP ${resp.status}` }
    }
    const data = await resp.json()
    return {
      available: data.available === true,
      message: data.message || (data.available ? 'ASR 服务可用' : 'ASR 服务不可用')
    }
  } catch (err: any) {
    return {
      available: false,
      message: err?.message || '无法连接到 ASR 服务'
    }
  }
}

/**
 * 重置错误状态
 */
function resetError(): void {
  _state.errorMessage.value = ''
  if (_state.connectionState.value === 'error') {
    _state.connectionState.value = 'idle'
  }
}

// ====================================================================
// Barge-in 音量检测支持
// ====================================================================

/** 音量检测订阅者列表 */
const _volumeSubscribers: Array<(level: number) => void> = []
/** 音量检测轮询定时器 */
let _volumePollTimer: ReturnType<typeof setInterval> | null = null
/** 音量检测复用缓冲区（避免每次分配） */
let _volumeBuffer: Uint8Array<ArrayBuffer> | null = null

/**
 * 获取当前麦克风音量（RMS，0-1 范围）
 *
 * 基于 AnalyserNode 的时域数据计算均方根（RMS）音量。
 * 用于 Barge-in 语音打断：当 TTS 播放期间检测到用户说话音量超过阈值时，
 * 触发打断，不依赖 ASR 识别结果。
 *
 * 注意：返回的音量已经过浏览器 AEC 处理，理论上 TTS 回声已被消除，
 * 残留的音量主要来自用户真实说话声。但 AEC 效果因设备而异，
 * 调用方应使用动态阈值（基线 + 增量）而非固定阈值。
 *
 * @returns RMS 音量（0-1），未启动监听时返回 0
 */
function getAudioLevel(): number {
  if (!_analyserNode) return 0
  if (!_volumeBuffer || _volumeBuffer.length !== _analyserNode.fftSize) {
    _volumeBuffer = new Uint8Array(_analyserNode.fftSize)
  }
  _analyserNode.getByteTimeDomainData(_volumeBuffer)
  // 计算 RMS（均方根）
  let sum = 0
  for (let i = 0; i < _volumeBuffer.length; i++) {
    const v = (_volumeBuffer[i] - 128) / 128 // 归一化到 -1 ~ 1
    sum += v * v
  }
  return Math.sqrt(sum / _volumeBuffer.length)
}

/**
 * 启动音量检测轮询
 *
 * 以固定间隔采样麦克风音量并通知所有订阅者。
 * 用于 Barge-in：在 TTS 播放期间持续监测用户是否说话。
 *
 * 重要：当 _analyserNode 为 null（ASR 未启动或已停止）时不停止轮询，
 * 只是 level 返回 0。这样 ASR 重新启动（_analyserNode 被创建）后，
 * 音量检测会自动恢复，无需订阅方重新订阅。
 * 这对持续对话模式至关重要：subscribeVolume 在 startContinuousConversation
 * 时订阅，但此时 ASR 可能尚未启动；ASR 启动后 AnalyserNode 被创建，
 * 轮询必须仍在运行才能检测到音量。
 *
 * @param intervalMs 轮询间隔，默认 50ms（20fps，足够检测语音起止）
 */
function startVolumeDetection(intervalMs = 50): void {
  if (_volumePollTimer) return // 已在运行
  _volumePollTimer = setInterval(() => {
    // 无订阅者时停止轮询（节省 CPU）
    if (_volumeSubscribers.length === 0) {
      stopVolumeDetection()
      return
    }
    // _analyserNode 为 null 时（ASR 未启动/已停止），getAudioLevel 返回 0
    // 不停止轮询，等 ASR 重新启动后自动恢复
    const level = getAudioLevel()
    for (const cb of _volumeSubscribers) {
      try {
        cb(level)
      } catch (err) {
        console.warn('[ASR] 音量检测订阅者异常:', err)
      }
    }
  }, intervalMs)
}

/** 停止音量检测轮询 */
function stopVolumeDetection(): void {
  if (_volumePollTimer) {
    clearInterval(_volumePollTimer)
    _volumePollTimer = null
  }
}

/**
 * 订阅音量检测
 * @param callback 每次采样的音量回调（0-1）
 * @returns 取消订阅函数
 */
function subscribeVolume(callback: (level: number) => void): () => void {
  _volumeSubscribers.push(callback)
  // 有订阅者时自动启动轮询
  if (_volumeSubscribers.length === 1) {
    startVolumeDetection()
  }
  return () => {
    const idx = _volumeSubscribers.indexOf(callback)
    if (idx >= 0) _volumeSubscribers.splice(idx, 1)
    // 无订阅者时停止轮询
    if (_volumeSubscribers.length === 0) {
      stopVolumeDetection()
    }
  }
}

// ====================================================================
// 导出
// ====================================================================

export function useAsr() {
  return {
    // 状态（只读）
    connectionState: readonly(_state.connectionState),
    errorMessage: readonly(_state.errorMessage),
    sessionId: readonly(_state.sessionId),
    currentText: readonly(_state.currentText),
    sentences: readonly(_state.sentences),
    currentSentence: readonly(_state.currentSentence),
    voiceActive: readonly(_state.voiceActive),

    // 操作
    startListening,
    stopListening,
    cancelListening,
    healthCheck,
    resetError,
    subscribeResult,
    // Barge-in 音量检测
    getAudioLevel,
    subscribeVolume
  }
}

/**
 * 全局单例（与 useContextMenu 一致的模式）
 * 多个组件共享同一 ASR 实例，避免重复初始化
 */
export const asr = useAsr()
