// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { VideoWallpaper, type WallpaperVideoState } from './VideoWallpaper'

let reducedMotion = false

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({
      get matches() {
        return reducedMotion
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  })
})

afterEach(() => {
  cleanup()
  reducedMotion = false
  vi.restoreAllMocks()
})

describe('视频壁纸播放生命周期', () => {
  it('静音循环播放且无控件；真实播放事件后才显示视频层', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    const states: WallpaperVideoState[] = []
    render(
      <VideoWallpaper
        url="flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video"
        lowMemoryTier={false}
        onStateChange={(state) => states.push(state)}
      />
    )
    const video = screen.getByTestId('appearance-wallpaper-video') as HTMLVideoElement
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
    expect(video.controls).toBe(false)
    expect(video.getAttribute('playsinline')).not.toBeNull()
    expect(video.getAttribute('src')).toContain('variant=video')
    await waitFor(() => expect(play).toHaveBeenCalled())
    expect(video.dataset.playing).toBe('false')

    fireEvent.playing(video)
    await waitFor(() => expect(video.dataset.playing).toBe('true'))
    expect(states.at(-1)).toBe('playing')
  })

  it('低内存或减少动态效果时不创建媒体元素；切换条件会卸载并释放媒体源', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined)
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    const view = render(
      <VideoWallpaper
        url="flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video"
        lowMemoryTier={false}
      />
    )
    const video = screen.getByTestId('appearance-wallpaper-video')
    view.rerender(
      <VideoWallpaper
        url="flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video"
        lowMemoryTier
      />
    )
    await waitFor(() => expect(screen.queryByTestId('appearance-wallpaper-video')).toBeNull())
    expect(pause).toHaveBeenCalled()
    expect(load).toHaveBeenCalled()
    expect(video.getAttribute('src')).toBeNull()

    cleanup()
    reducedMotion = true
    render(
      <VideoWallpaper
        url="flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video"
        lowMemoryTier={false}
      />
    )
    expect(screen.queryByTestId('appearance-wallpaper-video')).toBeNull()
  })

  it('自动播放被拒绝或媒体出错时回到封面状态，不保留视频元素', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
      new Error('autoplay denied')
    )
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    const states: WallpaperVideoState[] = []
    render(
      <VideoWallpaper
        url="flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video"
        lowMemoryTier={false}
        onStateChange={(state) => states.push(state)}
      />
    )
    await waitFor(() => expect(screen.queryByTestId('appearance-wallpaper-video')).toBeNull())
    await waitFor(() => expect(states.at(-1)).toBe('failed'))
  })

  it('页面隐藏时卸载媒体元素，重新可见后重新创建', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    let visibility: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility
    })
    render(
      <VideoWallpaper
        url="flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video"
        lowMemoryTier={false}
      />
    )
    expect(screen.getByTestId('appearance-wallpaper-video')).toBeTruthy()
    await act(async () => {
      visibility = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(screen.queryByTestId('appearance-wallpaper-video')).toBeNull())
    await act(async () => {
      visibility = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(screen.getByTestId('appearance-wallpaper-video')).toBeTruthy())
  })
})
