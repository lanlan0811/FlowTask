import { useQuery } from '@tanstack/react-query'

export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => window.flowtask.settings.get(),
    staleTime: 15_000
  })
}
