import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  createMobileDeviceToken,
  hashMobileDeviceToken,
  MobileDeviceStore,
  type MobileDevicePublicInfo,
  type MobileDeviceRecord
} from './device-store'
import {
  buildPairingQrPayload,
  createPairingChallenge,
  renderPairingQrSvg,
  type MobilePairingQrPayload
} from './pairing-qr'
import { resolveGrantedCapabilities } from './capabilities'
import { MobileGatewayLogger, type MobileGatewayLogValue } from './logger'
import { MobileGatewayError } from './types'
import type { MobileGatewayCaIdentity } from './tls'

const PAIRING_CHALLENGE_TTL_MS = 2 * 60 * 1000
const DEVICE_TOKEN_TTL_DAYS = 90
const DEFAULT_MAX_CHALLENGE_ATTEMPTS = 5
const DEFAULT_MAX_CLAIM_ATTEMPTS = 5
const DEFAULT_RATE_WINDOW_MS = 60 * 1000
const DEFAULT_MAX_PAIRING_REQUESTS_PER_IP = 20
const DEFAULT_MAX_PAIRING_REQUESTS_PER_DEVICE = 5
const DEFAULT_MAX_CLAIMS_PER_IP = 120

export interface PairingDeviceInfo {
  name: string
  platform: 'android'
  appVersion: string
}

export interface CreatePairingChallengeInput {
  host: string
  port: number
}

export interface PairingChallengeResult {
  challengeId: string
  expiresAt: string
  payload: MobilePairingQrPayload
  qrSvg: string
}

export interface SubmitPairingRequestInput {
  challengeId: string
  challengeSecret: string
  device: PairingDeviceInfo
  clientIp: string
}

export interface PairingRequestCreated {
  status: 'pending_approval'
  requestId: string
  pollSecret: string
  expiresAt: string
}

export interface PendingPairingRequest {
  requestId: string
  device: PairingDeviceInfo
  requestedAt: string
  expiresAt: string
}

export interface ApprovePairingRequestResult {
  requestId: string
  status: 'approved'
  expiresAt: string
}

export interface ClaimPairingInput {
  requestId: string
  pollSecret: string
  clientIp: string
}

export type ClaimPairingResult =
  | { status: 'pending_approval'; expiresAt: string }
  | {
      status: 'approved'
      deviceId: string
      token: string
      device: MobileDevicePublicInfo
      permissions: string[]
      expiresAt: string
    }

export interface MobilePairingServiceOptions {
  securityDir?: string
  deviceStore?: MobileDeviceStore
  getIdentity: () => Promise<Pick<MobileGatewayCaIdentity, 'serverId' | 'caFingerprint'>>
  now?: () => Date
  challengeTtlMs?: number
  tokenTtlDays?: number
  maxChallengeAttempts?: number
  maxClaimAttempts?: number
  rateLimitWindowMs?: number
  maxPairingRequestsPerIp?: number
  maxPairingRequestsPerDevice?: number
  maxClaimsPerIp?: number
  logger?: MobileGatewayLogger
}

interface ChallengeRecord {
  id: string
  host: string
  port: number
  secretHash: string
  expiresAtMs: number
  failedAttempts: number
  consumedAtMs: number | null
  invalidatedAtMs: number | null
}

type RequestStatus = 'pending_approval' | 'approved' | 'rejected' | 'claimed' | 'expired'

interface PairingRequestRecord {
  id: string
  challengeId: string
  device: PairingDeviceInfo
  clientIp: string
  pollSecretHash: string
  requestedAtMs: number
  expiresAtMs: number
  status: RequestStatus
  decidedAtMs: number | null
  claimedAtMs: number | null
  permissions: string[]
  failedAttempts: number
}

class AttemptLimiter {
  private readonly buckets = new Map<string, number[]>()
  private readonly now: () => Date
  private readonly windowMs: number

  constructor(now: () => Date, windowMs: number) {
    this.now = now
    this.windowMs = windowMs
  }

  allow(key: string, limit: number): boolean {
    const current = this.now().getTime()
    const cutoff = current - this.windowMs
    const entries = (this.buckets.get(key) ?? []).filter((timestamp) => timestamp > cutoff)
    if (entries.length >= limit) {
      this.buckets.set(key, entries)
      return false
    }
    entries.push(current)
    this.buckets.set(key, entries)
    return true
  }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function safeEqualHex(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function validateDeviceInfo(device: PairingDeviceInfo): PairingDeviceInfo {
  if (!device || typeof device !== 'object') {
    throw new MobileGatewayError('INVALID_REQUEST', '配对设备信息无效')
  }
  const name = typeof device.name === 'string' ? device.name.trim() : ''
  const appVersion = typeof device.appVersion === 'string' ? device.appVersion.trim() : ''
  if (name.length < 1 || name.length > 80 || hasControlCharacters(name)) {
    throw new MobileGatewayError('INVALID_REQUEST', '设备名称无效')
  }
  if (device.platform !== 'android') {
    throw new MobileGatewayError('INVALID_REQUEST', '仅接受 Android 设备配对')
  }
  if (
    appVersion.length < 1 ||
    appVersion.length > 32 ||
    hasControlCharacters(appVersion) ||
    !/^[A-Za-z0-9._+-]+$/.test(appVersion)
  ) {
    throw new MobileGatewayError('INVALID_REQUEST', '应用版本无效')
  }
  return { name, platform: 'android', appVersion }
}

function validateClientIp(clientIp: string): string {
  if (
    typeof clientIp !== 'string' ||
    clientIp.trim().length < 1 ||
    clientIp.trim().length > 100 ||
    hasControlCharacters(clientIp)
  ) {
    throw new MobileGatewayError('INVALID_REQUEST', '客户端地址无效')
  }
  return clientIp.trim()
}

/**
 * 配对状态机与设备 Token 签发。
 *
 * 状态转换（全部在串行队列中完成）：
 *   challenge active → consumed（创建 pending request，原子消费）
 *   request pending_approval → approved（桌面 UI 明确批准）/ rejected（桌面拒绝）
 *   request approved → claimed（手机凭请求专属 pollSecret 首次领取一次性 Token）
 * 过期、重放、错误秘密过多、限速与并发兑换失败都 fail closed，不签发 Token。
 * 设备 Token 明文只在成功领取响应中出现一次，安全文件仅存 SHA-256 哈希。
 */
export class MobilePairingService {
  private readonly store: MobileDeviceStore
  private readonly getIdentity: MobilePairingServiceOptions['getIdentity']
  private readonly now: () => Date
  private readonly challengeTtlMs: number
  private readonly tokenTtlDays: number
  private readonly maxChallengeAttempts: number
  private readonly maxClaimAttempts: number
  private readonly requestLimiter: AttemptLimiter
  private readonly claimLimiter: AttemptLimiter
  private readonly maxPairingRequestsPerIp: number
  private readonly maxPairingRequestsPerDevice: number
  private readonly maxClaimsPerIp: number
  private readonly logger: MobileGatewayLogger
  private readonly challenges = new Map<string, ChallengeRecord>()
  private readonly requests = new Map<string, PairingRequestRecord>()
  private operation: Promise<unknown> = Promise.resolve()

  constructor(options: MobilePairingServiceOptions) {
    if (!options.deviceStore && !options.securityDir) {
      throw new Error('MobilePairingService 需要 deviceStore 或 securityDir')
    }
    this.store =
      options.deviceStore ?? new MobileDeviceStore({ securityDir: options.securityDir as string })
    this.getIdentity = options.getIdentity
    this.now = options.now ?? (() => new Date())
    this.challengeTtlMs = options.challengeTtlMs ?? PAIRING_CHALLENGE_TTL_MS
    this.tokenTtlDays = options.tokenTtlDays ?? DEVICE_TOKEN_TTL_DAYS
    this.maxChallengeAttempts = options.maxChallengeAttempts ?? DEFAULT_MAX_CHALLENGE_ATTEMPTS
    this.maxClaimAttempts = options.maxClaimAttempts ?? DEFAULT_MAX_CLAIM_ATTEMPTS
    this.maxPairingRequestsPerIp =
      options.maxPairingRequestsPerIp ?? DEFAULT_MAX_PAIRING_REQUESTS_PER_IP
    this.maxPairingRequestsPerDevice =
      options.maxPairingRequestsPerDevice ?? DEFAULT_MAX_PAIRING_REQUESTS_PER_DEVICE
    this.maxClaimsPerIp = options.maxClaimsPerIp ?? DEFAULT_MAX_CLAIMS_PER_IP
    this.logger = options.logger ?? new MobileGatewayLogger()
    if (!Number.isInteger(this.challengeTtlMs) || this.challengeTtlMs <= 0) {
      throw new Error('challengeTtlMs 必须为正整数')
    }
    if (!Number.isInteger(this.tokenTtlDays) || this.tokenTtlDays < 1 || this.tokenTtlDays > 365) {
      throw new Error('tokenTtlDays 必须为 1–365 的整数')
    }
    for (const [name, value] of [
      ['maxChallengeAttempts', this.maxChallengeAttempts],
      ['maxClaimAttempts', this.maxClaimAttempts],
      ['maxPairingRequestsPerIp', this.maxPairingRequestsPerIp],
      ['maxPairingRequestsPerDevice', this.maxPairingRequestsPerDevice],
      ['maxClaimsPerIp', this.maxClaimsPerIp]
    ] as const) {
      if (!Number.isInteger(value) || value < 1) throw new Error(`${name} 必须为正整数`)
    }
    const rateWindowMs = options.rateLimitWindowMs ?? DEFAULT_RATE_WINDOW_MS
    if (!Number.isInteger(rateWindowMs) || rateWindowMs < 1) {
      throw new Error('rateLimitWindowMs 必须为正整数')
    }
    this.requestLimiter = new AttemptLimiter(this.now, rateWindowMs)
    this.claimLimiter = new AttemptLimiter(this.now, rateWindowMs)
  }

  get devicesFilePath(): string {
    return this.store.filePath
  }

  listDevices(): MobileDevicePublicInfo[] {
    return this.store.listDevices()
  }

  authenticateDevice(token: string): MobileDevicePublicInfo | null {
    return this.store.authenticateToken(token, this.now())
  }

  listPendingRequests(): PendingPairingRequest[] {
    const current = this.now().getTime()
    this.prune(current)
    const result: PendingPairingRequest[] = []
    for (const request of this.requests.values()) {
      if (request.status !== 'pending_approval' || current >= request.expiresAtMs) continue
      result.push({
        requestId: request.id,
        device: { ...request.device },
        requestedAt: new Date(request.requestedAtMs).toISOString(),
        expiresAt: new Date(request.expiresAtMs).toISOString()
      })
    }
    return result.sort((left, right) => left.requestedAt.localeCompare(right.requestedAt))
  }

  /** 刷新二维码/关闭访问时使尚未消费的挑战立即失效，但不影响已创建的待审批请求。 */
  invalidateChallenges(): void {
    const nowMs = this.now().getTime()
    for (const challenge of this.challenges.values()) {
      if (challenge.consumedAtMs === null && challenge.invalidatedAtMs === null) {
        challenge.invalidatedAtMs = nowMs
      }
    }
  }

  /**
   * 关闭监听/网卡变化/重置安全身份时清理瞬态配对状态：未消费挑战失效，
   * 待审批与已批准未领取的请求立即过期；设备记录不受影响。
   */
  invalidateTransientPairings(): void {
    const nowMs = this.now().getTime()
    for (const challenge of this.challenges.values()) {
      if (challenge.consumedAtMs === null && challenge.invalidatedAtMs === null) {
        challenge.invalidatedAtMs = nowMs
      }
    }
    for (const request of this.requests.values()) {
      if (request.status === 'pending_approval' || request.status === 'approved') {
        request.status = 'expired'
        request.decidedAtMs = nowMs
      }
    }
  }

  async createChallenge(input: CreatePairingChallengeInput): Promise<PairingChallengeResult> {
    return this.logged(
      'pairing.challenge.created',
      { action: 'pairing.challenge.create' },
      () => this.enqueue(async () => {
        if (!input || typeof input !== 'object') {
          throw new MobileGatewayError('INVALID_REQUEST', '配对二维码参数无效')
        }
        const identity = await this.getIdentity()
        const current = this.now()
        this.prune(current.getTime())
        const generated = createPairingChallenge()
        const payload = buildPairingQrPayload({
          identity,
          host: input.host,
          port: input.port,
          challengeId: generated.challengeId,
          challengeSecret: generated.challengeSecret
        })
        const expiresAtMs = current.getTime() + this.challengeTtlMs
        const challenge: ChallengeRecord = {
          id: generated.challengeId,
          host: payload.host,
          port: payload.port,
          secretHash: sha256Hex(generated.challengeSecret),
          expiresAtMs,
          failedAttempts: 0,
          consumedAtMs: null,
          invalidatedAtMs: null
        }
        this.challenges.set(challenge.id, challenge)
        return {
          challengeId: challenge.id,
          expiresAt: new Date(expiresAtMs).toISOString(),
          payload,
          qrSvg: renderPairingQrSvg(payload)
        }
      })
    )
  }

  async submitRequest(input: SubmitPairingRequestInput): Promise<PairingRequestCreated> {
    return this.logged(
      'pairing.request.submitted',
      { action: 'pairing.request.submit' },
      () => this.enqueue(async () => {
        const current = this.now()
        const nowMs = current.getTime()
        this.prune(nowMs)
        if (!input || typeof input !== 'object' || typeof input.challengeId !== 'string') {
          throw new MobileGatewayError('INVALID_REQUEST', '配对请求参数无效')
        }
        const device = validateDeviceInfo(input.device)
        const clientIp = validateClientIp(input.clientIp)
        const challenge = this.challenges.get(input.challengeId)
        if (
          !challenge ||
          challenge.consumedAtMs !== null ||
          challenge.invalidatedAtMs !== null ||
          nowMs >= challenge.expiresAtMs
        ) {
          if (challenge && nowMs >= challenge.expiresAtMs && challenge.invalidatedAtMs === null) {
            challenge.invalidatedAtMs = nowMs
          }
          throw new MobileGatewayError('PAIRING_EXPIRED', '配对挑战已过期或已使用')
        }
        const deviceKey = `${device.platform}|${device.name.toLowerCase()}|${device.appVersion}`
        if (
          !this.requestLimiter.allow(`pair:ip:${clientIp}`, this.maxPairingRequestsPerIp) ||
          !this.requestLimiter.allow(`pair:device:${deviceKey}`, this.maxPairingRequestsPerDevice)
        ) {
          throw new MobileGatewayError('RATE_LIMITED', '配对请求过于频繁，请稍后再试')
        }
        const providedHash = sha256Hex(typeof input.challengeSecret === 'string' ? input.challengeSecret : '')
        if (!safeEqualHex(challenge.secretHash, providedHash)) {
          challenge.failedAttempts += 1
          if (challenge.failedAttempts >= this.maxChallengeAttempts) {
            challenge.invalidatedAtMs = nowMs
            throw new MobileGatewayError('PAIRING_EXPIRED', '配对挑战已失效')
          }
          throw new MobileGatewayError('UNAUTHENTICATED', '配对挑战校验失败')
        }

        // 挑战在创建请求的同一串行操作中原子消费，随后重放都会失败。
        challenge.consumedAtMs = nowMs
        const requestId = randomUUID()
        const pollSecret = randomBytes(32).toString('base64url')
        const request: PairingRequestRecord = {
          id: requestId,
          challengeId: challenge.id,
          device,
          clientIp,
          pollSecretHash: sha256Hex(pollSecret),
          requestedAtMs: nowMs,
          expiresAtMs: challenge.expiresAtMs,
          status: 'pending_approval',
          decidedAtMs: null,
          claimedAtMs: null,
          permissions: [],
          failedAttempts: 0
        }
        this.requests.set(requestId, request)
        return {
          status: 'pending_approval',
          requestId,
          pollSecret,
          expiresAt: new Date(request.expiresAtMs).toISOString()
        }
      }),
      (result) => ({ phase: result.status })
    )
  }

  async approveRequest(
    requestId: string,
    options: { permissions?: string[] } = {}
  ): Promise<ApprovePairingRequestResult> {
    return this.logged(
      'pairing.request.approved',
      { action: 'pairing.request.approve' },
      () => this.enqueue(async () => {
        const current = this.now()
        const request = this.requests.get(requestId)
        if (!request) throw new MobileGatewayError('PAIRING_NOT_FOUND', '配对请求不存在')
        if (request.status === 'rejected') {
          throw new MobileGatewayError('PAIRING_REJECTED', '配对请求已被桌面端拒绝')
        }
        if (request.status === 'claimed' || request.status === 'expired') {
          throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求已过期或已领取')
        }
        if (current.getTime() >= request.expiresAtMs) {
          if (request.status === 'pending_approval' || request.status === 'approved') {
            request.status = 'expired'
            request.decidedAtMs = current.getTime()
          }
          throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求已过期或已领取')
        }
        if (request.status !== 'pending_approval') {
          throw new MobileGatewayError('PAIRING_ALREADY_DECIDED', '配对请求已经处理')
        }
        const permissions = resolveGrantedCapabilities(options?.permissions)
        request.permissions = permissions
        request.status = 'approved'
        request.decidedAtMs = current.getTime()
        return {
          requestId: request.id,
          status: 'approved',
          expiresAt: new Date(request.expiresAtMs).toISOString()
        }
      }),
      (result) => ({ phase: result.status })
    )
  }

  async rejectRequest(requestId: string): Promise<void> {
    return this.logged(
      'pairing.request.rejected',
      { action: 'pairing.request.reject' },
      () => this.enqueue(async () => {
        const current = this.now()
        const request = this.requests.get(requestId)
        if (!request) throw new MobileGatewayError('PAIRING_NOT_FOUND', '配对请求不存在')
        if (request.status === 'claimed' || request.status === 'expired') {
          throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求已过期或已领取')
        }
        if (current.getTime() >= request.expiresAtMs) {
          if (request.status === 'pending_approval' || request.status === 'approved') {
            request.status = 'expired'
            request.decidedAtMs = current.getTime()
          }
          throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求已过期或已领取')
        }
        if (request.status === 'pending_approval' && current.getTime() < request.expiresAtMs) {
          request.status = 'rejected'
          request.decidedAtMs = current.getTime()
          request.permissions = []
          return
        }
        throw new MobileGatewayError('PAIRING_ALREADY_DECIDED', '配对请求已经处理')
      })
    )
  }

  async claimRequest(input: ClaimPairingInput): Promise<ClaimPairingResult> {
    return this.logged(
      'pairing.request.claim',
      { action: 'pairing.request.claim' },
      () =>
        this.enqueue(async () => {
          const current = this.now()
          const nowMs = current.getTime()
          if (!input || typeof input !== 'object') {
            throw new MobileGatewayError('INVALID_REQUEST', '领取请求参数无效')
          }
          const clientIp = validateClientIp(input.clientIp)
          const request = typeof input.requestId === 'string' ? this.requests.get(input.requestId) : undefined
          if (!request) throw new MobileGatewayError('UNAUTHENTICATED', '设备领取凭证校验失败')
          if (request.status === 'claimed') {
            throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求已过期或已领取')
          }
          if (!this.claimLimiter.allow(`claim:ip:${clientIp}`, this.maxClaimsPerIp)) {
            throw new MobileGatewayError('RATE_LIMITED', '领取请求过于频繁，请稍后再试')
          }
          const providedHash = sha256Hex(typeof input.pollSecret === 'string' ? input.pollSecret : '')
          if (!safeEqualHex(request.pollSecretHash, providedHash)) {
            if (request.status === 'pending_approval' || request.status === 'approved') {
              request.failedAttempts += 1
              if (request.failedAttempts >= this.maxClaimAttempts) {
                request.status = 'expired'
                request.decidedAtMs = nowMs
                throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求已失效')
              }
            }
            throw new MobileGatewayError('UNAUTHENTICATED', '设备领取凭证校验失败')
          }
          if (request.status === 'rejected') {
            throw new MobileGatewayError('PAIRING_REJECTED', '配对请求已被桌面端拒绝')
          }
          if (request.status === 'expired' || nowMs >= request.expiresAtMs) {
            if (request.status === 'pending_approval' || request.status === 'approved') {
              request.status = 'expired'
            }
            throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求已过期或已领取')
          }
          if (request.status === 'pending_approval') {
            return {
              status: 'pending_approval',
              expiresAt: new Date(request.expiresAtMs).toISOString()
            }
          }
          if (request.status !== 'approved') {
            throw new MobileGatewayError('PAIRING_EXPIRED', '配对请求状态已失效')
          }
          const deviceId = randomUUID()
          const token = createMobileDeviceToken()
          const expiresAtMs = nowMs + this.tokenTtlDays * 24 * 60 * 60 * 1000
          const record: MobileDeviceRecord = {
            id: deviceId,
            name: request.device.name,
            platform: 'android',
            appVersion: request.device.appVersion,
            permissions: [...request.permissions],
            tokenHash: hashMobileDeviceToken(token),
            createdAt: current.toISOString(),
            expiresAt: new Date(expiresAtMs).toISOString(),
            revokedAt: null,
            lastSeenAt: null
          }
          // 持久化成功后才标记 claimed；失败时绝不返回 Token。
          const device = this.store.addDevice(record)
          request.status = 'claimed'
          request.claimedAtMs = nowMs
          request.pollSecretHash = ''
          return {
            status: 'approved',
            deviceId,
            token,
            device,
            permissions: [...device.permissions],
            expiresAt: device.expiresAt
          }
        }),
      (result) =>
        result.status === 'approved'
          ? { phase: 'approved', deviceId: result.deviceId }
          : { phase: result.status }
    )
  }

  private async logged<T>(
    event: string,
    fields: Record<string, MobileGatewayLogValue>,
    operation: () => Promise<T>,
    successFields?: (result: T) => Record<string, MobileGatewayLogValue>
  ): Promise<T> {
    try {
      const result = await operation()
      this.logger.log(event, { ...fields, result: 'ok', ...(successFields?.(result) ?? {}) })
      return result
    } catch (error) {
      this.logger.log(event, {
        ...fields,
        result: 'failed',
        errorCode: error instanceof MobileGatewayError ? error.code : 'UNKNOWN'
      })
      throw error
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

  private prune(nowMs: number): void {
    const retentionMs = 10 * 60 * 1000
    for (const [id, challenge] of this.challenges) {
      if (
        nowMs > challenge.expiresAtMs + retentionMs &&
        (challenge.consumedAtMs !== null || challenge.invalidatedAtMs === null)
      ) {
        this.challenges.delete(id)
      } else if (challenge.invalidatedAtMs !== null && nowMs > challenge.invalidatedAtMs + retentionMs) {
        this.challenges.delete(id)
      }
    }
    for (const [id, request] of this.requests) {
      if (request.status !== 'pending_approval' && nowMs > request.expiresAtMs + retentionMs) {
        this.requests.delete(id)
      } else if (request.status === 'pending_approval' && nowMs >= request.expiresAtMs) {
        request.status = 'expired'
      }
    }
  }
}
