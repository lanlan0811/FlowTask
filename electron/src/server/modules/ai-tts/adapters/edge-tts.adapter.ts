/**
 * Microsoft Edge TTS 在线适配器（直接使用 node-edge-tts 包）
 *
 * 直接对接微软 Edge 浏览器"大声朗读"功能的公开 WebSocket API，
 * 无需 API Key，发音自然，适合作为默认 TTS 引擎。
 *
 * 实现方式：直接使用 node-edge-tts 包的 EdgeTTS 类
 * - 调用 ttsPromise(text, audioPath) 把合成结果写入临时文件
 * - 读取临时文件，分块发送给前端（模拟流式）
 * - 清理临时文件
 *
 * 优势：
 * - 完全复用 node-edge-tts 的协议实现（BINARY 帧 Path:audio 分隔符处理等）
 * - 前端收到的是完整 MP3 文件分块，不会因分片导致解码问题
 * - 代理配置通过 node-edge-tts 的 proxy 参数传递（使用 https-proxy-agent 包）
 *
 * 注意：此服务为在线服务，需要网络连接。网络不可用时应回退到 Piper 本地服务。
 */

import { createReadStream, unlinkSync, statSync, mkdirSync, appendFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { EdgeTTS } from 'node-edge-tts'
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
 * 临时音频文件目录（在系统 tmp 目录下创建 flowtask-tts 子目录）
 */
const TMP_DIR = join(tmpdir(), 'flowtask-tts')
try {
  mkdirSync(TMP_DIR, { recursive: true })
} catch {
  // 目录已存在或创建失败，忽略
}

/**
 * TTS 调试日志文件路径（用于诊断 TTS 合成问题）
 */
const TTS_DEBUG_LOG = join(TMP_DIR, 'tts-debug.log')

/**
 * 写入 TTS 调试日志（文件级，不依赖 NestJS Logger）
 */
function debugLog(msg: string): void {
  const timestamp = new Date().toISOString()
  const line = `[${timestamp}] ${msg}\n`
  try {
    appendFileSync(TTS_DEBUG_LOG, line)
  } catch {
    // 忽略日志写入失败
  }
}

/**
 * 音频分块大小（64KB），用于流式发送给前端
 */
const CHUNK_SIZE = 64 * 1024

/**
 * Edge TTS 中文音色列表（常用）
 */
const EDGE_TTS_VOICES: TtsVoiceInfo[] = [
  {
    voiceId: 'zh-CN-XiaoxiaoNeural',
    name: '晓晓 (Xiaoxiao, 女声)',
    language: 'zh-CN',
    gender: 'female',
    sampleRate: 24000,
    quality: 'high'
  },
  {
    voiceId: 'zh-CN-XiaoyiNeural',
    name: '晓伊 (Xiaoyi, 女声)',
    language: 'zh-CN',
    gender: 'female',
    sampleRate: 24000,
    quality: 'high'
  },
  {
    voiceId: 'zh-CN-YunxiNeural',
    name: '云希 (Yunxi, 男声)',
    language: 'zh-CN',
    gender: 'male',
    sampleRate: 24000,
    quality: 'high'
  },
  {
    voiceId: 'zh-CN-YunyangNeural',
    name: '云扬 (Yunyang, 男声)',
    language: 'zh-CN',
    gender: 'male',
    sampleRate: 24000,
    quality: 'high'
  },
  {
    voiceId: 'zh-CN-YunjianNeural',
    name: '云健 (Yunjian, 男声)',
    language: 'zh-CN',
    gender: 'male',
    sampleRate: 24000,
    quality: 'high'
  },
  {
    voiceId: 'zh-CN-YunxiaNeural',
    name: '云夏 (Yunxia, 男童声)',
    language: 'zh-CN',
    gender: 'male',
    sampleRate: 24000,
    quality: 'high'
  },
  {
    voiceId: 'zh-HK-HiuMaanNeural',
    name: '曉曼 (HiuMaan, 粤语女声)',
    language: 'zh-HK',
    gender: 'female',
    sampleRate: 24000,
    quality: 'high'
  },
  {
    voiceId: 'zh-TW-HsiaoChenNeural',
    name: '曉臻 (HsiaoChen, 台湾女声)',
    language: 'zh-TW',
    gender: 'female',
    sampleRate: 24000,
    quality: 'high'
  }
]

/**
 * Edge TTS 在线适配器实现（直接使用 node-edge-tts 包）
 */
export class EdgeTtsAdapter extends BaseTtsAdapter {
  readonly providerId: TtsProviderId = 'edgetts'

  /**
   * 已取消的合成任务 ID 集合
   * - stopSynthesis 时加入此集合
   * - executeSynthesis 在关键步骤检查此集合，已取消则跳过后续操作（不发 onResult/onError）
   * - 避免用户切换引擎/关闭面板后，后台合成完成触发错误回调干扰新会话
   */
  private readonly cancelledSyntheses: Set<string> = new Set()

  private readonly capabilities: TtsAdapterCapabilities = {
    supportsStreaming: true,
    supportsRate: true,
    supportsVolume: true,
    supportsVoice: true,
    supportsSsml: true,
    audioEncoding: 'mp3',
    sampleRate: 24000,
    bitDepth: 16,
    channels: 1,
    supportedLanguages: ['zh-CN', 'zh-HK', 'zh-TW', 'en-US', 'en-GB', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-ES']
  }

  getProviderConfig(): TtsProviderConfig {
    return { ...this.config }
  }

  getCapabilities(): TtsAdapterCapabilities {
    return { ...this.capabilities }
  }

  /**
   * 合成等待超时（ms）
   * - synthesize 方法中等待此时间确认合成是否完成
   * - 正常合成（1-2 句）通常在 1-3s 内完成，偶发网络波动可达 4-5s
   * - 8s 超时覆盖大部分网络波动场景，超时后重试一次（SYNTHESIS_MAX_RETRIES）
   * - 不降级到 Piper，符合用户需求"选中 edge-tts 则一直使用 edge-tts"
   * - 配合上层 FAILOVER_TIMEOUT_MS=18000ms（8s × 2次 + 2s 余量）
   */
  private static readonly SYNTHESIS_WAIT_MS = 8000
  /** 超时重试次数（不降级，符合用户需求"选中 edge-tts 则一直使用 edge-tts"） */
  private static readonly SYNTHESIS_MAX_RETRIES = 1

  /**
   * 合成语音（使用 node-edge-tts 包）
   *
   * 实现策略（同步等待 + 超时重试，不降级）：
   * 1. 启动 ttsPromise（建立 WebSocket + 发送合成请求）
   * 2. 等待 SYNTHESIS_WAIT_MS（8s）：
   *    - 若 ttsPromise resolve → 合成完成，处理音频文件并返回
   *    - 若 ttsPromise reject → 连接失败（代理不可达 / 服务限流等），抛错
   *    - 若 8s 后仍未完成 → 合成超时，重试一次（SYNTHESIS_MAX_RETRIES=1）
   * 3. 重试仍失败则抛错（不降级到 Piper，符合用户需求）
   *
   * 注意：不再使用后台异步合成模式。后台模式下适配器在 2.5s 后返回"成功"，
   * 但合成可能在 15s 后才失败，导致服务层无法触发故障转移，客户端收到
   * 'started' 但无音频数据，最终报 MEDIA_ELEMENT_ERROR: Empty src。
   */
  async synthesize(
    text: string,
    config: TtsSynthesisConfig,
    onResult: TtsResultCallback,
    onError: TtsErrorCallback
  ): Promise<string> {
    const synthesisId = randomUUID()
    const tempFilePath = join(TMP_DIR, `${synthesisId}.mp3`)

    // 构造 node-edge-tts 配置
    const voice = config.voice || this.config.defaultVoice || 'zh-CN-XiaoxiaoNeural'
    const lang = voice.split('-').slice(0, 2).join('-')
    const rate = config.rate ? this.convertRateToSSML(config.rate) : 'default'
    const volume = config.volume !== undefined ? this.convertVolumeToSSML(config.volume) : 'default'
    const pitch = config.pitch ? this.convertPitchToSSML(config.pitch) : 'default'

    debugLog(`[EdgeTTS] synthesize 开始: synthesisId=${synthesisId}, voice=${voice}, lang=${lang}, textLen=${text.length}, proxy=${this.config.proxy || '(无)'}, text="${text.slice(0, 50)}"`)

    // 发送合成开始事件（立即通知前端，只发一次，重试不重复发送）
    onResult({
      synthesisId,
      type: 'start',
      isFinal: false
    })

    // 合成重试循环（超时重试，不降级）
    let lastError: unknown = null
    for (let attempt = 0; attempt <= EdgeTtsAdapter.SYNTHESIS_MAX_RETRIES; attempt++) {
      // 每次重试重新创建 EdgeTTS 实例（WebSocket 连接可能已关闭）
      const tts = new EdgeTTS({
        voice,
        lang,
        outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
        proxy: this.config.proxy,
        rate,
        pitch,
        volume,
        timeout: EdgeTtsAdapter.SYNTHESIS_WAIT_MS
      })

      // 超时 Promise：SYNTHESIS_WAIT_MS 后抛出超时错误
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(
          () => reject(new Error(`Edge TTS 合成超时（>${EdgeTtsAdapter.SYNTHESIS_WAIT_MS}ms）`)),
          EdgeTtsAdapter.SYNTHESIS_WAIT_MS
        )
      })

      // 等待合成完成或超时
      try {
        debugLog(`[EdgeTTS] ttsPromise 开始: synthesisId=${synthesisId}, attempt=${attempt + 1}/${EdgeTtsAdapter.SYNTHESIS_MAX_RETRIES + 1}`)
        const startTime = Date.now()
        await Promise.race([
          tts.ttsPromise(text, tempFilePath),
          timeoutPromise
        ])
        debugLog(`[EdgeTTS] ttsPromise 成功: synthesisId=${synthesisId}, 耗时=${Date.now() - startTime}ms`)

        // 合成完成，检查是否已取消
        if (this.cancelledSyntheses.has(synthesisId)) {
          debugLog(`[EdgeTTS] 合成已完成但已取消: synthesisId=${synthesisId}`)
          this.cleanupCancellation(synthesisId, tempFilePath)
          return synthesisId
        }

        // 检查文件是否存在且非空
        let fileSize = 0
        try {
          const stats = statSync(tempFilePath)
          fileSize = stats.size
          debugLog(`[EdgeTTS] 临时文件大小: ${fileSize} 字节, path=${tempFilePath}`)
        } catch (statErr) {
          debugLog(`[EdgeTTS] 临时文件不存在: ${statErr instanceof Error ? statErr.message : String(statErr)}`)
        }

        if (fileSize === 0) {
          debugLog(`[EdgeTTS] 合成结果为空（0 字节），抛错`)
          throw new Error('合成结果为空（0 字节）')
        }

        // 处理音频文件（分块发送）
        await this.processSynthesizedFile(tempFilePath, synthesisId, onResult)
        debugLog(`[EdgeTTS] processSynthesizedFile 完成: synthesisId=${synthesisId}`)
        return synthesisId
      } catch (err) {
        lastError = err
        debugLog(`[EdgeTTS] synthesize 失败: synthesisId=${synthesisId}, attempt=${attempt + 1}, error=${err instanceof Error ? err.message : String(err)}`)
        // 清理临时文件（重试前清理，避免文件冲突）
        try { unlinkSync(tempFilePath) } catch { /* 忽略 */ }

        // 已取消的合成不重试
        if (this.cancelledSyntheses.has(synthesisId)) {
          debugLog(`[EdgeTTS] 合成失败但已取消，不抛错: synthesisId=${synthesisId}`)
          this.cancelledSyntheses.delete(synthesisId)
          return synthesisId
        }

        // 判断是否可以重试（超时错误且有重试机会）
        const isTimeout = err instanceof Error && err.message.includes('超时')
        const canRetry = attempt < EdgeTtsAdapter.SYNTHESIS_MAX_RETRIES
        if (isTimeout && canRetry) {
          debugLog(`[EdgeTTS] 超时，准备重试 ${attempt + 2}/${EdgeTtsAdapter.SYNTHESIS_MAX_RETRIES + 1}: synthesisId=${synthesisId}`)
          continue
        }
        // 非超时错误或重试次数用完，跳出循环抛错
        break
      }
    }

    // 所有尝试都失败，抛错（不降级，符合用户需求）
    debugLog(`[EdgeTTS] synthesize 最终失败: synthesisId=${synthesisId}, error=${lastError instanceof Error ? lastError.message : String(lastError)}`)
    if (this.cancelledSyntheses.has(synthesisId)) {
      this.cancelledSyntheses.delete(synthesisId)
      return synthesisId
    }
    throw this.toUnifiedError(lastError)
  }

  /**
   * 处理合成完成的音频文件
   * - 读取临时文件，分块发送给前端
   * - 发送 end 事件
   * - 清理临时文件
   *
   * @throws 若文件为空或读取失败
   */
  private async processSynthesizedFile(
    tempFilePath: string,
    synthesisId: string,
    onResult: TtsResultCallback
  ): Promise<void> {
    // 读取临时文件，分块发送给前端
    const stats = statSync(tempFilePath)
    const totalSize = stats.size

    if (totalSize === 0) {
      throw new Error('合成结果为空（0 字节）')
    }

    // 使用流式读取，分块发送
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(tempFilePath, { highWaterMark: CHUNK_SIZE })
      stream.on('data', (chunk: string | Buffer) => {
        // 流式读取过程中检查取消标记
        if (this.cancelledSyntheses.has(synthesisId)) {
          stream.destroy()
          resolve()
          return
        }
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        const resultChunk: TtsResultChunk = {
          synthesisId,
          type: 'audio_chunk',
          audioData: buf,
          isFinal: false
        }
        onResult(resultChunk)
      })
      stream.on('end', () => {
        resolve()
      })
      stream.on('error', (err) => {
        reject(err)
      })
    })

    // 发送结束前再次检查取消标记
    if (this.cancelledSyntheses.has(synthesisId)) {
      this.cleanupCancellation(synthesisId, tempFilePath)
      return
    }

    // 发送合成结束事件
    onResult({
      synthesisId,
      type: 'end',
      isFinal: true
    })

    // 清理临时文件
    try { unlinkSync(tempFilePath) } catch { /* 忽略 */ }
  }

  /**
   * 清理已取消的合成任务资源
   * - 删除临时文件
   * - 从 cancelledSyntheses 集合中移除
   */
  private cleanupCancellation(synthesisId: string, tempFilePath: string): void {
    this.cancelledSyntheses.delete(synthesisId)
    try {
      unlinkSync(tempFilePath)
    } catch {
      // 忽略清理失败
    }
  }

  /**
   * 停止合成任务
   * - node-edge-tts 的 ttsPromise 不支持中途停止 WebSocket 连接
   * - 但通过 cancelledSyntheses 标记，让后台 executeSynthesis 在关键步骤跳过后续操作
   * - 避免合成完成后向已关闭/已切换的前端会话发送音频数据或错误
   * - 同时清理临时文件（如果已生成）
   */
  async stopSynthesis(synthesisId: string): Promise<void> {
    // 标记为已取消，executeSynthesis 会在关键步骤检查此标记
    this.cancelledSyntheses.add(synthesisId)
    // 清理可能已生成的临时文件
    const tempFilePath = join(TMP_DIR, `${synthesisId}.mp3`)
    try {
      unlinkSync(tempFilePath)
    } catch {
      // 文件可能尚未生成或已清理，忽略
    }
  }

  /**
   * 列出可用音色
   * 返回预置的 Edge TTS 音色列表（按 language 过滤）
   */
  async listVoices(language?: string): Promise<TtsVoiceInfo[]> {
    if (!language) {
      return EDGE_TTS_VOICES
    }
    const langLower = language.toLowerCase()
    return EDGE_TTS_VOICES.filter((v) => v.language.toLowerCase().startsWith(langLower))
  }

  /**
   * 健康检查：测试 Edge TTS 服务连通性
   * 通过尝试合成一段短文本测试
   */
  async healthCheck(): Promise<{ available: boolean; latency?: number; error?: string }> {
    const start = Date.now()
    const testId = `health-${randomUUID()}`
    const tempFilePath = join(TMP_DIR, `${testId}.mp3`)

    try {
      const tts = new EdgeTTS({
        voice: 'zh-CN-XiaoyiNeural',
        lang: 'zh-CN',
        proxy: this.config.proxy,
        timeout: 10000
      })
      await tts.ttsPromise('测试', tempFilePath)

      // 清理临时文件
      try {
        unlinkSync(tempFilePath)
      } catch {
        // 忽略
      }

      return {
        available: true,
        latency: Date.now() - start
      }
    } catch (err: any) {
      // 清理临时文件
      try {
        unlinkSync(tempFilePath)
      } catch {
        // 忽略
      }
      return {
        available: false,
        latency: Date.now() - start,
        error: err.message || String(err)
      }
    }
  }

  /**
   * 转换前端 rate（0.5-2.0）为 SSML rate（百分比）
   */
  private convertRateToSSML(rate: number): string {
    if (rate === 1.0) return '+0%'
    const percent = Math.round((rate - 1.0) * 100)
    return percent >= 0 ? `+${percent}%` : `${percent}%`
  }

  /**
   * 转换前端 volume（0.0-1.0）为 SSML volume（百分比）
   */
  private convertVolumeToSSML(volume: number): string {
    if (volume === 1.0) return '+0%'
    const percent = Math.round((volume - 1.0) * 100)
    return percent >= 0 ? `+${percent}%` : `${percent}%`
  }

  /**
   * 转换前端 pitch（0.5-2.0）为 SSML pitch（Hz）
   */
  private convertPitchToSSML(pitch: number): string {
    if (pitch === 1.0) return '+0Hz'
    const hz = Math.round((pitch - 1.0) * 50)
    return hz >= 0 ? `+${hz}Hz` : `${hz}Hz`
  }

  /**
   * 重写 hasSynthesis（node-edge-tts 不支持中途查询，始终返回 false）
   */
  hasSynthesis(synthesisId: string): boolean {
    return false
  }
}
