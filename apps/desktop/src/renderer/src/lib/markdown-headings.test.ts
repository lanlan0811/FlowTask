import { describe, expect, it } from 'vitest'
import {
  extractMarkdownHeadings,
  plainHeadingText,
  slugifyMarkdownHeading,
  stripMarkdownFrontmatter
} from './markdown-headings'

describe('Markdown 标题与目录辅助', () => {
  it('只移除开头的 frontmatter，保留正文与归属标记', () => {
    const content = '---\nname: flowtask\n---\n\n<!-- mark -->\n# 正文\n'
    expect(stripMarkdownFrontmatter(content)).toBe('\n<!-- mark -->\n# 正文\n')
    expect(stripMarkdownFrontmatter('# 没有 frontmatter')).toBe('# 没有 frontmatter')
  })

  it('提取标题时跳过代码围栏，去重并保持渲染用 id 规则稳定', () => {
    const headings = extractMarkdownHeadings(
      [
        '---',
        'name: flowtask',
        '---',
        '# FlowTask MCP 使用指南',
        '## `调用` 节奏（必须）',
        '### 串行 **调用**',
        '```md',
        '## 代码围栏里的伪标题',
        '```',
        '~~~~',
        '## 另一个伪标题',
        '~~~~',
        '## 重复',
        '## 重复',
        '### [带链接](https://example.com)'
      ].join('\n')
    )
    expect(headings).toEqual([
      { id: 'doc-flowtask-mcp-使用指南', text: 'FlowTask MCP 使用指南', level: 1 },
      { id: 'doc-调用-节奏必须', text: '调用 节奏（必须）', level: 2 },
      { id: 'doc-串行-调用', text: '串行 调用', level: 3 },
      { id: 'doc-重复', text: '重复', level: 2 },
      { id: 'doc-重复-2', text: '重复', level: 2 },
      { id: 'doc-带链接', text: '带链接', level: 3 }
    ])
    expect(plainHeadingText('`代码` **加粗**')).toBe('代码 加粗')
    expect(slugifyMarkdownHeading('  （）。 ')).toBe('section')
  })
})
