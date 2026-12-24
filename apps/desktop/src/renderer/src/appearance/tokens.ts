import type { ColorPaletteId } from '@flowtask/contracts'

export type ResolvedTheme = 'light' | 'dark'

export interface PaletteMode {
  brand100: string
  brand300: string
  brand500: string
  brand600: string
  brand700: string
  onPrimary: string
  ambientA: string
  ambientB: string
  base: string
}

export interface PaletteSpec {
  id: ColorPaletteId
  label: string
  description: string
  swatch: string
  light: PaletteMode
  dark: PaletteMode
}

export const PALETTES: Record<ColorPaletteId, PaletteSpec> = {
  ocean: {
    id: 'ocean',
    label: '海蓝',
    description: '清透蓝，FlowTask 默认配色',
    swatch: '#1a73e8',
    light: {
      brand100: '#e8f0fe',
      brand300: '#8ab4f8',
      brand500: '#1a73e8',
      brand600: '#1967d2',
      brand700: '#185abc',
      onPrimary: '#ffffff',
      ambientA: '#cfe2ff',
      ambientB: '#ffe3cf',
      base: '#edf2f8'
    },
    dark: {
      brand100: '#1f2c44',
      brand300: '#3c5d8f',
      brand500: '#8ab4f8',
      brand600: '#aecbfa',
      brand700: '#c6dafc',
      onPrimary: '#202124',
      ambientA: '#1b3d6d',
      ambientB: '#432b4d',
      base: '#11151c'
    }
  },
  jade: {
    id: 'jade',
    label: '青岚',
    description: '松石青绿，沉静清爽',
    swatch: '#0b7a6f',
    light: {
      brand100: '#def5f1',
      brand300: '#6fc9bd',
      brand500: '#0b7a6f',
      brand600: '#09675e',
      brand700: '#07544c',
      onPrimary: '#ffffff',
      ambientA: '#c8eee5',
      ambientB: '#dce8ff',
      base: '#edf5f3'
    },
    dark: {
      brand100: '#173b36',
      brand300: '#2f6c63',
      brand500: '#70d6c7',
      brand600: '#95e7da',
      brand700: '#b8f2e9',
      onPrimary: '#10211e',
      ambientA: '#124d45',
      ambientB: '#193b50',
      base: '#11191a'
    }
  },
  violet: {
    id: 'violet',
    label: '暮紫',
    description: '柔和紫罗兰，安静专注',
    swatch: '#6d4ac4',
    light: {
      brand100: '#f0ebff',
      brand300: '#bba6ee',
      brand500: '#6d4ac4',
      brand600: '#5b3aad',
      brand700: '#4a2f90',
      onPrimary: '#ffffff',
      ambientA: '#e0d4ff',
      ambientB: '#ffe2ef',
      base: '#f3f0fa'
    },
    dark: {
      brand100: '#30254e',
      brand300: '#6550a3',
      brand500: '#c4b0ff',
      brand600: '#d6c8ff',
      brand700: '#e8dfff',
      onPrimary: '#1c1730',
      ambientA: '#473469',
      ambientB: '#18324c',
      base: '#16141f'
    }
  },
  amber: {
    id: 'amber',
    label: '琥珀',
    description: '暖杏琥珀，温和有活力',
    swatch: '#a34f00',
    light: {
      brand100: '#fff1df',
      brand300: '#e9b779',
      brand500: '#a34f00',
      brand600: '#8a4200',
      brand700: '#703500',
      onPrimary: '#ffffff',
      ambientA: '#fbe1c0',
      ambientB: '#e5efff',
      base: '#f8f2ea'
    },
    dark: {
      brand100: '#3b2b17',
      brand300: '#855c2c',
      brand500: '#f2be7b',
      brand600: '#f6d19d',
      brand700: '#fbe3c2',
      onPrimary: '#2b1d0d',
      ambientA: '#5b3c1d',
      ambientB: '#22354b',
      base: '#1a1714'
    }
  },
  rose: {
    id: 'rose',
    label: '绯樱',
    description: '樱粉绯红，明快柔和',
    swatch: '#bd2f55',
    light: {
      brand100: '#fdebf0',
      brand300: '#f09ab1',
      brand500: '#bd2f55',
      brand600: '#a52547',
      brand700: '#8a1d3a',
      onPrimary: '#ffffff',
      ambientA: '#ffd5e1',
      ambientB: '#e5e2ff',
      base: '#f9f0f3'
    },
    dark: {
      brand100: '#44202e',
      brand300: '#864b5d',
      brand500: '#f2a2bb',
      brand600: '#f7bdd0',
      brand700: '#fbd8e3',
      onPrimary: '#2b141c',
      ambientA: '#59253e',
      ambientB: '#1c334b',
      base: '#1a1519'
    }
  },
  graphite: {
    id: 'graphite',
    label: '墨灰',
    description: '低饱和石墨，克制耐看',
    swatch: '#475a6b',
    light: {
      brand100: '#eaf0f5',
      brand300: '#9bafbd',
      brand500: '#475a6b',
      brand600: '#394a59',
      brand700: '#2e3c49',
      onPrimary: '#ffffff',
      ambientA: '#d9e6f0',
      ambientB: '#f0e7db',
      base: '#f0f3f6'
    },
    dark: {
      brand100: '#25333f',
      brand300: '#586e80',
      brand500: '#b6c6d6',
      brand600: '#cedae6',
      brand700: '#e3ebf3',
      onPrimary: '#131e27',
      ambientA: '#2d4153',
      ambientB: '#423b31',
      base: '#14191e'
    }
  }
}

export const PALETTE_LIST = Object.values(PALETTES)

/**
 * The legacy UI has two semantic token families. Both are generated from the
 * same palette mode here so a preset never updates only half the interface.
 */
export function getAppearanceTokens(
  paletteId: ColorPaletteId,
  theme: ResolvedTheme
): Record<string, string> {
  const spec = PALETTES[paletteId] ?? PALETTES.ocean
  const mode = spec[theme]
  const primary = theme === 'light' ? mode.brand700 : mode.brand500
  const focusRing =
    theme === 'light' ? mixHex(primary, '#000000', 0.6) : primary
  return {
    '--ft-base-bg': mode.base,
    '--ft-ambient-a': mode.ambientA,
    '--ft-ambient-b': mode.ambientB,
    '--primary': primary,
    '--primary-foreground': mode.onPrimary,
    '--ring': focusRing,
    '--accent': mode.brand100,
    '--accent-foreground': mode.brand700,
    '--sidebar-primary': primary,
    '--sidebar-primary-foreground': mode.onPrimary,
    '--sidebar-accent': mode.brand100,
    '--sidebar-accent-foreground': mode.brand700,
    '--status-info': primary,
    '--status-info-bg': mode.brand100,
    '--ts-color-brand-100': mode.brand100,
    '--ts-color-brand-300': mode.brand300,
    '--ts-color-brand-500': mode.brand500,
    '--ts-color-brand-600': mode.brand600,
    '--ts-color-brand-700': mode.brand700,
    '--ts-color-action-primary': primary,
    '--ts-color-action-primary-hover':
      theme === 'light' ? `color-mix(in srgb, ${mode.brand700} 86%, #000000)` : mode.brand600,
    '--ts-color-action-primary-text': mode.onPrimary,
    '--ts-color-action-secondary-text': primary,
    '--ts-color-action-ghost-hover': mode.brand100,
    '--ts-color-text-link': primary,
    '--ts-color-border-focus': focusRing,
    '--ts-color-status-info': primary,
    '--ts-color-status-info-bg': mode.brand100,
    '--ts-color-chart-1': mode.brand500
  }
}

export function resolveThemePreference(
  preference: 'system' | 'light' | 'dark' | undefined,
  systemDark: boolean
): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference
  return systemDark ? 'dark' : 'light'
}

export function relativeLuminance(hex: string): number {
  const channels = hex
    .replace('#', '')
    .match(/\w\w/g)
    ?.map((part) => Number.parseInt(part, 16) / 255)
  if (!channels || channels.length !== 3) return 0
  const linear = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  )
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground)
  const b = relativeLuminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function mixHex(a: string, b: string, weightA: number): string {
  const channels = (value: string): number[] =>
    value
      .replace('#', '')
      .match(/[0-9a-f]{2}/gi)
      ?.map((part) => Number.parseInt(part, 16)) ?? []
  const left = channels(a)
  const right = channels(b)
  if (left.length !== 3 || right.length !== 3) return a
  const weight = Math.min(1, Math.max(0, weightA))
  return `#${left
    .map((channel, index) =>
      Math.round(channel * weight + right[index] * (1 - weight))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}
