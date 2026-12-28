import 'reflect-metadata'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes, randomUUID, webcrypto } from 'node:crypto'
import { X509Certificate as NodeX509Certificate } from 'node:crypto'
import * as x509 from '@peculiar/x509'
import { createDefaultSecretProtector, type SecretProtector } from './dpapi'
import { isPrivateIPv4 } from './network'
import {
  MobileGatewayError,
  type MobileGatewayTlsMaterial
} from './types'

type NodeCryptoKey = import('node:crypto').webcrypto.CryptoKey
type NodeCryptoKeyPair = import('node:crypto').webcrypto.CryptoKeyPair

const CA_STATE_FILE = 'ca.json'
const CA_STATE_VERSION = 1
const CA_PROTECTION = 'windows-dpapi-current-user'
const ECDSA_KEY_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const
const ECDSA_SIGN_ALGORITHM = { name: 'ECDSA', hash: 'SHA-256' } as const
const DEFAULT_CA_VALIDITY_DAYS = 3650
const DEFAULT_LEAF_VALIDITY_HOURS = 24
const CLOCK_SKEW_MS = 5 * 60 * 1000

interface StoredCaState {
  version: 1
  serverId: string
  createdAt: string
  caCertificatePem: string
  caPublicKeySpki: string
  caPrivateKeyProtected: string
  protection: typeof CA_PROTECTION
}

export interface MobileGatewayCaIdentity {
  serverId: string
  caCertificatePem: string
  caFingerprint: string
  createdAt: string
}

export interface MobileGatewayLeafCertificate {
  serverId: string
  address: string
  keyPem: string
  certificatePem: string
  chainPem: string
  caCertificatePem: string
  caFingerprint: string
  expiresAt: string
}

interface LoadedCa {
  identity: MobileGatewayCaIdentity
  certificate: x509.X509Certificate
  privateKey: NodeCryptoKey
  publicKey: NodeCryptoKey
  expiresAtMs: number
}

export interface MobileGatewayTlsServiceOptions {
  stateDir: string
  protector?: SecretProtector
  now?: () => Date
  caValidityDays?: number
  leafValidityHours?: number
}

function pemEncode(label: string, der: ArrayBuffer | Uint8Array): string {
  const base64 = Buffer.from(der instanceof Uint8Array ? der : new Uint8Array(der))
    .toString('base64')
    .match(/.{1,64}/g)
    ?.join('\n')
  return `-----BEGIN ${label}-----\n${base64 ?? ''}\n-----END ${label}-----\n`
}

function serialNumber(): string {
  // 最高半字节固定为 1，保证 ASN.1 正整数且不与旧证书复用。
  return `01${randomBytes(15).toString('hex')}`
}

function fingerprintOfSpki(spkiDer: Uint8Array): string {
  return `sha256:${createHash('sha256').update(spkiDer).digest('hex')}`
}

function normalizePem(pem: string): string {
  return pem.endsWith('\n') ? pem : `${pem}\n`
}

function uuidOf(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new MobileGatewayError('TLS_UNAVAILABLE', `CA 状态字段 ${field} 无效，拒绝使用`)
  }
  return value
}

/**
 * 每安装独立的本地 CA、短时 IP SAN 叶证书及 CA 轮换。
 *
 * CA 私钥只以 DPAPI 密文写入 Gateway 安全目录；不进入 Core 数据目录、
 * 普通日志、二维码或仓库。设备撤销/配对状态与 CA 轮换联动由 M1-03 接入。
 */
export class MobileGatewayTlsService {
  private readonly stateDir: string
  private readonly statePath: string
  private readonly protector: SecretProtector
  private readonly now: () => Date
  private readonly caValidityDays: number
  private readonly leafValidityHours: number
  private operation: Promise<unknown> = Promise.resolve()
  private cachedCa: LoadedCa | null = null

  constructor(options: MobileGatewayTlsServiceOptions) {
    this.stateDir = path.resolve(options.stateDir)
    this.statePath = path.join(this.stateDir, CA_STATE_FILE)
    this.protector = options.protector ?? createDefaultSecretProtector()
    this.now = options.now ?? (() => new Date())
    this.caValidityDays = options.caValidityDays ?? DEFAULT_CA_VALIDITY_DAYS
    this.leafValidityHours = options.leafValidityHours ?? DEFAULT_LEAF_VALIDITY_HOURS
    if (!Number.isInteger(this.caValidityDays) || this.caValidityDays < 1) {
      throw new Error('caValidityDays 必须为正整数')
    }
    if (!Number.isFinite(this.leafValidityHours) || this.leafValidityHours <= 0 || this.leafValidityHours > 168) {
      throw new Error('leafValidityHours 必须在 (0, 168] 范围内')
    }
  }

  async ensureIdentity(): Promise<MobileGatewayCaIdentity> {
    return this.enqueue(async () => (await this.resolveCa()).identity)
  }

  /** 显式轮换 CA；调用方（M1-03 设备存储）必须据此清除既有设备授权。 */
  async rotateCa(): Promise<MobileGatewayCaIdentity> {
    return this.enqueue(async () => {
      const generated = await this.generateCa()
      this.cachedCa = generated
      return generated.identity
    })
  }

  async issueLeafCertificate(address: string): Promise<MobileGatewayLeafCertificate> {
    if (!isPrivateIPv4(address)) {
      throw new MobileGatewayError('INTERFACE_NOT_PRIVATE', '只能为私有 IPv4 地址签发叶证书')
    }
    return this.enqueue(async () => {
      const ca = await this.resolveCa()
      const leafKeys = (await webcrypto.subtle.generateKey(
        ECDSA_KEY_ALGORITHM,
        true,
        ['sign', 'verify']
      )) as NodeCryptoKeyPair
      const now = this.now()
      const notBefore = new Date(now.getTime() - CLOCK_SKEW_MS)
      const notAfter = new Date(now.getTime() + this.leafValidityHours * 60 * 60 * 1000)
      const leaf = await x509.X509CertificateGenerator.create({
        serialNumber: serialNumber(),
        subject: 'CN=FlowTask Mobile Gateway',
        issuer: ca.certificate.subject,
        notBefore,
        notAfter,
        signingAlgorithm: ECDSA_SIGN_ALGORITHM,
        publicKey: leafKeys.publicKey,
        signingKey: ca.privateKey,
        extensions: [
          new x509.BasicConstraintsExtension(false, undefined, true),
          new x509.KeyUsagesExtension(
            x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment,
            true
          ),
          new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth], false),
          new x509.SubjectAlternativeNameExtension([{ type: x509.IP, value: address }], false)
        ]
      })
      const privateKeyDer = await webcrypto.subtle.exportKey('pkcs8', leafKeys.privateKey)
      const keyPem = pemEncode('PRIVATE KEY', privateKeyDer)
      const certificatePem = normalizePem(leaf.toString('pem'))
      return {
        serverId: ca.identity.serverId,
        address,
        keyPem,
        certificatePem,
        chainPem: `${certificatePem}${ca.identity.caCertificatePem}`,
        caCertificatePem: ca.identity.caCertificatePem,
        caFingerprint: ca.identity.caFingerprint,
        expiresAt: notAfter.toISOString()
      }
    })
  }

  async getTlsMaterial(address: string): Promise<MobileGatewayTlsMaterial> {
    const leaf = await this.issueLeafCertificate(address)
    return {
      key: leaf.keyPem,
      cert: leaf.chainPem,
      ca: leaf.caCertificatePem,
      minVersion: 'TLSv1.2'
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.operation.then(operation, operation)
    this.operation = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async resolveCa(): Promise<LoadedCa> {
    if (this.cachedCa) {
      if (this.now().getTime() > this.cachedCa.expiresAtMs) {
        throw new MobileGatewayError('TLS_UNAVAILABLE', '本地 CA 已过期，需要显式轮换后重新配对')
      }
      return this.cachedCa
    }
    if (!fs.existsSync(this.statePath)) {
      const generated = await this.generateCa()
      this.cachedCa = generated
      return generated
    }
    const loaded = await this.loadCa()
    this.cachedCa = loaded
    return loaded
  }

  private async generateCa(): Promise<LoadedCa> {
    const now = this.now()
    const keys = (await webcrypto.subtle.generateKey(
      ECDSA_KEY_ALGORITHM,
      true,
      ['sign', 'verify']
    )) as NodeCryptoKeyPair
    const caCert = await x509.X509CertificateGenerator.createSelfSigned({
      serialNumber: serialNumber(),
      name: 'CN=FlowTask Mobile Gateway Local CA, O=FlowTask',
      keys,
      notBefore: new Date(now.getTime() - CLOCK_SKEW_MS),
      notAfter: new Date(now.getTime() + this.caValidityDays * 24 * 60 * 60 * 1000),
      signingAlgorithm: ECDSA_SIGN_ALGORITHM,
      extensions: [
        new x509.BasicConstraintsExtension(true, undefined, true),
        new x509.KeyUsagesExtension(
          x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign,
          true
        )
      ]
    })
    const privateKeyDer = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)
    const publicKeySpki = await webcrypto.subtle.exportKey('spki', keys.publicKey)
    const sealedPrivateKey = await this.protector.protect(Buffer.from(privateKeyDer))
    const caCertificatePem = normalizePem(caCert.toString('pem'))
    const state: StoredCaState = {
      version: CA_STATE_VERSION,
      serverId: randomUUID(),
      createdAt: now.toISOString(),
      caCertificatePem,
      caPublicKeySpki: Buffer.from(publicKeySpki).toString('base64'),
      caPrivateKeyProtected: sealedPrivateKey.toString('base64'),
      protection: CA_PROTECTION
    }
    this.writeState(state)
    return {
      identity: {
        serverId: state.serverId,
        caCertificatePem,
        caFingerprint: fingerprintOfSpki(new Uint8Array(publicKeySpki)),
        createdAt: state.createdAt
      },
      certificate: caCert,
      privateKey: keys.privateKey,
      publicKey: keys.publicKey,
      expiresAtMs: now.getTime() + this.caValidityDays * 24 * 60 * 60 * 1000
    }
  }

  private async loadCa(): Promise<LoadedCa> {
    let state: StoredCaState
    try {
      const raw = fs.readFileSync(this.statePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<StoredCaState>
      if (
        parsed.version !== CA_STATE_VERSION ||
        parsed.protection !== CA_PROTECTION ||
        typeof parsed.createdAt !== 'string' ||
        typeof parsed.caCertificatePem !== 'string' ||
        typeof parsed.caPublicKeySpki !== 'string' ||
        typeof parsed.caPrivateKeyProtected !== 'string'
      ) {
        throw new Error('invalid state')
      }
      state = { ...parsed, serverId: uuidOf(parsed.serverId, 'serverId') } as StoredCaState
    } catch (error) {
      if (error instanceof MobileGatewayError) throw error
      throw new MobileGatewayError('TLS_UNAVAILABLE', 'CA 安全状态损坏，拒绝使用；请显式轮换 CA 后重新配对')
    }

    try {
      const publicKeySpki = Buffer.from(state.caPublicKeySpki, 'base64')
      const sealed = Buffer.from(state.caPrivateKeyProtected, 'base64')
      const privateKeyDer = await this.protector.unprotect(sealed)
      const privateKey = await webcrypto.subtle.importKey(
        'pkcs8',
        privateKeyDer,
        ECDSA_KEY_ALGORITHM,
        false,
        ['sign']
      )
      const publicKey = await webcrypto.subtle.importKey(
        'spki',
        publicKeySpki,
        ECDSA_KEY_ALGORITHM,
        true,
        ['verify']
      )
      // 证书公钥、存储 SPKI 与私钥必须一致；否则密文被替换/损坏时 fail closed。
      const caCert = new NodeX509Certificate(state.caCertificatePem)
      const certSpki = Buffer.from(
        caCert.publicKey.export({ type: 'spki', format: 'der' })
      )
      if (!certSpki.equals(publicKeySpki) || !caCert.ca) {
        throw new Error('certificate key mismatch')
      }
      const now = this.now()
      if (now.getTime() < new Date(caCert.validFrom).getTime() || now.getTime() > new Date(caCert.validTo).getTime()) {
        throw new Error('CA expired')
      }
      const challenge = Buffer.from('flowtask-mobile-gateway-ca-key-check', 'utf8')
      const signature = await webcrypto.subtle.sign(ECDSA_SIGN_ALGORITHM, privateKey, challenge)
      const validSignature = await webcrypto.subtle.verify(
        ECDSA_SIGN_ALGORITHM,
        publicKey,
        signature,
        challenge
      )
      if (!validSignature) throw new Error('private key mismatch')
      const parsedCertificate = new x509.X509Certificate(state.caCertificatePem)
      return {
        identity: {
          serverId: state.serverId,
          caCertificatePem: normalizePem(state.caCertificatePem),
          caFingerprint: fingerprintOfSpki(certSpki),
          createdAt: state.createdAt
        },
        certificate: parsedCertificate,
        privateKey,
        publicKey,
        expiresAtMs: new Date(caCert.validTo).getTime()
      }
    } catch (error) {
      if (error instanceof MobileGatewayError) throw error
      throw new MobileGatewayError('TLS_UNAVAILABLE', 'CA 私钥保护数据或证书校验失败，拒绝使用')
    }
  }

  private writeState(state: StoredCaState): void {
    try {
      fs.mkdirSync(this.stateDir, { recursive: true, mode: 0o700 })
      fs.chmodSync(this.stateDir, 0o700)
      const tempPath = `${this.statePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
      fs.writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      })
      fs.renameSync(tempPath, this.statePath)
      fs.chmodSync(this.statePath, 0o600)
    } catch {
      throw new MobileGatewayError('TLS_UNAVAILABLE', 'CA 安全状态无法保存，已 fail closed')
    }
  }
}
