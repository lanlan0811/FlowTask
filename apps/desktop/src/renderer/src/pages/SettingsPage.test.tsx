// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { SettingsPage } from './SettingsPage'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/hooks/useUpdater', () => ({
  useUpdater: () => ({
    state: null,
    dialogOpen: false,
    check: vi.fn(),
    download: vi.fn(),
    install: vi.fn(),
    dismiss: vi.fn(),
    reopen: vi.fn()
  })
}))
vi.mock('@/components/settings/AppearanceSettings', () => ({
  AppearanceSettings: () => <div data-testid="appearance-settings-mock">外观设置内容</div>
}))
vi.mock('@/components/settings/MemorySettings', () => ({
  MemorySettings: () => <div data-testid="memory-settings-mock">内存设置内容</div>
}))
vi.mock('@/components/settings/AutoStartSetting', () => ({
  AutoStartSetting: () => <div data-testid="autostart-setting-mock">开机自启动</div>
}))
vi.mock('@/components/settings/MobileAccessSettings', () => ({
  MobileAccessSettings: () => <div data-testid="mobile-settings-mock">移动端访问内容</div>
}))

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="settings-location">{location.search}</output>
}

function settingsData() {
  return {
    version: '2.6.3',
    configuredPort: 3456,
    actualPort: 3456,
    serverRunning: true,
    apiToken: 'token-for-settings-page-test',
    dataDir: 'D:\\FlowTaskData',
    dbPath: 'D:\\FlowTaskData\\flowtask-v2.db',
    backups: [],
    preferences: {
      notificationsEnabled: true,
      closeToTray: true,
      autoCheckUpdates: true,
      updateSource: 'auto',
      fcvmAutoTriggerOnMcp: true,
      memoryAutoOptimize: true,
      theme: 'system',
      colorPalette: 'ocean',
      glassEnabled: true,
      glassBlurPx: 16,
      wallpaper: { source: 'bundled', id: null },
      wallpaperFit: 'contain',
      wallpaperRotation: {
        mode: 'off',
        order: 'sequential',
        intervalMinutes: 60,
        times: []
      }
    }
  }
}

function mount(initialEntry = '/settings') {
  const get = vi.fn().mockResolvedValue(settingsData())
  window.flowtask = { settings: { get } } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SettingsPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { get }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('SettingsPage 分组导航与面板布局', () => {
  it('显示三组十个标签和本机隐私提示，分区内容有可访问的 tabpanel 关联', async () => {
    mount('/settings?section=token')
    expect(await screen.findByRole('tabpanel', { name: 'API 令牌' })).toBeTruthy()
    expect(screen.getByTestId('settings-privacy').textContent).toContain('仅保存在本机')
    expect(screen.getByText('界面与性能')).toBeTruthy()
    expect(screen.getByText('连接与自动化')).toBeTruthy()
    expect(screen.getByText('数据与系统')).toBeTruthy()
    for (const label of [
      '外观',
      '内存与性能',
      '本地服务',
      'API 令牌',
      '通知与托盘',
      'FCVM 自动触发',
      '移动端访问',
      '数据与备份',
      '自动更新',
      '关于'
    ]) {
      expect(screen.getByRole('tab', { name: label })).toBeTruthy()
    }
    expect(screen.getByRole('tab', { name: 'API 令牌' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: 'API 令牌' }).getAttribute('aria-controls')).toBe(
      'settings-panel-token'
    )
    expect(screen.getByText('API 访问令牌')).toBeTruthy()
    expect(screen.queryByTestId('appearance-settings-mock')).toBeNull()
  })

  it('点击标签更新 section 深链并切换面板，外观分区恢复默认地址', async () => {
    const user = userEvent.setup()
    mount('/settings')
    await screen.findByTestId('appearance-settings-mock')
    await user.click(screen.getByRole('tab', { name: '本地服务' }))
    await waitFor(() =>
      expect(screen.getByTestId('settings-location').textContent).toContain('section=service')
    )
    expect(screen.getByRole('tabpanel', { name: '本地服务' })).toBeTruthy()
    expect(screen.getByText('本地 API 服务')).toBeTruthy()
    expect(screen.getByText('只对这台电脑提供 REST 与 MCP 入口，读写都经过同一个本地后台。')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: '外观' }))
    await waitFor(() =>
      expect(screen.getByTestId('settings-location').textContent).not.toContain('section=')
    )
    expect(screen.getByTestId('appearance-settings-mock')).toBeTruthy()
  })

  it('标签采用 roving tabindex 并支持方向键、Home、End 切换焦点和选中', async () => {
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0)
      return 1
    }) as typeof window.requestAnimationFrame
    mount('/settings')
    await screen.findByTestId('appearance-settings-mock')
    const appearance = screen.getByRole('tab', { name: '外观' })
    expect(appearance.tabIndex).toBe(0)
    expect(screen.getByRole('tab', { name: '内存与性能' }).tabIndex).toBe(-1)
    appearance.focus()
    fireEvent.keyDown(appearance, { key: 'ArrowDown' })
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: '内存与性能' }).getAttribute('aria-selected')).toBe(
        'true'
      )
    )
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '内存与性能' }))
    expect(screen.getByTestId('memory-settings-mock')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('tab', { name: '内存与性能' }), { key: 'End' })
    await waitFor(() => expect(screen.getByRole('tab', { name: '关于' }).tabIndex).toBe(0))
    expect(screen.getByRole('tab', { name: '关于' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '关于' }))
    fireEvent.keyDown(screen.getByRole('tab', { name: '关于' }), { key: 'Home' })
    await waitFor(() => expect(screen.getByRole('tab', { name: '外观' }).tabIndex).toBe(0))
  })
})
