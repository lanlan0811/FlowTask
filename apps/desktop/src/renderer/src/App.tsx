import { Suspense, useEffect, useRef, useState } from 'react'
import { Route, Routes, useLocation, useNavigate, Navigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { Sidebar } from '@/components/layout/Sidebar'
import { AppTopbar } from '@/components/layout/AppTopbar'
import { AppearanceProvider } from '@/appearance/AppearanceProvider'
import { LoadingState } from '@/components/common/EmptyState'
import { UpdateDialog } from '@/components/updater/UpdateDialog'
import { TaskFormDialog } from '@/components/tasks/TaskFormDialog'
import { createDomainEventInvalidator } from '@/lib/domain-events'
import { lazyRoute } from '@/lib/lazy-route'
import { RouteErrorBoundary } from '@/components/common/RouteErrorBoundary'
import { applyMemoryTier, trimQueryCache } from '@/lib/memory-tier'
import { BackendGate } from '@/components/common/BackendGate'
import type { AppPreferences } from '@flowtask/contracts'

const TasksLayout = lazyRoute(() =>
  import('@/pages/tasks/TasksLayout').then((m) => ({ default: m.TasksLayout }))
)
const TasksOverview = lazyRoute(() =>
  import('@/pages/tasks/TasksOverview').then((m) => ({ default: m.TasksOverview }))
)
const TaskDetailPage = lazyRoute(() =>
  import('@/pages/tasks/TaskDetailPage').then((m) => ({ default: m.TaskDetailPage }))
)
const BrainstormsPage = lazyRoute(() =>
  import('@/pages/brainstorms/BrainstormsPage').then((m) => ({ default: m.BrainstormsPage }))
)
const BrainstormCanvasPage = lazyRoute(() =>
  import('@/pages/brainstorms/BrainstormCanvasPage').then((m) => ({
    default: m.BrainstormCanvasPage
  }))
)
const TemplatesPage = lazyRoute(() =>
  import('@/pages/TemplatesPage').then((m) => ({ default: m.TemplatesPage }))
)
const SkillsPage = lazyRoute(() =>
  import('@/pages/SkillsPage').then((m) => ({ default: m.SkillsPage }))
)
const LogsPage = lazyRoute(() => import('@/pages/LogsPage').then((m) => ({ default: m.LogsPage })))
const SettingsPage = lazyRoute(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
)
const McpConfigPage = lazyRoute(() =>
  import('@/pages/McpConfigPage').then((m) => ({ default: m.McpConfigPage }))
)
const DshPluginPage = lazyRoute(() =>
  import('@/pages/DshPluginPage').then((m) => ({ default: m.DshPluginPage }))
)
const DshPluginDetailPage = lazyRoute(() =>
  import('@/pages/DshPluginDetailPage').then((m) => ({ default: m.DshPluginDetailPage }))
)
const NotFoundPage = lazyRoute(() =>
  import('@/pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
)
const CognitivePage = lazyRoute(() =>
  import('@/pages/CognitivePage').then((m) => ({ default: m.CognitivePage }))
)
const DeliveryGatePage = lazyRoute(() =>
  import('@/pages/DeliveryGatePage').then((m) => ({ default: m.DeliveryGatePage }))
)

let eventsBound = false

function AppShell() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const memoryStatus = useQuery({
    queryKey: ['memory', 'status'],
    queryFn: () => window.flowtask.memory.status({}),
    staleTime: 30_000,
    refetchInterval: 60_000
  })
  const [newTask, setNewTask] = useState<{ parentId: string | null } | null>(null)
  const invalidatorRef = useRef<ReturnType<typeof createDomainEventInvalidator> | null>(null)

  useEffect(() => {
    applyMemoryTier(queryClient, memoryStatus.data?.lowMemoryTier === true)
  }, [queryClient, memoryStatus.data?.lowMemoryTier])

  useEffect(() => {
    if (eventsBound) return
    eventsBound = true
    const invalidator = createDomainEventInvalidator(queryClient)
    invalidatorRef.current = invalidator
    window.flowtask.events.on((event) => invalidator.push(event))
    if (typeof window.flowtask.events.onMemoryOptimize === 'function') {
      window.flowtask.events.onMemoryOptimize((event) => {
        if (event.phase !== 'requested') return
        window.dispatchEvent(new Event('flowtask:memory-pressure'))
        queryClient.removeQueries({
          predicate: (query) =>
            query.getObserversCount() === 0 &&
            query.state.fetchStatus !== 'fetching'
        })
        trimQueryCache(queryClient)
      })
    }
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
          <RouteErrorBoundary resetKey={`${location.pathname}${location.search}`}>
          <Suspense
            fallback={
              <div className="ft-content h-full">
                <LoadingState label="正在打开页面…" />
              </div>
            }
          >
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
            <Route path="/skills" element={<SkillsPage />} />
            <Route path="/logs" element={<LogsPage />} />
            <Route path="/mcp" element={<McpConfigPage />} />
            <Route path="/dsh-plugin" element={<DshPluginPage />} />
            <Route path="/dsh-plugin/:pluginId" element={<DshPluginDetailPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </Suspense>
          </RouteErrorBoundary>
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

export default function App({
  bootstrapPreferences = null
}: {
  bootstrapPreferences?: AppPreferences | null
} = {}) {
  return (
    <AppearanceProvider bootstrap={bootstrapPreferences}>
      <BackendGate>
        <AppShell />
      </BackendGate>
    </AppearanceProvider>
  )
}
