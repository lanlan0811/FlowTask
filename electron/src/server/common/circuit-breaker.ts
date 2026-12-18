/**
 * 通用熔断器（Circuit Breaker）
 *
 * 用于 ASR/TTS/LLM 等外部服务调用的故障检测与自动降级。
 *
 * 状态机：
 *   closed（正常） → 失败率达阈值 → open（熔断）
 *   open → 等待 recoveryMs → half_open（半开，允许探测）
 *   half_open → 探测成功 → closed / 探测失败 → open
 *
 * 设计要点：
 * 1. 滑动窗口：保留最近 windowMs 毫秒内的调用记录
 * 2. 失败率阈值：failureThreshold（0-1），默认 0.5
 * 3. 最小调用数：minCalls，避免样本不足误判
 * 4. 恢复时间：recoveryMs，熔断后多久进入半开状态
 * 5. 探测期：halfOpenMaxCalls，半开状态最多允许的探测调用数
 *
 * B2.2 验收标准：
 * - 云端故障 1s 内自动切本地：通过 isOpen() 立即判定 + Service 层 failover
 * - 对话不中断，降级过程用户无感知：Service 层捕获错误后立即用备用 provider 重试
 */

/**
 * 熔断状态
 */
export type CircuitState = 'closed' | 'open' | 'half_open'

/**
 * 单次调用记录
 */
interface CallRecord {
  /** 时间戳（ms） */
  timestamp: number
  /** 是否成功 */
  success: boolean
}

/**
 * 简易日志接口（兼容 NestJS Logger 和 console）
 */
interface BreakerLogger {
  log?: (msg: string) => void
  warn?: (msg: string) => void
  error?: (msg: string) => void
}

/**
 * 熔断器配置
 */
export interface CircuitBreakerOptions {
  /** 服务名称（日志标识） */
  name: string
  /** 滑动窗口大小（ms），默认 10000 */
  windowMs?: number
  /** 失败率阈值（0-1），默认 0.5 */
  failureThreshold?: number
  /** 滑动窗口内最少调用数（不足时不熔断），默认 3 */
  minCalls?: number
  /** 熔断恢复时间（ms），默认 30000 */
  recoveryMs?: number
  /** 半开状态最大探测调用数，默认 1 */
  halfOpenMaxCalls?: number
  /** 自定义 Logger 实例（可选，需实现 log/warn/error 方法） */
  logger?: BreakerLogger
}

/**
 * 熔断器
 *
 * 使用方法：
 * ```typescript
 * const breaker = new CircuitBreaker({ name: 'asr-funasr' })
 *
 * // 判定是否允许调用
 * if (breaker.canCall()) {
 *   try {
 *     const result = await doSomething()
 *     breaker.recordSuccess()
 *   } catch (err) {
 *     breaker.recordFailure()
 *     throw err
 *   }
 * } else {
 *   // 熔断中，走降级逻辑
 *   throw new Error('服务熔断中')
 * }
 *
 * // 查询状态
 * if (breaker.isOpen()) { ... }
 * ```
 */
export class CircuitBreaker {
  private readonly logger: BreakerLogger
  private readonly name: string
  private readonly windowMs: number
  private readonly failureThreshold: number
  private readonly minCalls: number
  private readonly recoveryMs: number
  private readonly halfOpenMaxCalls: number

  /** 滑动窗口内的调用记录 */
  private readonly records: CallRecord[] = []
  /** 当前状态 */
  private state: CircuitState = 'closed'
  /** 熔断开始时间戳（open 状态时填充） */
  private openedAt: number = 0
  /** 半开状态下的探测调用计数 */
  private halfOpenCalls: number = 0

  constructor(options: CircuitBreakerOptions) {
    this.name = options.name
    this.windowMs = options.windowMs ?? 10000
    this.failureThreshold = options.failureThreshold ?? 0.5
    this.minCalls = options.minCalls ?? 3
    this.recoveryMs = options.recoveryMs ?? 30000
    this.halfOpenMaxCalls = options.halfOpenMaxCalls ?? 1
    // 默认 logger 使用 console，可被 NestJS Logger 覆盖
    this.logger = options.logger || {
      log: (msg: string) => console.log(msg),
      warn: (msg: string) => console.warn(msg),
      error: (msg: string) => console.error(msg)
    }
  }

  /**
   * 当前状态
   */
  getState(): CircuitState {
    this.transitionFromOpenToHalfOpenIfNeeded()
    return this.state
  }

  /**
   * 是否允许调用
   * - closed: 允许
   * - open: 拒绝
   * - half_open: 限制性允许（不超过 halfOpenMaxCalls），允许时递增探测计数
   */
  canCall(): boolean {
    this.transitionFromOpenToHalfOpenIfNeeded()

    switch (this.state) {
      case 'closed':
        return true
      case 'open':
        return false
      case 'half_open':
        if (this.halfOpenCalls < this.halfOpenMaxCalls) {
          this.halfOpenCalls += 1
          return true
        }
        return false
      default:
        return false
    }
  }

  /**
   * 是否已熔断（外部用于判断是否需要降级）
   */
  isOpen(): boolean {
    return this.getState() === 'open'
  }

  /**
   * 记录成功
   */
  recordSuccess(): void {
    const now = Date.now()
    this.records.push({ timestamp: now, success: true })
    this.pruneOldRecords(now)

    if (this.state === 'half_open') {
      // 探测成功，回到 closed
      this.logger.log?.(`[CircuitBreaker:${this.name}] 探测成功，状态 half_open → closed`)
      this.state = 'closed'
      this.halfOpenCalls = 0
      this.openedAt = 0
      // 清空记录，避免历史失败影响
      this.records.length = 0
    }
  }

  /**
   * 记录失败
   */
  recordFailure(): void {
    const now = Date.now()
    this.records.push({ timestamp: now, success: false })
    this.pruneOldRecords(now)

    if (this.state === 'half_open') {
      // 探测失败，重新熔断
      this.logger.warn?.(`[CircuitBreaker:${this.name}] 探测失败，状态 half_open → open`)
      this.tripOpen(now)
      return
    }

    if (this.state === 'closed') {
      this.evaluateThreshold(now)
    }
  }

  /**
   * 主动重置（用于配置变更或人工干预）
   */
  reset(): void {
    this.records.length = 0
    this.state = 'closed'
    this.openedAt = 0
    this.halfOpenCalls = 0
  }

  /**
   * 获取统计信息（用于监控/调试）
   */
  getStats(): {
    state: CircuitState
    totalCalls: number
    failedCalls: number
    failureRate: number
    openedAt: number | null
    halfOpenCalls: number
  } {
    const now = Date.now()
    this.pruneOldRecords(now)
    const total = this.records.length
    const failed = this.records.filter((r) => !r.success).length
    const failureRate = total > 0 ? failed / total : 0
    return {
      state: this.getState(),
      totalCalls: total,
      failedCalls: failed,
      failureRate,
      openedAt: this.state === 'open' ? this.openedAt : null,
      halfOpenCalls: this.halfOpenCalls
    }
  }

  // ====================================================================
  // 内部方法
  // ====================================================================

  /**
   * 清理滑动窗口外的旧记录
   */
  private pruneOldRecords(now: number): void {
    const cutoff = now - this.windowMs
    while (this.records.length > 0 && this.records[0].timestamp < cutoff) {
      this.records.shift()
    }
  }

  /**
   * 评估是否达到熔断阈值
   */
  private evaluateThreshold(now: number): void {
    const total = this.records.length
    if (total < this.minCalls) {
      return
    }
    const failed = this.records.filter((r) => !r.success).length
    const failureRate = failed / total
    if (failureRate >= this.failureThreshold) {
      this.logger.warn?.(
        `[CircuitBreaker:${this.name}] 失败率达到阈值 (${failureRate.toFixed(2)} >= ${this.failureThreshold})，状态 closed → open`
      )
      this.tripOpen(now)
    }
  }

  /**
   * 触发熔断
   */
  private tripOpen(now: number): void {
    this.state = 'open'
    this.openedAt = now
    this.halfOpenCalls = 0
  }

  /**
   * open → half_open 状态转换
   * 仅在 recoveryMs 时间过后才转换
   */
  private transitionFromOpenToHalfOpenIfNeeded(): void {
    if (this.state !== 'open') {
      return
    }
    const now = Date.now()
    if (now - this.openedAt >= this.recoveryMs) {
      this.logger.log?.(
        `[CircuitBreaker:${this.name}] 熔断恢复时间已过 (${this.recoveryMs}ms)，状态 open → half_open`
      )
      this.state = 'half_open'
      this.halfOpenCalls = 0
    }
  }
}
