// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { UpdaterState } from '@flowtask/contracts'
import { UpdateDialog } from './UpdateDialog'

const mocks = vi.hoisted(() => ({
  value: null as unknown,
  dismiss: vi.fn(),
  download: vi.fn(),
  install: vi.fn()
}))

vi.mock('@/hooks/useUpdater', () => ({
  useUpdater: () => mocks.value
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

const update = {
  version: '2.6.1',
  title: 'FlowTask v2.6.1',
  notes: '## 修复内容\n- 补齐审计缺口',
  source: 'github' as const,
  publishedAt: '2026-12-26T00:00:00.000Z',
  sizeBytes: 1024
}

function state(phase: UpdaterState['phase'], extra: Partial<UpdaterState> = {}): UpdaterState {
  return {
    phase,
    currentVersion: '2.6.0',
    preference: 'auto',
    autoCheck: true,
    checkedAt: '2026-12-26T00:00:00.000Z',
    probes: [],
    update,
    download: null,
    error: null,
    ...extra
  }
}

function mount(value: UpdaterState | null, dialogOpen = true) {
  mocks.value = {
    state: value,
    dialogOpen,
    dismiss: mocks.dismiss,
    download: mocks.download,
    install: mocks.install,
    check: vi.fn(),
    reopen: vi.fn()
  }
  render(<UpdateDialog />)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('UpdateDialog 更新弹窗状态', () => {
  it('available 展示版本、完整更新日志并触发下载', async () => {
    const user = userEvent.setup()
    mocks.download.mockResolvedValue(state('downloading'))
    mount(state('available'))

    expect(screen.getByTestId('update-version').textContent).toBe('v2.6.1')
    expect(screen.getByTestId('update-notes').textContent).toContain('修复内容')
    expect(screen.getByTestId('update-notes').textContent).toContain('补齐审计缺口')
    await user.click(screen.getByTestId('update-download-button'))
    await waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(1))
  })

  it('downloading 显示进度，downloaded 显示校验通过并要求安装确认', async () => {
    mount(
      state('downloading', {
        download: { source: 'github', receivedBytes: 512, totalBytes: 1024, percent: 50 }
      })
    )
    expect(screen.getByTestId('update-progress').textContent).toContain('50%')
    expect(screen.getByTestId('update-downloading-button').hasAttribute('disabled')).toBe(true)
    cleanup()

    mocks.install.mockResolvedValue(state('installing'))
    mount(state('downloaded'))
    expect(screen.getByTestId('update-verified').textContent).toContain('SHA-256 校验')
    await userEvent.setup().click(screen.getByTestId('update-install-button'))
    await waitFor(() => expect(mocks.install).toHaveBeenCalledTimes(1))
  })

  it('error 显示真实错误并提供重试下载入口', async () => {
    mount(
      state('error', {
        error: { code: 'DOWNLOAD_CHECKSUM_MISMATCH', message: '安装包校验失败，已停止安装' }
      })
    )
    expect(screen.getByTestId('update-error').textContent).toContain('安装包校验失败')
    expect(screen.getByTestId('update-retry-button').textContent).toContain('重试下载')
    expect(screen.queryByTestId('update-install-button')).toBeNull()
  })

  it('installing 显示等待安装器就绪与 UAC 说明，不显示猜测百分比且禁用按钮', () => {
    mount(state('installing'))
    const installing = screen.getByTestId('update-installing')
    expect(installing.textContent).toContain('正在等待安装程序就绪')
    expect(installing.textContent).toContain('Windows 管理员授权')
    expect(installing.textContent).toContain('保持运行')
    expect(installing.textContent).not.toMatch(/\d+%/)
    expect(screen.getByTestId('update-installing-button').hasAttribute('disabled')).toBe(true)
  })

  it('安装器在就绪前退出时保持已下载状态、显示原因并提供重试安装', async () => {
    const user = userEvent.setup()
    mocks.install.mockResolvedValue(state('downloaded'))
    mount(
      state('downloaded', {
        download: { source: 'github', receivedBytes: 1024, totalBytes: 1024, percent: 100 },
        error: { code: 'INSTALL_ABORTED', message: '已取消 Windows 管理员授权，更新未开始，FlowTask 保持运行。' }
      })
    )
    expect(screen.getByTestId('update-error').textContent).toContain('取消 Windows 管理员授权')
    expect(screen.getByTestId('update-install-button').textContent).toContain('重试安装')
    expect(screen.getByTestId('update-later-button')).toBeTruthy()
    await user.click(screen.getByTestId('update-install-button'))
    await waitFor(() => expect(mocks.install).toHaveBeenCalledTimes(1))
  })

  it('没有更新或对话框关闭时不渲染', () => {
    mount(null)
    expect(screen.queryByTestId('update-dialog')).toBeNull()
    cleanup()
    mount(state('available'), false)
    expect(screen.queryByTestId('update-dialog')).toBeNull()
  })
})
