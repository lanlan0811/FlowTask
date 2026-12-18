/**
 * TTS（文本转语音）Composable
 *
 * 连接后端 /tts-ws 端点，流式接收合成音频并播放。
 * 支持语速、音量调节，支持中途停止。
 *
 * 协议：
 * - 客户端 → 服务端（JSON）：synthesize / stop / ping
 * - 服务端 → 客户端（JSON）：started / end / error / stopped / pong
 * - 服务端 → 客户端（二进制）：WAV 音频块
 *
 * 与 useAsr.ts 设计对齐，保障一致的 API 体验。
 */

import { ref, readonly } from 'vue'
import { getApiBaseUrl } from '@/api/base'

/**
 * TTS 连接状态
 */
export type TtsConnectionState = 'idle' | 'connecting' | 'synthesizing' | 'playing' | 'error'

/**
 * TTS 合成配置
 */
export interface TtsSynthesisConfig {
  /** 音色标识（Piper 使用模型文件名，如 zh_CN-huayan-medium） */
  voice?: string
  /** 语速（0.5-2.0，1.0 为正常语速） */
  rate?: number
  /** 音量（0.0-1.0，1.0 为最大音量） */
  volume?: number
  /** 语言代码（默认 zh） */
  language?: string
  /** 采样率（Hz，默认 22050） */
  sampleRate?: number
  /** 音频编码格式（默认 wav） */
  audioEncoding?: 'pcm' | 'wav' | 'mp3' | 'opus'
}

/**
 * 服务端控制消息类型
 */
interface TtsServerMessage {
  type: 'started' | 'end' | 'error' | 'stopped' | 'pong'
  synthesisId?: string
  message?: string
  code?: string
}

/**
 * 全局状态（单例模式，与 useAsr 一致）
 */
const _state = {
  connectionState: ref<TtsConnectionState>('idle'),
  errorMessage: ref<string>(''),
  synthesisId: ref<string>(''),
  /** 当前正在播放的文本（用于 UI 高亮） */
  currentText: ref<string>(''),
  /** 当前播放进度（ms） */
  playedMs: ref<number>(0),
  /** 总音频时长（ms） */
  totalMs: ref<number>(0),
  /** 是否正在播放 */
  isPlaying: ref<boolean>(false)
}

/** WebSocket 连接 */
let _ws: WebSocket | null = null

/** AudioContext（播放音频） */
let _audioContext: AudioContext | null = null

/** 音频缓冲队列（按顺序播放） */
let _audioBuffers: ArrayBuffer[] = []
let _nextPlayTime: number = 0
let _sourceNodes: AudioBufferSourceNode[] = []

/** 当前合成任务的采样率 */
let _currentSampleRate: number = 22050

/**
 * 获取 TTS WebSocket 端点 URL
 * 复用 base.ts 的 baseUrl 配置，将 /api 后缀替换为 /tts-ws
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
 * 解析 WAV 数据为 AudioBuffer
 * Piper 返回的是完整 WAV 文件（含 WAV 头）
 */
async function decodeWavToAudioBuffer(wavData: ArrayBuffer): Promise<AudioBuffer> {
  if (!_audioContext) {
    _audioContext = new AudioContext({ sampleRate: _currentSampleRate })
  }
  return await _audioContext.decodeAudioData(wavData.slice(0))
}

/**
 * 将音频块加入播放队列
 */
async function enqueueAudioChunk(audioData: ArrayBuffer): Promise<void> {
  _audioBuffers.push(audioData)
  await playNextChunk()
}

/**
 * 播放下一个音频块
 */
async function playNextChunk(): Promise<void> {
  if (!_audioContext || _audioBuffers.length === 0) {
    return
  }

  const audioData = _audioBuffers.shift()!
  try {
    const audioBuffer = await decodeWavToAudioBuffer(audioData)
    const sourceNode = _audioContext.createBufferSource()
    sourceNode.buffer = audioBuffer

    // 应用音量（通过 GainNode）
    const gainNode = _audioContext.createGain()
    gainNode.gain.value = 1.0
    sourceNode.connect(gainNode)
    gainNode.connect(_audioContext.destination)

    // 按顺序播放（_nextPlayTime 确保不重叠）
    const startTime = Math.max(_nextPlayTime, _audioContext.currentTime)
    sourceNode.start(startTime)
    _nextPlayTime = startTime + audioBuffer.duration

    // 更新总时长
    _state.totalMs.value += audioBuffer.duration * 1000

    sourceNode.onended = () => {
      _state.playedMs.value += audioBuffer.duration * 1000
      // 从 sourceNodes 中移除已完成的节点
      const idx = _sourceNodes.indexOf(sourceNode)
      if (idx >= 0) _sourceNodes.splice(idx, 1)

      // 继续播放下一个
      if (_audioBuffers.length > 0) {
        playNextChunk()
      } else if (_sourceNodes.length === 0) {
        // 所有音频播放完毕
        _state.isPlaying.value = false
        _state.connectionState.value = 'idle'
      }
    }

    _sourceNodes.push(sourceNode)
    _state.isPlaying.value = true
  } catch (err) {
    console.error('[TTS] 音频解码失败:', err)
  }
}

/**
 * 处理服务端消息
 */
function handleServerMessage(msg: TtsServerMessage): void {
  switch (msg.type) {
    case 'started':
      _state.synthesisId.value = msg.synthesisId || ''
      _state.connectionState.value = 'synthesizing'
      _state.errorMessage.value = ''
      break

    case 'end':
      // 合成结束（音频可能还在播放）
      _state.connectionState.value = _state.isPlaying.value ? 'playing' : 'idle'
      break

    case 'stopped':
      stopPlayback()
      _state.connectionState.value = 'idle'
      break

    case 'error':
      _state.errorMessage.value = msg.message || 'TTS 合成错误'
      _state.connectionState.value = 'error'
      stopPlayback()
      break

    case 'pong':
      // 心跳响应，无需处理
      break
  }
}

/**
 * 停止播放并清理
 */
function stopPlayback(): void {
  // 停止所有 source node
  for (const node of _sourceNodes) {
    try {
      node.stop()
    } catch {
      // 忽略已停止的节点
    }
  }
  _sourceNodes = []
  _audioBuffers = []
  _nextPlayTime = 0
  _state.isPlaying.value = false
  _state.playedMs.value = 0
  _state.totalMs.value = 0
}

/**
 * 合成并播放语音
 * @param text 待合成文本
 * @param config 合成配置
 */
async function speak(text: string, config: TtsSynthesisConfig = {}): Promise<void> {
  const trimmed = text.trim()
  if (!trimmed) {
    _state.errorMessage.value = '合成文本不能为空'
    return
  }

  // 停止当前播放
  stopPlayback()

  _currentSampleRate = config.sampleRate || 22050
  _state.currentText.value = trimmed
  _state.connectionState.value = 'connecting'
  _state.errorMessage.value = ''

  // 初始化 AudioContext（必须在用户交互后调用）
  if (!_audioContext) {
    _audioContext = new AudioContext({ sampleRate: _currentSampleRate })
  }
  // 恢复 AudioContext（浏览器自动暂停策略）
  if (_audioContext.state === 'suspended') {
    await _audioContext.resume()
  }

  try {
    // 建立 WebSocket 连接
    const wsUrl = await getTtsWebSocketUrl()
    _ws = new WebSocket(wsUrl)
    _ws.binaryType = 'arraybuffer'

    await new Promise<void>((resolve, reject) => {
      if (!_ws) {
        reject(new Error('WebSocket 创建失败'))
        return
      }

      const onOpen = () => {
        _ws?.removeEventListener('error', onErrorOnce)
        // 发送合成请求
        _ws?.send(JSON.stringify({
          type: 'synthesize',
          text: trimmed,
          config: {
            voice: config.voice,
            rate: config.rate,
            volume: config.volume,
            language: config.language || 'zh',
            sampleRate: _currentSampleRate,
            audioEncoding: config.audioEncoding || 'wav'
          }
        }))
        resolve()
      }

      const onErrorOnce = (_err: Event) => {
        _ws?.removeEventListener('open', onOpen)
        reject(new Error('WebSocket 连接失败'))
      }

      _ws.addEventListener('open', onOpen, { once: true })
      _ws.addEventListener('error', onErrorOnce, { once: true })
    })

    // 注册消息处理
    _ws.onmessage = async (event: MessageEvent) => {
      if (event.data instanceof ArrayBuffer) {
        // 二进制音频数据
        await enqueueAudioChunk(event.data)
      } else {
        // JSON 控制消息
        try {
          const msg = JSON.parse(event.data) as TtsServerMessage
          handleServerMessage(msg)
        } catch (err) {
          console.error('[TTS] 消息解析失败:', err)
        }
      }
    }

    _ws.onerror = () => {
      _state.errorMessage.value = 'WebSocket 连接错误'
      _state.connectionState.value = 'error'
    }

    _ws.onclose = () => {
      _ws = null
      if (_state.connectionState.value !== 'error' && !_state.isPlaying.value) {
        _state.connectionState.value = 'idle'
      }
    }
  } catch (err: any) {
    _state.errorMessage.value = err.message || 'TTS 启动失败'
    _state.connectionState.value = 'error'
  }
}

/**
 * 停止合成与播放
 */
async function stopSpeaking(): Promise<void> {
  // 发送 stop 消息
  if (_ws && _ws.readyState === WebSocket.OPEN) {
    try {
      _ws.send(JSON.stringify({
        type: 'stop',
        synthesisId: _state.synthesisId.value
      }))
    } catch {
      // 忽略发送失败
    }
  }

  stopPlayback()
  _state.connectionState.value = 'idle'
  _state.currentText.value = ''
  _state.synthesisId.value = ''
}

/**
 * 健康检查
 */
async function healthCheck(): Promise<{ available: boolean; latency?: number; error?: string }> {
  try {
    const baseUrl = await getApiBaseUrl()
    const url = `${baseUrl}/tts/health`
    const start = Date.now()
    const res = await fetch(url)
    const data = await res.json()
    return {
      available: data.available,
      latency: Date.now() - start,
      error: data.available ? undefined : data.message
    }
  } catch (err: any) {
    return {
      available: false,
      error: err.message || '健康检查失败'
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

/**
 * TTS Composable
 */
export function useTts() {
  return {
    // 状态（只读）
    connectionState: readonly(_state.connectionState),
    errorMessage: readonly(_state.errorMessage),
    synthesisId: readonly(_state.synthesisId),
    currentText: readonly(_state.currentText),
    playedMs: readonly(_state.playedMs),
    totalMs: readonly(_state.totalMs),
    isPlaying: readonly(_state.isPlaying),

    // 操作
    speak,
    stopSpeaking,
    healthCheck,
    resetError
  }
}

/**
 * 全局单例（与 useAsr 一致的模式）
 */
export const tts = useTts()
