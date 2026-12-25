import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import {
  applyMemoryTier,
  LOW_MEMORY_QUERY_CACHE_POLICY,
  NORMAL_QUERY_CACHE_POLICY,
  trimQueryCache
} from './memory-tier'

describe('低内存档查询策略', () => {
  it('低内存档缩短 default 与已有 query 的缓存寿命，恢复档位后还原', () => {
    const client = new QueryClient({
      defaultOptions: { queries: { ...NORMAL_QUERY_CACHE_POLICY } }
    })
    client.setQueryData(['tasks', 'tree'], { ok: true })
    const query = client.getQueryCache().find({ queryKey: ['tasks', 'tree'] })
    expect(query?.options.gcTime).toBe(NORMAL_QUERY_CACHE_POLICY.gcTime)
    applyMemoryTier(client, true)
    expect(client.getDefaultOptions().queries?.gcTime).toBe(
      LOW_MEMORY_QUERY_CACHE_POLICY.gcTime
    )
    expect(query?.options.gcTime).toBe(LOW_MEMORY_QUERY_CACHE_POLICY.gcTime)
    applyMemoryTier(client, false)
    expect(query?.options.gcTime).toBe(NORMAL_QUERY_CACHE_POLICY.gcTime)
    client.clear()
  })

  it('trimQueryCache 只按上限裁掉空闲未观察查询', () => {
    const client = new QueryClient()
    for (let i = 0; i < 5; i += 1) client.setQueryData(['cache-test', i], i)
    expect(client.getQueryCache().getAll()).toHaveLength(5)
    expect(trimQueryCache(client, 2)).toBe(3)
    expect(client.getQueryCache().getAll()).toHaveLength(2)
    expect(trimQueryCache(client, 2)).toBe(0)
    client.clear()
  })
})
