// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_WALLPAPER_ROTATION } from '@flowtask/contracts'
import { WallpaperRotationSettings } from './WallpaperRotationSettings'

afterEach(cleanup)

describe('WallpaperRotationSettings 草稿与校验', () => {
  it('保留切换分区的间隔草稿，成功保存后清除草稿', async () => {
    const onSave = vi.fn().mockResolvedValue(true)
    const drafts = { current: { intervalText: '90' } as { intervalText?: string; timesText?: string } }
    render(
      <WallpaperRotationSettings
        rotation={{ ...DEFAULT_WALLPAPER_ROTATION, mode: 'interval' }}
        nextChangeAt={null}
        eligibleCount={2}
        disabled={false}
        drafts={drafts}
        onSave={onSave}
      />
    )
    const input = screen.getByTestId('wallpaper-rotation-interval') as HTMLInputElement
    expect(input.value).toBe('90')
    fireEvent.blur(input)
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ intervalMinutes: 90 })))
    await waitFor(() => expect('intervalText' in drafts.current).toBe(false))
  })

  it('非法每日时间显示错误且不保存', async () => {
    const onSave = vi.fn()
    render(
      <WallpaperRotationSettings
        rotation={{ ...DEFAULT_WALLPAPER_ROTATION, mode: 'daily' }}
        nextChangeAt={null}
        eligibleCount={2}
        disabled={false}
        onSave={onSave}
      />
    )
    fireEvent.change(screen.getByTestId('wallpaper-rotation-times'), {
      target: { value: '25:00' }
    })
    fireEvent.keyDown(screen.getByTestId('wallpaper-rotation-times'), { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toContain('24 小时制')
    expect(onSave).not.toHaveBeenCalled()
  })
})
