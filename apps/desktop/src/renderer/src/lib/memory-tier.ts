import type { QueryClient } from '@tanstack/react-query'

export const NORMAL_QUERY_CACHE_POLICY = { staleTime: 4_000, gcTime: 30 * 60_000 } as const
export const LOW_MEMORY_QUERY_CACHE_POLICY = { staleTime: 8_000, gcTime: 2 * 60_000 } as const

/**
 * Apply the 2GB low-memory cache policy to defaults and already-created
 * queries. Functionality is unchanged; only refresh/cache lifetime shrinks.
 */
export function applyMemoryTier(queryClient: QueryClient, lowMemoryTier: boolean): void {
  const policy = lowMemoryTier ? LOW_MEMORY_QUERY_CACHE_POLICY : NORMAL_QUERY_CACHE_POLICY
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    queries: {
      ...queryClient.getDefaultOptions().queries,
      ...policy
    }
  })
  for (const query of queryClient.getQueryCache().getAll()) {
    query.setOptions({ ...query.options, ...policy })
  }
}

/**
 * Bound the query cache after memory pressure: only idle, unobserved queries
 * are dropped, oldest data first. Observed/current pages and in-flight fetches
 * are never touched.
 */
export function trimQueryCache(queryClient: QueryClient, maxEntries = 200): number {
  const queries = queryClient.getQueryCache().getAll()
  if (queries.length <= maxEntries) return 0
  const removable = queries
    .filter(
      (query) =>
        query.getObserversCount() === 0 && query.state.fetchStatus !== 'fetching'
    )
    .sort((left, right) => left.state.dataUpdatedAt - right.state.dataUpdatedAt)
  let removed = 0
  for (const query of removable) {
    if (queries.length - removed <= maxEntries) break
    queryClient.removeQueries({ queryKey: query.queryKey, exact: true })
    removed += 1
  }
  return removed
}
