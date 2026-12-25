import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const css = fs
  .readFileSync(path.resolve('apps/desktop/src/renderer/src/styles/appearance.css'), 'utf8')
  .replace(/\r\n/g, '\n')

describe('v2.6.0 liquid glass material contract', () => {
  it('keys the material to liquid rather than the blur switch', () => {
    expect(css).toContain("html[data-liquid='on']:not(.dark)")
    expect(css).toContain("html[data-liquid='on'].dark")
    expect(css).toContain("html[data-liquid='on'] .ft-app .ft-card")
    expect(css).toContain("html[data-glass='off'] .ft-liquid-layer")
    expect(css).not.toContain("html[data-glass='on'] .ft-app .ft-card")
  })

  it('keeps one shared blur plate and explicitly disables backdrop blur when 毛玻璃 is off', () => {
    expect(css).toContain('backdrop-filter: blur(var(--ft-glass-blur)) saturate(1.18)')
    expect(css.match(/\n\s*backdrop-filter: blur\(var\(--ft-glass-blur\)\)/g)).toHaveLength(1)
    expect(css).toContain("html[data-liquid='on'][data-glass='off']")
    expect(css).toContain('backdrop-filter: none;')
  })

  it('layers stronger light and dark sheen tokens and only animates the decorative layer', () => {
    expect(css).toContain('--ft-liquid-glow-a')
    expect(css).toContain('--ft-liquid-surface-image')
    expect(css).toContain('--ft-liquid-glow-c')
    expect(css).toContain('ft-liquid-bloom-a 18s')
    expect(css).toContain('ft-liquid-bloom-b 24s')
    expect(css).toContain('ft-liquid-bloom-c 28s')
    expect(css).toContain('ft-liquid-ribbon-turn 30s')
    expect(css).toContain('prefers-reduced-motion: reduce')
    expect(css).toContain('animation: none !important')
    expect(css).toContain('will-change: transform')
  })

  it('keeps the shared workbench opaque island out of the liquid enhancement', () => {
    expect(css).toContain('.ft-appearance-island')
    expect(css).toContain('@supports not ((backdrop-filter: blur(1px))')
    expect(css).toContain('.ft-liquid-layer {\n    display: none;')
  })
})
