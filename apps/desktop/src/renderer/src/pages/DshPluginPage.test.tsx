// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DshPluginPage } from './DshPluginPage'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

function info() {
  return {
    pluginVersion: '2.6.0',
    enginesDsh: null,
    bridgeRunning: true,
    clients: []
  }
}

function desktop(overrides: Record<string, unknown> = {}) {
  return {
    state: 'ready',
    pluginState: 'current',
    canInstall: false,
    desktopVersion: '0.3.0',
    installedVersion: '2.6.0',
    reason: null,
    ...overrides
  }
}

function mount(
  dsh: { info?: unknown; desktopStatus?: unknown; installPlugin?: unknown } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  const infoFn = vi.fn().mockResolvedValue(dsh.info ?? info())
  const desktopFn = vi.fn().mockResolvedValue(dsh.desktopStatus ?? desktop())
  const installFn = vi.fn().mockResolvedValue(desktop({ canInstall: false }))
  window.flowtask = {
    dsh: {
      info: infoFn,
      desktopStatus: desktopFn,
      installPlugin: installFn,
      createPairing: vi.fn(),
      revokeClient: vi.fn()
    }
  } as unknown as typeof window.flowtask
  render(
    <QueryClientProvider client={queryClient}>
      <DshPluginPage />
    </QueryClientProvider>
  )
  return { infoFn, desktopFn, installFn, queryClient }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('DshPluginPage 状态与动作边界', () => {
  it('已安装且 current 时不提供重复安装，只显示已启用和无需再次安装', async () => {
    mount()
    expect((await screen.findByTestId('dsh-install-success')).textContent).toContain('已安装并启用')
    expect(screen.queryByTestId('dsh-install-button')).toBeNull()
    expect(screen.getByText(/无需再次安装/)).toBeTruthy()
    expect(screen.getByTestId('dsh-version-policy').textContent).toContain('不声明 DSH 版本范围')
    expect(screen.getByTestId('dsh-version-policy').textContent).not.toContain('null')
  })

  it('outdated 时显示一键更新并调用真实安装 IPC', async () => {
    const user = userEvent.setup()
    const { installFn } = mount({
      desktopStatus: desktop({
        pluginState: 'outdated',
        canInstall: true,
        installedVersion: '2.5.9'
      })
    })
    expect((await screen.findByTestId('dsh-install-button')).textContent).toContain(
      '一键更新到 2.6.0'
    )
    await user.click(screen.getByTestId('dsh-install-button'))
    await waitFor(() => expect(installFn).toHaveBeenCalledTimes(1))
    expect(toast.success).toHaveBeenCalledWith('DSH 插件已安装并启用')
  })

  it('状态不可安装时不显示安装按钮并显示原因', async () => {
    mount({
      desktopStatus: desktop({
        state: 'unavailable',
        pluginState: 'missing',
        canInstall: false,
        reason: '未找到唯一可用的 DSH Desktop 安装'
      })
    })
    expect(await screen.findByText('暂时无法一键安装')).toBeTruthy()
    expect(screen.getByText('未找到唯一可用的 DSH Desktop 安装')).toBeTruthy()
    expect(screen.queryByTestId('dsh-install-button')).toBeNull()
  })

  it('info 读取失败显示错误和重试入口，重试会重新读取', async () => {
    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    })
    const infoFn = vi
      .fn()
      .mockRejectedValueOnce(new Error('IPC 已断开'))
      .mockResolvedValue(info())
    window.flowtask = {
      dsh: {
        info: infoFn,
        desktopStatus: vi.fn().mockResolvedValue(desktop()),
        installPlugin: vi.fn(),
        createPairing: vi.fn(),
        revokeClient: vi.fn()
      }
    } as unknown as typeof window.flowtask
    render(
      <QueryClientProvider client={queryClient}>
        <DshPluginPage />
      </QueryClientProvider>
    )
    expect(await screen.findByText('DSH 插件安装信息读取失败')).toBeTruthy()
    expect(screen.getByText('IPC 已断开')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(infoFn).toHaveBeenCalledTimes(2))
    expect(await screen.findByTestId('dsh-install-success')).toBeTruthy()
  })
})
