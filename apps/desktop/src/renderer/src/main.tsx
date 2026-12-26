import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HashRouter } from 'react-router-dom'
import type { AppPreferences } from '@flowtask/contracts'
import '@xyflow/react/dist/style.css'
import './styles/global.css'
import './styles/canvas.css'
import './styles/appearance.css'
import App from './App'
import { UpdaterProvider } from './hooks/useUpdater'
import { NORMAL_QUERY_CACHE_POLICY } from './lib/memory-tier'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: NORMAL_QUERY_CACHE_POLICY.staleTime,
      // Keep queried route data around for back-navigation so returning to a
      // page shows the cached content immediately while a background refresh
      // runs. Garbage collection still bounds the cache.
      gcTime: NORMAL_QUERY_CACHE_POLICY.gcTime,
      retry: 1,
      refetchOnWindowFocus: false
    }
  }
})

// 只读诊断句柄：供本机验收脚本读取查询缓存规模（不暴露 IPC、不接受写操作）。
;(window as unknown as { __flowtaskQueryClient?: QueryClient }).__flowtaskQueryClient = queryClient

const root = document.getElementById('root')
if (!root) throw new Error('未找到渲染根节点')
const rootElement = root

async function renderApplication(): Promise<void> {
  // Read the small local appearance snapshot before the first React paint.
  // It comes straight from main-process config.json and never waits for Core.
  let bootstrapPreferences: AppPreferences | null = null
  try {
    bootstrapPreferences = await window.flowtask.appearance.bootstrap()
  } catch {
    // Use built-in defaults when the snapshot is unavailable; settings will restore later.
  }
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <HashRouter>
          <UpdaterProvider>
            <App bootstrapPreferences={bootstrapPreferences} />
          </UpdaterProvider>
        </HashRouter>
      </QueryClientProvider>
    </React.StrictMode>
  )
}

void renderApplication()
