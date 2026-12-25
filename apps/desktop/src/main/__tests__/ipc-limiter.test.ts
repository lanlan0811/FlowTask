import { describe, expect, it } from 'vitest'
import { createConcurrencyLimiter } from '../../preload/ipc-limiter'

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('渲染层 IPC 并发门', () => {
  it('最多同时放行 limit 个任务，完成后放行等待者', async () => {
    const limiter = createConcurrencyLimiter(2)
    let active = 0
    let maxActive = 0
    const releases: Array<() => void> = []
    const promises = Array.from({ length: 4 }, (_, index) =>
      limiter(
        () =>
          new Promise<number>((resolve) => {
            active += 1
            maxActive = Math.max(maxActive, active)
            releases.push(() => {
              active -= 1
              resolve(index)
            })
          })
      )
    )
    await tick()
    expect(maxActive).toBe(2)
    expect(releases).toHaveLength(2)
    releases.shift()!()
    await tick()
    expect(releases).toHaveLength(2)
    expect(maxActive).toBe(2)
    while (releases.length > 0) {
      releases.shift()!()
      await tick()
    }
    await expect(Promise.all(promises)).resolves.toEqual([0, 1, 2, 3])
  })

  it('任务抛错也会释放并发槽位', async () => {
    const limiter = createConcurrencyLimiter(1)
    await expect(
      limiter(async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    await expect(limiter(async () => 'ok')).resolves.toBe('ok')
  })
})
