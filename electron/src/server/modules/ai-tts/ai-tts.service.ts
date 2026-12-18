/**
 * TTS 服务（核心业务编排层）
 *
 * 职责：
 * 1. 管理 TTS 合成任务生命周期（创建、查询、停止）
 * 2. 协调适配器调用（按 providerId 路由）
 * 3. 暴露给 Controller / Gateway 调用
 * 4. 维护合成任务运行时状态
 *
 * 不直接处理 WebSocket 通信（由 Gateway 负责），
 * 不直接调用适配器协议细节（由 Adapter 负责）。
 *
 * 与 ai-asr/ai-asr.service.ts 设计对齐。
 *
 * B2.2 增强：故障自动降级
 * - synthesize 失败时自动尝试备用 provider（1s 内切换）
 * - 错误回调触发时记录熔断器失败
 * - 成功完成时记录熔断器成功
 * - 用户无感知：失败后立即重试备用 provider，对话不中断
 */

import { Injectable, Logger } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { TtsAdapterRegistry } from './adapters/tts-adapter.registry'
import { AiVoiceConfigService } from '../ai-voice-config/ai-voice-config.service'
import type { TtsResultCallback, TtsErrorCallback, ITtsService } from './adapters/tts-adapter.interface'
import type {
  TtsSynthesisConfig,
  TtsSynthesisInfo,
  TtsSynthesisStatus,
  TtsProviderId,
  TtsVoiceInfo,
  UnifiedTtsError
} from './types'

/**
 * 故障切换超时（ms）
 * - synthesize 超过此时间未成功 → 视为故障，立即尝试备用 provider
 * - 保障"云端故障快速切本地"验收标准
 *
 * B2.3 验收修复：1000ms → 3000ms → 7000ms → 18000ms
 * - 与 ai-asr.service.ts 保持一致
 * - Edge TTS / Piper synthesize 启动可能因网络或模型加载延迟超过 1000ms
 * - 18000ms 覆盖 Edge TTS 超时重试场景（SYNTHESIS_WAIT_MS=8000ms × 2次 + 余量）
 * - 用户指定 providerId 时不降级，超时后由 Edge TTS 适配器内部重试
 */
const FAILOVER_TIMEOUT_MS = 18000

/**
 * TTS 合成任务运行时上下文
 */
interface TtsSynthesisContext {
  /** 合成任务 ID */
  synthesisId: string
  /** 服务商标识 */
  providerId: TtsProviderId
  /** 合成配置 */
  config: TtsSynthesisConfig
  /** 适配器实例 */
  adapter: ITtsService
  /** 合成状态 */
  status: TtsSynthesisStatus
  /** 输入文本长度 */
  inputTextLength: number
  /** 已合成音频时长（ms） */
  synthesizedAudioMs: number
  /** 创建时间戳 */
  createdAt: number
  /** 最后活动时间戳 */
  lastActiveAt: number
  /** 错误信息 */
  lastError?: string
  /** 是否已记录熔断器结果（避免重复） */
  breakerRecorded?: boolean
}

@Injectable()
export class AiTtsService {
  private readonly logger = new Logger(AiTtsService.name)
  /** 合成任务表：synthesisId → 上下文 */
  private readonly syntheses: Map<string, TtsSynthesisContext> = new Map()

  constructor(
    private readonly registry: TtsAdapterRegistry,
    private readonly voiceConfigService: AiVoiceConfigService
  ) {}

  /**
   * 创建合成任务（含故障自动降级）
   *
   * B2.2 流程：
   * 1. 优先使用 config.providerId 或默认 provider
   * 2. 若目标 provider 熔断中或创建失败 → 1s 内尝试备用 provider
   * 3. 备用 provider 也失败 → 抛错
   *
   * @param text 待合成文本
   * @param config 合成配置
   * @param onResult 结果回调
   * @param onError 错误回调
   * @returns 合成任务 ID
   */
  async synthesize(
    text: string,
    config: TtsSynthesisConfig = {},
    onResult: TtsResultCallback,
    onError: TtsErrorCallback
  ): Promise<string> {
    const synthesisId = randomUUID()
    // 优先使用客户端传入的 providerId，其次使用当前可用的 provider（考虑熔断状态）
    const requestedProviderId = config.providerId
    const primaryProviderId = requestedProviderId || this.registry.getActiveProviderId()

    // 降级策略：仅 auto 模式（未指定 providerId）才降级
    // 用户明确选择引擎时不降级，避免不同引擎音色不一致（如 edgetts 女声 → piper 男声）
    const fallbackCandidates = requestedProviderId
      ? []
      : this.getFallbackProviders(primaryProviderId)

    // 候选列表：主 provider → 备用 providers（auto 模式才有备用）
    const candidates: TtsProviderId[] = [primaryProviderId, ...fallbackCandidates]

    let lastError: Error | UnifiedTtsError | unknown = null

    for (const candidateId of candidates) {
      // 用户明确选择引擎时，跳过熔断检查和可用性检查
      // 符合用户需求："选中 edge-tts 则一直使用 edge-tts，不降级"
      // 熔断器仅对 auto 模式（未指定 providerId）生效，避免用户选择被熔断器覆盖
      if (!requestedProviderId) {
        // auto 模式才检查熔断和可用性
        if (this.registry.isProviderOpen(candidateId)) {
          this.logger.warn(
            `TTS 候选 provider ${candidateId} 熔断中，跳过`
          )
          continue
        }

        // 跳过未启用的 provider
        if (!this.registry.isProviderAvailable(candidateId)) {
          continue
        }
      }

      try {
        const adapter = this.registry.getAdapter(candidateId, false)
        // B2.3 统一配置管理：根据 provider 自动填充音色和默认参数
        const finalConfig = this.injectVoiceByProvider(candidateId, config)
        const result = await this.trySynthesizeWithTimeout(
          candidateId,
          adapter,
          synthesisId,
          text,
          finalConfig,
          onResult,
          onError
        )
        if (result) {
          return result
        }
        // 超时或失败，记录熔断器失败，继续尝试下一个
        this.registry.recordFailure(candidateId)
        lastError = new Error(`provider ${candidateId} 创建合成任务超时（>${FAILOVER_TIMEOUT_MS}ms）`)
      } catch (err) {
        this.registry.recordFailure(candidateId)
        lastError = err
        this.logger.warn(
          `TTS provider ${candidateId} 创建合成任务失败: ${err instanceof Error ? err.message : String(err)}，尝试下一个候选`
        )
      }
    }

    // 所有候选都失败
    const errMsg =
      lastError instanceof Error
        ? lastError.message
        : `所有 TTS provider 均不可用（候选: ${candidates.join(', ')}）`
    throw new Error(`TTS 创建合成任务失败: ${errMsg}`)
  }

  /**
   * B2.3 统一配置管理：根据 provider 自动填充音色和默认参数
   * - 若 config.voice 未指定，从 AiVoiceConfigService 查询 provider → voiceId 映射
   * - 若 config.rate/volume/language 未指定，填充默认值
   * - 保障切换引擎后音色自动适配（如 edgetts → zh-CN-XiaoxiaoNeural，piper → zh_CN-huayan-medium）
   * - 故障转移场景：若用户传入的 voice 不匹配当前 provider 的音色格式（如 edgetts 降级到 piper），
   *   自动回退到映射表中的默认音色，避免 Piper 收到 Edge TTS 格式音色报错
   */
  private injectVoiceByProvider(
    providerId: TtsProviderId,
    config: TtsSynthesisConfig
  ): TtsSynthesisConfig {
    try {
      const defaults = this.voiceConfigService.getVoiceDefaults()
      const mappedVoice = this.voiceConfigService.getVoiceByProvider(providerId)
      const userVoice = config.voice

      // 检查用户传入的 voice 是否匹配当前 provider 的音色格式
      // 故障转移场景：用户选择了 edgetts 的音色（zh-CN-XiaoxiaoNeural），
      // 但降级到 piper 时该音色格式不匹配，应使用 piper 的默认音色
      const userVoiceMatches = userVoice
        ? this.isVoiceMatchProvider(userVoice, providerId)
        : false

      // 优先使用匹配的 userVoice，其次使用映射表默认音色
      const voice = (userVoice && userVoiceMatches)
        ? userVoice
        : (mappedVoice || userVoice || undefined)

      if (userVoice && !userVoiceMatches && mappedVoice) {
        this.logger.warn(
          `TTS 音色格式不匹配，已回退到默认音色: provider=${providerId}, userVoice=${userVoice}, mappedVoice=${mappedVoice}`
        )
      }

      this.logger.debug(
        `TTS 音色映射: provider=${providerId}, userVoice=${userVoice || '(未指定)'}, userVoiceMatches=${userVoiceMatches}, mappedVoice=${mappedVoice || '(无映射)'}, finalVoice=${voice || '(无)'}`
      )

      return {
        ...config,
        providerId,
        voice,
        rate: config.rate ?? defaults.rate,
        volume: config.volume ?? defaults.volume,
        language: config.language ?? defaults.language
      }
    } catch (err) {
      this.logger.warn(
        `TTS 音色映射失败（保持原配置）: ${(err as Error).message}`
      )
      return { ...config, providerId }
    }
  }

  /**
   * 检查音色 ID 是否匹配指定 provider 的音色格式
   *
   * 各 provider 音色格式：
   * - edgetts: 以 'Neural' 结尾（如 zh-CN-XiaoxiaoNeural）
   * - piper: 以 '-low'/'-medium'/'-high' 结尾（如 zh_CN-huayan-medium）
   * - aliyun: 纯单词（如 xiaoyun）
   * - tencent: 纯数字（如 101001）
   * - openai: 纯单词（如 alloy）
   *
   * @param voice 音色 ID
   * @param providerId TTS 服务商标识
   * @returns 是否匹配
   */
  private isVoiceMatchProvider(voice: string, providerId: TtsProviderId): boolean {
    if (!voice) return false
    switch (providerId) {
      case 'edgetts':
        // Edge TTS 音色以 Neural 结尾（如 zh-CN-XiaoxiaoNeural）
        return /Neural$/.test(voice)
      case 'piper':
        // Piper 音色格式：<language>_<name>-<quality>（如 zh_CN-huayan-medium）
        return /_(low|medium|high)$/.test(voice)
      case 'aliyun':
        // 阿里云音色为纯单词（如 xiaoyun）
        return /^[a-z]+$/i.test(voice)
      case 'tencent':
        // 腾讯云音色为纯数字（如 101001）
        return /^\d+$/.test(voice)
      case 'openai':
        // OpenAI 音色为纯单词（如 alloy）
        return /^[a-z]+$/i.test(voice)
      default:
        // 未知 provider，宽松匹配
        return true
    }
  }

  /**
   * 带超时的 synthesize 尝试
   * - 在 FAILOVER_TIMEOUT_MS 内未成功 → 视为故障，返回 null（让上层尝试下一个 provider）
   * - 成功 → 返回 synthesisId
   * - 失败 → 抛错
   *
   * 超时后使用 cancelled 标记屏蔽过期回调，避免干扰后续 provider 的合成任务
   */
  private async trySynthesizeWithTimeout(
    providerId: TtsProviderId,
    adapter: ITtsService,
    synthesisId: string,
    text: string,
    config: TtsSynthesisConfig,
    onResult: TtsResultCallback,
    onError: TtsErrorCallback
  ): Promise<string | null> {
    // 取消标记：超时或失败后置为 true，屏蔽后续回调
    let cancelled = false

    // 包装错误回调：记录熔断器失败
    const wrappedOnError: TtsErrorCallback = (err) => {
      if (cancelled) {
        return
      }
      const ctx = this.syntheses.get(synthesisId)
      if (ctx && !ctx.breakerRecorded) {
        ctx.breakerRecorded = true
        this.registry.recordFailure(providerId)
      }
      if (ctx) {
        ctx.status = 'error'
        ctx.lastError = err.message
        ctx.lastActiveAt = Date.now()
      }
      this.logger.error(
        `TTS 合成任务 ${synthesisId} 异常 (provider=${providerId}): [${err.type}] ${err.message}`
      )
      onError(err)
    }

    // 包装结果回调：累计音频时长 + 成功标记
    let hasReceivedResult = false
    /** 是否已向客户端发送 audio_chunk（用于超时时决定是否降级） */
    let hasReceivedAudioData = false
    const wrappedOnResult: TtsResultCallback = (chunk) => {
      if (cancelled) {
        return
      }
      const ctx = this.syntheses.get(synthesisId)
      if (ctx) {
        ctx.lastActiveAt = Date.now()
        if (chunk.type === 'audio_chunk' && chunk.audioData) {
          hasReceivedAudioData = true
          const sampleRate = ctx.config.sampleRate || 22050
          ctx.synthesizedAudioMs += (chunk.audioData.length / (sampleRate * 2)) * 1000
        }
        if (chunk.type === 'end') {
          ctx.status = 'completed'
        }
      }
      // 收到任何结果都视为成功（适配器工作正常）
      if (!hasReceivedResult) {
        hasReceivedResult = true
        this.registry.recordSuccess(providerId)
      }
      onResult(chunk)
    }

    // 创建任务上下文
    const ctx: TtsSynthesisContext = {
      synthesisId,
      providerId,
      config: { ...config, providerId },
      adapter,
      status: 'synthesizing',
      inputTextLength: text.length,
      synthesizedAudioMs: 0,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      breakerRecorded: false
    }
    this.syntheses.set(synthesisId, ctx)

    // synthesize 成功标志：synthesizePromise resolve 时置为 true
    // 用于区分"synthesize 成功"和"超时"（hasReceivedResult 在 synthesize 期间可能为 false，不能用于判断）
    let synthesizeResolved = false

    // 带超时的 synthesize
    const synthesizePromise = adapter
      .synthesize(text, { ...config, providerId }, wrappedOnResult, wrappedOnError)
      .then((id) => {
        synthesizeResolved = true
        return id
      })

    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), FAILOVER_TIMEOUT_MS)
    })

    try {
      await Promise.race([synthesizePromise, timeoutPromise])
    } catch (err) {
      // synthesize 抛错，标记取消并移除任务上下文
      cancelled = true
      this.syntheses.delete(synthesisId)
      throw err
    }

    // 检查是否超时：synthesizeResolved=false 表示 synthesizePromise 未 resolve，超时
    if (!synthesizeResolved) {
      // 超时：标记取消，清理任务
      cancelled = true
      this.syntheses.delete(synthesisId)
      try {
        await adapter.stopSynthesis(synthesisId)
      } catch {
        // 忽略清理错误
      }
      // 关键：如果已向客户端发送 audio_chunk，不降级到其他 provider。
      // 原因：不同 provider 输出格式不同（edgetts=MP3, piper=WAV），
      // 客户端 _currentSentence 已被第一个 provider 的格式锁定，
      // 降级会导致格式不匹配（WAV 数据被当作 MP3 处理），引发播放错误。
      // 此时抛错让客户端走 error 处理流程（跳过当前句子），比格式混乱更安全。
      if (hasReceivedAudioData) {
        this.logger.warn(
          `TTS provider ${providerId} 合成超时但已发送音频数据，不降级（避免格式不匹配）`
        )
        throw new Error(
          `provider ${providerId} 合成超时且已发送部分音频数据，不降级到其他 provider（格式不兼容）`
        )
      }
      return null
    }

    this.logger.log(
      `TTS 合成任务已创建: synthesisId=${synthesisId}, provider=${providerId}, voice=${config.voice || 'default'}, textLen=${text.length}`
    )
    return synthesisId
  }

  /**
   * 获取备用 provider 列表（按 FALLBACK_ORDER 顺序，排除给定 provider）
   */
  private getFallbackProviders(excludeProviderId: TtsProviderId): TtsProviderId[] {
    const all: TtsProviderId[] = ['edgetts', 'piper']
    return all.filter((id) => id !== excludeProviderId)
  }

  /**
   * 停止合成任务
   */
  async stopSynthesis(synthesisId: string): Promise<void> {
    const ctx = this.syntheses.get(synthesisId)
    if (!ctx) {
      return
    }
    try {
      await ctx.adapter.stopSynthesis(synthesisId)
      // 任务正常结束，记录熔断器成功（仅在未记录过时）
      if (!ctx.breakerRecorded) {
        this.registry.recordSuccess(ctx.providerId)
      }
    } finally {
      ctx.status = 'cancelled'
      ctx.lastActiveAt = Date.now()
      this.logger.log(
        `TTS 合成任务已停止: synthesisId=${synthesisId}, provider=${ctx.providerId}, audioMs=${ctx.synthesizedAudioMs.toFixed(0)}`
      )
      // 延迟清理（保留 5s 便于前端查询最终状态）
      setTimeout(() => {
        this.syntheses.delete(synthesisId)
      }, 5000)
    }
  }

  /**
   * 查询合成任务信息
   */
  getSynthesisInfo(synthesisId: string): TtsSynthesisInfo | null {
    const ctx = this.syntheses.get(synthesisId)
    if (!ctx) {
      return null
    }
    return {
      synthesisId: ctx.synthesisId,
      providerId: ctx.providerId,
      status: ctx.status,
      config: ctx.config,
      inputTextLength: ctx.inputTextLength,
      synthesizedAudioMs: ctx.synthesizedAudioMs,
      createdAt: ctx.createdAt,
      lastActiveAt: ctx.lastActiveAt,
      lastError: ctx.lastError
    }
  }

  /**
   * 列出所有活动合成任务
   */
  listSyntheses(): TtsSynthesisInfo[] {
    return Array.from(this.syntheses.values()).map((ctx) => ({
      synthesisId: ctx.synthesisId,
      providerId: ctx.providerId,
      status: ctx.status,
      config: ctx.config,
      inputTextLength: ctx.inputTextLength,
      synthesizedAudioMs: ctx.synthesizedAudioMs,
      createdAt: ctx.createdAt,
      lastActiveAt: ctx.lastActiveAt,
      lastError: ctx.lastError
    }))
  }

  /**
   * 列出可用音色
   */
  async listVoices(providerId?: TtsProviderId, language?: string): Promise<TtsVoiceInfo[]> {
    const targetId = providerId || this.registry.getActiveProviderId()
    const adapter = this.registry.getAdapter(targetId, true)
    return adapter.listVoices(language)
  }

  /**
   * 健康检查
   */
  async healthCheck(providerId?: TtsProviderId): Promise<{
    providerId: TtsProviderId
    available: boolean
    endpoint: string
    latency?: number
    error?: string
    checkedAt: number
  }> {
    const targetId = providerId || this.registry.getDefaultProviderId()
    const config = this.registry.getProviderConfig(targetId)
    const start = Date.now()

    if (!config.enabled) {
      return {
        providerId: targetId,
        available: false,
        endpoint: config.endpoint,
        error: '服务商未启用',
        checkedAt: start
      }
    }

    try {
      const adapter = this.registry.getAdapter(targetId, true)
      const result = await adapter.healthCheck()
      return {
        providerId: targetId,
        available: result.available,
        endpoint: config.endpoint,
        latency: result.latency,
        error: result.error,
        checkedAt: start
      }
    } catch (err: any) {
      return {
        providerId: targetId,
        available: false,
        endpoint: config.endpoint,
        latency: Date.now() - start,
        error: err.message || String(err),
        checkedAt: start
      }
    }
  }

  /**
   * 获取所有 provider 的熔断统计信息
   */
  getBreakerStats() {
    return this.registry.getBreakerStats()
  }

  /**
   * 清理超时合成任务（超过 5 分钟无活动）
   */
  cleanupStaleSyntheses(maxIdleMs: number = 5 * 60 * 1000): number {
    const now = Date.now()
    let cleaned = 0
    for (const [synthesisId, ctx] of this.syntheses.entries()) {
      if (now - ctx.lastActiveAt > maxIdleMs && ctx.status === 'synthesizing') {
        this.logger.warn(
          `清理超时 TTS 合成任务: synthesisId=${synthesisId}, idleMs=${now - ctx.lastActiveAt}`
        )
        ctx.adapter.stopSynthesis(synthesisId).catch(() => {})
        ctx.status = 'cancelled'
        this.syntheses.delete(synthesisId)
        cleaned += 1
      }
    }
    return cleaned
  }

  /**
   * 模块销毁时清理所有活动合成任务
   */
  async onModuleDestroy(): Promise<void> {
    this.logger.log(`模块销毁，清理 ${this.syntheses.size} 个活动 TTS 合成任务`)
    const stopPromises: Promise<void>[] = []
    for (const synthesisId of this.syntheses.keys()) {
      stopPromises.push(this.stopSynthesis(synthesisId).catch(() => {}))
    }
    await Promise.allSettled(stopPromises)
    this.syntheses.clear()
  }
}
