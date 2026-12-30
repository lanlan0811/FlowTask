import { describe, expect, it } from 'vitest'
import {
  AppPreferencesSchema,
  DEFAULT_PREFERENCES,
  UpdatePreferencesInputSchema
} from './settings'
import {
  AppearanceEmptyInputSchema,
  DeleteWallpaperInputSchema,
  GLASS_BLUR_MAX,
  WALLPAPER_VIDEO_MAX_BYTES,
  WallpaperItemSchema,
  WallpaperSelectionSchema
} from './appearance'

describe('桌面外观偏好契约', () => {
  it('旧配置缺失外观字段时补齐默认第一张内置壁纸、毛玻璃 16px 与海蓝配色', () => {
    const parsed = AppPreferencesSchema.parse({
      theme: 'dark',
      notificationsEnabled: false,
      closeToTray: true,
      autoCheckUpdates: true,
      updateSource: 'auto',
      fcvmAutoTriggerOnMcp: true
    })
    expect(parsed).toMatchObject({
      theme: 'dark',
      notificationsEnabled: false,
      closeToTray: true,
      colorPalette: 'ocean',
      glassEnabled: true,
      glassBlurPx: 16,
      wallpaper: { source: 'bundled', id: null }
    })
    expect(DEFAULT_PREFERENCES).toMatchObject({
      colorPalette: 'ocean',
      glassEnabled: true,
      glassBlurPx: 16,
      wallpaper: { source: 'bundled', id: null }
    })
  })

  it('壁纸选择只接受三种来源且不会把任意字符串当路径', () => {
    expect(WallpaperSelectionSchema.parse({ source: 'none' })).toEqual({ source: 'none' })
    expect(WallpaperSelectionSchema.parse({ source: 'bundled', id: null })).toEqual({
      source: 'bundled',
      id: null
    })
    expect(
      WallpaperSelectionSchema.parse({ source: 'imported', id: 'i_1234567890' }).source
    ).toBe('imported')
    expect(WallpaperSelectionSchema.safeParse({ source: 'imported' }).success).toBe(false)
    expect(
      WallpaperSelectionSchema.safeParse({ source: 'imported', id: '../another-file' }).success
    ).toBe(false)
    expect(
      WallpaperSelectionSchema.safeParse({ source: 'bundled', id: null, path: 'C:/x.png' }).success
    ).toBe(false)
  })

  it('模糊度仅接受 0–32 的整数，配色只接受已登记的六套 ID', () => {
    expect(UpdatePreferencesInputSchema.safeParse({ glassBlurPx: 0 }).success).toBe(true)
    expect(
      UpdatePreferencesInputSchema.safeParse({ glassBlurPx: GLASS_BLUR_MAX }).success
    ).toBe(true)
    for (const glassBlurPx of [-1, 33, 1.5, Number.NaN, '16']) {
      expect(UpdatePreferencesInputSchema.safeParse({ glassBlurPx }).success).toBe(false)
    }
    for (const colorPalette of ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite']) {
      expect(UpdatePreferencesInputSchema.safeParse({ colorPalette }).success).toBe(true)
    }
    for (const colorPalette of ['default', 'ocean ', '__proto__', 'custom']) {
      expect(UpdatePreferencesInputSchema.safeParse({ colorPalette }).success).toBe(false)
    }
  })

  it('空输入与未知字段被严格拒绝，合法局部更新保持可用', () => {
    expect(AppearanceEmptyInputSchema.parse({})).toEqual({})
    expect(AppearanceEmptyInputSchema.safeParse({ path: 'C:/wallpaper.png' }).success).toBe(false)
    expect(DeleteWallpaperInputSchema.safeParse({ wallpaperId: 'i_1234567890' }).success).toBe(true)
    expect(
      DeleteWallpaperInputSchema.safeParse({ wallpaperId: 'i_1234567890', force: true }).success
    ).toBe(false)
    expect(
      UpdatePreferencesInputSchema.safeParse({ glassEnabled: false, unexpected: true }).success
    ).toBe(false)
    expect(UpdatePreferencesInputSchema.safeParse({}).success).toBe(false)
  })

  it('视频壁纸保持受控地址与时长元数据，50 MiB 上限为固定契约', () => {
    expect(WALLPAPER_VIDEO_MAX_BYTES).toBe(52_428_800)
    const video = WallpaperItemSchema.parse({
      id: 'i_0123456789abcdef0123456789abcdef',
      source: 'imported',
      name: '导入壁纸',
      format: 'mp4',
      width: 1920,
      height: 1080,
      sizeBytes: 1024,
      durationMs: 3000,
      imageUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video',
      posterUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=poster',
      thumbnailUrl:
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=thumb'
    })
    expect(video.format).toBe('mp4')
    expect(video.durationMs).toBe(3000)
    expect(WallpaperItemSchema.safeParse({ ...video, durationMs: 0 }).success).toBe(false)
    expect(WallpaperItemSchema.safeParse({ ...video, durationMs: 1.5 }).success).toBe(false)
  })
})
