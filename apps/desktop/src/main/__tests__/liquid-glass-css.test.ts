import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const css = fs
  .readFileSync(path.resolve('apps/desktop/src/renderer/src/styles/appearance.css'), 'utf8')
  .replace(/\r\n/g, '\n')

describe('v2.6.0 liquid glass material contract', () => {
  it('keeps the single shared backdrop blur plate and does not blur every card', () => {
    expect(css).toContain('backdrop-filter: blur(var(--ft-glass-blur)) saturate(1.18)')
    expect(css).toContain('.ft-liquid-layer::before')
    expect(css.match(/\n\s*backdrop-filter: blur\(var\(--ft-glass-blur\)\)/g)).toHaveLength(1)
  })

  it('layers light and dark sheen tokens and only animates the decorative layer', () => {
    expect(css).toContain('--ft-liquid-glow-a')
    expect(css).toContain('--ft-liquid-surface-image')
    expect(css).toContain('animation: ft-liquid-drift-a 24s')
    expect(css).toContain('animation: ft-liquid-drift-b 31s')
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
