import { useEffect, useState } from 'react'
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
import { DshPluginPage } from '@/pages/DshPluginPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { CognitivePage } from '@/pages/CognitivePage'
import { DeliveryGatePage } from '@/pages/DeliveryGatePage'
import { UpdateDialog } from '@/components/updater/UpdateDialog'
import { TaskFormDialog } from '@/components/tasks/TaskFormDialog'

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
  const [newTask, setNewTask] = useState<{ parentId: string | null } | null>(null)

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
    window.flowtask.events.onOpenCognitive((sessionId) => {
      navigate(`/cognitive?session=${encodeURIComponent(sessionId)}`)
    })
  }, [navigate, queryClient])

  return (
    <div className="ft-app">
      <Sidebar onNewTask={() => setNewTask({ parentId: null })} />
      <main className="ft-main">
        <AppTopbar />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Routes>
            <Route path="/" element={<Navigate to="/tasks" replace />} />
            <Route
              path="/tasks"
              element={<TasksLayout onNewTask={(parentId) => setNewTask({ parentId })} />}
            >
              <Route index element={<TasksOverview />} />
              <Route path=":taskId" element={<TaskDetailPage />} />
            </Route>
            <Route path="/brainstorms" element={<BrainstormsPage />} />
            <Route path="/cognitive" element={<CognitivePage />} />
            <Route path="/delivery-gate" element={<DeliveryGatePage />} />
            <Route path="/brainstorms/:brainstormId" element={<BrainstormCanvasPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/logs" element={<LogsPage />} />
            <Route path="/mcp" element={<McpConfigPage />} />
            <Route path="/dsh-plugin" element={<DshPluginPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </div>
      </main>
      <TaskFormDialog
        open={Boolean(newTask)}
        onOpenChange={(open) => {
          if (!open) setNewTask(null)
        }}
        mode="create"
        parentId={newTask?.parentId ?? null}
        onCreated={(task) => {
          setNewTask(null)
          navigate(`/tasks/${task.id}`)
        }}
      />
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
