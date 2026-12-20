import { useEffect } from 'react'
import { Route, Routes, useNavigate, Navigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { Sidebar } from '@/components/layout/Sidebar'
import { AppTopbar } from '@/components/layout/AppTopbar'
import { useSettings } from '@/hooks/useSettings'
import { TasksLayout } from '@/pages/tasks/TasksLayout'
import { TasksOverview } from '@/pages/tasks/TasksOverview'
import { TaskDetailPage } from '@/pages/tasks/TaskDetailPage'
import { BrainstormsPage } from '@/pages/brainstorms/BrainstormsPage'
import { BrainstormCanvasPage } from '@/pages/brainstorms/BrainstormCanvasPage'
import { TemplatesPage } from '@/pages/TemplatesPage'
import { LogsPage } from '@/pages/LogsPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { McpConfigPage } from '@/pages/McpConfigPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { CognitivePage } from '@/pages/CognitivePage'
import { UpdateDialog } from '@/components/updater/UpdateDialog'

let eventsBound = false

function applyTheme(preference: 'system' | 'light' | 'dark' | undefined): void {
  const root = document.documentElement
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const apply = () => {
    const dark = preference === 'dark' || ((!preference || preference === 'system') && media.matches)
    root.classList.toggle('dark', dark)
  }
  apply()
}

export default function App() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const settings = useSettings()

  useEffect(() => {
    const preference = settings.data?.preferences.theme
    applyTheme(preference)
    if (!preference || preference === 'system') {
      const media = window.matchMedia('(prefers-color-scheme: dark)')
      const listener = () => applyTheme('system')
      media.addEventListener('change', listener)
      return () => media.removeEventListener('change', listener)
    }
  }, [settings.data?.preferences.theme])

  useEffect(() => {
    if (eventsBound) return
    eventsBound = true
    window.flowtask.events.on(() => {
      void queryClient.invalidateQueries()
    })
    window.flowtask.events.onOpenTask((taskId) => {
      navigate(`/tasks/${taskId}`)
    })
  }, [navigate, queryClient])

  return (
    <div className="flex h-full w-full overflow-hidden bg-background text-foreground">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <AppTopbar />
        <div className="min-h-0 flex-1 overflow-hidden">
          <Routes>
            <Route path="/" element={<Navigate to="/tasks" replace />} />
            <Route path="/tasks" element={<TasksLayout />}>
              <Route index element={<TasksOverview />} />
              <Route path=":taskId" element={<TaskDetailPage />} />
            </Route>
            <Route path="/brainstorms" element={<BrainstormsPage />} />
            <Route path="/cognitive" element={<CognitivePage />} />
            <Route path="/brainstorms/:brainstormId" element={<BrainstormCanvasPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/logs" element={<LogsPage />} />
            <Route path="/mcp" element={<McpConfigPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </div>
      </main>
      <Toaster
        position="bottom-right"
        richColors
        style={{ pointerEvents: 'none' }}
        toastOptions={{ style: { pointerEvents: 'none' } }}
      />
      <UpdateDialog />
    </div>
  )
}
