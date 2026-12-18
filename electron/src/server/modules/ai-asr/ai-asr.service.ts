/**
 * ASR 服务（核心业务编排层）
 *
 * 职责：
 * 1. 管理 ASR 会话生命周期（创建、查询、停止）
 * 2. 协调适配器调用（按 providerId 路由）
 * 3. 暴露给 Controller / Gateway 调用
 * 4. 维护会话运行时状态（status、receivedAudioMs、sentenceCount）
 *
 * 不直接处理 WebSocket 通信（由 Gateway 负责），
 * 不直接调用适配器协议细节（由 Adapter 负责）。
 *
 * B2.2 增强：故障自动降级
 * - createSession 失败时自动尝试备用 provider（1s 内切换）
 * - 错误回调触发时记录熔断器失败
 * - 成功完成时记录熔断器成功
 * - 用户无感知：失败后立即重试备用 provider，对话不中断
 */

import { Injectable, Logger } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { AsrAdapterRegistry } from './adapters/asr-adapter.registry'
import { AiVoiceConfigService } from '../ai-voice-config/ai-voice-config.service'
import type { AsrResultCallback, AsrErrorCallback, IASRService } from './asr-adapter.interface'
import type {
  AsrSessionConfig,
  AsrSessionInfo,
  AsrSessionStatus,
  AsrProviderId,
  UnifiedAsrError
} from './types'

/**
 * 故障切换超时（ms）
 * - createSession 超过此时间未成功 → 视为故障，立即尝试备用 provider
 * - 保障"云端故障快速切本地"验收标准
 *
 * B2.3 验收修复：1000ms → 3000ms → 8000ms
 * - FunASR createSession 含 WebSocket 握手（handshakeTimeout=5000ms）+ 发送开始帧
 * - 关键修复：3000ms < FunASR handshakeTimeout(5000ms)，导致上层在握手完成前超时
 *   这正是"不能语音打断"的根因——ASR 无法创建会话，用户语音无法被识别
 * - 8000ms 覆盖 FunASR 握手(5000ms) + 开始帧发送 + 事件循环延迟(3s 余量)
 * - 与 ai-tts.service.ts 保持一致的超时修复策略
 * - 用户指定 providerId 时不降级，超时后由调用方处理
 */
const FAILOVER_TIMEOUT_MS = 8000

/**
 * ASR 会话运行时上下文
 */
interface AsrSessionContext {
  /** 会话 ID */
  sessionId: string
  /** 服务商标识 */
  providerId: AsrProviderId
  /** 会话配置 */
  config: AsrSessionConfig
  /** 适配器实例 */
  adapter: IASRService
  /** 会话状态 */
  status: AsrSessionStatus
  /** 累计接收音频时长（ms） */
  receivedAudioMs: number
  /** 累计识别句子数 */
  sentenceCount: number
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
export class AiAsrService {
  private readonly logger = new Logger(AiAsrService.name)
  /** 会话表：sessionId → 上下文 */
  private readonly sessions: Map<string, AsrSessionContext> = new Map()

  constructor(
    private readonly registry: AsrAdapterRegistry,
    private readonly voiceConfigService: AiVoiceConfigService
  ) {}

  /**
   * 创建 ASR 会话（含故障自动降级）
   *
   * B2.2 流程：
   * 1. 优先使用 config.providerId 或默认 provider
   * 2. 若目标 provider 熔断中或创建失败 → 1s 内尝试备用 provider
   * 3. 备用 provider 也失败 → 抛错
   *
   * @param config 会话配置（含 sessionId、采样率、VAD 等）
   * @param onResult 识别结果回调（传给适配器）
   * @param onError 错误回调（传给适配器）
   * @returns 会话 ID
   */
  async createSession(
    config: AsrSessionConfig,
    onResult: AsrResultCallback,
    onError: AsrErrorCallback
  ): Promise<string> {
    const sessionId = config.sessionId || randomUUID()
    // providerId 由 config 传入，未指定时使用当前可用的 provider（考虑熔断状态）
    const requestedProviderId = (config as any).providerId as AsrProviderId | undefined
    const primaryProviderId = requestedProviderId || this.registry.getActiveProviderId()

    // B2.3 统一配置管理：根据 scenario 自动注入热词
    // - 若 config 已显式传入 hotwords，则合并（用户传入优先，场景热词兜底）
    // - 若未传入 scenario，则保持原 config.hotwords 不变
    const mergedConfig = this.injectHotwordsByScenario(config)

    // 降级策略：仅 auto 模式（未指定 providerId）才降级
    // 用户明确选择引擎时不降级，避免不同引擎体验不一致
    // 与 ai-tts.service.ts 保持一致
    const fallbackCandidates = requestedProviderId
      ? []
      : this.getFallbackProviders(primaryProviderId)

    // 候选列表：主 provider → 备用 providers（auto 模式才有备用）
    const candidates: AsrProviderId[] = [primaryProviderId, ...fallbackCandidates]

    let lastError: Error | UnifiedAsrError | unknown = null

    for (const candidateId of candidates) {
      // 用户明确选择引擎时，跳过熔断检查和可用性检查
      // 符合用户需求："选中引擎则一直使用，不降级"
      // 熔断器仅对 auto 模式（未指定 providerId）生效，避免用户选择被熔断器覆盖
      if (!requestedProviderId) {
        // auto 模式才检查熔断和可用性
        if (this.registry.isProviderOpen(candidateId)) {
          this.logger.warn(
            `ASR 候选 provider ${candidateId} 熔断中，跳过`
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
        // B2.3 能力感知：provider 不支持热词时，保留配置但不发送
        const finalConfig = this.stripHotwordsIfUnsupported(adapter, mergedConfig)
        const result = await this.tryCreateSessionWithTimeout(
          candidateId,
          adapter,
          sessionId,
          finalConfig,
          onResult,
          onError
        )
        if (result) {
          return result
        }
        // 超时或失败，记录熔断器失败，继续尝试下一个
        this.registry.recordFailure(candidateId)
        lastError = new Error(`provider ${candidateId} 创建会话超时（>${FAILOVER_TIMEOUT_MS}ms）`)
      } catch (err) {
        this.registry.recordFailure(candidateId)
        lastError = err
        this.logger.warn(
          `ASR provider ${candidateId} 创建会话失败: ${err instanceof Error ? err.message : String(err)}，尝试下一个候选`
        )
      }
    }

    // 所有候选都失败
    const errMsg =
      lastError instanceof Error
        ? lastError.message
        : `所有 ASR provider 均不可用（候选: ${candidates.join(', ')}）`
    throw new Error(`ASR 创建会话失败: ${errMsg}`)
  }

  /**
   * B2.3 统一配置管理：按场景注入热词
   * - 若 config.scenario 已指定，从 AiVoiceConfigService 获取场景热词 + 自定义热词
   * - 与 config.hotwords 合并去重（用户传入优先，场景热词兜底）
   * - 若未指定 scenario，保持原 config 不变
   */
  private injectHotwordsByScenario(config: AsrSessionConfig): AsrSessionConfig {
    if (!config.scenario) {
      return config
    }

    try {
      const scenarioEntries = this.voiceConfigService.getHotwordsByScenario(config.scenario)
      const scenarioPhrases = scenarioEntries.map((e) => e.phrase)
      const userHotwords = config.hotwords || []

      // 合并去重（用户传入优先，场景热词兜底）
      const merged = Array.from(new Set([...userHotwords, ...scenarioPhrases]))

      this.logger.debug(
        `ASR 场景热词注入: scenario=${config.scenario}, 用户=${userHotwords.length}条, 场景=${scenarioPhrases.length}条, 合并=${merged.length}条`
      )

      return {
        ...config,
        hotwords: merged
      }
    } catch (err) {
      this.logger.warn(
        `ASR 场景热词注入失败（保持原配置）: ${(err as Error).message}`
      )
      return config
    }
  }

  /**
   * B2.3 能力感知：provider 不支持热词时，剥离热词字段
   * - Whisper 等云端 ASR 不支持热词（supportsHotwords=false）
   * - 保留 config 中的热词配置（用户可看到），但不传给适配器
   * - 保障切换引擎后体验无明显差异（热词在支持的引擎上生效，不支持的引擎静默降级）
   */
  private stripHotwordsIfUnsupported(
    adapter: IASRService,
    config: AsrSessionConfig
  ): AsrSessionConfig {
    try {
      const caps = adapter.getCapabilities()
      if (caps.supportsHotwords) {
        return config
      }
      // 不支持热词：保留 scenario 和 hotwords 字段（用于调试和切换引擎后恢复），
      // 但传给适配器的 hotwords 为空数组
      this.logger.debug(
        `ASR provider 不支持热词（supportsHotwords=false），已剥离 hotwords 字段`
      )
      return {
        ...config,
        hotwords: []
      }
    } catch (err) {
      this.logger.warn(
        `ASR 能力查询失败（保留原配置）: ${(err as Error).message}`
      )
      return config
    }
  }

  /**
   * 带超时的 createSession 尝试
   * - 在 FAILOVER_TIMEOUT_MS 内未成功 → 视为故障，返回 null（让上层尝试下一个 provider）
   * - 成功 → 返回 sessionId
   * - 失败 → 抛错
   *
   * 超时后使用 cancelled 标记屏蔽过期回调，避免干扰后续 provider 的会话
   */
  private async tryCreateSessionWithTimeout(
    providerId: AsrProviderId,
    adapter: IASRService,
    sessionId: string,
    config: AsrSessionConfig,
    onResult: AsrResultCallback,
    onError: AsrErrorCallback
  ): Promise<string | null> {
    // 取消标记：超时或失败后置为 true，屏蔽后续回调
    let cancelled = false

    // 包装错误回调：记录熔断器失败
    const wrappedOnError: AsrErrorCallback = (err) => {
      if (cancelled) {
        // 已取消（超时或已切换到备用 provider），忽略过期回调
        return
      }
      // 标记会话失败，记录熔断器
      const ctx = this.sessions.get(sessionId)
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
        `ASR 会话 ${sessionId} 异常 (provider=${providerId}): [${err.type}] ${err.message}`
      )
      onError(err)
    }

    // 包装结果回调：累计句子数 + 成功标记
    let hasReceivedResult = false
    const wrappedOnResult: AsrResultCallback = (chunk) => {
      if (cancelled) {
        // 已取消，忽略过期回调
        return
      }
      const ctx = this.sessions.get(sessionId)
      if (ctx) {
        ctx.lastActiveAt = Date.now()
        if (chunk.type === 'sentence_end' || chunk.type === 'sentence_end_force') {
          ctx.sentenceCount += 1
        }
      }
      // 收到任何结果都视为成功（适配器工作正常）
      if (!hasReceivedResult) {
        hasReceivedResult = true
        this.registry.recordSuccess(providerId)
      }
      onResult(chunk)
    }

    // 创建会话上下文
    const ctx: AsrSessionContext = {
      sessionId,
      providerId,
      config: { ...config, sessionId },
      adapter,
      status: 'connecting',
      receivedAudioMs: 0,
      sentenceCount: 0,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      breakerRecorded: false
    }
    this.sessions.set(sessionId, ctx)

    // createSession 成功标志：createPromise resolve 时置为 true
    // 用于区分"createSession 成功"和"超时"（hasReceivedResult 在 createSession 期间永远为 false，不能用于判断）
    let createSessionResolved = false

    // 带超时的 createSession
    const createPromise = adapter
      .createSession({ ...config, sessionId }, wrappedOnResult, wrappedOnError)
      .then((id) => {
        createSessionResolved = true
        return id
      })

    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), FAILOVER_TIMEOUT_MS)
    })

    try {
      await Promise.race([createPromise, timeoutPromise])
    } catch (err) {
      // createSession 抛错，标记取消并移除会话上下文
      cancelled = true
      this.sessions.delete(sessionId)
      throw err
    }

    // 检查是否超时：createSessionResolved=false 表示 createPromise 未 resolve，超时
    if (!createSessionResolved) {
      // 超时：标记取消，清理会话，返回 null 让上层尝试备用
      cancelled = true
      this.sessions.delete(sessionId)
      try {
        await adapter.stopSession(sessionId)
      } catch {
        // 忽略清理错误
      }
      return null
    }

    ctx.status = 'listening'
    this.logger.log(
      `ASR 会话已创建: sessionId=${sessionId}, provider=${providerId}, mode=${config.mode || '2pass'}, vad=${config.enableVad !== false}`
    )
    return sessionId
  }

  /**
   * 获取备用 provider 列表（按 FALLBACK_ORDER 顺序，排除给定 provider）
   */
  private getFallbackProviders(excludeProviderId: AsrProviderId): AsrProviderId[] {
    const all: AsrProviderId[] = ['whisper', 'funasr']
    return all.filter((id) => id !== excludeProviderId)
  }

  /**
   * 发送音频数据
   */
  async sendAudio(sessionId: string, audioChunk: Buffer, isLast: boolean = false): Promise<void> {
    const ctx = this.sessions.get(sessionId)
    if (!ctx) {
      throw new Error(`ASR 会话不存在: ${sessionId}`)
    }
    if (ctx.status !== 'listening' && ctx.status !== 'paused') {
      throw new Error(`ASR 会话状态异常（${ctx.status}），无法接收音频: ${sessionId}`)
    }

    // PCM 16bit 16kHz 单声道：每 3200 bytes = 100ms 音频
    if (audioChunk.length > 0) {
      ctx.receivedAudioMs += (audioChunk.length / (16000 * 2)) * 1000
      ctx.lastActiveAt = Date.now()
    }

    await ctx.adapter.sendAudio(sessionId, audioChunk, isLast)

    if (isLast) {
      ctx.status = 'closed'
      this.logger.debug(
        `ASR 会话 ${sessionId} 音频流结束，累计音频时长 ${ctx.receivedAudioMs.toFixed(0)}ms`
      )
    }
  }

  /**
   * 主动停止会话
   */
  async stopSession(sessionId: string): Promise<void> {
    const ctx = this.sessions.get(sessionId)
    if (!ctx) {
      return
    }
    try {
      await ctx.adapter.stopSession(sessionId)
      // 会话正常结束，记录熔断器成功（仅在未记录过时）
      if (!ctx.breakerRecorded) {
        this.registry.recordSuccess(ctx.providerId)
      }
    } finally {
      ctx.status = 'closed'
      ctx.lastActiveAt = Date.now()
      this.logger.log(
        `ASR 会话已停止: sessionId=${sessionId}, provider=${ctx.providerId}, sentences=${ctx.sentenceCount}, audioMs=${ctx.receivedAudioMs.toFixed(0)}`
      )
      // 延迟清理会话（保留 5s 便于前端查询最终状态）
      setTimeout(() => {
        this.sessions.delete(sessionId)
      }, 5000)
    }
  }

  /**
   * 查询会话信息
   */
  getSessionInfo(sessionId: string): AsrSessionInfo | null {
    const ctx = this.sessions.get(sessionId)
    if (!ctx) {
      return null
    }
    return {
      sessionId: ctx.sessionId,
      providerId: ctx.providerId,
      status: ctx.status,
      config: ctx.config,
      receivedAudioMs: ctx.receivedAudioMs,
      sentenceCount: ctx.sentenceCount,
      createdAt: ctx.createdAt,
      lastActiveAt: ctx.lastActiveAt,
      lastError: ctx.lastError
    }
  }

  /**
   * 列出所有活动会话
   */
  listSessions(): AsrSessionInfo[] {
    return Array.from(this.sessions.values()).map((ctx) => ({
      sessionId: ctx.sessionId,
      providerId: ctx.providerId,
      status: ctx.status,
      config: ctx.config,
      receivedAudioMs: ctx.receivedAudioMs,
      sentenceCount: ctx.sentenceCount,
      createdAt: ctx.createdAt,
      lastActiveAt: ctx.lastActiveAt,
      lastError: ctx.lastError
    }))
  }

  /**
   * 健康检查：测试 ASR 服务连通性
   *
   * 检查方式因服务商类型而异：
   * - funasr: 建立临时 WebSocket 连接测试（连接成功立即关闭）
   * - whisper: 检查 API Key 是否配置（不发实际请求，避免消耗额度）
   * - 其他云端: 检查配置完整性
   */
  async healthCheck(providerId?: AsrProviderId): Promise<{
    providerId: AsrProviderId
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

    // Whisper（REST 模式）：仅检查配置完整性
    if (targetId === 'whisper') {
      const missing: string[] = []
      if (!config.apiKey) missing.push('apiKey')
      if (!config.endpoint) missing.push('endpoint')
      if (missing.length > 0) {
        return {
          providerId: targetId,
          available: false,
          endpoint: config.endpoint,
          error: `配置不完整: ${missing.join(', ')}`,
          checkedAt: start
        }
      }
      return {
        providerId: targetId,
        available: true,
        endpoint: config.endpoint,
        latency: Date.now() - start,
        checkedAt: start
      }
    }

    // FunASR / 其他 WebSocket 服务商：建立临时连接测试
    try {
      // 动态导入 ws 模块（避免在适配器未注册时崩溃）
      const WebSocket = (await import('ws')).default
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(config.endpoint, {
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
        providerId: targetId,
        available: true,
        endpoint: config.endpoint,
        latency: Date.now() - start,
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
   * 获取所有 provider 的熔断统计信息（用于监控/调试）
   */
  getBreakerStats() {
    return this.registry.getBreakerStats()
  }

  /**
   * 清理超时会话（超过 5 分钟无活动）
   * 由外部定时器调用（如 Cron）
   */
  cleanupStaleSessions(maxIdleMs: number = 5 * 60 * 1000): number {
    const now = Date.now()
    let cleaned = 0
    for (const [sessionId, ctx] of this.sessions.entries()) {
      if (now - ctx.lastActiveAt > maxIdleMs && ctx.status !== 'closed') {
        this.logger.warn(
          `清理超时 ASR 会话: sessionId=${sessionId}, idleMs=${now - ctx.lastActiveAt}`
        )
        ctx.adapter.stopSession(sessionId).catch(() => {})
        ctx.status = 'closed'
        this.sessions.delete(sessionId)
        cleaned += 1
      }
    }
    return cleaned
  }

  /**
   * 模块销毁时清理所有活动会话
   */
  async onModuleDestroy(): Promise<void> {
    this.logger.log(`模块销毁，清理 ${this.sessions.size} 个活动 ASR 会话`)
    const stopPromises: Promise<void>[] = []
    for (const sessionId of this.sessions.keys()) {
      stopPromises.push(this.stopSession(sessionId))
    }
    await Promise.allSettled(stopPromises)
  }
}
