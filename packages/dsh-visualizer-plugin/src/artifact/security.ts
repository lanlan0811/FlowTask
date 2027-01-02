import crypto from 'node:crypto'
import type { JsonValue } from '../protocol'

const REDACTED = '[REDACTED]'

const SENSITIVE_KEY = /(authorization|cookie|password|passwd|secret|token|api[-_]?key|private[-_]?key|credential|connection[-_]?string|database[-_]?url)/i

export function sha256Hex(value: string | Uint8Array): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key)
}

export function redactText(value: string): string {
  let text = value
  text = text.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]'
  )
  text = text.replace(
    /\b(Authorization\s*[:=]\s*)(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{1,2048}/gi,
    `$1${REDACTED}`
  )
  text = text.replace(/^(\s*(?:Cookie|Set-Cookie)\s*[:=]\s*).+$/gim, `$1${REDACTED}`)
  text = text.replace(
    /([a-z][a-z0-9+.-]{0,31}:\/\/)([^/\s:@]{1,128}):([^/\s@]{1,128})@/gi,
    (_match, scheme: string) => `${scheme}${REDACTED}@`
  )
  text = text.replace(
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|token|password|passwd|secret|client[_-]?secret|private[_-]?key|authorization)\b(\s*[:=]\s*)(["']?)([^\s"',;]{1,2048})\3/gi,
    `$1$2${REDACTED}`
  )
  text = text.replace(
    /"((?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|token|password|passwd|secret|client[_-]?secret|private[_-]?key|authorization))"\s*:\s*"[^"]*"/gi,
    `"$1":"${REDACTED}"`
  )
  text = text.replace(/\b[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,253}\.[A-Z]{2,24}\b/gi, '[REDACTED_EMAIL]')
  text = text.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[REDACTED_PHONE]')
  return text
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value
  const marker = '\n[TRUNCATED]'
  const budget = Math.max(0, maxBytes - Buffer.byteLength(marker, 'utf8'))
  let result = ''
  let bytes = 0
  for (const char of value) {
    const next = Buffer.byteLength(char, 'utf8')
    if (bytes + next > budget) break
    result += char
    bytes += next
  }
  return `${result}${marker}`
}

export function safeExcerpt(value: string, maxBytes = 8192): string {
  return truncateUtf8(redactText(value), maxBytes)
}

export function redactValue(
  value: unknown,
  options: { maxDepth?: number; maxStringBytes?: number; maxItems?: number } = {},
  depth = 0
): JsonValue {
  const maxDepth = options.maxDepth ?? 8
  const maxStringBytes = options.maxStringBytes ?? 16 * 1024
  const maxItems = options.maxItems ?? 200
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return truncateUtf8(redactText(value), maxStringBytes)
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return value.toString()
  if (depth >= maxDepth) return '[TRUNCATED]'
  if (Array.isArray(value)) {
    return value.slice(0, maxItems).map((item) => redactValue(item, options, depth + 1))
  }
  if (typeof value === 'object') {
    const output: { [key: string]: JsonValue } = {}
    let count = 0
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (count >= maxItems) break
      count += 1
      if (isSensitiveKey(key)) {
        output[key] = REDACTED
      } else {
        output[key] = redactValue(item, options, depth + 1)
      }
    }
    return output
  }
  return null
}

export function sanitizeLabel(value: string, maxLength = 240): string {
  let cleaned = ''
  for (const char of redactText(value)) {
    const code = char.codePointAt(0) ?? 0
    cleaned += code < 0x20 || code === 0x7f ? ' ' : char
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, maxLength)
}
