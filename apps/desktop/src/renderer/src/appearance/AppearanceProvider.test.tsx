// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DEFAULT_PREFERENCES } from '@flowtask/contracts'
import { AppearanceProvider } from './AppearanceProvider'
import { useAppearance } from './AppearanceProvider'

function WallpaperProbe() {
  const { wallpaperStatus, preferences } = useAppearance()
  return (
    <output data-testid="wallpaper-probe">
      {wallpaperStatus}:{preferences.glassBlurPx}
    </output>
  )
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  document.documentElement.className = ''
  delete document.documentElement.dataset.theme
  delete document.documentElement.dataset.palette
  delete document.documentElement.dataset.glass
  delete document.documentElement.dataset.liquid
  delete document.documentElement.dataset.wallpaper
  delete document.documentElement.dataset.wallpaperFit
  document.documentElement.style.removeProperty('--ft-glass-blur')
})

describe('AppearanceProvider 可见性与外观派生状态', () => {
  it('窗口隐藏时卸载壁纸层，重新显示后恢复', async () => {
    let visibilityCallback: ((visible: boolean) => void) | null = null
    const wallpaper = {
      id: '11111111-1111-4111-8111-111111111111',
      source: 'bundled' as const,
      name: '审计壁纸',
      format: 'png' as const,
      width: 100,
      height: 100,
      sizeBytes: 10,
      imageUrl: 'flowtask-wallpaper://audit.png',
      thumbnailUrl: 'flowtask-wallpaper://audit-thumb.png'
    }
    window.flowtask = {
      settings: {
        get: vi.fn().mockResolvedValue({
          preferences: { ...DEFAULT_PREFERENCES, theme: 'light', colorPalette: 'ocean' }
        })
      },
      appearance: {
        catalog: vi.fn().mockResolvedValue({
          items: [wallpaper],
          defaultId: wallpaper.id,
          effective: {
            requested: { source: 'bundled', id: null },
            kind: 'available',
            wallpaper,
            fallbackReason: null
          }
        })
      },
      memory: { status: vi.fn().mockResolvedValue({ lowMemoryTier: false }) },
      events: {
        onWindowVisibility: vi.fn((callback: (visible: boolean) => void) => {
          visibilityCallback = callback
          return () => undefined
        })
      }
    } as unknown as typeof window.flowtask
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    })
    render(
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider>
          <WallpaperProbe />
        </AppearanceProvider>
      </QueryClientProvider>
    )
    expect(await screen.findByTestId('appearance-wallpaper')).toBeTruthy()
    fireEvent.load(screen.getByTestId('appearance-wallpaper-image'))
    await waitFor(() =>
      expect(screen.getByTestId('wallpaper-probe').textContent).toContain('active')
    )

    await act(async () => {
      visibilityCallback?.(false)
    })
    await waitFor(() => expect(screen.queryByTestId('appearance-wallpaper')).toBeNull())

    await act(async () => {
      visibilityCallback?.(true)
    })
    await waitFor(() => expect(screen.getByTestId('appearance-wallpaper')).toBeTruthy())
  })

  it('settings 尚未返回时先用启动外观摘要，并并行加载壁纸目录', async () => {
    const pending = new Promise<never>(() => undefined)
    const catalog = vi.fn().mockResolvedValue({
      items: [],
      defaultId: null,
      effective: {
        requested: { source: 'none' },
        kind: 'none',
        wallpaper: null,
        fallbackReason: null
      }
    })
    window.flowtask = {
      settings: { get: vi.fn().mockReturnValue(pending) },
      appearance: { catalog },
      memory: { status: vi.fn().mockReturnValue(pending) },
      events: { onWindowVisibility: vi.fn(() => () => undefined) }
    } as unknown as typeof window.flowtask
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    })
    const bootstrap = {
      ...DEFAULT_PREFERENCES,
      theme: 'dark' as const,
      colorPalette: 'violet' as const,
      glassEnabled: false,
      glassBlurPx: 24
    }
    render(
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider bootstrap={bootstrap}>
          <WallpaperProbe />
        </AppearanceProvider>
      </QueryClientProvider>
    )

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'))
    expect(document.documentElement.dataset.palette).toBe('violet')
    expect(document.documentElement.dataset.glass).toBe('off')
    expect(document.documentElement.style.getPropertyValue('--ft-glass-blur')).toBe('24px')
    expect(screen.getByTestId('wallpaper-probe').textContent).toContain(':24')
    await waitFor(() => expect(catalog).toHaveBeenCalled())
  })

  it('视频壁纸先显示封面，再挂载静音视频层且保留受控视频地址', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    const wallpaper = {
      id: 'i_0123456789abcdef0123456789abcdef',
      source: 'imported' as const,
      name: '导入壁纸',
      format: 'mp4' as const,
      width: 320,
      height: 180,
      sizeBytes: 9618,
      durationMs: 1000,
      imageUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video',
      posterUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=poster',
      thumbnailUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=thumb'
    }
    window.flowtask = {
      settings: {
        get: vi.fn().mockResolvedValue({
          preferences: { ...DEFAULT_PREFERENCES, theme: 'light' }
        })
      },
      appearance: {
        catalog: vi.fn().mockResolvedValue({
          items: [wallpaper],
          defaultId: null,
          effective: {
            requested: { source: 'imported', id: wallpaper.id },
            kind: 'available',
            wallpaper,
            fallbackReason: null
          }
        })
      },
      memory: { status: vi.fn().mockResolvedValue({ lowMemoryTier: false }) },
      events: { onWindowVisibility: vi.fn(() => () => undefined) }
    } as unknown as typeof window.flowtask
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    })
    render(
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider>
          <WallpaperProbe />
        </AppearanceProvider>
      </QueryClientProvider>
    )
    const poster = await screen.findByTestId('appearance-wallpaper-image')
    expect((poster as HTMLImageElement).src).toContain('variant=poster')
    fireEvent.load(poster)
    await waitFor(() =>
      expect(screen.getByTestId('appearance-wallpaper-video')).toBeTruthy()
    )
    const video = screen.getByTestId('appearance-wallpaper-video') as HTMLVideoElement
    expect(video.src).toContain('variant=video')
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
    expect(screen.getByTestId('wallpaper-probe').textContent).toContain('active')
  })
})
