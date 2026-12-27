// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TemplateApplyDialog } from './TemplateApplyDialog'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const template = {
  id: '22222222-2222-4222-8222-222222222222',
  name: '发布模板',
  description: '',
  definition: {
    title: '发布',
    description: '',
    priority: 'medium' as const,
    blockDeep: false,
    acceptanceCriteria: [],
    children: []
  },
  nodeCount: 2,
  builtIn: false,
  createdAt: '2026-12-26T00:00:00.000Z',
  updatedAt: '2026-12-26T00:00:00.000Z'
}

const builtInTemplate = {
  ...template,
  id: '33333333-3333-4333-8333-333333333333',
  name: '内置发布检查',
  builtIn: true
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

function mount(
  listResult: unknown,
  apply = vi.fn(),
  options: { defaultTemplateId?: string | null } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  const onOpenChange = vi.fn()
  window.flowtask = {
    templates: { list: vi.fn().mockResolvedValue(listResult), apply }
  } as unknown as typeof window.flowtask
  render(
    <QueryClientProvider client={queryClient}>
      <TemplateApplyDialog
        open
        onOpenChange={onOpenChange}
        tree={[]}
        defaultTemplateId={options.defaultTemplateId}
      />
    </QueryClientProvider>
  )
  return { queryClient, onOpenChange, apply }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('TemplateApplyDialog', () => {
  it('空模板库显示出口说明且不能提交', async () => {
    mount({ items: [], nextCursor: null })
    await screen.findByText(/还没有模板/)
    expect((screen.getByTestId('template-apply-submit') as HTMLButtonElement).disabled).toBe(true)
  })

  it('选择模板并应用后调用工作区 API、关闭对话框并显示创建数量', async () => {
    const user = userEvent.setup()
    const apply = vi.fn().mockResolvedValue({
      templateId: template.id,
      rootTaskIds: ['root'],
      createdTaskIds: ['a', 'b']
    })
    const { onOpenChange } = mount({ items: [template], nextCursor: null }, apply)
    await screen.findByTestId('template-select')
    await user.click(screen.getByTestId('template-select'))
    await user.click(await screen.findByRole('option', { name: /发布模板/ }))
    await user.click(screen.getByTestId('template-apply-submit'))

    await waitFor(() =>
      expect(apply).toHaveBeenCalledWith({ templateId: template.id, parentTaskId: null })
    )
    expect(toast.success).toHaveBeenCalledWith('模板已应用，新建 2 个任务')
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('应用失败显示错误并保留对话框供重试', async () => {
    const user = userEvent.setup()
    const apply = vi.fn().mockRejectedValue(new Error('模板数据损坏'))
    const { onOpenChange } = mount({ items: [template], nextCursor: null }, apply)
    await screen.findByTestId('template-select')
    await user.click(screen.getByTestId('template-select'))
    await user.click(await screen.findByRole('option', { name: /发布模板/ }))
    await user.click(screen.getByTestId('template-apply-submit'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error.mock.calls[0]?.[0]).toContain('模板数据损坏')
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('接收具体模板并预选内置模板，无需再次选择即可应用', async () => {
    const user = userEvent.setup()
    const apply = vi.fn().mockResolvedValue({
      templateId: builtInTemplate.id,
      rootTaskIds: ['root'],
      createdTaskIds: ['a']
    })
    mount({ items: [template, builtInTemplate], nextCursor: null }, apply, {
      defaultTemplateId: builtInTemplate.id
    })
    const trigger = await screen.findByTestId('template-select')
    await waitFor(() => expect(trigger.textContent).toContain('内置发布检查'))
    expect(trigger.textContent).toContain('内置')
    const submit = screen.getByTestId('template-apply-submit') as HTMLButtonElement
    expect(submit.disabled).toBe(false)
    await user.click(submit)

    await waitFor(() =>
      expect(apply).toHaveBeenCalledWith({
        templateId: builtInTemplate.id,
        parentTaskId: null
      })
    )
    expect(toast.success).toHaveBeenCalledWith('模板已应用，新建 1 个任务')
  })
})
