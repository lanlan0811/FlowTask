import { describe, expect, it } from 'vitest'
import { redactText, redactValue, safeExcerpt, sanitizeLabel } from './security'

describe('artifact security redaction', () => {
  it('脱敏常见凭据、Cookie、私钥、连接串与个人信息', () => {
    const raw = [
      'Authorization: Bearer abc.def.ghi',
      'Cookie: sid=secret-cookie',
      'password=hunter2',
      'postgres://user:pass@db.example.com/app',
      '-----BEGIN PRIVATE KEY-----',
      'private-material',
      '-----END PRIVATE KEY-----',
      'contact alice@example.com or 13800138000'
    ].join('\n')
    const redacted = redactText(raw)
    expect(redacted).not.toContain('abc.def.ghi')
    expect(redacted).not.toContain('secret-cookie')
    expect(redacted).not.toContain('hunter2')
    expect(redacted).not.toContain('user:pass')
    expect(redacted).not.toContain('private-material')
    expect(redacted).not.toContain('alice@example.com')
    expect(redacted).not.toContain('13800138000')
    expect(redacted).toContain('[REDACTED]')
    expect(redacted).toContain('[REDACTED_EMAIL]')
    expect(redacted).toContain('[REDACTED_PHONE]')
  })

  it('递归脱敏敏感字段并限制深度和大小', () => {
    const value = redactValue({
      token: 'secret-token',
      nested: { password: 'secret-password', safe: 'hello' },
      list: Array.from({ length: 300 }, (_, index) => index),
      long: 'x'.repeat(200)
    }, { maxDepth: 4, maxItems: 10, maxStringBytes: 50 })
    expect(value).toMatchObject({
      token: '[REDACTED]',
      nested: { password: '[REDACTED]', safe: 'hello' }
    })
    expect((value as { list: unknown[] }).list).toHaveLength(10)
    expect(String((value as { long: string }).long)).toContain('[TRUNCATED]')
  })

  it('安全摘录与标签不会泄漏密钥或控制字符', () => {
    expect(safeExcerpt('token=abc123', 100)).toBe('token=[REDACTED]')
    expect(sanitizeLabel('  name\u0000\nwith\r\nspace  ')).toBe('name with space')
  })

  it('长文本脱敏保持线性耗时，避免预览阻塞', () => {
    const start = Date.now()
    redactText('a'.repeat(256 * 1024))
    expect(Date.now() - start).toBeLessThan(1_000)
  })
})
