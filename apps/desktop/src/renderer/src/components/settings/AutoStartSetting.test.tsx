// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AutoStartState } from '@flowtask/contracts'
import { AutoStartSetting } from './AutoStartSetting'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

function mount(get: () => Promise<AutoStartState>, set = vi.fn()) {
  window.flowtask = { autostart: { get, set } } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <AutoStartSetting />
    </QueryClientProvider>
  )
  return { queryClient, set }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('AutoStartSetting 状态与失败不变假开', () => {
  it('读取中显示忙碌并禁用，读取完成后显示默认关闭', async () => {
    let resolve!: (state: AutoStartState) => void
    const pending = new Promise<AutoStartState>((done) => {
      resolve = done
    })
    const get = vi.fn().mockReturnValue(pending)
    mount(get)
    expect(screen.getByTestId('autostart-hint').textContent).toContain('正在读取')
    expect((screen.getByTestId('autostart-switch') as HTMLInputElement).disabled).toBe(true)

    await act(async () => resolve({ supported: true, enabled: false }))
    await waitFor(() =>
      expect(screen.getByTestId('autostart-hint').textContent).toContain('默认关闭')
    )
    expect((screen.getByTestId('autostart-switch') as HTMLInputElement).disabled).toBe(false)
    expect((screen.getByTestId('autostart-switch') as HTMLInputElement).checked).toBe(false)
  })

  it('不支持的环境显示说明并禁用开关', async () => {
    mount(vi.fn().mockResolvedValue({ supported: false, enabled: false }))
    await waitFor(() =>
      expect(screen.getByTestId('autostart-hint').textContent).toContain('仅已安装的 Windows')
    )
    expect((screen.getByTestId('autostart-switch') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByTestId('autostart-retry')).toBeNull()
  })

  it('切换时展示保存中，成功后 setQueryData 反映真实启用状态', async () => {
    let resolveSet!: (state: AutoStartState) => void
    const pending = new Promise<AutoStartState>((done) => {
      resolveSet = done
    })
    const set = vi.fn().mockReturnValue(pending)
    mount(vi.fn().mockResolvedValue({ supported: true, enabled: false }), set)
    await waitFor(() =>
      expect((screen.getByTestId('autostart-switch') as HTMLInputElement).disabled).toBe(false)
    )
    await userEvent.setup().click(screen.getByTestId('autostart-switch'))
    expect(screen.getByTestId('autostart-hint').textContent).toContain('正在保存')
    expect((screen.getByTestId('autostart-switch') as HTMLInputElement).disabled).toBe(true)
    expect(set).toHaveBeenCalledWith({ enabled: true })
    await act(async () => resolveSet({ supported: true, enabled: true }))
    await waitFor(() =>
      expect((screen.getByTestId('autostart-switch') as HTMLInputElement).checked).toBe(true)
    )
    expect(screen.getByTestId('autostart-hint').textContent).toContain('托盘静默启动')
  })

  it('开启失败显示错误并重新读取，开关保持真实关闭状态', async () => {
    const get = vi.fn().mockResolvedValue({ supported: true, enabled: false })
    const set = vi.fn().mockRejectedValue(new Error('拒绝写入启动项'))
    mount(get, set)
    await waitFor(() =>
      expect((screen.getByTestId('autostart-switch') as HTMLInputElement).disabled).toBe(false)
    )
    await userEvent.setup().click(screen.getByTestId('autostart-switch'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error.mock.calls[0]?.[0]).toContain('拒绝写入启动项')
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect((screen.getByTestId('autostart-switch') as HTMLInputElement).checked).toBe(false)
  })

  it('读取失败显示错误和重试按钮，重试后恢复真实状态', async () => {
    const get = vi
      .fn()
      .mockRejectedValueOnce(new Error('注册表不可读'))
      .mockResolvedValue({ supported: true, enabled: false })
    mount(get)
    expect(await screen.findByTestId('autostart-retry')).toBeTruthy()
    expect(screen.getByTestId('autostart-hint').textContent).toContain('读取开机自启动失败')
    expect(screen.getByTestId('autostart-hint').textContent).toContain('注册表不可读')
    expect((screen.getByTestId('autostart-switch') as HTMLInputElement).disabled).toBe(true)
    await userEvent.setup().click(screen.getByTestId('autostart-retry'))
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('autostart-retry')).toBeNull())
    expect(screen.getByTestId('autostart-hint').textContent).toContain('默认关闭')
  })
})
