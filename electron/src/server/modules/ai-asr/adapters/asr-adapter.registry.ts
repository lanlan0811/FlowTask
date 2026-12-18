/**
 * ASR 适配器注册表
 *
 * 管理所有已注册的 ASR 适配器（按 providerId 索引），
 * 提供动态注册、查找、列举能力。
 *
 * 与 ai-proxy/adapter.registry.ts 设计对齐，
 * 保障 P2 阶段新增云端适配器时无需修改调用方代码。
 *
 * B2.2 增强：集成 CircuitBreaker 熔断器，实现故障自动降级
 * - 每个启用的 provider 维护独立熔断器
 * - getAdapter 检查熔断状态，熔断时自动返回备用 provider
 * - recordSuccess/recordFailure 由 Service 层调用
 */

import { Injectable, Logger } from '@nestjs/common'
import { FunAsrAdapter } from './funasr.adapter'
import { WhisperAdapter } from './whisper.adapter'
import { CircuitBreaker } from '../../../common/circuit-breaker'
import type { AsrAdapterConstructor } from '../asr-adapter.interface'
import type { IASRService } from '../asr-adapter.interface'
import type { AsrProviderConfig, AsrProviderId } from '../types'

/**
 * 默认服务商配置
 * - FunASR 本地服务（默认 ws://localhost:10095）
 * - OpenAI Whisper 云端服务（REST 模式，作为 FunASR 的云端回退方案）
 * - 其他云端服务（P2 阶段拓展，默认禁用）
 *
 * 环境变量：
 * - FUNASR_ENDPOINT: FunASR WebSocket 端点（默认 ws://localhost:10095）
 * - FUNASR_MODEL: FunASR 模型名（默认 paraformer-zh-streaming）
 * - FUNASR_DISABLED: 禁用 FunASR（true 时禁用）
 * - OPENAI_API_KEY: OpenAI API Key（启用 Whisper 云端识别）
 * - OPENAI_BASE_URL: OpenAI API 基础 URL（兼容 Azure OpenAI / 代理）
 * - WHISPER_MODEL: Whisper 模型名（默认 whisper-1）
 * - WHISPER_DISABLED: 禁用 Whisper（true 时禁用）
 * - ASR_DEFAULT_PROVIDER: 默认 ASR 服务商（funasr / whisper，未设置时为 funasr）
 *
 * B2.2 熔断器配置：
 * - ASR_BREAKER_WINDOW_MS: 滑动窗口大小（默认 10000）
 * - ASR_BREAKER_FAILURE_THRESHOLD: 失败率阈值（默认 0.5）
 * - ASR_BREAKER_MIN_CALLS: 最小调用数（默认 3）
 * - ASR_BREAKER_RECOVERY_MS: 熔断恢复时间（默认 30000）
 */
const DEFAULT_PROVIDER_CONFIGS: Record<AsrProviderId, AsrProviderConfig> = {
  funasr: {
    providerId: 'funasr',
    endpoint: process.env.FUNASR_ENDPOINT || 'ws://localhost:10095',
    model: process.env.FUNASR_MODEL || 'paraformer-zh-streaming',
    isLocal: true,
    enabled: process.env.FUNASR_DISABLED !== 'true'
  },
  whisper: {
    providerId: 'whisper',
    // 支持 OPENAI_BASE_URL 环境变量（兼容 Azure OpenAI / 代理服务）
    endpoint: process.env.OPENAI_BASE_URL
      ? `${process.env.OPENAI_BASE_URL.replace(/\/$/, '')}/audio/transcriptions`
      : 'https://api.openai.com/v1/audio/transcriptions',
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.WHISPER_MODEL || 'whisper-1',
    isLocal: false,
    // 启用条件：未显式禁用 + 配置了 API Key
    enabled: process.env.WHISPER_DISABLED !== 'true' && !!process.env.OPENAI_API_KEY
  },
  aliyun: {
    providerId: 'aliyun',
    endpoint: '',
    apiKey: '',
    appId: '',
    isLocal: false,
    enabled: false
  },
  tencent: {
    providerId: 'tencent',
    endpoint: '',
    apiKey: '',
    appId: '',
    isLocal: false,
    enabled: false
  },
  azure: {
    providerId: 'azure',
    endpoint: '',
    apiKey: '',
    isLocal: false,
    enabled: false
  },
  custom: {
    providerId: 'custom',
    endpoint: '',
    isLocal: false,
    enabled: false
  }
}

/**
 * 适配器构造函数注册表
 */
const ADAPTER_CONSTRUCTORS: Record<AsrProviderId, AsrAdapterConstructor | undefined> = {
  funasr: FunAsrAdapter as unknown as AsrAdapterConstructor,
  whisper: WhisperAdapter as unknown as AsrAdapterConstructor,
  aliyun: undefined,
  tencent: undefined,
  azure: undefined,
  custom: undefined
}

/**
 * 默认 ASR 服务商（由环境变量 ASR_DEFAULT_PROVIDER 控制，未设置时为 'funasr'）
 * - 'funasr': 本地 FunASR（默认，离线可用）
 * - 'whisper': OpenAI Whisper 云端（需 API Key）
 */
const DEFAULT_PROVIDER: AsrProviderId =
  (process.env.ASR_DEFAULT_PROVIDER as AsrProviderId | undefined) || 'funasr'

/**
 * 降级顺序：优先尝试云端 → 本地兜底（保障离线可用）
 * - 若默认为云端（whisper）：whisper → funasr
 * - 若默认为本地（funasr）：funasr → whisper
 */
const FALLBACK_ORDER: AsrProviderId[] = ['whisper', 'funasr']

@Injectable()
export class AsrAdapterRegistry {
  private readonly logger = new Logger(AsrAdapterRegistry.name)
  /** 已实例化的适配器缓存（按 providerId 索引） */
  private readonly adapters: Map<AsrProviderId, IASRService> = new Map()
  /** 服务商配置覆盖（由调用方动态设置） */
  private readonly providerConfigOverrides: Map<AsrProviderId, AsrProviderConfig> = new Map()
  /** 熔断器实例（按 providerId 索引，懒加载） */
  private readonly breakers: Map<AsrProviderId, CircuitBreaker> = new Map()

  /**
   * 注册适配器构造函数
   * P2 阶段新增云端适配器时调用
   */
  registerAdapter(providerId: AsrProviderId, ctor: AsrAdapterConstructor): void {
    ADAPTER_CONSTRUCTORS[providerId] = ctor
    this.logger.log(`已注册 ASR 适配器: ${providerId}`)
  }

  /**
   * 更新服务商配置（运行时动态切换端点/Key）
   */
  updateProviderConfig(providerId: AsrProviderId, config: Partial<AsrProviderConfig>): void {
    const base = this.getProviderConfig(providerId)
    const merged = { ...base, ...config, providerId }
    this.providerConfigOverrides.set(providerId, merged)
    // 配置变更后清除适配器缓存，下次获取时重新实例化
    this.adapters.delete(providerId)
    // 配置变更后重置熔断器，给新配置一个干净的开始
    this.breakers.get(providerId)?.reset()
    this.logger.log(`已更新 ASR 服务商配置: ${providerId} (endpoint=${merged.endpoint})`)
  }

  /**
   * 获取默认 ASR 服务商 ID（由环境变量 ASR_DEFAULT_PROVIDER 决定）
   */
  getDefaultProviderId(): AsrProviderId {
    return DEFAULT_PROVIDER
  }

  /**
   * 获取当前可用的主 provider（考虑熔断状态）
   * - 若默认 provider 未熔断且已启用 → 返回默认
   * - 否则返回第一个未熔断且已启用的备用 provider
   * - 全部熔断时返回默认（让调用方尝试并触发错误）
   */
  getActiveProviderId(): AsrProviderId {
    const defaultId = DEFAULT_PROVIDER
    const defaultConfig = this.getProviderConfig(defaultId)
    if (defaultConfig.enabled && !this.isProviderOpen(defaultId)) {
      return defaultId
    }
    // 寻找备用
    for (const fallbackId of FALLBACK_ORDER) {
      if (fallbackId === defaultId) continue
      const fbConfig = this.getProviderConfig(fallbackId)
      if (fbConfig.enabled && !this.isProviderOpen(fallbackId)) {
        return fallbackId
      }
    }
    // 全部熔断或不可用，返回默认（让调用方尝试并触发错误，由 Service 层处理）
    return defaultId
  }

  /**
   * 获取适配器实例（懒加载）
   *
   * B2.2 增强：
   * - 检查熔断状态，熔断时自动切换到备用 provider
   * - allowFallback=true 时按 FALLBACK_ORDER 顺序尝试
   *
   * @param providerId 服务商标识，未指定时使用 DEFAULT_PROVIDER
   * @param allowFallback 当目标服务商不可用或熔断时，是否自动回退（funasr ↔ whisper）
   *   - true: 优先尝试目标 → 按 FALLBACK_ORDER 回退
   *   - false: 严格按 providerId 获取，不可用则抛错（默认）
   */
  getAdapter(providerId?: AsrProviderId, allowFallback = false): IASRService {
    const targetId = providerId || DEFAULT_PROVIDER

    // 检查目标 provider 是否熔断，熔断则尝试回退
    const shouldFallback =
      allowFallback && (this.isProviderOpen(targetId) || !this.isProviderAvailable(targetId))

    if (shouldFallback) {
      for (const fallbackId of FALLBACK_ORDER) {
        if (fallbackId === targetId) continue
        if (this.isProviderAvailable(fallbackId) && !this.isProviderOpen(fallbackId)) {
          this.logger.warn(
            `ASR 服务商 ${targetId} 不可用或熔断中，自动降级到 ${fallbackId}`
          )
          return this.instantiateAdapter(fallbackId)
        }
      }
      // 所有备用都不可用，仍尝试目标（让错误显式抛出）
      this.logger.warn(
        `ASR 所有备用服务商均不可用，仍尝试目标 ${targetId}`
      )
    }

    // 优先返回缓存
    const cached = this.adapters.get(targetId)
    if (cached) {
      return cached
    }

    const ctor = ADAPTER_CONSTRUCTORS[targetId]
    const config = this.getProviderConfig(targetId)

    if (!ctor || !config.enabled) {
      // 启用回退：尝试 funasr → whisper
      if (allowFallback) {
        for (const fallbackId of FALLBACK_ORDER) {
          if (fallbackId === targetId) continue
          const fbCtor = ADAPTER_CONSTRUCTORS[fallbackId]
          const fbConfig = this.getProviderConfig(fallbackId)
          if (fbCtor && fbConfig.enabled) {
            this.logger.warn(
              `ASR 服务商 ${targetId} 不可用，回退到 ${fallbackId}`
            )
            return this.instantiateAdapter(fallbackId)
          }
        }
      }
      throw new Error(
        !ctor
          ? `ASR 适配器未注册: ${targetId}（当前支持 funasr / whisper）`
          : `ASR 服务商未启用: ${targetId}（请在环境变量或配置文件中启用）`
      )
    }

    return this.instantiateAdapter(targetId)
  }

  /**
   * 实例化适配器（内部方法，统一缓存逻辑）
   */
  private instantiateAdapter(providerId: AsrProviderId): IASRService {
    const cached = this.adapters.get(providerId)
    if (cached) {
      return cached
    }
    const ctor = ADAPTER_CONSTRUCTORS[providerId]
    const config = this.getProviderConfig(providerId)
    if (!ctor) {
      throw new Error(`ASR 适配器未注册: ${providerId}`)
    }
    const adapter = new ctor(config)
    this.adapters.set(providerId, adapter)
    this.logger.debug(`已实例化 ASR 适配器: ${providerId}`)
    return adapter
  }

  /**
   * 获取服务商配置（合并默认值 + 覆盖值）
   */
  getProviderConfig(providerId: AsrProviderId): AsrProviderConfig {
    const override = this.providerConfigOverrides.get(providerId)
    if (override) {
      return override
    }
    return DEFAULT_PROVIDER_CONFIGS[providerId]
  }

  /**
   * 列出所有服务商配置
   */
  listProviderConfigs(): AsrProviderConfig[] {
    return (Object.keys(DEFAULT_PROVIDER_CONFIGS) as AsrProviderId[]).map((id) =>
      this.getProviderConfig(id)
    )
  }

  /**
   * 列出所有已启用的服务商
   */
  listEnabledProviders(): AsrProviderId[] {
    return (Object.keys(DEFAULT_PROVIDER_CONFIGS) as AsrProviderId[]).filter((id) =>
      this.getProviderConfig(id).enabled
    )
  }

  // ====================================================================
  // B2.2：熔断器接口
  // ====================================================================

  /**
   * 获取指定 provider 的熔断器（懒加载）
   */
  getBreaker(providerId: AsrProviderId): CircuitBreaker {
    let breaker = this.breakers.get(providerId)
    if (!breaker) {
      breaker = new CircuitBreaker({
        name: `asr-${providerId}`,
        windowMs: parseInt(process.env.ASR_BREAKER_WINDOW_MS || '10000', 10),
        failureThreshold: parseFloat(process.env.ASR_BREAKER_FAILURE_THRESHOLD || '0.5'),
        minCalls: parseInt(process.env.ASR_BREAKER_MIN_CALLS || '3', 10),
        recoveryMs: parseInt(process.env.ASR_BREAKER_RECOVERY_MS || '30000', 10),
        logger: {
          log: (msg: string) => this.logger.log(msg),
          warn: (msg: string) => this.logger.warn(msg),
          error: (msg: string) => this.logger.error(msg)
        }
      })
      this.breakers.set(providerId, breaker)
    }
    return breaker
  }

  /**
   * 记录 provider 调用成功
   */
  recordSuccess(providerId: AsrProviderId): void {
    this.getBreaker(providerId).recordSuccess()
  }

  /**
   * 记录 provider 调用失败
   */
  recordFailure(providerId: AsrProviderId): void {
    this.getBreaker(providerId).recordFailure()
  }

  /**
   * 检查 provider 是否熔断中
   */
  isProviderOpen(providerId: AsrProviderId): boolean {
    const config = this.getProviderConfig(providerId)
    if (!config.enabled) {
      return true
    }
    return this.getBreaker(providerId).isOpen()
  }

  /**
   * 检查 provider 是否可用（已注册 + 已启用）
   */
  isProviderAvailable(providerId: AsrProviderId): boolean {
    const ctor = ADAPTER_CONSTRUCTORS[providerId]
    const config = this.getProviderConfig(providerId)
    return !!(ctor && config.enabled)
  }

  /**
   * 获取所有 provider 的熔断统计信息（用于监控/调试）
   */
  getBreakerStats(): Array<{
    providerId: AsrProviderId
    enabled: boolean
    state: string
    totalCalls: number
    failedCalls: number
    failureRate: number
  }> {
    const ids = Object.keys(DEFAULT_PROVIDER_CONFIGS) as AsrProviderId[]
    return ids.map((id) => {
      const config = this.getProviderConfig(id)
      if (!config.enabled) {
        return {
          providerId: id,
          enabled: false,
          state: 'disabled',
          totalCalls: 0,
          failedCalls: 0,
          failureRate: 0
        }
      }
      const stats = this.getBreaker(id).getStats()
      return {
        providerId: id,
        enabled: true,
        state: stats.state,
        totalCalls: stats.totalCalls,
        failedCalls: stats.failedCalls,
        failureRate: stats.failureRate
      }
    })
  }
}
