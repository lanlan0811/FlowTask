// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { DshDesktopCatalogStatus, DshPluginStatus } from '@flowtask/contracts'
import { DshPluginPage } from './DshPluginPage'
import { DshPluginDetailPage } from './DshPluginDetailPage'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

function info() {
  return {
    pluginVersion: '2.7.13',
    enginesDsh: null,
    bridgeRunning: true,
    clients: []
  }
}

function plugin(
  id: 'brainstorm' | 'visualizer',
  overrides: Partial<DshPluginStatus> = {}
): DshPluginStatus {
  return {
    id,
    packageName: id === 'brainstorm' ? 'flowtask-brainstorm-dsh' : 'flowtask-visualizer-dsh',
    title: id === 'brainstorm' ? 'FlowTask 头脑风暴' : 'DSH Visualizer',
    description: id === 'brainstorm' ? '头脑风暴工作台' : '执行过程可视化',
    capabilities: id === 'brainstorm' ? ['FlowTask 画布桥', '本地配对'] : ['实时执行监控', '历史回放', '只读'],
    version: '2.7.13',
    installedVersion: null,
    state: 'missing',
    canInstall: true,
    reason: '尚未安装到 DSH。',
    enginesDsh: null,
    compatible: true,
    ...overrides
  }
}

function catalog(overrides: Partial<DshPluginStatus> = {}, other: Partial<DshPluginStatus> = {}): DshDesktopCatalogStatus {
  return {
    state: 'ready',
    desktopVersion: '0.4.0-rc.1',
    reason: '已识别 DSH Desktop。',
    dshRunning: false,
    plugins: [
      plugin('brainstorm', overrides),
      plugin('visualizer', other)
    ]
  }
}

function mount(
  options: {
    route?: string
    data?: DshDesktopCatalogStatus
    info?: unknown
    install?: DshDesktopCatalogStatus
    infoFailsOnce?: boolean
  } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  const infoFn = options.infoFailsOnce
    ? vi.fn().mockRejectedValueOnce(new Error('IPC 已断开')).mockResolvedValue(options.info ?? info())
    : vi.fn().mockResolvedValue(options.info ?? info())
  const catalogFn = vi.fn().mockResolvedValue(options.data ?? catalog())
  const installFn = vi.fn().mockResolvedValue(options.install ?? catalog({
    state: 'current',
    installedVersion: '2.7.13',
    canInstall: false
  }))
  window.flowtask = {
    dsh: {
      info: infoFn,
      desktopPlugins: catalogFn,
      installDesktopPlugin: installFn,
      createPairing: vi.fn(),
      revokeClient: vi.fn()
    }
  } as unknown as typeof window.flowtask
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[options.route ?? '/dsh-plugin']}>
        <Routes>
          <Route path="/dsh-plugin" element={<DshPluginPage />} />
          <Route path="/dsh-plugin/:pluginId" element={<DshPluginDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { infoFn, catalogFn, installFn, queryClient }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('DSH 插件选择与详情', () => {
  it('选择页同时展示两个插件，并可进入详情再返回', async () => {
    const user = userEvent.setup()
    mount()
    expect(await screen.findByTestId('dsh-plugin-card-brainstorm')).toBeTruthy()
    expect(screen.getByTestId('dsh-plugin-card-visualizer')).toBeTruthy()
    expect(screen.queryByText('DSH 兼容性')).toBeNull()
    expect(screen.queryByText('未声明范围')).toBeNull()
    await user.click(screen.getByTestId('dsh-plugin-open-visualizer'))
    expect(await screen.findByTestId('dsh-plugin-detail')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'DSH Visualizer' })).toBeTruthy()
    expect(screen.queryByText('配对 DSH 插件')).toBeNull()
    expect(screen.queryByText(/需 DSH/)).toBeNull()
    await user.click(screen.getByTestId('dsh-plugin-back'))
    expect(await screen.findByTestId('dsh-plugin-catalog')).toBeTruthy()
  })

  it('头脑风暴详情页显示配对区，已安装时不重复安装', async () => {
    mount({
      route: '/dsh-plugin/brainstorm',
      data: catalog({
        state: 'current',
        installedVersion: '2.7.13',
        canInstall: false
      })
    })
    expect((await screen.findByTestId('dsh-install-success')).textContent).toContain('已安装并启用')
    expect(screen.queryByTestId('dsh-install-button')).toBeNull()
    expect(screen.getByText('配对 DSH 插件')).toBeTruthy()
  })

  it('outdated 时按插件 ID 调用真实安装 IPC', async () => {
    const user = userEvent.setup()
    const { installFn } = mount({
      route: '/dsh-plugin/brainstorm',
      data: catalog({
        state: 'outdated',
        installedVersion: '2.7.12',
        canInstall: true
      })
    })
    expect((await screen.findByTestId('dsh-install-button')).textContent).toContain('一键更新到 2.7.13')
    await user.click(screen.getByTestId('dsh-install-button'))
    await waitFor(() => expect(installFn).toHaveBeenCalledWith({ pluginId: 'brainstorm' }))
    expect(toast.success).toHaveBeenCalledWith('FlowTask 头脑风暴 已安装并启用')
  })

  it('Visualizer 详情页不请求头脑风暴配对信息', async () => {
    const { infoFn } = mount({ route: '/dsh-plugin/visualizer' })
    expect(await screen.findByTestId('dsh-install-button')).toBeTruthy()
    expect(infoFn).not.toHaveBeenCalled()
    expect(screen.queryByText('配对 DSH 插件')).toBeNull()
  })

  it('头脑风暴配对信息失败时显示错误和重试入口', async () => {
    const user = userEvent.setup()
    const { infoFn } = mount({
      route: '/dsh-plugin/brainstorm',
      infoFailsOnce: true
    })
    expect(await screen.findByText('DSH 插件安装信息读取失败')).toBeTruthy()
    expect(screen.getByText('IPC 已断开')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(infoFn).toHaveBeenCalledTimes(2))
    expect(await screen.findByTestId('dsh-install-button')).toBeTruthy()
  })
})
