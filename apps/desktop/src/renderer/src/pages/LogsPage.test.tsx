// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { LogsPage } from './LogsPage'

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location-probe">{location.search}</output>
}

function mount(
  initialEntry: string,
  notificationPage: unknown = { items: [], nextCursor: null },
  taskTree: unknown[] = []
) {
  const audit = vi.fn().mockResolvedValue({ items: [], nextCursor: null })
  const integrations = vi.fn().mockResolvedValue({ items: [], nextCursor: null })
  const notifications = vi.fn().mockResolvedValue(notificationPage)
  window.flowtask = {
    logs: { audit, integrations, notifications },
    tasks: { tree: vi.fn().mockResolvedValue(taskTree) }
  } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LogsPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { audit, integrations, notifications, queryClient }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('LogsPage 筛选地址状态', () => {
  it('从 URL 恢复审计筛选并传给真实查询，刷新后仍保留草稿', async () => {
    const { audit } = mount(
      '/logs?tab=audit&auditAction=task.update&auditEntityType=task&auditSource=mcp'
    )
    await screen.findByText('没有操作日志')
    await waitFor(() =>
      expect(audit).toHaveBeenCalledWith({
        limit: 50,
        summaryOnly: true,
        action: 'task.update',
        entityType: 'task',
        source: 'mcp'
      })
    )
    expect((screen.getByLabelText('操作动作') as HTMLInputElement).value).toBe('task.update')
    expect((screen.getByLabelText('实体类型') as HTMLInputElement).value).toBe('task')
    expect((screen.getByLabelText('来源') as HTMLSelectElement).value).toBe('mcp')
  })

  it('应用筛选只写入非空 URL 参数，清空后从地址和查询中移除', async () => {
    const user = userEvent.setup()
    const { audit } = mount('/logs?auditAction=old.action')
    await screen.findByText('没有操作日志')

    fireEvent.change(screen.getByLabelText('操作动作'), {
      target: { value: 'task.acceptance.submit' }
    })
    fireEvent.change(screen.getByLabelText('实体类型'), { target: { value: 'task' } })
    fireEvent.change(screen.getByLabelText('来源'), { target: { value: 'ui' } })
    await user.click(screen.getByTestId('log-audit-apply'))

    await waitFor(() =>
      expect(screen.getByTestId('location-probe').textContent).toContain(
        'auditAction=task.acceptance.submit'
      )
    )
    expect(screen.getByTestId('location-probe').textContent).toContain('auditEntityType=task')
    expect(screen.getByTestId('location-probe').textContent).toContain('auditSource=ui')
    expect(screen.getByTestId('location-probe').textContent).not.toContain('old.action')
    await waitFor(() =>
      expect(audit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'task.acceptance.submit',
          entityType: 'task',
          source: 'ui'
        })
      )
    )

    await user.click(screen.getByRole('button', { name: '清空' }))
    await waitFor(() =>
      expect(screen.getByTestId('location-probe').textContent).not.toContain('auditAction')
    )
    expect(screen.getByTestId('location-probe').textContent).not.toContain('auditSource')
  })

  it('日志标签支持方向键切换并把焦点移到新标签', async () => {
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0)
      return 1
    }) as typeof window.requestAnimationFrame
    const { integrations } = mount('/logs')
    await screen.findByText('没有操作日志')
    const auditTab = screen.getByRole('tab', { name: /操作日志/ })
    auditTab.focus()
    fireEvent.keyDown(auditTab, { key: 'ArrowRight' })
    await waitFor(() =>
      expect(screen.getByTestId('location-probe').textContent).toContain('tab=integrations')
    )
    const integrationTab = screen.getByRole('tab', { name: /外部调用/ })
    expect(integrationTab.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(integrationTab)
    await waitFor(() => expect(integrations).toHaveBeenCalled())
  })

  it('通知日志展示 FCVM 升级提醒的标题、正文、类型徽标与任务/会话入口', async () => {
    const { notifications } = mount('/logs?tab=notifications', {
      items: [
        {
          id: '40000000-0000-4000-8000-000000000401',
          taskId: '10000000-0000-4000-8000-000000000401',
          sessionId: '20000000-0000-4000-8000-000000000401',
          kind: 'cognitive_escalation',
          title: 'FCVM 需要人工介入',
          body: '「目标任务」等待人工确认',
          dueAt: null,
          firedAt: '2026-01-01T00:00:00.000Z',
          sourceEventId: '30000000-0000-4000-8000-000000000401'
        }
      ],
      nextCursor: null
    })
    await screen.findByText('FCVM 需要人工介入')
    expect(screen.getAllByText('FCVM 升级提醒').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/等待人工确认/)).toBeTruthy()
    expect(screen.getByRole('link', { name: '查看任务' }).getAttribute('href')).toContain('/tasks/')
    expect(screen.getByRole('link', { name: '查看会话' }).getAttribute('href')).toContain(
      'session=20000000-0000-4000-8000-000000000401'
    )
    await waitFor(() => expect(notifications).toHaveBeenCalledWith({ limit: 50 }))
  })

  it('通知筛选按 kind 与 task 写入 URL 并从 URL 恢复后传给真实查询', async () => {
    const user = userEvent.setup()
    const taskId = '10000000-0000-4000-8000-000000000402'
    const taskTree = [{ id: taskId, title: '用于通知筛选的根任务', children: [] }]
    const { notifications } = mount('/logs?tab=notifications', undefined, taskTree)
    await screen.findByText('没有通知日志')
    await user.selectOptions(screen.getByLabelText('通知类型'), 'cognitive_escalation')
    await user.selectOptions(screen.getByLabelText('关联任务'), taskId)
    await user.click(screen.getByTestId('log-notification-apply'))
    await waitFor(() =>
      expect(screen.getByTestId('location-probe').textContent).toContain(
        'noteKind=cognitive_escalation'
      )
    )
    expect(screen.getByTestId('location-probe').textContent).toContain(`noteTask=${taskId}`)
    await waitFor(() =>
      expect(notifications).toHaveBeenLastCalledWith({
        limit: 50,
        kind: 'cognitive_escalation',
        taskId
      })
    )
    expect((screen.getByLabelText('通知类型') as HTMLSelectElement).value).toBe(
      'cognitive_escalation'
    )
    expect((screen.getByLabelText('关联任务') as HTMLSelectElement).value).toBe(taskId)
    await user.click(screen.getByRole('button', { name: '清空' }))
    await waitFor(() =>
      expect(screen.getByTestId('location-probe').textContent).not.toContain('noteKind')
    )
    expect(screen.getByTestId('location-probe').textContent).not.toContain('noteTask')
  })

  it('直接打开带通知筛选参数的地址时按原条件查询', async () => {
    const taskId = '10000000-0000-4000-8000-000000000403'
    const taskTree = [{ id: taskId, title: '回读任务', children: [] }]
    const { notifications } = mount(
      `/logs?tab=notifications&noteKind=due&noteTask=${taskId}`,
      undefined,
      taskTree
    )
    await screen.findByText('没有通知日志')
    expect((screen.getByLabelText('通知类型') as HTMLSelectElement).value).toBe('due')
    expect((screen.getByLabelText('关联任务') as HTMLSelectElement).value).toBe(taskId)
    await waitFor(() =>
      expect(notifications).toHaveBeenCalledWith({ limit: 50, kind: 'due', taskId })
    )
  })
})
