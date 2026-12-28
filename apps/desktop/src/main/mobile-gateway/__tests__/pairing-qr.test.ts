import { describe, expect, it } from 'vitest'
import { MobileGatewayError } from '../types'
import {
  buildPairingQrPayload,
  createPairingChallenge,
  pairingQrJson,
  renderPairingQrSvg
} from '../pairing-qr'

const IDENTITY = {
  serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
  caFingerprint: `sha256:${'a'.repeat(64)}`
}

describe('Mobile Gateway 二维码配对载荷', () => {
  it('固定只包含地址/端口/API版本/serverId/挑战/CA指纹，不包含 Token 或额外字段', () => {
    const challenge = createPairingChallenge()
    const payload = buildPairingQrPayload({
      identity: IDENTITY,
      host: '192.168.50.10',
      port: 47443,
      challengeId: challenge.challengeId,
      challengeSecret: challenge.challengeSecret
    })
    expect(Object.keys(payload)).toEqual([
      'host',
      'port',
      'apiVersion',
      'serverId',
      'challengeId',
      'challengeSecret',
      'caFingerprint'
    ])
    expect(payload).toMatchObject({
      host: '192.168.50.10',
      port: 47443,
      apiVersion: 1,
      serverId: IDENTITY.serverId,
      challengeId: challenge.challengeId,
      challengeSecret: challenge.challengeSecret,
      caFingerprint: IDENTITY.caFingerprint
    })
    expect(challenge.challengeId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
    expect(challenge.challengeSecret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const json = pairingQrJson(payload)
    expect(json).not.toMatch(/token|password|privateKey|bearer/i)
  })

  it('拒绝非私有地址、无效端口、无效 CA 指纹、非 UUID 和弱挑战秘密', () => {
    const challenge = createPairingChallenge()
    const base = {
      identity: IDENTITY,
      host: '192.168.50.10',
      port: 47443,
      challengeId: challenge.challengeId,
      challengeSecret: challenge.challengeSecret
    }
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...base, host: '8.8.8.8' }, 'INTERFACE_NOT_PRIVATE'],
      [{ ...base, host: '0.0.0.0' }, 'INTERFACE_NOT_PRIVATE'],
      [{ ...base, host: '127.0.0.1' }, 'INTERFACE_NOT_PRIVATE'],
      [{ ...base, port: 0 }, 'INVALID_SELECTION'],
      [{ ...base, port: 70000 }, 'INVALID_SELECTION'],
      [{ ...base, identity: { ...IDENTITY, serverId: 'not-a-uuid' } }, 'INVALID_SELECTION'],
      [{ ...base, identity: { ...IDENTITY, caFingerprint: 'sha1:abc' } }, 'INVALID_SELECTION'],
      [{ ...base, challengeId: 'not-a-uuid' }, 'INVALID_SELECTION'],
      [{ ...base, challengeSecret: 'short' }, 'INVALID_SELECTION']
    ]
    for (const [input, code] of cases) {
      let caught: unknown = null
      try {
        buildPairingQrPayload(input as unknown as Parameters<typeof buildPairingQrPayload>[0])
      } catch (error) {
        caught = error
      }
      expect(caught, JSON.stringify(input)).toBeInstanceOf(MobileGatewayError)
      expect((caught as MobileGatewayError).code).toBe(code)
    }
  })

  it('在本地生成确定性的 SVG 二维码，不依赖网络；相同载荷输出一致', () => {
    const challenge = createPairingChallenge()
    const payload = buildPairingQrPayload({
      identity: IDENTITY,
      host: '10.1.2.3',
      port: 47443,
      challengeId: challenge.challengeId,
      challengeSecret: challenge.challengeSecret
    })
    const first = renderPairingQrSvg(payload)
    const second = renderPairingQrSvg(payload)
    expect(first).toBe(second)
    expect(first.startsWith('<svg')).toBe(true)
    expect(first).toContain('</svg>')
    expect(first).toContain('viewBox')
    const other = buildPairingQrPayload({
      identity: IDENTITY,
      host: '10.1.2.4',
      port: 47443,
      challengeId: challenge.challengeId,
      challengeSecret: challenge.challengeSecret
    })
    expect(renderPairingQrSvg(other)).not.toBe(first)
  })

  it('每次创建的一次性挑战互不相同', () => {
    const first = createPairingChallenge()
    const second = createPairingChallenge()
    expect(first.challengeId).not.toBe(second.challengeId)
    expect(first.challengeSecret).not.toBe(second.challengeSecret)
  })
})
