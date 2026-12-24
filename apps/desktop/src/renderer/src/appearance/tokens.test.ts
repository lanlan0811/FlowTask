import { describe, expect, it } from 'vitest'
import {
  PALETTE_LIST,
  contrastRatio,
  getAppearanceTokens,
  resolveThemePreference
} from './tokens'

describe('外观配色预设', () => {
  it('六套预设都有唯一 ID 及浅深两套可用色值', () => {
    expect(PALETTE_LIST.map((palette) => palette.id)).toEqual([
      'ocean',
      'jade',
      'violet',
      'amber',
      'rose',
      'graphite'
    ])
    expect(new Set(PALETTE_LIST.map((palette) => palette.id)).size).toBe(6)
    for (const palette of PALETTE_LIST) {
      for (const mode of [palette.light, palette.dark]) {
        for (const value of Object.values(mode)) {
          expect(value).toMatch(/^#[0-9a-f]{6}$/i)
        }
      }
    }
  })

  it('主操作、链接与强调色在最坏浅色玻璃底和品牌浅底上均达到 4.5:1', () => {
    // Worst-case composite with the configured light glass alpha values over
    // a pure black wallpaper: #f8fafc@0.58 then #ffffff@0.76.
    const worstLightGlass = '#e4e5e5'
    for (const palette of PALETTE_LIST) {
      const tokens = getAppearanceTokens(palette.id, 'light')
      expect(
        contrastRatio(tokens['--ts-color-action-primary'], palette.light.onPrimary)
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(tokens['--ts-color-text-link'], worstLightGlass)
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(tokens['--accent-foreground'], tokens['--accent'])
      ).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(tokens['--ts-color-border-focus'], '#909192')).toBeGreaterThanOrEqual(3)
    }
  })

  it('深色主操作文字及主色在深色玻璃卡与底色上达到对比度目标', () => {
    const worstDarkCard = '#24272d'
    for (const palette of PALETTE_LIST) {
      const tokens = getAppearanceTokens(palette.id, 'dark')
      const primary = tokens['--ts-color-action-primary']
      expect(contrastRatio(primary, tokens['--ts-color-action-primary-text'])).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(primary, worstDarkCard)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(primary, palette.dark.base)).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(tokens['--accent-foreground'], tokens['--accent'])
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('海蓝默认浅色保持现有主色阶并同时映射两套 token 族', () => {
    const tokens = getAppearanceTokens('ocean', 'light')
    expect(tokens['--ts-color-brand-500']).toBe('#1a73e8')
    expect(tokens['--primary']).toBe('#185abc')
    expect(tokens['--ts-color-action-primary']).toBe(tokens['--primary'])
    expect(tokens['--ts-color-text-link']).toBe(tokens['--primary'])
    expect(tokens['--color-primary']).toBeUndefined()
    expect(tokens['--color-danger']).toBeUndefined()
    expect(tokens['--status-danger']).toBeUndefined()
    expect(tokens['--ts-color-status-danger']).toBeUndefined()
  })

  it('解析主题偏好时始终返回 light/dark', () => {
    expect(resolveThemePreference('system', false)).toBe('light')
    expect(resolveThemePreference('system', true)).toBe('dark')
    expect(resolveThemePreference(undefined, true)).toBe('dark')
    expect(resolveThemePreference('light', true)).toBe('light')
    expect(resolveThemePreference('dark', false)).toBe('dark')
  })
})
