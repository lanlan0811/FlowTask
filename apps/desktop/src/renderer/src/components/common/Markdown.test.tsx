// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { Markdown } from './Markdown'

afterEach(() => cleanup())

describe('Markdown 安全渲染与标题锚点', () => {
  it('启用 headingIds 后生成与目录一致的 id，保留 GFM 表格并过滤脚本与危险链接', () => {
    render(
      <Markdown headingIds>
        {[
          '## 调用节奏（必须）',
          '',
          '| 工具 | 用途 |',
          '| --- | --- |',
          '| `query_tasks` | 查询 |',
          '',
          '## 调用节奏（必须）',
          '',
          '<script>window.__flowtaskXss = true</script>',
          '',
          '<img src=x onerror="window.__flowtaskXss = true">',
          '',
          '[危险链接](javascript:alert(1))'
        ].join('\n')}
      </Markdown>
    )

    const headings = screen.getAllByRole('heading', { level: 2, name: '调用节奏（必须）' })
    expect(headings.map((heading) => heading.id)).toEqual([
      'doc-调用节奏必须',
      'doc-调用节奏必须-2'
    ])
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByText('query_tasks').tagName).toBe('CODE')
    expect(document.querySelector('script')).toBeNull()
    expect(document.querySelector('[onerror]')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    const link = screen.getByText('危险链接').closest('a')
    expect(link).not.toBeNull()
    expect(link?.getAttribute('href') ?? '').not.toContain('javascript:')
    expect((window as unknown as { __flowtaskXss?: boolean }).__flowtaskXss).not.toBe(true)
  })

  it('未启用 headingIds 时保持既有调用方式不额外添加锚点', () => {
    render(<Markdown>{'## 普通标题\n\n正文'}</Markdown>)
    expect(screen.getByRole('heading', { level: 2, name: '普通标题' }).id).toBe('')
    expect(screen.getByText('正文')).toBeTruthy()
  })
})
