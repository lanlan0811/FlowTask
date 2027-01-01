import postcss from 'postcss'
import { describe, expect, it } from 'vitest'
import { STYLES } from './styles'

const root = postcss.parse(STYLES)

describe('DSH Visualizer Execution Atlas 样式契约', () => {
  it('所有规则都使用 Visualizer 专属 ftv 命名空间', () => {
    const unscoped: string[] = []
    root.walkRules((rule) => {
      const parent = rule.parent
      if (parent && parent.type === 'atrule' && /keyframes$/.test(parent.name)) return
      if (!rule.selectors.every((selector) => /\.ftv-[a-z0-9_-]+/i.test(selector))) {
        unscoped.push(rule.selector)
      }
    })
    expect(unscoped).toEqual([])
  })

  it('关键帧统一使用 ftv 前缀', () => {
    const names: string[] = []
    root.walkAtRules('keyframes', (rule) => {
      names.push(rule.params)
    })
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((name) => name.startsWith('ftv-'))).toBe(true)
  })

  it('不引入外部资源或逐卡背景模糊', () => {
    expect(STYLES).not.toMatch(/@import\b/i)
    expect(STYLES).not.toMatch(/url\(/i)
    expect(STYLES).not.toMatch(/backdrop-filter\s*:/i)
  })

  it('提供减少动态效果和强制颜色回退', () => {
    expect(STYLES).toContain('@media (prefers-reduced-motion: reduce)')
    expect(STYLES).toContain('@media (forced-colors: active)')
    expect(STYLES).toContain('animation-duration: .01ms !important')
  })

  it('按 DSH 面板宽度响应并使用命名容器', () => {
    expect(STYLES).toContain('container-name: ftv')
    expect(STYLES).toContain('@container ftv (max-width: 1280px)')
    expect(STYLES).toContain('@container ftv (max-width: 980px)')
    expect(STYLES).toContain('@container ftv (max-width: 760px)')
    expect(STYLES).toContain('@container ftv (max-width: 520px)')
  })

  it('浅色和深色共用 DSH 语义令牌与混色状态文字', () => {
    expect(STYLES).toContain('--ftv-bg: var(--dsw-alias-bg-base)')
    expect(STYLES).toContain('--ftv-brand-text:')
    expect(STYLES).toContain('--ftv-success-text:')
    expect(STYLES).toContain('--ftv-warning-text:')
    expect(STYLES).toContain('--ftv-danger-text:')
    expect(STYLES).toContain('color: var(--ftv-success-text)')
    expect(STYLES).toContain('color: var(--ftv-warning-text)')
    expect(STYLES).toContain('color: var(--ftv-danger-text)')
  })

  it('保留三视图、节点检查器与回放坞的视觉钩子', () => {
    expect(STYLES).toContain('.ftv-flow-node')
    expect(STYLES).toContain('.ftv-timeline-row')
    expect(STYLES).toContain('.ftv-tree-row')
    expect(STYLES).toContain('.ftv-inspector')
    expect(STYLES).toContain('.ftv-playback')
    expect(STYLES).toContain('.ftv-session-hero')
  })
})
