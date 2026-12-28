import { randomBytes, randomUUID } from 'node:crypto'
import qrcode from 'qrcode-generator'
import { isPrivateIPv4 } from './network'
import { MobileGatewayError } from './types'
import type { MobileGatewayCaIdentity } from './tls'

export const MOBILE_API_VERSION = 1

export interface MobilePairingQrPayload {
  host: string
  port: number
  apiVersion: 1
  serverId: string
  challengeId: string
  challengeSecret: string
  caFingerprint: string
}

export interface MobilePairingQrInput {
  identity: Pick<MobileGatewayCaIdentity, 'serverId' | 'caFingerprint'>
  host: string
  port: number
  challengeId: string
  challengeSecret: string
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/
// 32 字节 base64url（无填充）为 43 个字符。
const CHALLENGE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** 生成一次性配对挑战输入；挑战的存储、消费、限速与审批由 M1-03 负责。 */
export function createPairingChallenge(): { challengeId: string; challengeSecret: string } {
  return {
    challengeId: randomUUID(),
    challengeSecret: randomBytes(32).toString('base64url')
  }
}

/**
 * 二维码固定载荷。字段白名单与 api.md §3.1 一致；不包含 Token、密码、
 * 私钥或任何长期凭证，调用方不能追加额外字段。
 */
export function buildPairingQrPayload(input: MobilePairingQrInput): MobilePairingQrPayload {
  if (!input || typeof input !== 'object') {
    throw new MobileGatewayError('INVALID_SELECTION', '配对二维码参数无效')
  }
  if (!isPrivateIPv4(input.host)) {
    throw new MobileGatewayError('INTERFACE_NOT_PRIVATE', '配对二维码只能包含私有 IPv4 地址')
  }
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    throw new MobileGatewayError('INVALID_SELECTION', '配对二维码端口无效')
  }
  if (typeof input.identity?.serverId !== 'string' || !UUID_PATTERN.test(input.identity.serverId)) {
    throw new MobileGatewayError('INVALID_SELECTION', 'serverId 无效')
  }
  if (typeof input.identity.caFingerprint !== 'string' || !FINGERPRINT_PATTERN.test(input.identity.caFingerprint)) {
    throw new MobileGatewayError('INVALID_SELECTION', 'CA 公钥指纹格式无效')
  }
  if (typeof input.challengeId !== 'string' || !UUID_PATTERN.test(input.challengeId)) {
    throw new MobileGatewayError('INVALID_SELECTION', 'pairing challengeId 无效')
  }
  if (
    typeof input.challengeSecret !== 'string' ||
    !CHALLENGE_SECRET_PATTERN.test(input.challengeSecret)
  ) {
    throw new MobileGatewayError('INVALID_SELECTION', 'pairing challengeSecret 无效')
  }
  return {
    host: input.host,
    port: input.port,
    apiVersion: MOBILE_API_VERSION,
    serverId: input.identity.serverId,
    challengeId: input.challengeId,
    challengeSecret: input.challengeSecret,
    caFingerprint: input.identity.caFingerprint
  }
}

/** 在桌面本地用纯 JS QR 编码器生成 SVG；不调用任何第三方图片/二维码服务。 */
export function renderPairingQrSvg(payload: MobilePairingQrPayload): string {
  const qr = qrcode(0, 'M')
  qr.addData(JSON.stringify(payload))
  qr.make()
  return qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true })
}

export function pairingQrJson(payload: MobilePairingQrPayload): string {
  return JSON.stringify(payload)
}
