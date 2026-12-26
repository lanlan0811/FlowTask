// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AppTopbar } from './AppTopbar'
import { Sidebar } from './Sidebar'

const settingsState = vi.hoisted(() => ({
  data: { serverRunning: true, actualPort: 3123, configuredPort: 3123 } as Record<string, unknown>
}))

vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => settingsState
}))

function task(id: string, status: string, children: unknown[] = []) {
  return { id, title: `任务-${id}`, status, children }
}

function mountSidebar() {
  let tree = [task('root-a', 'pending', [task('child-a', 'completed')]), task('root-b', 'completed')]
  const listBrainstorms = vi.fn().mockResolvedValue({
    items: [
      { id: 's1', status: 'active' },
      { id: 's2', status: 'archived' }
    ],
    nextCursor: null
  })
  const listCognitive = vi.fn().mockResolvedValue({ items: [], nextCursor: null })
  window.flowtask = {
    tasks: { tree: vi.fn().mockImplementation(async () => tree) },
    brainstorm: { list: listBrainstorms },
    cognitive: { list: listCognitive }
  } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  })
  const onNewTask = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/tasks']}>
        <Sidebar onNewTask={onNewTask} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return {
    queryClient,
    onNewTask,
    setTree: (next: typeof tree) => {
      tree = next
    }
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('侧栏计数与导航入口', () => {
  it('只显示未结束工作的计数，数据收尾后计数消失', async () => {
    const { queryClient, setTree } = mountSidebar()
    await waitFor(() =>
      expect(screen.getByTestId('nav-tasks-count').textContent).toBe('1')
    )
    expect(screen.getByTestId('nav-brainstorms-count').textContent).toBe('1')
    expect(screen.queryByTestId('nav-cognitive-count')).toBeNull()

    setTree([task('root-a', 'completed', [task('child-a', 'completed')])])
    await queryClient.invalidateQueries({ queryKey: ['tasks', 'tree'] })
    await waitFor(() => expect(screen.queryByTestId('nav-tasks-count')).toBeNull())
  })

  it('新建任务入口与全部导航链接可用，包含新增任务回调', async () => {
    const user = userEvent.setup()
    const { onNewTask } = mountSidebar()
    await user.click(screen.getByTestId('sidebar-new-task'))
    expect(onNewTask).toHaveBeenCalledTimes(1)
    for (const href of ['/tasks', '/brainstorms', '/logs', '/settings', '/dsh-plugin']) {
      expect(document.querySelector(`a[href="${href}"]`)).toBeTruthy()
    }
    expect(screen.getByRole('navigation', { name: '主导航' })).toBeTruthy()
  })

  it('顶栏通知日志和设置入口使用正确地址', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    window.flowtask = {
      tasks: { tree: vi.fn().mockResolvedValue([]) },
      brainstorm: { list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) }
    } as unknown as typeof window.flowtask
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/tasks']}>
          <AppTopbar />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expect(screen.getByRole('link', { name: '通知日志' }).getAttribute('href')).toBe(
      '/logs?tab=notifications'
    )
    expect(screen.getByTitle('本机用户 · 打开设置').getAttribute('href')).toBe('/settings')
    expect(screen.getByText('本地服务 · 127.0.0.1:3123')).toBeTruthy()
  })
})
