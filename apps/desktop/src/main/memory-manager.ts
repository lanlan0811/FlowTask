import os from 'node:os'
import { app, type BrowserWindow } from 'electron'
import {
  IPC_MEMORY_CHANNEL,
  type MemoryOptimizationEvent,
  type MemoryStatus
} from '@flowtask/contracts'

export interface MemorySample {
  privateBytes: number
  workingSetBytes: number
}

export interface MemoryManagerOptions {
  getAutoEnabled: () => boolean
  getWindow: () => BrowserWindow | null
  now?: () => Date
  intervalMs?: number
  cooldownMs?: number
  lowMemoryThresholdBytes?: number
  standardThresholdBytes?: number
  sample?: () => MemorySample
  clearCaches?: () => Promise<void>
}

const MEGABYTE = 1024 * 1024
export const LOW_MEMORY_TIER_BYTES = 2.5 * 1024 * MEGABYTE
export const LOW_MEMORY_THRESHOLD_BYTES = 550 * MEGABYTE
export const STANDARD_THRESHOLD_BYTES = 1200 * MEGABYTE

function defaultSample(): MemorySample {
  let workingSetBytes = 0
  let privateBytes = 0
  for (const metric of app.getAppMetrics()) {
    const memory = metric.memory as
      | { workingSetSize?: number; privateBytes?: number }
      | undefined
    const working = (memory?.workingSetSize ?? 0) * 1024
    workingSetBytes += working
    privateBytes += (memory?.privateBytes ?? memory?.workingSetSize ?? 0) * 1024
  }
  return { privateBytes, workingSetBytes }
}

/**
 * 自动内存优化：只做可逆、无数据风险的动作（丢弃未观察的渲染缓存、请求
 * 渲染层暂停动画并释放非当前查询、清代码缓存），绝不结束进程或打断写入。
 * 双阈值 + 冷却时间 + 低内存档位（2GB 机器）避免频繁抖动。
 */
export class MemoryManager {
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private lastOptimizationAt: string | null = null
  private optimizationCount = 0
  private lastReason: string | null = null
  private readonly now: () => Date
  private readonly intervalMs: number
  private readonly cooldownMs: number
  private readonly sample: () => MemorySample
  private readonly clearCaches: () => Promise<void>
  readonly totalSystemBytes: number
  readonly lowMemoryTier: boolean
  readonly thresholdBytes: number

  constructor(private readonly options: MemoryManagerOptions) {
    this.now = options.now ?? (() => new Date())
    this.intervalMs = options.intervalMs ?? 30_000
    this.cooldownMs = options.cooldownMs ?? 60_000
    this.sample = options.sample ?? defaultSample
    this.clearCaches = options.clearCaches ?? (async () => undefined)
    this.totalSystemBytes = os.totalmem()
    this.lowMemoryTier =
      this.totalSystemBytes <= LOW_MEMORY_TIER_BYTES ||
      process.env.FLOWTASK_LOW_MEMORY_TIER === '1'
    this.thresholdBytes =
      options.lowMemoryThresholdBytes ??
      (this.lowMemoryTier ? LOW_MEMORY_THRESHOLD_BYTES : (options.standardThresholdBytes ?? STANDARD_THRESHOLD_BYTES))
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.evaluate(), this.intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  status(): MemoryStatus {
    const current = this.sample()
    return {
      autoOptimize: this.options.getAutoEnabled(),
      lowMemoryTier: this.lowMemoryTier,
      totalSystemBytes: this.totalSystemBytes,
      privateBytes: current.privateBytes,
      workingSetBytes: current.workingSetBytes,
      thresholdBytes: this.thresholdBytes,
      lastOptimizationAt: this.lastOptimizationAt,
      optimizationCount: this.optimizationCount,
      lastReason: this.lastReason
    }
  }

  async evaluate(): Promise<void> {
    if (this.busy || !this.options.getAutoEnabled()) return
    const current = this.sample()
    if (current.privateBytes < this.thresholdBytes) return
    if (this.lastOptimizationAt) {
      const elapsed = this.now().getTime() - Date.parse(this.lastOptimizationAt)
      if (elapsed < this.cooldownMs) return
    }
    await this.optimize('auto')
  }

  async optimize(reason: string): Promise<MemoryStatus> {
    if (this.busy) return this.status()
    this.busy = true
    const before = this.sample()
    const requested: MemoryOptimizationEvent = {
      phase: 'requested',
      reason,
      at: this.now().toISOString(),
      beforeBytes: before.privateBytes,
      afterBytes: before.privateBytes
    }
    this.options.getWindow()?.webContents.send(IPC_MEMORY_CHANNEL, requested)
    try {
      await this.clearCaches()
      // Give the renderer a moment to release non-visible caches before sampling.
      await new Promise((resolve) => setTimeout(resolve, 250))
      const after = this.sample()
      this.lastOptimizationAt = this.now().toISOString()
      this.optimizationCount += 1
      this.lastReason = reason
      const completed: MemoryOptimizationEvent = {
        phase: 'completed',
        reason,
        at: this.lastOptimizationAt,
        beforeBytes: before.privateBytes,
        afterBytes: after.privateBytes
      }
      this.options.getWindow()?.webContents.send(IPC_MEMORY_CHANNEL, completed)
      return this.status()
    } finally {
      this.busy = false
    }
  }
}
