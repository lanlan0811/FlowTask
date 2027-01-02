import { describe, expect, it } from 'vitest'
import { diffText } from './diff'
import { sanitizeHtml, sanitizeSvg, wrapSandboxHtml } from './sanitize'

describe('artifact preview sanitization', () => {
  it('HTML 移除脚本、事件、表单、外链和内嵌活动内容', () => {
    const raw = [
      '<h1 onclick="steal()">Title</h1>',
      '<script>parent.postMessage("x", "*")</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<form action="https://evil.example"><input name="x"></form>',
      '<a href="javascript:alert(1)">link</a>',
      '<img src="https://evil.example/x.png" onerror="steal()">',
      '<svg><script>steal()</script></svg>',
      '<p style="background:url(https://evil.example)">safe</p>'
    ].join('')
    const sanitized = sanitizeHtml(raw)
    expect(sanitized.html).not.toContain('<script')
    expect(sanitized.html).not.toContain('onclick')
    expect(sanitized.html).not.toContain('onerror')
    expect(sanitized.html).not.toContain('<iframe')
    expect(sanitized.html).not.toContain('<form')
    expect(sanitized.html).not.toContain('javascript:')
    expect(sanitized.html).not.toContain('https://evil.example')
    expect(sanitized.html).toContain('Title')
    const wrapped = wrapSandboxHtml(sanitized.html)
    expect(wrapped).toContain("script-src 'none'")
    expect(wrapped).toContain("connect-src 'none'")
    expect(wrapped).toContain("form-action 'none'")
  })

  it('SVG 移除脚本、外链和 foreignObject', () => {
    const raw = '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>x()</script><a href="https://evil.example"><text>Hi</text></a><foreignObject><iframe src="x"></iframe></foreignObject><rect width="10" height="10"/></svg>'
    const sanitized = sanitizeSvg(raw)
    expect(sanitized.svg).toContain('<svg')
    expect(sanitized.svg).toContain('<rect')
    expect(sanitized.svg).not.toContain('<script')
    expect(sanitized.svg).not.toContain('onload')
    expect(sanitized.svg).not.toContain('evil.example')
    expect(sanitized.svg).not.toContain('foreignObject')
  })
})

describe('artifact diff', () => {
  it('生成添加、删除和保留行并统计数量', () => {
    const result = diffText('a\nb\nc\n', 'a\nB\nc\nd\n')
    expect(result.removed).toBe(1)
    expect(result.added).toBe(2)
    expect(result.changes.some((change) => change.type === 'equal' && change.line === 'a')).toBe(true)
    expect(result.changes.some((change) => change.type === 'remove' && change.line === 'b')).toBe(true)
    expect(result.changes.some((change) => change.type === 'add' && change.line === 'B')).toBe(true)
  })

  it('相同内容全部为保留行，超长输入被标记截断', () => {
    expect(diffText('same', 'same').changes).toEqual([
      { type: 'equal', line: 'same', oldLine: 1, newLine: 1 }
    ])
    const large = diffText('a\nb\nc\n', 'x\ny\nz\n', { maxInputLines: 2 })
    expect(large.truncated).toBe(true)
  })
})
