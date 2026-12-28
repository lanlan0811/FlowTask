import 'reflect-metadata'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { X509Certificate as NodeX509Certificate, createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { MobileGatewayError } from '../types'
import type { SecretProtector } from '../dpapi'
import { MobileGatewayTlsService } from '../tls'

class MemoryProtector implements SecretProtector {
  async protect(plaintext: Buffer): Promise<Buffer> {
    return Buffer.concat([Buffer.from('test-sealed:'), plaintext])
  }

  async unprotect(sealed: Buffer): Promise<Buffer> {
    const prefix = Buffer.from('test-sealed:')
    if (!sealed.subarray(0, prefix.length).equals(prefix)) {
      throw new Error('invalid test seal')
    }
    return sealed.subarray(prefix.length)
  }
}

const temporaryDirs: string[] = []

function temporaryDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-tls-'))
  temporaryDirs.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

function createService(
  stateDir: string,
  options: {
    now?: () => Date
    caValidityDays?: number
    leafValidityHours?: number
    protector?: SecretProtector
  } = {}
): MobileGatewayTlsService {
  return new MobileGatewayTlsService({
    stateDir,
    protector: options.protector ?? new MemoryProtector(),
    ...(options.now ? { now: options.now } : {}),
    ...(options.caValidityDays === undefined ? {} : { caValidityDays: options.caValidityDays }),
    ...(options.leafValidityHours === undefined ? {} : { leafValidityHours: options.leafValidityHours })
  })
}

describe('Mobile Gateway 本地 CA/TLS', () => {
  it('首次生成独立本地 CA，DPAPI 密文落盘且不包含明文私钥；指纹是 CA SPKI SHA-256', async () => {
    const stateDir = temporaryDir()
    const service = createService(stateDir, { now: () => new Date('2026-12-28T00:00:00.000Z') })
    const identity = await service.ensureIdentity()
    expect(identity.serverId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
    expect(identity.caFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(identity.createdAt).toBe('2026-12-28T00:00:00.000Z')
    const ca = new NodeX509Certificate(identity.caCertificatePem)
    expect(ca.ca).toBe(true)
    expect(ca.verify(ca.publicKey)).toBe(true)
    const spki = ca.publicKey.export({ type: 'spki', format: 'der' })
    expect(identity.caFingerprint).toBe(`sha256:${createHash('sha256').update(spki).digest('hex')}`)

    const raw = fs.readFileSync(path.join(stateDir, 'ca.json'), 'utf8')
    const state = JSON.parse(raw) as Record<string, unknown>
    expect(state.protection).toBe('windows-dpapi-current-user')
    expect(typeof state.caPrivateKeyProtected).toBe('string')
    expect(raw).not.toContain('BEGIN PRIVATE KEY')
    expect(raw).not.toContain('PRIVATE KEY')
    expect(Object.keys(state).sort()).toEqual(
      [
        'version',
        'serverId',
        'createdAt',
        'caCertificatePem',
        'caPublicKeySpki',
        'caPrivateKeyProtected',
        'protection'
      ].sort()
    )
  })

  it('为选定私有 IPv4 签发带 IP SAN 的短时叶证书，可被 CA 验证且不匹配其他地址', async () => {
    const now = new Date('2026-12-28T00:00:00.000Z')
    const service = createService(temporaryDir(), {
      now: () => now,
      leafValidityHours: 12
    })
    const identity = await service.ensureIdentity()
    const leaf = await service.issueLeafCertificate('192.168.50.10')
    expect(leaf.address).toBe('192.168.50.10')
    expect(leaf.serverId).toBe(identity.serverId)
    expect(leaf.caFingerprint).toBe(identity.caFingerprint)
    expect(leaf.keyPem).toContain('BEGIN PRIVATE KEY')
    expect(leaf.chainPem).toContain('BEGIN CERTIFICATE')
    expect(leaf.chainPem).toContain(identity.caCertificatePem.trim())

    const ca = new NodeX509Certificate(identity.caCertificatePem)
    const cert = new NodeX509Certificate(leaf.certificatePem)
    expect(cert.ca).toBe(false)
    expect(cert.verify(ca.publicKey)).toBe(true)
    expect(cert.issuer).toBe(ca.subject)
    expect(cert.checkIP('192.168.50.10')).toBe('192.168.50.10')
    expect(cert.checkIP('192.168.50.11')).toBeFalsy()
    expect(cert.checkHost('gateway.local')).toBeFalsy()
    expect(new Date(cert.validFrom).getTime()).toBe(now.getTime() - 5 * 60_000)
    expect(new Date(cert.validTo).getTime()).toBe(now.getTime() + 12 * 60 * 60_000)
    expect(new Date(leaf.expiresAt).getTime()).toBe(new Date(cert.validTo).getTime())
  })

  it('重新加载 CA 身份保持一致并能继续签发，且并发 ensure 只生成一份', async () => {
    const stateDir = temporaryDir()
    const service = createService(stateDir)
    const [first, second] = await Promise.all([service.ensureIdentity(), service.ensureIdentity()])
    expect(first).toEqual(second)
    const reloaded = createService(stateDir)
    const identity = await reloaded.ensureIdentity()
    expect(identity.serverId).toBe(first.serverId)
    expect(identity.caFingerprint).toBe(first.caFingerprint)
    const leaf = await reloaded.issueLeafCertificate('10.1.2.3')
    const ca = new NodeX509Certificate(identity.caCertificatePem)
    expect(new NodeX509Certificate(leaf.certificatePem).verify(ca.publicKey)).toBe(true)
  })

  it('CA 轮换生成新指纹/新 serverId，旧叶证书不再被新 CA 验证，必须重新配对', async () => {
    const service = createService(temporaryDir())
    const before = await service.ensureIdentity()
    const oldLeaf = await service.issueLeafCertificate('192.168.50.10')
    const after = await service.rotateCa()
    expect(after.caFingerprint).not.toBe(before.caFingerprint)
    expect(after.serverId).not.toBe(before.serverId)
    expect(await service.ensureIdentity()).toEqual(after)
    const newLeaf = await service.issueLeafCertificate('192.168.50.10')
    expect(newLeaf.caFingerprint).toBe(after.caFingerprint)
    const newCa = new NodeX509Certificate(after.caCertificatePem)
    const oldCert = new NodeX509Certificate(oldLeaf.certificatePem)
    expect(oldCert.verify(newCa.publicKey)).toBe(false)
    expect(new NodeX509Certificate(newLeaf.certificatePem).verify(newCa.publicKey)).toBe(true)
  })

  it('损坏、替换或过期 CA 状态 fail closed，不静默生成新 CA', async () => {
    const corruptDir = temporaryDir()
    fs.writeFileSync(path.join(corruptDir, 'ca.json'), '{not-json', 'utf8')
    await expect(createService(corruptDir).ensureIdentity()).rejects.toMatchObject({
      code: 'TLS_UNAVAILABLE'
    })
    expect(fs.readFileSync(path.join(corruptDir, 'ca.json'), 'utf8')).toBe('{not-json')

    const tamperedDir = temporaryDir()
    const service = createService(tamperedDir)
    await service.ensureIdentity()
    const statePath = path.join(tamperedDir, 'ca.json')
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Record<string, unknown>
    const protectedKey = Buffer.from(String(state.caPrivateKeyProtected), 'base64')
    protectedKey[0] = (protectedKey[0]! + 1) & 0xff
    state.caPrivateKeyProtected = protectedKey.toString('base64')
    fs.writeFileSync(statePath, JSON.stringify(state), 'utf8')
    await expect(createService(tamperedDir).ensureIdentity()).rejects.toMatchObject({
      code: 'TLS_UNAVAILABLE'
    })

    const expiredDir = temporaryDir()
    const createdAt = new Date('2026-01-01T00:00:00.000Z')
    const creator = createService(expiredDir, {
      now: () => createdAt,
      caValidityDays: 1
    })
    await creator.ensureIdentity()
    const expired = createService(expiredDir, {
      now: () => new Date(createdAt.getTime() + 2 * 24 * 60 * 60 * 1000),
      caValidityDays: 1
    })
    await expect(expired.ensureIdentity()).rejects.toMatchObject({ code: 'TLS_UNAVAILABLE' })
  })

  it('拒绝为公网、回环或通配地址签发叶证书', async () => {
    const service = createService(temporaryDir())
    for (const address of ['8.8.8.8', '127.0.0.1', '0.0.0.0', '169.254.1.1']) {
      await expect(service.issueLeafCertificate(address)).rejects.toBeInstanceOf(MobileGatewayError)
      await expect(service.issueLeafCertificate(address)).rejects.toMatchObject({
        code: 'INTERFACE_NOT_PRIVATE'
      })
    }
  })

  it('提供的 TLS 材料使用叶证书链、私钥与 CA 证书，并声明 TLS 1.2 下限', async () => {
    const service = createService(temporaryDir(), { leafValidityHours: 1 })
    const material = await service.getTlsMaterial('192.168.10.20')
    expect(material.minVersion).toBe('TLSv1.2')
    expect(String(material.key)).toContain('BEGIN PRIVATE KEY')
    expect(String(material.cert).split('BEGIN CERTIFICATE').length).toBe(3)
    expect(String(material.ca)).toContain('BEGIN CERTIFICATE')
  })

  const windowsIt = process.platform === 'win32' ? it : it.skip
  windowsIt(
    '默认 Windows DPAPI 保护下 CA 离线保存与重载签发可用',
    async () => {
      const stateDir = temporaryDir()
      const created = await new MobileGatewayTlsService({ stateDir }).ensureIdentity()
      const state = JSON.parse(fs.readFileSync(path.join(stateDir, 'ca.json'), 'utf8')) as Record<
        string,
        unknown
      >
      expect(state.protection).toBe('windows-dpapi-current-user')
      expect(String(state.caPrivateKeyProtected)).not.toContain('BEGIN PRIVATE KEY')
      const reloaded = new MobileGatewayTlsService({ stateDir })
      const restored = await reloaded.ensureIdentity()
      expect(restored.caFingerprint).toBe(created.caFingerprint)
      const leaf = await reloaded.issueLeafCertificate('192.168.50.10')
      const ca = new NodeX509Certificate(created.caCertificatePem)
      expect(new NodeX509Certificate(leaf.certificatePem).verify(ca.publicKey)).toBe(true)
    },
    45_000
  )
})
