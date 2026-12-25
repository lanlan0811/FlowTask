import { FlowTaskError } from '@flowtask/core'

export type BackendSchedulerPriority = 'interactive' | 'background'

export interface BackendSlowCall {
  label: string
  priority: BackendSchedulerPriority
  durationMs: number
  at: string
}

export interface BackendSchedulerStats {
  active: string | null
  activePriority: BackendSchedulerPriority | null
  queuedInteractive: number
  queuedBackground: number
  maxQueued: number
  started: number
  completed: number
  failed: number
  cancelled: number
  rejected: number
  slowCalls: number
  lastSlowCall: BackendSlowCall | null
  recentSlowCalls: BackendSlowCall[]
}

export interface BackendSchedulerOptions {
  /** Maximum number of waiting tasks across both queues. */
  maxQueue?: number
  /** Tasks above this duration are recorded as slow calls. */
  slowThresholdMs?: number
  /**
   * After this many consecutive interactive tasks, one background task is
   * allowed through when both queues are waiting. This prevents starvation
   * without giving AI/MCP traffic interactive priority.
   */
  foregroundBurst?: number
  now?: () => number
  onSlow?: (call: BackendSlowCall) => void
}

interface SchedulerTask {
  priority: BackendSchedulerPriority
  label: string
  phase: 'queued' | 'active' | 'done'
  run?: () => unknown | Promise<unknown>
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
  queuedAt: number
  startedAt?: number
}

function cancelledError(): FlowTaskError {
  return new FlowTaskError('INTERNAL_ERROR', '后台请求已取消')
}

/**
 * Serialises database work inside the background process while letting
 * interactive renderer requests jump ahead of bulk HTTP/MCP traffic.
 *
 * Node and SQLite calls in the Core are synchronous, so fairness can only be
 * provided between operations. A single active slot guarantees a request is
 * never interrupted in the middle of a transaction; the queue then yields to
 * the event loop with setImmediate before choosing the next task.
 */
export class BackendScheduler {
  private readonly queues: Record<BackendSchedulerPriority, SchedulerTask[]> = {
    interactive: [],
    background: []
  }
  private active: SchedulerTask | null = null
  private pumpScheduled = false
  private consecutiveInteractive = 0
  private readonly idleWaiters: Array<() => void> = []
  private readonly maxQueue: number
  private readonly slowThresholdMs: number
  private readonly foregroundBurst: number
  private readonly now: () => number
  private readonly onSlow?: (call: BackendSlowCall) => void
  private readonly counters = {
    started: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    rejected: 0,
    slowCalls: 0
  }
  private maxQueued = 0
  private lastSlowCall: BackendSlowCall | null = null
  private readonly recentSlowCalls: BackendSlowCall[] = []

  constructor(options: BackendSchedulerOptions = {}) {
    this.maxQueue = Math.max(1, options.maxQueue ?? 256)
    this.slowThresholdMs = Math.max(0, options.slowThresholdMs ?? 200)
    this.foregroundBurst = Math.max(1, options.foregroundBurst ?? 8)
    this.now = options.now ?? (() => Date.now())
    this.onSlow = options.onSlow
  }

  /**
   * Queue work and resolve with its result. Signals cancel queued work only;
   * work that has already entered the atomic slot is allowed to finish.
   */
  schedule<T>(
    priority: BackendSchedulerPriority,
    label: string,
    run: () => T | Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        this.counters.cancelled += 1
        reject(cancelledError())
        return
      }
      if (this.queuedCount() >= this.maxQueue) {
        this.counters.rejected += 1
        reject(
          new FlowTaskError(
            'RATE_LIMITED',
            'FlowTask 后台请求积压过多，请稍后重试'
          )
        )
        return
      }
      const task = this.createTask(priority, label, (value) => resolve(value as T), reject, run)
      if (signal) this.attachSignal(task, signal)
      this.enqueue(task)
    })
  }

  /**
   * Acquire the single atomic slot for a transport-level request (for example
   * a Fastify request whose handler runs asynchronously after the hook). The
   * returned callback must be called exactly once when the request completes.
   */
  acquire(priority: BackendSchedulerPriority, label: string, signal?: AbortSignal): Promise<() => void> {
    return new Promise<() => void>((resolve, reject) => {
      if (signal?.aborted) {
        this.counters.cancelled += 1
        reject(cancelledError())
        return
      }
      if (this.queuedCount() >= this.maxQueue) {
        this.counters.rejected += 1
        reject(
          new FlowTaskError(
            'RATE_LIMITED',
            'FlowTask 后台请求积压过多，请稍后重试'
          )
        )
        return
      }
      let released = false
      const release = (): void => {
        if (released) return
        released = true
        this.finish(this.active!, undefined, undefined)
      }
      const task = this.createTask(priority, label, () => undefined, reject)
      if (signal) this.attachSignal(task, signal)
      // acquire-style tasks keep the slot until the caller invokes release.
      task.run = () => {
        resolve(release)
        return new Promise<never>(() => undefined)
      }
      this.enqueue(task)
    })
  }

  isBusy(): boolean {
    return this.active !== null || this.queuedCount() > 0
  }

  queuedCount(): number {
    return this.queues.interactive.length + this.queues.background.length
  }

  stats(): BackendSchedulerStats {
    return {
      active: this.active?.label ?? null,
      activePriority: this.active?.priority ?? null,
      queuedInteractive: this.queues.interactive.length,
      queuedBackground: this.queues.background.length,
      maxQueued: this.maxQueued,
      started: this.counters.started,
      completed: this.counters.completed,
      failed: this.counters.failed,
      cancelled: this.counters.cancelled,
      rejected: this.counters.rejected,
      slowCalls: this.counters.slowCalls,
      lastSlowCall: this.lastSlowCall ? { ...this.lastSlowCall } : null,
      recentSlowCalls: this.recentSlowCalls.map((call) => ({ ...call }))
    }
  }

  /** Resolves once nothing is queued or active. Primarily for tests. */
  waitForIdle(): Promise<void> {
    if (!this.isBusy()) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  private createTask(
    priority: BackendSchedulerPriority,
    label: string,
    resolve: (value: unknown) => void,
    reject: (error: unknown) => void,
    run?: () => unknown | Promise<unknown>
  ): SchedulerTask {
    return {
      priority,
      label,
      phase: 'queued',
      run,
      resolve,
      reject,
      queuedAt: this.now()
    }
  }

  private attachSignal(task: SchedulerTask, signal: AbortSignal): void {
    task.signal = signal
    task.onAbort = () => {
      if (task.phase !== 'queued') return
      const queue = this.queues[task.priority]
      const index = queue.indexOf(task)
      if (index >= 0) queue.splice(index, 1)
      task.phase = 'done'
      this.counters.cancelled += 1
      this.cleanupSignal(task)
      task.reject(cancelledError())
      this.notifyIdleIfIdle()
      if (!this.active) this.schedulePump()
    }
    signal.addEventListener('abort', task.onAbort, { once: true })
  }

  private cleanupSignal(task: SchedulerTask): void {
    if (task.signal && task.onAbort) {
      task.signal.removeEventListener('abort', task.onAbort)
    }
    task.signal = undefined
    task.onAbort = undefined
  }

  private enqueue(task: SchedulerTask): void {
    this.queues[task.priority].push(task)
    this.maxQueued = Math.max(this.maxQueued, this.queuedCount())
    this.schedulePump()
  }

  private schedulePump(): void {
    if (this.pumpScheduled) return
    this.pumpScheduled = true
    setImmediate(() => {
      this.pumpScheduled = false
      this.pump()
    })
  }

  private pickNext(): SchedulerTask | null {
    const interactive = this.queues.interactive
    const background = this.queues.background
    if (interactive.length === 0 && background.length === 0) return null
    if (interactive.length === 0) {
      this.consecutiveInteractive = 0
      return background.shift() ?? null
    }
    if (background.length === 0) {
      this.consecutiveInteractive += 1
      return interactive.shift() ?? null
    }
    if (this.consecutiveInteractive >= this.foregroundBurst) {
      this.consecutiveInteractive = 0
      return background.shift() ?? null
    }
    this.consecutiveInteractive += 1
    return interactive.shift() ?? null
  }

  private pump(): void {
    if (this.active) return
    const task = this.pickNext()
    if (!task) {
      this.notifyIdleIfIdle()
      return
    }
    task.phase = 'active'
    task.startedAt = this.now()
    this.active = task
    this.counters.started += 1
    if (!task.run) {
      this.finish(task, undefined, new FlowTaskError('INTERNAL_ERROR', '后台调度任务无效'))
      return
    }
    let result: unknown
    try {
      result = task.run()
    } catch (error) {
      this.finish(task, undefined, error)
      return
    }
    Promise.resolve(result).then(
      (value) => this.finish(task, value, undefined),
      (error) => this.finish(task, undefined, error)
    )
  }

  private finish(task: SchedulerTask, value: unknown, error: unknown): void {
    if (task.phase === 'done') return
    task.phase = 'done'
    if (this.active === task) this.active = null
    this.cleanupSignal(task)
    const duration = Math.max(0, this.now() - (task.startedAt ?? task.queuedAt))
    if (error !== undefined) this.counters.failed += 1
    else this.counters.completed += 1
    if (duration >= this.slowThresholdMs) {
      const call: BackendSlowCall = {
        label: task.label,
        priority: task.priority,
        durationMs: duration,
        at: new Date().toISOString()
      }
      this.counters.slowCalls += 1
      this.lastSlowCall = call
      this.recentSlowCalls.unshift(call)
      if (this.recentSlowCalls.length > 20) this.recentSlowCalls.length = 20
      this.onSlow?.(call)
    }
    if (error !== undefined) task.reject(error)
    else task.resolve(value)
    this.notifyIdleIfIdle()
    this.schedulePump()
  }

  private notifyIdleIfIdle(): void {
    if (this.isBusy()) return
    const waiters = this.idleWaiters.splice(0)
    for (const waiter of waiters) waiter()
  }
}
