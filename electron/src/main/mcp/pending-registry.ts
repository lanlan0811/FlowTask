export type JsonRpcId = string | number

export interface PendingRequestEntry<TContext> {
  key: string
  originalId: JsonRpcId
  context: TContext
  resolve: (result: { timedOut: boolean }) => void
  timer: NodeJS.Timeout
}

/**
 * 并发的 JSON-RPC 待响应请求注册表
 *
 * 每次请求分配唯一内部 key 并改写转发消息 id，响应到达时按内部 key 精确匹配并还原原始 id，
 * 避免多个并发请求（即使客户端使用相同 JSON-RPC id）互相覆盖。
 */
export class PendingRequestRegistry<TContext = unknown> {
  private readonly entries = new Map<string, PendingRequestEntry<TContext>>()
  private seq = 0
  private readonly prefix: string

  constructor(
    private readonly timeoutMs: number,
    private readonly onTimeout: (entry: PendingRequestEntry<TContext>) => void,
    prefix?: string
  ) {
    this.prefix = prefix || `__flowtask_internal_${process.pid}_${Date.now()}_`
  }

  register(
    originalId: JsonRpcId,
    context: TContext,
    resolve: (result: { timedOut: boolean }) => void = () => {}
  ): string {
    const key = `${this.prefix}${++this.seq}`
    const entry: PendingRequestEntry<TContext> = {
      key,
      originalId,
      context,
      resolve,
      timer: setTimeout(() => {
        if (!this.entries.delete(key)) return
        this.onTimeout(entry)
      }, this.timeoutMs)
    }
    this.entries.set(key, entry)
    return key
  }

  /** 取出并移除一个待响应请求（清理定时器），未找到返回 null */
  take(key: string): PendingRequestEntry<TContext> | null {
    const entry = this.entries.get(key)
    if (!entry) return null
    this.entries.delete(key)
    clearTimeout(entry.timer)
    return entry
  }

  remove(key: string): boolean {
    const entry = this.entries.get(key)
    if (!entry) return false
    this.entries.delete(key)
    clearTimeout(entry.timer)
    return true
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      clearTimeout(entry.timer)
    }
    this.entries.clear()
  }

  get size(): number {
    return this.entries.size
  }
}
