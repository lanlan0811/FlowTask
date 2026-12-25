import type { DomainEvent } from '@flowtask/contracts'
import type { FlowTaskCore } from '@flowtask/core'

const RELEVANT_EVENTS = new Set<DomainEvent['type']>([
  'tasks.changed',
  'issues.changed',
  'evidence.changed',
  'git.changed',
  'delivery_gate.changed'
])
const EVENT_DEBOUNCE_MS = 40
const MAX_TIMER_DELAY_MS = 2_147_483_647
const MIN_WAKE_DELAY_MS = 3

export interface CognitiveRuntimeOptions {
  /**
   * Put cognitive post-processing on the shared background scheduler so it
   * yields to interactive window requests between atomic Core operations.
   */
  scheduleBackground?: (label: string, run: () => void) => void
}

/**
 * FCVM 桌面运行时：领域事件经短去抖后驱动认知周期，定时器只在有明确唤醒时间时存在，
 * 不使用高频轮询。认知数据写入全部经 core.cognitive，本类不直接碰数据库。
 */
export class CognitiveRuntime {
  private disposed = false
  private eventBuffer: DomainEvent[] = []
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private wakeTimer: ReturnType<typeof setTimeout> | null = null
  private unsubscribe: (() => void) | null = null

  constructor(
    private readonly core: FlowTaskCore,
    private readonly options: CognitiveRuntimeOptions = {}
  ) {}

  start(now: Date = new Date()): void {
    if (this.disposed) return
    this.unsubscribe = this.core.onDomainEvent((event) => this.onDomainEvent(event))
    try {
      this.core.cognitive.recover(now)
    } catch (error) {
      this.logError('启动恢复失败', error)
    }
    try {
      this.core.cognitive.processAutomationJobs(now)
    } catch (error) {
      this.logError('启动自动编排工作器失败', error)
    }
    this.scheduleNextWake()
  }

  stop(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer)
      this.wakeTimer = null
    }
    this.eventBuffer = []
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  private onDomainEvent(event: DomainEvent): void {
    if (this.disposed) return
    if (RELEVANT_EVENTS.has(event.type)) {
      this.eventBuffer.push(event)
      if (!this.debounceTimer) {
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null
          this.flushEvents()
        }, EVENT_DEBOUNCE_MS)
      }
      return
    }
    if (event.type === 'cognitive.changed' || event.type === 'logs.changed') {
      this.scheduleNextWake()
    }
  }

  private flushEvents(): void {
    if (this.disposed) return
    this.runBackground('cognitive.flushEvents', () => this.flushEventsNow())
  }

  private flushEventsNow(): void {
    if (this.disposed) return
    const events = this.eventBuffer
    this.eventBuffer = []
    if (events.length > 0) {
      try {
        // 一批事件只调用一次 Core：由 Core 按作用域筛选并为每个相关会话合并为一轮。
        this.core.cognitive.handleDomainEvents(events, new Date())
      } catch (error) {
        this.logError(`批量处理 ${events.length} 个领域事件失败`, error)
      }
    }
    try {
      // 自动触发只是入队一条轻量注册；真正的首轮周期在去抖后的工作器里执行。
      this.core.cognitive.processAutomationJobs(new Date())
    } catch (error) {
      this.logError('处理自动编排任务失败', error)
    }
    this.scheduleNextWake()
  }

  private scheduleNextWake(): void {
    if (this.disposed) return
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer)
      this.wakeTimer = null
    }
    let next: string | null
    let nextAutomation: string | null
    try {
      next = this.core.cognitive.nextWakeAt()
      nextAutomation = this.core.cognitive.nextAutomationAt()
    } catch (error) {
      this.logError('计算下一个唤醒时间失败', error)
      return
    }
    if (nextAutomation && (!next || Date.parse(nextAutomation) < Date.parse(next))) {
      next = nextAutomation
    }
    if (!next) return
    const delay = Math.min(
      Math.max(Date.parse(next) - Date.now(), MIN_WAKE_DELAY_MS),
      MAX_TIMER_DELAY_MS
    )
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = null
      this.handleWake()
    }, delay)
  }

  private handleWake(): void {
    if (this.disposed) return
    this.runBackground('cognitive.handleWake', () => this.handleWakeNow())
  }

  private handleWakeNow(): void {
    if (this.disposed) return
    try {
      this.core.cognitive.handleDueTimers(new Date())
    } catch (error) {
      this.logError('处理定时唤醒失败', error)
    }
    try {
      this.core.cognitive.processAutomationJobs(new Date())
    } catch (error) {
      this.logError('处理自动编排任务失败', error)
    }
    this.scheduleNextWake()
  }

  private runBackground(label: string, run: () => void): void {
    const schedule = this.options.scheduleBackground
    if (schedule) schedule(label, run)
    else run()
  }

  private logError(message: string, error: unknown): void {
    console.error(
      `[flowtask] 认知运行时${message}:`,
      error instanceof Error ? error.message : error
    )
  }
}
