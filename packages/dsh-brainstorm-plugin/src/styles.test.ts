import postcss from 'postcss'
import { describe, expect, it } from 'vitest'
import { SHARED_STYLE_APPENDIX } from './styles'

const root = postcss.parse(SHARED_STYLE_APPENDIX)

describe('DSH Glass Studio 样式契约', () => {
  it('所有规则都限定在 DSH 作用域内', () => {
    const unscoped: string[] = []
    root.walkRules((rule) => {
      const parent = rule.parent
      if (parent && parent.type === 'atrule' && /keyframes$/.test(parent.name)) return
      if (!rule.selectors.every((selector) => selector.includes('.flowtask-dsh-scope'))) {
        unscoped.push(rule.selector)
      }
    })
    expect(unscoped).toEqual([])
  })

  it('关键帧统一使用 ftdsh 前缀', () => {
    const names: string[] = []
    root.walkAtRules('keyframes', (rule) => {
      names.push(rule.params)
    })
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((name) => name.startsWith('ftdsh-'))).toBe(true)
  })

  it('不引入外部资源或逐卡背景模糊', () => {
    expect(SHARED_STYLE_APPENDIX).not.toMatch(/@import\b/i)
    expect(SHARED_STYLE_APPENDIX).not.toMatch(/url\(/i)
    expect(SHARED_STYLE_APPENDIX).not.toMatch(/backdrop-filter\s*:/i)
  })

  it('提供减少动态效果和强制颜色回退', () => {
    expect(SHARED_STYLE_APPENDIX).toContain('@media (prefers-reduced-motion: reduce)')
    expect(SHARED_STYLE_APPENDIX).toContain('@media (forced-colors: active)')
  })

  it('按 DSH 面板宽度而不是浏览器视口响应', () => {
    expect(SHARED_STYLE_APPENDIX).toContain('container-name: ftdsh')
    expect(SHARED_STYLE_APPENDIX).toContain('@container ftdsh (max-width: 980px)')
    expect(SHARED_STYLE_APPENDIX).toContain('@container ftdsh (max-width: 860px)')
  })

  it('工作台使用 DSH 主题表面与节点覆盖', () => {
    expect(SHARED_STYLE_APPENDIX).toContain('.flowtask-dsh-scope .ft-stormpage .ft-mind-node')
    expect(SHARED_STYLE_APPENDIX).toContain('--ft-node-surface: var(--dsw-alias-bg-layer-1)')
    expect(SHARED_STYLE_APPENDIX).toContain('--ftdsh-on-brand: var(--ts-color-action-primary-text)')
  })

  it('浅色状态文字使用混入主文字色的局部令牌而不是直接使用高亮状态色', () => {
    expect(SHARED_STYLE_APPENDIX).toContain('--ftdsh-success-text:')
    expect(SHARED_STYLE_APPENDIX).toContain('--ftdsh-warning-text:')
    expect(SHARED_STYLE_APPENDIX).toContain('--ftdsh-danger-text:')
    expect(SHARED_STYLE_APPENDIX).toContain('color: var(--ftdsh-success-text)')
    expect(SHARED_STYLE_APPENDIX).toContain('color: var(--ftdsh-warning-text)')
    expect(SHARED_STYLE_APPENDIX).toContain('color: var(--ftdsh-danger-text)')
  })
})
