/**
 * Small bounded concurrency limiter for renderer→main IPC. Queries may fire in
 * bursts (page mount, filters, event refresh); the cap keeps the main process
 * responsive without dropping work.
 */
export function createConcurrencyLimiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  const limit = Math.max(1, Math.floor(max))
  let active = 0
  const waiters: Array<() => void> = []

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      await new Promise<void>((resolve) => waiters.push(resolve))
    } else {
      active += 1
    }
    try {
      return await task()
    } finally {
      const next = waiters.shift()
      if (next) next()
      else active -= 1
    }
  }
}
