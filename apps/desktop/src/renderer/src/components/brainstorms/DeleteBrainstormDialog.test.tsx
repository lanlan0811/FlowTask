// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Brainstorm } from '@flowtask/contracts'
import { DeleteBrainstormDialog } from './DeleteBrainstormDialog'

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn()
}))

vi.mock('sonner', () => ({ toast }))

function storm(overrides: Partial<Brainstorm> = {}): Brainstorm {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: '待删风暴',
    seedIdea: '种子',
    stage: 'idea',
    status: 'active',
    forkedFromVersionId: null,
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
    revision: 7,
    nodeCount: 1,
    acceptedRequirementCount: 0,
    pendingProposalCount: 0,
    latestVersionNo: null,
    ...overrides
  }
}

function mount(target: Brainstorm | null, callbacks: { onClose?: () => void; onDeleted?: (value: Brainstorm) => void } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  const onClose = callbacks.onClose ?? vi.fn()
  const onDeleted = callbacks.onDeleted ?? vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <DeleteBrainstormDialog storm={target} onClose={onClose} onDeleted={onDeleted} />
    </QueryClientProvider>
  )
  return { queryClient, onClose, onDeleted }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('DeleteBrainstormDialog', () => {
  it('用已读取的 revision 请求删除，成功先返回列表再刷新风暴/任务查询族', async () => {
    const user = userEvent.setup()
    const target = storm()
    const del = vi.fn().mockResolvedValue({ id: target.id, deletedAt: '2026-12-26T00:01:00.000Z' })
    window.flowtask = { brainstorm: { delete: del } } as unknown as typeof window.flowtask
    const { queryClient, onClose, onDeleted } = mount(target)
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.getByText(/界面不提供恢复/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '确认删除' }))

    await waitFor(() =>
      expect(del).toHaveBeenCalledWith({ brainstormId: target.id, expectedRevision: 7 })
    )
    expect(onDeleted).toHaveBeenCalledWith(target)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const keys = invalidate.mock.calls.map((call) => JSON.stringify(call[0]))
    for (const prefix of ['brainstorms', 'brainstorm', 'logs', 'tasks', 'task']) {
      expect(keys.some((key) => key?.includes(prefix))).toBe(true)
    }
  })

  it('请求失败时保留记录与对话框并报告错误，不调用删除成功回调', async () => {
    const user = userEvent.setup()
    const target = storm()
    window.flowtask = {
      brainstorm: { delete: vi.fn().mockRejectedValue(new Error('修订号已过期')) }
    } as unknown as typeof window.flowtask
    const { onClose, onDeleted } = mount(target)

    await user.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error.mock.calls[0]?.[0]).toContain('修订号已过期')
    expect(onDeleted).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
  })

  it('请求进行中禁用确认按钮，不能重复提交', async () => {
    const user = userEvent.setup()
    let resolve!: (value: { id: string; deletedAt: string }) => void
    const target = storm()
    const pending = new Promise<{ id: string; deletedAt: string }>((done) => {
      resolve = done
    })
    const del = vi.fn().mockReturnValue(pending)
    window.flowtask = { brainstorm: { delete: del } } as unknown as typeof window.flowtask
    mount(target)

    await user.click(screen.getByRole('button', { name: '确认删除' }))
    const busy = screen.getByRole('button', { name: '正在删除…' }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    await user.click(busy)
    expect(del).toHaveBeenCalledTimes(1)
    resolve({ id: target.id, deletedAt: '2026-12-26T00:01:00.000Z' })
    await waitFor(() => expect(del).toHaveBeenCalledTimes(1))
  })
})
