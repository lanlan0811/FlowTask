// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AppTopbar } from './AppTopbar'
import { Sidebar } from './Sidebar'
import { useSettings } from '@/hooks/useSettings'

const settingsState = vi.hoisted(() => ({
  data: { serverRunning: true, actualPort: 3123, configuredPort: 3123 } as Record<string, unknown>
}))

vi.mock('@/hooks/useSettings', () => ({
  useSettings: vi.fn(() => settingsState)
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
  window.localStorage.clear()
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
    for (const href of ['/tasks', '/brainstorms', '/templates', '/skills', '/logs', '/settings', '/dsh-plugin']) {
      expect(document.querySelector(`a[href="${href}"]`)).toBeTruthy()
    }
    expect(screen.getByRole('navigation', { name: '主导航' })).toBeTruthy()
  })

  it('侧栏可折叠并记住状态，折叠后保留可达入口，底部本地服务信息整块移除', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem('flowtask.sidebar.collapsed', 'corrupted')
    mountSidebar()
    const sidebar = screen.getByTestId('primary-sidebar')
    const toggle = screen.getByTestId('sidebar-collapse-toggle')
    expect(sidebar.dataset.collapsed).toBe('false')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.getAttribute('aria-controls')).toBe('ft-primary-nav')
    expect(screen.queryByText(/本地服务运行中|本地服务未运行|数据保存在本机 SQLite/)).toBeNull()

    await user.click(toggle)
    expect(sidebar.dataset.collapsed).toBe('true')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.getAttribute('aria-label')).toBe('展开侧边栏')
    expect(window.localStorage.getItem('flowtask.sidebar.collapsed')).toBe('1')
    expect(screen.getByTestId('sidebar-new-task').getAttribute('title')).toBe('新建任务')
    expect(screen.getByTestId('nav-tasks').getAttribute('aria-label')).toBe('任务')
    expect(screen.getByTestId('nav-tasks').getAttribute('title')).toBe('任务')

    cleanup()
    mountSidebar()
    const remembered = screen.getByTestId('primary-sidebar')
    expect(remembered.dataset.collapsed).toBe('true')
    expect(screen.getByTestId('sidebar-collapse-toggle').getAttribute('aria-label')).toBe('展开侧边栏')
    await user.click(screen.getByTestId('sidebar-collapse-toggle'))
    expect(remembered.dataset.collapsed).toBe('false')
    expect(window.localStorage.getItem('flowtask.sidebar.collapsed')).toBe('0')
    await user.click(screen.getByTestId('sidebar-new-task'))
    expect(screen.getAllByTestId('primary-sidebar')).toHaveLength(1)
  })

  it('侧栏不再为底部信息读取设置，折叠与展开可用键盘操作', async () => {
    const user = userEvent.setup()
    mountSidebar()
    expect(useSettings).not.toHaveBeenCalled()
    const sidebar = screen.getByTestId('primary-sidebar')
    const toggle = screen.getByTestId('sidebar-collapse-toggle')
    const navTasks = screen.getByTestId('nav-tasks')
    expect(navTasks.getAttribute('aria-label')).toBeNull()
    toggle.focus()
    expect(document.activeElement).toBe(toggle)
    await user.keyboard('{Enter}')
    expect(sidebar.dataset.collapsed).toBe('true')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(navTasks.getAttribute('aria-label')).toBe('任务')
    await user.keyboard(' ')
    expect(sidebar.dataset.collapsed).toBe('false')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(navTasks.getAttribute('aria-label')).toBeNull()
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
