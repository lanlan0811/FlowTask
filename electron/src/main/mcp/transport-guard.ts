/**
 * MCP HTTP/SSE 传输安全校验（纯函数，便于单测）
 *
 * 防浏览器跨站调用与 DNS Rebinding：
 * - Origin：仅允许无 Origin（非浏览器客户端）或 loopback 来源
 * - Host：允许 localhost / loopback / 配置的监听地址 / IP 字面量，拒绝任意域名
 */

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1'
}

export function isAllowedMcpOrigin(origin: string | undefined | null): boolean {
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    return isLoopbackHostname(parsed.hostname)
  } catch {
    return false
  }
}

/** 解析 Host 头中的主机名（支持 IPv6 方括号与端口） */
export function parseHostHeader(hostHeader: string | undefined | null): string | null {
  if (!hostHeader) return null
  const trimmed = hostHeader.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']')
    if (end <= 1) return null
    return trimmed.slice(1, end)
  }
  const colon = trimmed.indexOf(':')
  const host = colon === -1 ? trimmed : trimmed.slice(0, colon)
  return host || null
}

function isIpLiteral(hostname: string): boolean {
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(hostname)) {
    return hostname.split('.').every((part) => {
      const num = Number(part)
      return Number.isInteger(num) && num >= 0 && num <= 255
    })
  }
  // IPv6 字面量（包含冒号且仅由十六进制/冒号/点组成）
  return hostname.includes(':') && /^[0-9a-fA-F:.]+$/.test(hostname)
}

export function isAllowedMcpHostHeader(
  hostHeader: string | undefined | null,
  configuredHost: string
): boolean {
  const hostname = parseHostHeader(hostHeader)
  // 缺失 Host 的非浏览器客户端允许通过（浏览器请求必带 Host）
  if (!hostname) return !hostHeader
  if (isLoopbackHostname(hostname)) return true
  if (isIpLiteral(hostname)) return true
  const configured = (configuredHost || '').trim()
  if (configured && configured !== '0.0.0.0' && configured !== '::') {
    return hostname.toLowerCase() === configured.toLowerCase().replace(/^\[|\]$/g, '')
  }
  return false
}

export function evaluateMcpRequestGuard(
  origin: string | undefined | null,
  hostHeader: string | undefined | null,
  configuredHost: string
): { allowed: boolean; reason?: string } {
  if (!isAllowedMcpOrigin(origin)) {
    return { allowed: false, reason: '禁止的 Origin 来源' }
  }
  if (!isAllowedMcpHostHeader(hostHeader, configuredHost)) {
    return { allowed: false, reason: '禁止的 Host 头' }
  }
  return { allowed: true }
}
