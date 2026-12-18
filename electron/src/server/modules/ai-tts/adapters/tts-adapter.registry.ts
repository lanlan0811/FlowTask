/**
 * TTS 适配器注册表
 *
 * 管理所有已注册的 TTS 适配器（按 providerId 索引），
 * 提供动态注册、查找、列举能力。
 *
 * 与 ai-asr/adapters/asr-adapter.registry.ts 设计对齐，
 * 保障 P2 阶段新增云端适配器时无需修改调用方代码。
 *
 * B2.2 增强：集成 CircuitBreaker 熔断器，实现故障自动降级
 * - 每个启用的 provider 维护独立熔断器
 * - getAdapter 检查熔断状态，熔断时自动返回备用 provider
 * - recordSuccess/recordFailure 由 Service 层调用
 */

import { Injectable, Logger } from '@nestjs/common'
import { PiperAdapter } from './piper.adapter'
import { EdgeTtsAdapter } from './edge-tts.adapter'
import { CircuitBreaker } from '../../../common/circuit-breaker'
import type { TtsAdapterConstructor } from './tts-adapter.interface'
import type { ITtsService } from './tts-adapter.interface'
import type { TtsProviderConfig, TtsProviderId } from '../types'

/**
 * 默认服务商配置
 * - Edge TTS 在线服务（默认启用，发音自然，作为默认 TTS 引擎）
 * - Piper 本地服务（默认 ws://localhost:10096，离线回退方案）
 * - 云端服务（P2 阶段拓展，默认禁用）
 *
 * 通过环境变量 TTS_DEFAULT_PROVIDER 控制默认服务商（值：edgetts / piper）
 *
 * B2.2 熔断器配置：
 * - TTS_BREAKER_WINDOW_MS: 滑动窗口大小（默认 10000）
 * - TTS_BREAKER_FAILURE_THRESHOLD: 失败率阈值（默认 0.5）
 * - TTS_BREAKER_MIN_CALLS: 最小调用数（默认 3）
 * - TTS_BREAKER_RECOVERY_MS: 熔断恢复时间（默认 30000）
 */
/**
 * 解析 Edge TTS 代理 URL
 * 优先级：EDGE_TTS_PROXY > HTTPS_PROXY > HTTP_PROXY
 * - Edge TTS 公开端点在 2024 年底后被微软全球限制（403 Forbidden）
 * - 国内环境必须配置代理才能访问 wss://speech.platform.bing.com
 * - 参考：项目根目录《Edge TTS接入代码方法.md》第四节"常见问题"
 */
function resolveEdgeTtsProxy(): string | undefined {
  const explicit = process.env.EDGE_TTS_PROXY
  if (explicit && explicit.trim() !== '') return explicit.trim()
  const httpsProxy = process.env.HTTPS_PROXY || process.env.https_proxy
  if (httpsProxy && httpsProxy.trim() !== '') return httpsProxy.trim()
  const httpProxy = process.env.HTTP_PROXY || process.env.http_proxy
  if (httpProxy && httpProxy.trim() !== '') return httpProxy.trim()
  return undefined
}

const DEFAULT_PROVIDER_CONFIGS: Record<TtsProviderId, TtsProviderConfig> = {
  edgetts: {
    providerId: 'edgetts',
    endpoint: 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?trustedclienttoken=6A5AA1D4EAFF4E9FB37E23D68491D6F4',
    defaultVoice: process.env.EDGE_TTS_VOICE || 'zh-CN-XiaoxiaoNeural',
    isLocal: false,
    enabled: process.env.EDGE_TTS_DISABLED === 'true' ? false : true,
    proxy: resolveEdgeTtsProxy()
  },
  piper: {
    providerId: 'piper',
    endpoint: process.env.PIPER_ENDPOINT || 'ws://localhost:10096',
    defaultVoice: process.env.PIPER_VOICE || 'zh_CN-huayan-medium',
    isLocal: true,
    enabled: process.env.PIPER_DISABLED !== 'true'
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
  openai: {
    providerId: 'openai',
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
const ADAPTER_CONSTRUCTORS: Record<TtsProviderId, TtsAdapterConstructor | undefined> = {
  edgetts: EdgeTtsAdapter as unknown as TtsAdapterConstructor,
  piper: PiperAdapter as unknown as TtsAdapterConstructor,
  aliyun: undefined,
  tencent: undefined,
  azure: undefined,
  openai: undefined,
  custom: undefined
}

/**
 * 默认 TTS 服务商（由环境变量 TTS_DEFAULT_PROVIDER 控制，未设置时为 'edgetts'）
 * - 'edgetts': 微软 Edge TTS（在线，发音自然，默认）
 * - 'piper': Piper 本地 TTS（离线回退）
 */
const DEFAULT_PROVIDER: TtsProviderId =
  (process.env.TTS_DEFAULT_PROVIDER as TtsProviderId | undefined) || 'edgetts'

/**
 * 降级顺序：优先尝试云端 → 本地兜底（保障离线可用）
 */
const FALLBACK_ORDER: TtsProviderId[] = ['edgetts', 'piper']

@Injectable()
export class TtsAdapterRegistry {
  private readonly logger = new Logger(TtsAdapterRegistry.name)
  /** 已实例化的适配器缓存（按 providerId 索引） */
  private readonly adapters: Map<TtsProviderId, ITtsService> = new Map()
  /** 服务商配置覆盖（由调用方动态设置） */
  private readonly providerConfigOverrides: Map<TtsProviderId, TtsProviderConfig> = new Map()
  /** 熔断器实例（按 providerId 索引，懒加载） */
  private readonly breakers: Map<TtsProviderId, CircuitBreaker> = new Map()

  /**
   * 注册适配器构造函数
   * P2 阶段新增云端适配器时调用
   */
  registerAdapter(providerId: TtsProviderId, ctor: TtsAdapterConstructor): void {
    ADAPTER_CONSTRUCTORS[providerId] = ctor
    this.logger.log(`已注册 TTS 适配器: ${providerId}`)
  }

  /**
   * 更新服务商配置（运行时动态切换端点/Key）
   */
  updateProviderConfig(providerId: TtsProviderId, config: Partial<TtsProviderConfig>): void {
    const base = this.getProviderConfig(providerId)
    const merged = { ...base, ...config, providerId }
    this.providerConfigOverrides.set(providerId, merged)
    // 配置变更后清除适配器缓存，下次获取时重新实例化
    this.adapters.delete(providerId)
    // 配置变更后重置熔断器
    this.breakers.get(providerId)?.reset()
    this.logger.log(`已更新 TTS 服务商配置: ${providerId} (endpoint=${merged.endpoint})`)
  }

  /**
   * 获取默认 TTS 服务商 ID（由环境变量 TTS_DEFAULT_PROVIDER 决定）
   */
  getDefaultProviderId(): TtsProviderId {
    return DEFAULT_PROVIDER
  }

  /**
   * 获取当前可用的主 provider（考虑熔断状态）
   * - 若默认 provider 未熔断且已启用 → 返回默认
   * - 否则返回第一个未熔断且已启用的备用 provider
   * - 全部熔断时返回默认（让调用方尝试并触发错误）
   */
  getActiveProviderId(): TtsProviderId {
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
    // 全部熔断或不可用，返回默认
    return defaultId
  }

  /**
   * 获取适配器实例（懒加载）
   *
   * B2.2 增强：
   * - 检查熔断状态，熔断时自动切换到备用 provider
   * - allowFallback=true 时按 FALLBACK_ORDER 顺序尝试
   *
   * @param providerId 服务商标识，未指定时使用 DEFAULT_PROVIDER（默认 edgetts）
   * @param allowFallback 当目标服务商不可用或熔断时，是否自动回退到可用服务商
   *   - true: 优先尝试目标 → 按 FALLBACK_ORDER 回退
   *   - false: 严格按 providerId 获取，不可用则抛错（默认）
   */
  getAdapter(providerId?: TtsProviderId, allowFallback = false): ITtsService {
    const targetId = providerId || DEFAULT_PROVIDER

    // 检查目标 provider 是否熔断，熔断则尝试回退
    const shouldFallback =
      allowFallback && (this.isProviderOpen(targetId) || !this.isProviderAvailable(targetId))

    if (shouldFallback) {
      for (const fallbackId of FALLBACK_ORDER) {
        if (fallbackId === targetId) continue
        if (this.isProviderAvailable(fallbackId) && !this.isProviderOpen(fallbackId)) {
          this.logger.warn(
            `TTS 服务商 ${targetId} 不可用或熔断中，自动降级到 ${fallbackId}`
          )
          return this.instantiateAdapter(fallbackId)
        }
      }
      // 所有备用都不可用，仍尝试目标
      this.logger.warn(
        `TTS 所有备用服务商均不可用，仍尝试目标 ${targetId}`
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
      // 启用回退：尝试 edgetts → piper
      if (allowFallback) {
        for (const fallbackId of FALLBACK_ORDER) {
          if (fallbackId === targetId) continue
          const fbCtor = ADAPTER_CONSTRUCTORS[fallbackId]
          const fbConfig = this.getProviderConfig(fallbackId)
          if (fbCtor && fbConfig.enabled) {
            this.logger.warn(
              `TTS 服务商 ${targetId} 不可用，回退到 ${fallbackId}`
            )
            return this.instantiateAdapter(fallbackId)
          }
        }
      }
      throw new Error(
        !ctor
          ? `TTS 适配器未注册: ${targetId}（P2 阶段可拓展云端适配器，当前支持 edgetts / piper）`
          : `TTS 服务商未启用: ${targetId}（请在环境变量或配置文件中启用）`
      )
    }

    return this.instantiateAdapter(targetId)
  }

  /**
   * 实例化适配器（内部方法，统一缓存逻辑）
   */
  private instantiateAdapter(providerId: TtsProviderId): ITtsService {
    const cached = this.adapters.get(providerId)
    if (cached) {
      return cached
    }
    const ctor = ADAPTER_CONSTRUCTORS[providerId]
    const config = this.getProviderConfig(providerId)
    if (!ctor) {
      throw new Error(`TTS 适配器未注册: ${providerId}`)
    }
    const adapter = new ctor(config)
    this.adapters.set(providerId, adapter)
    this.logger.debug(`已实例化 TTS 适配器: ${providerId}`)
    return adapter
  }

  /**
   * 获取服务商配置（合并默认值 + 覆盖值）
   */
  getProviderConfig(providerId: TtsProviderId): TtsProviderConfig {
    const override = this.providerConfigOverrides.get(providerId)
    if (override) {
      return override
    }
    return DEFAULT_PROVIDER_CONFIGS[providerId]
  }

  /**
   * 列出所有服务商配置
   */
  listProviderConfigs(): TtsProviderConfig[] {
    return (Object.keys(DEFAULT_PROVIDER_CONFIGS) as TtsProviderId[]).map((id) =>
      this.getProviderConfig(id)
    )
  }

  /**
   * 列出所有已启用的服务商
   */
  listEnabledProviders(): TtsProviderId[] {
    return (Object.keys(DEFAULT_PROVIDER_CONFIGS) as TtsProviderId[]).filter((id) =>
      this.getProviderConfig(id).enabled
    )
  }

  // ====================================================================
  // B2.2：熔断器接口
  // ====================================================================

  /**
   * 获取指定 provider 的熔断器（懒加载）
   */
  getBreaker(providerId: TtsProviderId): CircuitBreaker {
    let breaker = this.breakers.get(providerId)
    if (!breaker) {
      breaker = new CircuitBreaker({
        name: `tts-${providerId}`,
        windowMs: parseInt(process.env.TTS_BREAKER_WINDOW_MS || '10000', 10),
        failureThreshold: parseFloat(process.env.TTS_BREAKER_FAILURE_THRESHOLD || '0.5'),
        minCalls: parseInt(process.env.TTS_BREAKER_MIN_CALLS || '3', 10),
        recoveryMs: parseInt(process.env.TTS_BREAKER_RECOVERY_MS || '30000', 10),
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
  recordSuccess(providerId: TtsProviderId): void {
    this.getBreaker(providerId).recordSuccess()
  }

  /**
   * 记录 provider 调用失败
   */
  recordFailure(providerId: TtsProviderId): void {
    this.getBreaker(providerId).recordFailure()
  }

  /**
   * 检查 provider 是否熔断中
   */
  isProviderOpen(providerId: TtsProviderId): boolean {
    const config = this.getProviderConfig(providerId)
    if (!config.enabled) {
      return true
    }
    return this.getBreaker(providerId).isOpen()
  }

  /**
   * 检查 provider 是否可用（已注册 + 已启用）
   */
  isProviderAvailable(providerId: TtsProviderId): boolean {
    const ctor = ADAPTER_CONSTRUCTORS[providerId]
    const config = this.getProviderConfig(providerId)
    return !!(ctor && config.enabled)
  }

  /**
   * 获取所有 provider 的熔断统计信息
   */
  getBreakerStats(): Array<{
    providerId: TtsProviderId
    enabled: boolean
    state: string
    totalCalls: number
    failedCalls: number
    failureRate: number
  }> {
    const ids = Object.keys(DEFAULT_PROVIDER_CONFIGS) as TtsProviderId[]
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
