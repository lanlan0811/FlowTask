// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  DEFAULT_PREFERENCES,
  type AppearanceCatalog,
  type AppPreferences
} from '@flowtask/contracts'
import { AppearanceSettings } from './AppearanceSettings'

const state = vi.hoisted(() => ({
  appearance: null as unknown,
  settings: null as unknown
}))

vi.mock('@/appearance/AppearanceProvider', () => ({
  useAppearance: () => state.appearance
}))

vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => state.settings
}))

vi.mock('sonner', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
  return { toast }
})

const emptyCatalog: AppearanceCatalog = {
  items: [],
  effective: {
    requested: { source: 'bundled', id: null },
    kind: 'none',
    wallpaper: null,
    fallbackReason: null
  },
  defaultId: null
}

function mount(
  preferences: AppPreferences,
  catalog: AppearanceCatalog = emptyCatalog,
  options: {
    animationState?: string | null
    onOpenMemory?: () => void
  } = {}
) {
  const setPreview = vi.fn()
  const clearPreview = vi.fn()
  const updatePreferences = vi.fn().mockResolvedValue({})
  state.appearance = {
    preferences,
    resolvedTheme: 'light',
    catalog,
    catalogLoading: false,
    catalogError: false,
    wallpaper: null,
    wallpaperStatus: 'none',
    preview: null,
    setPreview,
    clearPreview,
    lowMemoryTier: false,
    wallpaperAnimationState: options.animationState ?? null
  }
  state.settings = { data: { preferences }, isLoading: false }
  window.flowtask = {
    settings: { updatePreferences },
    appearance: { importWallpaper: vi.fn(), deleteWallpaper: vi.fn() }
  } as unknown as typeof window.flowtask
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AppearanceSettings onOpenMemory={options.onOpenMemory} />
    </QueryClientProvider>
  )
  return { ...view, setPreview, clearPreview, updatePreferences, queryClient }
}

function preferences(overrides: Partial<AppPreferences> = {}): AppPreferences {
  return { ...DEFAULT_PREFERENCES, theme: 'light', ...overrides }
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('AppearanceSettings 外观交互的下层回归', () => {
  it('空壁纸库和缺失壁纸回退都提供可操作的出口', async () => {
    const user = userEvent.setup()
    const fallbackCatalog: AppearanceCatalog = {
      ...emptyCatalog,
      effective: {
        requested: { source: 'imported', id: 'missing-wallpaper' },
        kind: 'fallback',
        wallpaper: null,
        fallbackReason: 'missing-wallpaper'
      }
    }
    const { updatePreferences } = mount(preferences(), fallbackCatalog)

    expect(screen.getByTestId('wallpaper-empty')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('所选壁纸不可用')
    await user.click(screen.getByRole('button', { name: '设为无壁纸' }))
    await waitFor(() =>
      expect(updatePreferences).toHaveBeenCalledWith({ wallpaper: { source: 'none' } })
    )
  })

  it('保存外观偏好失败时清除乐观预览并恢复开关真实状态', async () => {
    const user = userEvent.setup()
    const { setPreview, clearPreview, updatePreferences } = mount(preferences())
    updatePreferences.mockRejectedValueOnce(new Error('磁盘已满'))

    const toggle = screen.getByRole('switch', { name: '毛玻璃效果' })
    await user.click(toggle)

    await waitFor(() => expect(clearPreview).toHaveBeenCalledWith(['glassEnabled']))
    expect(setPreview).toHaveBeenCalledWith({ glassEnabled: false })
    expect(updatePreferences).toHaveBeenCalledWith({ glassEnabled: false })
    expect((toggle as HTMLInputElement).checked).toBe(true)
  })

  it('视频壁纸卡片显示时长和播放条件，导入入口与空库文案不再排除视频', () => {
    const video = {
      id: 'i_0123456789abcdef0123456789abcdef',
      source: 'imported' as const,
      name: '导入壁纸',
      format: 'mp4' as const,
      width: 320,
      height: 180,
      sizeBytes: 9618,
      durationMs: 3000,
      imageUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video',
      posterUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=poster',
      thumbnailUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=thumb'
    }
    const catalog: AppearanceCatalog = {
      ...emptyCatalog,
      items: [video],
      defaultId: null,
      effective: {
        requested: { source: 'imported', id: video.id },
        kind: 'available',
        wallpaper: video,
        fallbackReason: null
      }
    }
    mount(preferences(), catalog)

    expect(screen.getByRole('radio', { name: /MP4 视频/ })).toBeTruthy()
    expect(screen.getByText('MP4 · 3 秒')).toBeTruthy()
    expect(screen.getByTestId('wallpaper-video-hint').textContent).toContain('减少动态效果')
    expect(screen.getByTestId('wallpaper-import-button').textContent).toContain('导入壁纸')
    expect(screen.getByText(/50 MiB/).textContent).toContain('视频无声循环')
    expect(screen.queryByTestId('wallpaper-empty')).toBeNull()
  })

  it('拖动模糊滑杆只预览，松开后仅提交一次最终值', async () => {
    const { setPreview, clearPreview, updatePreferences } = mount(preferences())
    const slider = screen.getByRole('slider', { name: '模糊度' })

    fireEvent.change(slider, { target: { value: '18' } })
    fireEvent.change(slider, { target: { value: '24' } })
    expect(setPreview).toHaveBeenCalledWith({ glassBlurPx: 18 })
    expect(setPreview).toHaveBeenCalledWith({ glassBlurPx: 24 })
    expect(updatePreferences).not.toHaveBeenCalled()

    fireEvent.keyUp(slider, { key: 'ArrowRight' })
    await waitFor(() =>
      expect(updatePreferences).toHaveBeenCalledWith({ glassBlurPx: 24 })
    )
    expect(updatePreferences).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(clearPreview).toHaveBeenCalledWith(['glassBlurPx']))
  })

  it('显示旧 GIF 提示、GIF 状态与内存入口', async () => {
    const user = userEvent.setup()
    const onOpenMemory = vi.fn()
    const animated = {
      id: 'animated-1',
      source: 'imported' as const,
      name: '动态壁纸',
      format: 'gif' as const,
      width: 320,
      height: 180,
      sizeBytes: 1024,
      imageUrl: 'flowtask-wallpaper://animated-1',
      thumbnailUrl: 'flowtask-wallpaper://animated-1/thumb',
      posterUrl: 'flowtask-wallpaper://animated-1/poster',
      animated: true
    }
    const legacy = { ...animated, id: 'legacy-1', name: '旧 GIF', animated: false }
    const catalog: AppearanceCatalog = {
      ...emptyCatalog,
      items: [animated, legacy],
      defaultId: 'animated-1',
      effective: {
        requested: { source: 'bundled', id: null },
        kind: 'available',
        wallpaper: animated,
        fallbackReason: null
      }
    }
    mount(preferences(), catalog, {
      animationState: 'paused-hidden',
      onOpenMemory
    })

    expect(screen.getByTestId('wallpaper-legacy-gif-hint').textContent).toContain('重新导入')
    expect(screen.getByTestId('wallpaper-gif-status').textContent).toContain('窗口隐藏')
    await user.click(screen.getByTestId('appearance-open-memory'))
    expect(onOpenMemory).toHaveBeenCalledTimes(1)
  })

  it('目录加载失败时给出重试入口并刷新 appearance 查询', async () => {
    const user = userEvent.setup()
    const mounted = mount(preferences(), emptyCatalog)
    // 目录进入错误态后由同一 queryClient 验证重试入口。
    const invalidate = vi.spyOn(mounted.queryClient, 'invalidateQueries')
    state.appearance = { ...(state.appearance as Record<string, unknown>), catalog: null, catalogError: true }
    mounted.rerender(
      <QueryClientProvider client={mounted.queryClient}>
        <AppearanceSettings />
      </QueryClientProvider>
    )
    expect(screen.getByRole('alert').textContent).toContain('壁纸目录读取失败')
    await user.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['appearance'] })
    )
  })
})
