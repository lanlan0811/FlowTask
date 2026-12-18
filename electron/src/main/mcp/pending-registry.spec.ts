import { PendingRequestRegistry } from './pending-registry'

describe('PendingRequestRegistry 并发响应注册表', () => {
  test('并发请求即使原始 JSON-RPC id 相同也能按内部 key 区分', () => {
    const timedOut: string[] = []
    const registry = new PendingRequestRegistry<{ client: string }>(
      1000,
      (entry) => timedOut.push(entry.key)
    )

    const resolved: string[] = []
    const key1 = registry.register(1, { client: 'A' }, () => resolved.push('A'))
    const key2 = registry.register(1, { client: 'B' }, () => resolved.push('B'))
    expect(key1).not.toBe(key2)

    const entry2 = registry.take(key2)
    expect(entry2?.originalId).toBe(1)
    expect(entry2?.context.client).toBe('B')
    entry2?.resolve({ timedOut: false })

    const entry1 = registry.take(key1)
    expect(entry1?.context.client).toBe('A')
    entry1?.resolve({ timedOut: false })

    expect(resolved).toEqual(['B', 'A'])
    expect(registry.size).toBe(0)
    expect(timedOut).toEqual([])
    registry.clear()
  })

  test('take 后再次 take 返回 null；超时会回调并自动清理', async () => {
    const timedOutKeys: string[] = []
    const registry = new PendingRequestRegistry<null>(20, (entry) => {
      timedOutKeys.push(entry.key)
      entry.resolve({ timedOut: true })
    })

    const key = registry.register(7, null)
    expect(registry.take(key)).not.toBeNull()
    expect(registry.take(key)).toBeNull()

    let timedOut = false
    const key2 = registry.register(
      8,
      null,
      (result) => {
        timedOut = result.timedOut
      }
    )
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(timedOut).toBe(true)
    expect(timedOutKeys).toEqual([key2])
    expect(registry.size).toBe(0)
    expect(registry.take(key2)).toBeNull()
  })
})
