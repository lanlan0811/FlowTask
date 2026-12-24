import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HashRouter } from 'react-router-dom'
import '@xyflow/react/dist/style.css'
import './styles/global.css'
import './styles/canvas.css'
import './styles/appearance.css'
import App from './App'
import { UpdaterProvider } from './hooks/useUpdater'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 4000,
      retry: 1,
      refetchOnWindowFocus: false
    }
  }
})

const root = document.getElementById('root')
if (!root) throw new Error('未找到渲染根节点')

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <UpdaterProvider>
          <App />
        </UpdaterProvider>
      </HashRouter>
    </QueryClientProvider>
  </React.StrictMode>
)
