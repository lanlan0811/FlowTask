import {
  evaluateMcpRequestGuard,
  isAllowedMcpHostHeader,
  isAllowedMcpOrigin,
  isLoopbackHostname
} from './transport-guard'

describe('MCP 传输层 Origin/Host 校验', () => {
  test('loopback 判断', () => {
    expect(isLoopbackHostname('localhost')).toBe(true)
    expect(isLoopbackHostname('127.0.0.1')).toBe(true)
    expect(isLoopbackHostname('[::1]')).toBe(true)
    expect(isLoopbackHostname('evil.com')).toBe(false)
  })

  test('Origin 仅允许无来源或 loopback 来源', () => {
    expect(isAllowedMcpOrigin(undefined)).toBe(true)
    expect(isAllowedMcpOrigin('http://localhost:5173')).toBe(true)
    expect(isAllowedMcpOrigin('http://127.0.0.1:3000')).toBe(true)
    expect(isAllowedMcpOrigin('https://evil.example.com')).toBe(false)
    expect(isAllowedMcpOrigin('null')).toBe(false)
  })

  test('Host 允许 loopback/IP 字面量/配置主机，拒绝任意域名', () => {
    expect(isAllowedMcpHostHeader('localhost:3100', '127.0.0.1')).toBe(true)
    expect(isAllowedMcpHostHeader('127.0.0.1:3100', '127.0.0.1')).toBe(true)
    expect(isAllowedMcpHostHeader('[::1]:3100', '127.0.0.1')).toBe(true)
    expect(isAllowedMcpHostHeader('192.168.1.8:3100', '0.0.0.0')).toBe(true)
    expect(isAllowedMcpHostHeader('my-host.local:3100', 'my-host.local')).toBe(true)
    expect(isAllowedMcpHostHeader('evil.example.com:3100', '127.0.0.1')).toBe(false)
    expect(isAllowedMcpHostHeader('evil.example.com:3100', '0.0.0.0')).toBe(false)
    expect(isAllowedMcpHostHeader(undefined, '127.0.0.1')).toBe(true)
  })

  test('综合判定', () => {
    expect(
      evaluateMcpRequestGuard('https://evil.example.com', '127.0.0.1:3100', '127.0.0.1').allowed
    ).toBe(false)
    expect(
      evaluateMcpRequestGuard(undefined, 'evil.example.com', '127.0.0.1').allowed
    ).toBe(false)
    expect(
      evaluateMcpRequestGuard(undefined, '127.0.0.1:3100', '127.0.0.1').allowed
    ).toBe(true)
  })
})
