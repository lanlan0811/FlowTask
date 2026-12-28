import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hashMobileDeviceToken } from '../device-store'
import { MobileGatewayLogger } from '../logger'
import {
  MobilePairingService,
  type ClaimPairingResult,
  type MobilePairingServiceOptions,
  type PairingDeviceInfo,
  type PairingRequestCreated
} from '../pairing'
import { MobileGatewayError } from '../types'

const temporaryDirs: string[] = []

function temporaryDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-pairing-'))
  temporaryDirs.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

const START = '2026-12-28T00:00:00.000Z'
const IDENTITY = {
  serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
  caFingerprint: `sha256:${'a'.repeat(64)}`
}
const DEVICE: PairingDeviceInfo = {
  name: 'Vivo Y37',
  platform: 'android',
  appVersion: '1.0.0'
}
const CLIENT_IP = '192.168.1.50'
const QR_INPUT = { host: '192.168.1.241', port: 47443 }
const DAY_MS = 24 * 60 * 60 * 1000
const CHALLENGE_TTL_MS = 2 * 60 * 1000

function createHarness(overrides: Partial<MobilePairingServiceOptions> = {}) {
  const securityDir = temporaryDir()
  const clock = { current: new Date(START) }
  const service = new MobilePairingService({
    securityDir,
    getIdentity: async () => IDENTITY,
    now: () => clock.current,
    maxPairingRequestsPerIp: 100,
    maxPairingRequestsPerDevice: 100,
    maxClaimsPerIp: 1000,
    ...overrides
  })
  return {
    service,
    securityDir,
    clock,
    advance(ms: number): void {
      clock.current = new Date(clock.current.getTime() + ms)
    },
    setNow(value: string | Date): void {
      clock.current = new Date(value)
    }
  }
}

type Harness = ReturnType<typeof createHarness>

async function expectRejection(promise: Promise<unknown>, code: string): Promise<MobileGatewayError> {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error
  )
  expect(outcome).toBeInstanceOf(MobileGatewayError)
  expect((outcome as MobileGatewayError).code).toBe(code)
  return outcome as MobileGatewayError
}

async function createPending(
  harness: Harness,
  options: { device?: PairingDeviceInfo; clientIp?: string } = {}
): Promise<{ challenge: Awaited<ReturnType<MobilePairingService['createChallenge']>>; request: PairingRequestCreated }> {
  const challenge = await harness.service.createChallenge(QR_INPUT)
  const request = await harness.service.submitRequest({
    challengeId: challenge.challengeId,
    challengeSecret: challenge.payload.challengeSecret,
    device: options.device ?? DEVICE,
    clientIp: options.clientIp ?? CLIENT_IP
  })
  return { challenge, request }
}

describe('移动端配对挑战、审批与设备 Token 生命周期', () => {
  it('挑战 2 分钟有效并在提交时原子消费；未批准不签发 Token；批准后只领取一次 256 位 Token', async () => {
    const harness = createHarness()
    const startedAt = Date.parse(START)
    const challenge = await harness.service.createChallenge(QR_INPUT)
    expect(challenge.expiresAt).toBe(new Date(startedAt + CHALLENGE_TTL_MS).toISOString())
    expect(challenge.payload).toEqual({
      host: QR_INPUT.host,
      port: QR_INPUT.port,
      apiVersion: 1,
      serverId: IDENTITY.serverId,
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      caFingerprint: IDENTITY.caFingerprint
    })
    expect(Object.keys(challenge.payload)).toHaveLength(7)
    expect(challenge.qrSvg).toContain('<svg')
    expect(challenge.qrSvg).not.toContain(challenge.payload.challengeSecret)

    // 过期前 1ms 仍可使用，挑战在创建请求时被消费。
    harness.advance(CHALLENGE_TTL_MS - 1)
    const request = await harness.service.submitRequest({
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: CLIENT_IP
    })
    expect(request).toMatchObject({
      status: 'pending_approval',
      expiresAt: challenge.expiresAt
    })
    expect(request.pollSecret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(request.pollSecret, 'base64url')).toHaveLength(32)
    expect(request.pollSecret).not.toBe(challenge.payload.challengeSecret)
    expect(harness.service.listPendingRequests()).toEqual([
      {
        requestId: request.requestId,
        device: DEVICE,
        requestedAt: new Date(startedAt + CHALLENGE_TTL_MS - 1).toISOString(),
        expiresAt: challenge.expiresAt
      }
    ])

    // 未批准时轮询只得到 pending，不签发 Token，也不生成设备记录。
    const beforeApproval = await harness.service.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    expect(beforeApproval).toEqual({
      status: 'pending_approval',
      expiresAt: challenge.expiresAt
    })
    expect(beforeApproval).not.toHaveProperty('token')
    expect(harness.service.listDevices()).toEqual([])
    expect(fs.existsSync(harness.service.devicesFilePath)).toBe(false)

    const permissions = ['tasks:read', 'tasks:update', 'evidence:read']
    const approved = await harness.service.approveRequest(request.requestId, { permissions })
    expect(approved).toEqual({
      requestId: request.requestId,
      status: 'approved',
      expiresAt: challenge.expiresAt
    })
    expect(harness.service.listPendingRequests()).toEqual([])

    const claimTime = harness.clock.current
    const claimed = await harness.service.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    if (claimed.status !== 'approved') throw new Error('approved request must issue a token')
    expect(claimed.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(claimed.token, 'base64url')).toHaveLength(32)
    expect(claimed.token).not.toBe(request.pollSecret)
    expect(claimed.token).not.toBe(challenge.payload.challengeSecret)
    expect(claimed.deviceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
    expect(claimed.permissions).toEqual(['device:read', 'device:revoke-self', ...permissions])
    expect(claimed.expiresAt).toBe(new Date(claimTime.getTime() + 90 * DAY_MS).toISOString())
    expect(claimed.device).toMatchObject({
      id: claimed.deviceId,
      name: DEVICE.name,
      platform: 'android',
      appVersion: DEVICE.appVersion,
      permissions: ['device:read', 'device:revoke-self', ...permissions],
      createdAt: claimTime.toISOString(),
      expiresAt: claimed.expiresAt,
      revokedAt: null,
      lastSeenAt: null
    })
    expect(claimed.device).not.toHaveProperty('tokenHash')
    expect(harness.service.listDevices()).toHaveLength(1)
    expect(harness.service.authenticateDevice(claimed.token)).toEqual(claimed.device)
    expect(harness.service.authenticateDevice('not-a-device-token')).toBeNull()
    expect(JSON.stringify([challenge, approved, claimed.device])).not.toContain(claimed.token)

    const rawDevices = fs.readFileSync(harness.service.devicesFilePath, 'utf8')
    const stored = JSON.parse(rawDevices) as {
      version: number
      devices: Array<Record<string, unknown>>
    }
    expect(stored.version).toBe(1)
    expect(stored.devices).toHaveLength(1)
    expect(stored.devices[0]).toMatchObject({ id: claimed.deviceId, tokenHash: hashMobileDeviceToken(claimed.token) })
    expect(rawDevices).not.toContain(claimed.token)
    expect(rawDevices).not.toContain(request.pollSecret)
    expect(rawDevices).not.toContain(challenge.payload.challengeSecret)

    // 领取完成后请求进入终态；后续桌面决定不能把 claimed 覆盖为其他状态。
    await expectRejection(
      harness.service.approveRequest(request.requestId, { permissions: ['tasks:read'] }),
      'PAIRING_EXPIRED'
    )
    await expectRejection(harness.service.rejectRequest(request.requestId), 'PAIRING_EXPIRED')

    // 重放领取、重放挑战均失败，不产生第二个设备。
    await expectRejection(
      harness.service.claimRequest({
        requestId: request.requestId,
        pollSecret: request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )
    await expectRejection(
      harness.service.submitRequest({
        challengeId: challenge.challengeId,
        challengeSecret: challenge.payload.challengeSecret,
        device: DEVICE,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )
    expect(harness.service.listDevices()).toHaveLength(1)

    // 90 天有效期边界：使用注入时钟推进，不等待真实时间。
    harness.setNow(new Date(Date.parse(claimed.expiresAt) - 1))
    expect(harness.service.authenticateDevice(claimed.token)).not.toBeNull()
    harness.setNow(claimed.expiresAt)
    expect(harness.service.authenticateDevice(claimed.token)).toBeNull()
  })

  it('桌面未选择任何可选能力时，新设备只自动获得两个固有能力，默认拒绝业务权限', async () => {
    const harness = createHarness()
    const { request } = await createPending(harness)
    const approved = await harness.service.approveRequest(request.requestId)
    expect(approved.status).toBe('approved')
    const claimed = await harness.service.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    if (claimed.status !== 'approved') throw new Error('approved request must issue a token')
    expect(claimed.permissions).toEqual(['device:read', 'device:revoke-self'])
    expect(claimed.device.permissions).toEqual(['device:read', 'device:revoke-self'])
    const stored = JSON.parse(fs.readFileSync(harness.service.devicesFilePath, 'utf8')) as {
      devices: Array<{ permissions: string[] }>
    }
    expect(stored.devices[0]?.permissions).toEqual(['device:read', 'device:revoke-self'])
  })

  it('桌面拒绝后不签发 Token；只有桌面批准后的请求才能领取', async () => {
    const harness = createHarness()
    const { request } = await createPending(harness)
    await harness.service.rejectRequest(request.requestId)
    expect(harness.service.listPendingRequests()).toEqual([])

    // 错误的领取秘密不能探测出请求已被拒绝。
    await expectRejection(
      harness.service.claimRequest({
        requestId: request.requestId,
        pollSecret: 'wrong-poll-secret',
        clientIp: CLIENT_IP
      }),
      'UNAUTHENTICATED'
    )
    await expectRejection(
      harness.service.claimRequest({
        requestId: request.requestId,
        pollSecret: request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_REJECTED'
    )
    await expectRejection(
      harness.service.approveRequest(request.requestId, { permissions: ['tasks:read'] }),
      'PAIRING_REJECTED'
    )
    await expectRejection(harness.service.rejectRequest(request.requestId), 'PAIRING_ALREADY_DECIDED')
    expect(harness.service.listDevices()).toEqual([])
    expect(fs.existsSync(harness.service.devicesFilePath)).toBe(false)
    await expectRejection(harness.service.approveRequest('missing-request'), 'PAIRING_NOT_FOUND')
    await expectRejection(harness.service.rejectRequest('missing-request'), 'PAIRING_NOT_FOUND')
    await expectRejection(
      harness.service.claimRequest({
        requestId: 'missing-request',
        pollSecret: request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'UNAUTHENTICATED'
    )
  })

  it('桌面审批竞争：同一请求最多一个决定，批准/拒绝并发不产生 Token 泄漏', async () => {
    const first = createHarness()
    const firstPending = await createPending(first)
    const doubleApprove = await Promise.allSettled([
      first.service.approveRequest(firstPending.request.requestId, { permissions: ['tasks:read'] }),
      first.service.approveRequest(firstPending.request.requestId, { permissions: ['tasks:update'] })
    ])
    expect(doubleApprove.filter((item) => item.status === 'fulfilled')).toHaveLength(1)
    const approveLoser = doubleApprove.find((item) => item.status === 'rejected')
    expect(approveLoser?.status).toBe('rejected')
    expect((approveLoser as PromiseRejectedResult).reason).toMatchObject({
      code: 'PAIRING_ALREADY_DECIDED'
    })
    const firstClaim = await first.service.claimRequest({
      requestId: firstPending.request.requestId,
      pollSecret: firstPending.request.pollSecret,
      clientIp: CLIENT_IP
    })
    expect(firstClaim).toMatchObject({
      status: 'approved',
      permissions: ['device:read', 'device:revoke-self', 'tasks:read']
    })
    expect(first.service.listDevices()).toHaveLength(1)

    const second = createHarness()
    const approvedFirst = await createPending(second)
    const approveThenReject = await Promise.allSettled([
      second.service.approveRequest(approvedFirst.request.requestId, { permissions: ['tasks:read'] }),
      second.service.rejectRequest(approvedFirst.request.requestId)
    ])
    expect(approveThenReject.map((item) => item.status)).toEqual(['fulfilled', 'rejected'])
    expect((approveThenReject[1] as PromiseRejectedResult).reason).toMatchObject({
      code: 'PAIRING_ALREADY_DECIDED'
    })

    const third = createHarness()
    const rejectedFirst = await createPending(third)
    const rejectThenApprove = await Promise.allSettled([
      third.service.rejectRequest(rejectedFirst.request.requestId),
      third.service.approveRequest(rejectedFirst.request.requestId, { permissions: ['tasks:read'] })
    ])
    expect(rejectThenApprove.map((item) => item.status)).toEqual(['fulfilled', 'rejected'])
    expect((rejectThenApprove[1] as PromiseRejectedResult).reason).toMatchObject({
      code: 'PAIRING_REJECTED'
    })
    await expectRejection(
      third.service.claimRequest({
        requestId: rejectedFirst.request.requestId,
        pollSecret: rejectedFirst.request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_REJECTED'
    )
    expect(third.service.listDevices()).toEqual([])
  })

  it('挑战与请求在 2 分钟边界过期；已批准但未领取的请求同样不签发 Token', async () => {
    const harness = createHarness()
    const expiredChallenge = await harness.service.createChallenge(QR_INPUT)
    harness.advance(CHALLENGE_TTL_MS)
    await expectRejection(
      harness.service.submitRequest({
        challengeId: expiredChallenge.challengeId,
        challengeSecret: expiredChallenge.payload.challengeSecret,
        device: DEVICE,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )

    const pendingAtBoundary = await createPending(harness)
    harness.advance(CHALLENGE_TTL_MS - 1)
    expect(
      await harness.service.claimRequest({
        requestId: pendingAtBoundary.request.requestId,
        pollSecret: pendingAtBoundary.request.pollSecret,
        clientIp: CLIENT_IP
      })
    ).toMatchObject({ status: 'pending_approval' })
    harness.advance(1)
    await expectRejection(
      harness.service.approveRequest(pendingAtBoundary.request.requestId, {
        permissions: ['tasks:read']
      }),
      'PAIRING_EXPIRED'
    )
    await expectRejection(
      harness.service.claimRequest({
        requestId: pendingAtBoundary.request.requestId,
        pollSecret: pendingAtBoundary.request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )
    await expectRejection(
      harness.service.rejectRequest(pendingAtBoundary.request.requestId),
      'PAIRING_EXPIRED'
    )

    const approvedUnclaimed = await createPending(harness)
    await harness.service.approveRequest(approvedUnclaimed.request.requestId, {
      permissions: ['tasks:read']
    })
    harness.advance(CHALLENGE_TTL_MS)
    await expectRejection(
      harness.service.claimRequest({
        requestId: approvedUnclaimed.request.requestId,
        pollSecret: approvedUnclaimed.request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )
    expect(harness.service.listDevices()).toEqual([])
    expect(fs.existsSync(harness.service.devicesFilePath)).toBe(false)
  })

  it('挑战秘密与领取秘密的错误次数上限均 fail closed，达到上限后正确秘密也不再可用', async () => {
    const harness = createHarness({
      maxChallengeAttempts: 3,
      maxClaimAttempts: 3,
      maxPairingRequestsPerIp: 100,
      maxPairingRequestsPerDevice: 100,
      maxClaimsPerIp: 100
    })

    const challenge = await harness.service.createChallenge(QR_INPUT)
    const tryChallenge = (secret: string) =>
      harness.service.submitRequest({
        challengeId: challenge.challengeId,
        challengeSecret: secret,
        device: DEVICE,
        clientIp: CLIENT_IP
      })
    await expectRejection(tryChallenge('bad-secret-1'), 'UNAUTHENTICATED')
    await expectRejection(tryChallenge('bad-secret-2'), 'UNAUTHENTICATED')
    await expectRejection(tryChallenge('bad-secret-3'), 'PAIRING_EXPIRED')
    await expectRejection(
      tryChallenge(challenge.payload.challengeSecret),
      'PAIRING_EXPIRED'
    )

    // 上限以内猜错后，正确秘密仍能完成提交。
    const retryChallenge = await harness.service.createChallenge(QR_INPUT)
    await expectRejection(
      harness.service.submitRequest({
        challengeId: retryChallenge.challengeId,
        challengeSecret: 'bad-secret',
        device: DEVICE,
        clientIp: CLIENT_IP
      }),
      'UNAUTHENTICATED'
    )
    const retryRequest = await harness.service.submitRequest({
      challengeId: retryChallenge.challengeId,
      challengeSecret: retryChallenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: CLIENT_IP
    })
    expect(retryRequest.status).toBe('pending_approval')

    // 待审批轮询中错误秘密未达上限时，仍可继续轮询；批准后可正常领取。
    await expectRejection(
      harness.service.claimRequest({
        requestId: retryRequest.requestId,
        pollSecret: 'wrong-poll-1',
        clientIp: CLIENT_IP
      }),
      'UNAUTHENTICATED'
    )
    await expectRejection(
      harness.service.claimRequest({
        requestId: retryRequest.requestId,
        pollSecret: 'wrong-poll-2',
        clientIp: CLIENT_IP
      }),
      'UNAUTHENTICATED'
    )
    expect(
      await harness.service.claimRequest({
        requestId: retryRequest.requestId,
        pollSecret: retryRequest.pollSecret,
        clientIp: CLIENT_IP
      })
    ).toMatchObject({ status: 'pending_approval' })
    await harness.service.approveRequest(retryRequest.requestId, { permissions: ['tasks:read'] })
    expect(
      await harness.service.claimRequest({
        requestId: retryRequest.requestId,
        pollSecret: retryRequest.pollSecret,
        clientIp: CLIENT_IP
      })
    ).toMatchObject({ status: 'approved' })
    expect(harness.service.listDevices()).toHaveLength(1)

    // 已批准请求领取时错误秘密达到上限，请求失效且不发 Token。
    const doomed = await createPending(harness)
    await harness.service.approveRequest(doomed.request.requestId, { permissions: ['tasks:read'] })
    const tryClaim = (secret: string) =>
      harness.service.claimRequest({
        requestId: doomed.request.requestId,
        pollSecret: secret,
        clientIp: CLIENT_IP
      })
    await expectRejection(tryClaim('wrong-claim-1'), 'UNAUTHENTICATED')
    await expectRejection(tryClaim('wrong-claim-2'), 'UNAUTHENTICATED')
    await expectRejection(tryClaim('wrong-claim-3'), 'PAIRING_EXPIRED')
    await expectRejection(tryClaim(doomed.request.pollSecret), 'PAIRING_EXPIRED')
    expect(harness.service.listDevices()).toHaveLength(1)
  })

  it('按 IP 和设备对配对请求限速、按 IP 对领取限速，注入时钟越过窗口后重置', async () => {
    const ipHarness = createHarness({ maxPairingRequestsPerIp: 2, maxPairingRequestsPerDevice: 100 })
    const ipChallenges = await Promise.all([
      ipHarness.service.createChallenge(QR_INPUT),
      ipHarness.service.createChallenge(QR_INPUT),
      ipHarness.service.createChallenge(QR_INPUT)
    ])
    const submitTo = (harness: Harness, challengeId: string, secret: string, clientIp: string) =>
      harness.service.submitRequest({
        challengeId,
        challengeSecret: secret,
        device: DEVICE,
        clientIp
      })
    await submitTo(ipHarness, ipChallenges[0]!.challengeId, ipChallenges[0]!.payload.challengeSecret, CLIENT_IP)
    await submitTo(ipHarness, ipChallenges[1]!.challengeId, ipChallenges[1]!.payload.challengeSecret, CLIENT_IP)
    await expectRejection(
      submitTo(ipHarness, ipChallenges[2]!.challengeId, ipChallenges[2]!.payload.challengeSecret, CLIENT_IP),
      'RATE_LIMITED'
    )
    ipHarness.advance(60_000)
    expect(
      await submitTo(ipHarness, ipChallenges[2]!.challengeId, ipChallenges[2]!.payload.challengeSecret, CLIENT_IP)
    ).toMatchObject({ status: 'pending_approval' })

    const deviceHarness = createHarness({ maxPairingRequestsPerIp: 100, maxPairingRequestsPerDevice: 2 })
    const deviceChallenges = await Promise.all([
      deviceHarness.service.createChallenge(QR_INPUT),
      deviceHarness.service.createChallenge(QR_INPUT),
      deviceHarness.service.createChallenge(QR_INPUT)
    ])
    await submitTo(deviceHarness, deviceChallenges[0]!.challengeId, deviceChallenges[0]!.payload.challengeSecret, 'ip-1')
    await submitTo(deviceHarness, deviceChallenges[1]!.challengeId, deviceChallenges[1]!.payload.challengeSecret, 'ip-2')
    await expectRejection(
      submitTo(deviceHarness, deviceChallenges[2]!.challengeId, deviceChallenges[2]!.payload.challengeSecret, 'ip-3'),
      'RATE_LIMITED'
    )
    deviceHarness.advance(60_000)
    expect(
      await submitTo(deviceHarness, deviceChallenges[2]!.challengeId, deviceChallenges[2]!.payload.challengeSecret, 'ip-3')
    ).toMatchObject({ status: 'pending_approval' })

    const claimHarness = createHarness({ maxClaimsPerIp: 2 })
    const { request } = await createPending(claimHarness, { clientIp: 'claim-ip' })
    const poll = (clientIp: string) =>
      claimHarness.service.claimRequest({
        requestId: request.requestId,
        pollSecret: request.pollSecret,
        clientIp
      })
    expect(await poll('claim-ip')).toMatchObject({ status: 'pending_approval' })
    expect(await poll('claim-ip')).toMatchObject({ status: 'pending_approval' })
    await expectRejection(poll('claim-ip'), 'RATE_LIMITED')
    claimHarness.advance(60_000)
    expect(await poll('claim-ip')).toMatchObject({ status: 'pending_approval' })
    await claimHarness.service.approveRequest(request.requestId, { permissions: ['tasks:read'] })
    expect(await poll('claim-ip')).toMatchObject({ status: 'approved' })
  })

  it('并发提交同一挑战最多成功一次，并发领取同一请求最多签发一个 Token 和一个设备', async () => {
    const harness = createHarness()
    const challenge = await harness.service.createChallenge(QR_INPUT)
    const submitInput = {
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: CLIENT_IP
    }
    const submissions = await Promise.allSettled([
      harness.service.submitRequest(submitInput),
      harness.service.submitRequest(submitInput),
      harness.service.submitRequest(submitInput)
    ])
    const accepted = submissions.filter(
      (item): item is PromiseFulfilledResult<PairingRequestCreated> => item.status === 'fulfilled'
    )
    expect(accepted).toHaveLength(1)
    for (const rejected of submissions.filter((item) => item.status === 'rejected')) {
      expect((rejected as PromiseRejectedResult).reason).toMatchObject({ code: 'PAIRING_EXPIRED' })
    }
    const request = accepted[0]!.value
    expect(harness.service.listPendingRequests()).toHaveLength(1)
    await harness.service.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    await harness.service.approveRequest(request.requestId, { permissions: ['tasks:read', 'tasks:update'] })

    const claimInput = {
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    }
    const claims = await Promise.allSettled([
      harness.service.claimRequest(claimInput),
      harness.service.claimRequest(claimInput),
      harness.service.claimRequest(claimInput)
    ])
    const issued = claims.filter(
      (item): item is PromiseFulfilledResult<ClaimPairingResult> =>
        item.status === 'fulfilled' && item.value.status === 'approved'
    )
    expect(issued).toHaveLength(1)
    const rejectedClaims = claims.filter((item) => item.status === 'rejected')
    expect(rejectedClaims).toHaveLength(2)
    for (const rejected of rejectedClaims) {
      expect((rejected as PromiseRejectedResult).reason).toMatchObject({ code: 'PAIRING_EXPIRED' })
    }
    const token = issued[0]!.value.status === 'approved' ? issued[0]!.value.token : ''
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(harness.service.listDevices()).toHaveLength(1)
    const rawDevices = fs.readFileSync(harness.service.devicesFilePath, 'utf8')
    expect(rawDevices).not.toContain(token)
    expect(rawDevices).not.toContain(request.pollSecret)
    expect(rawDevices).not.toContain(challenge.payload.challengeSecret)
    expect(JSON.parse(rawDevices).devices).toHaveLength(1)
    await expectRejection(harness.service.claimRequest(claimInput), 'PAIRING_EXPIRED')
  })

  it('设备状态持久化后可重载认证；权限与到期保留，损坏文件 fail closed', async () => {
    const harness = createHarness()
    const { request } = await createPending(harness)
    await harness.service.approveRequest(request.requestId, {
      permissions: ['tasks:read', 'tasks:update']
    })
    const claimed = await harness.service.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    if (claimed.status !== 'approved') throw new Error('approved request must issue a token')

    expect(harness.service.devicesFilePath).toBe(path.join(harness.securityDir, 'devices.json'))
    const stored = JSON.parse(fs.readFileSync(harness.service.devicesFilePath, 'utf8')) as {
      version: number
      devices: Array<Record<string, unknown>>
    }
    expect(stored.version).toBe(1)
    expect(stored.devices).toHaveLength(1)
    expect(stored.devices[0]).toMatchObject({
      id: claimed.deviceId,
      name: DEVICE.name,
      platform: 'android',
      appVersion: DEVICE.appVersion,
      permissions: ['device:read', 'device:revoke-self', 'tasks:read', 'tasks:update'],
      tokenHash: hashMobileDeviceToken(claimed.token),
      createdAt: harness.clock.current.toISOString(),
      expiresAt: claimed.expiresAt,
      revokedAt: null,
      lastSeenAt: null
    })
    expect(fs.readFileSync(harness.service.devicesFilePath, 'utf8')).not.toContain(claimed.token)

    const reloaded = new MobilePairingService({
      securityDir: harness.securityDir,
      getIdentity: async () => IDENTITY,
      now: () => harness.clock.current
    })
    expect(reloaded.listDevices()).toHaveLength(1)
    expect(reloaded.authenticateDevice(claimed.token)).toEqual(claimed.device)
    harness.setNow(new Date(Date.parse(claimed.expiresAt) - 1))
    expect(reloaded.authenticateDevice(claimed.token)).not.toBeNull()
    harness.setNow(claimed.expiresAt)
    expect(reloaded.authenticateDevice(claimed.token)).toBeNull()

    fs.writeFileSync(reloaded.devicesFilePath, '{"version":1,"devices":[{"id":"broken"}]}\n', 'utf8')
    let caught: unknown = null
    try {
      new MobilePairingService({
        securityDir: harness.securityDir,
        getIdentity: async () => IDENTITY
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(MobileGatewayError)
    expect((caught as MobileGatewayError).code).toBe('DEVICE_STATE_INVALID')
  })

  it('非法设备信息、非法权限和未知挑战被拒绝；非法尝试不消费挑战也不批准请求', async () => {
    const harness = createHarness()
    const challenge = await harness.service.createChallenge(QR_INPUT)
    await expectRejection(
      harness.service.submitRequest({
        challengeId: challenge.challengeId,
        challengeSecret: challenge.payload.challengeSecret,
        device: { ...DEVICE, platform: 'ios' } as unknown as PairingDeviceInfo,
        clientIp: CLIENT_IP
      }),
      'INVALID_REQUEST'
    )
    await expectRejection(
      harness.service.submitRequest({
        challengeId: challenge.challengeId,
        challengeSecret: challenge.payload.challengeSecret,
        device: { ...DEVICE, name: '\u0000' },
        clientIp: CLIENT_IP
      }),
      'INVALID_REQUEST'
    )
    await expectRejection(
      harness.service.submitRequest({
        challengeId: challenge.challengeId,
        challengeSecret: challenge.payload.challengeSecret,
        device: { ...DEVICE, appVersion: '1.0.0 beta' },
        clientIp: CLIENT_IP
      }),
      'INVALID_REQUEST'
    )
    await expectRejection(
      harness.service.submitRequest({
        challengeId: challenge.challengeId,
        challengeSecret: challenge.payload.challengeSecret,
        device: DEVICE,
        clientIp: ''
      }),
      'INVALID_REQUEST'
    )
    await expectRejection(
      harness.service.submitRequest({
        challengeId: 'missing-challenge',
        challengeSecret: challenge.payload.challengeSecret,
        device: DEVICE,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )

    const request = await harness.service.submitRequest({
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: CLIENT_IP
    })
    expect(request.status).toBe('pending_approval')
    await expectRejection(
      harness.service.approveRequest(request.requestId, { permissions: ['tasks read'] }),
      'INVALID_REQUEST'
    )
    await expectRejection(
      harness.service.approveRequest(request.requestId, { permissions: ['Tasks:Read'] }),
      'INVALID_REQUEST'
    )
    await expectRejection(
      harness.service.approveRequest(request.requestId, {
        permissions: Array.from({ length: 33 }, (_item, index) => `permission:${index}`)
      }),
      'INVALID_REQUEST'
    )
    expect(harness.service.listPendingRequests()).toHaveLength(1)
    await harness.service.approveRequest(request.requestId, {
      permissions: ['tasks:read', 'tasks:read', 'tasks:update']
    })
    const claimed = await harness.service.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    if (claimed.status !== 'approved') throw new Error('approved request must issue a token')
    expect(claimed.permissions).toEqual(['device:read', 'device:revoke-self', 'tasks:read', 'tasks:update'])
  })

  it('设备状态保存失败时不标记已领取、不返回 Token；故障恢复后可重试且只生成一个设备', async () => {
    const harness = createHarness()
    const { request } = await createPending(harness)
    await harness.service.approveRequest(request.requestId, { permissions: ['tasks:read'] })
    fs.mkdirSync(path.dirname(harness.service.devicesFilePath), { recursive: true })
    fs.mkdirSync(harness.service.devicesFilePath)

    const claimInput = {
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    }
    await expectRejection(harness.service.claimRequest(claimInput), 'DEVICE_STATE_INVALID')
    expect(harness.service.listDevices()).toEqual([])
    expect(harness.service.authenticateDevice(request.pollSecret)).toBeNull()
    expect(fs.readdirSync(harness.securityDir).filter((name) => name.endsWith('.tmp'))).toEqual([])

    fs.rmSync(harness.service.devicesFilePath, { recursive: true, force: true })
    const retried = await harness.service.claimRequest(claimInput)
    expect(retried).toMatchObject({
      status: 'approved',
      permissions: ['device:read', 'device:revoke-self', 'tasks:read']
    })
    expect(harness.service.listDevices()).toHaveLength(1)
    expect(fs.readdirSync(harness.securityDir).filter((name) => name === 'devices.json')).toEqual([
      'devices.json'
    ])
  })

  it('配对安全日志覆盖挑战/提交/批准/领取及失败，且不记录挑战秘密、轮询秘密或 Token', async () => {
    const lines: string[] = []
    const logger = new MobileGatewayLogger({
      sink: (line) => lines.push(line),
      now: () => new Date(START)
    })
    const harness = createHarness({ logger })
    const challenge = await harness.service.createChallenge(QR_INPUT)
    await expectRejection(
      harness.service.submitRequest({
        challengeId: challenge.challengeId,
        challengeSecret: 'wrong-challenge-secret',
        device: DEVICE,
        clientIp: CLIENT_IP
      }),
      'UNAUTHENTICATED'
    )
    const request = await harness.service.submitRequest({
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: CLIENT_IP
    })
    await harness.service.approveRequest(request.requestId, { permissions: ['tasks:read'] })
    const claimed = await harness.service.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: CLIENT_IP
    })
    if (claimed.status !== 'approved') throw new Error('approved request must issue a token')
    await expectRejection(
      harness.service.claimRequest({
        requestId: request.requestId,
        pollSecret: request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )

    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    const names = new Set(entries.map((entry) => entry.event))
    for (const event of [
      'pairing.challenge.created',
      'pairing.request.submitted',
      'pairing.request.approved',
      'pairing.request.claim'
    ]) {
      expect(names.has(event), event).toBe(true)
    }
    const submitted = entries.filter((entry) => entry.event === 'pairing.request.submitted')
    expect(submitted.filter((entry) => entry.result === 'ok').length).toBe(1)
    expect(submitted.filter((entry) => entry.result === 'failed').length).toBe(1)
    expect(submitted.some((entry) => entry.errorCode === 'UNAUTHENTICATED')).toBe(true)
    const claimEvents = entries.filter((entry) => entry.event === 'pairing.request.claim')
    expect(
      claimEvents.some(
        (entry) => entry.result === 'ok' && entry.phase === 'approved' && entry.deviceId === claimed.deviceId
      )
    ).toBe(true)
    expect(claimEvents.some((entry) => entry.errorCode === 'PAIRING_EXPIRED')).toBe(true)

    const raw = lines.join('\n')
    expect(raw).not.toContain(challenge.payload.challengeSecret)
    expect(raw).not.toContain(request.pollSecret)
    expect(raw).not.toContain(claimed.token)
    expect(raw).not.toContain('wrong-challenge-secret')
    expect(raw).not.toContain('pollSecret')
    expect(raw).not.toContain('tokenHash')
    expect(raw).not.toContain('Authorization')
  })

  it('关闭监听/重置时清理瞬态配对：未消费挑战、待审批与已批准请求失效，既有设备 Token 不受影响', async () => {
    const harness = createHarness()
    const existing = await createPending(harness)
    await harness.service.approveRequest(existing.request.requestId, { permissions: ['tasks:read'] })
    const issued = await harness.service.claimRequest({
      requestId: existing.request.requestId,
      pollSecret: existing.request.pollSecret,
      clientIp: CLIENT_IP
    })
    if (issued.status !== 'approved') throw new Error('approved request must issue a token')
    expect(harness.service.authenticateDevice(issued.token)).not.toBeNull()

    const pending = await createPending(harness)
    const approved = await createPending(harness)
    await harness.service.approveRequest(approved.request.requestId, { permissions: ['tasks:read'] })
    const unconsumed = await harness.service.createChallenge(QR_INPUT)
    expect(harness.service.listPendingRequests()).toHaveLength(1)

    harness.service.invalidateTransientPairings()
    expect(harness.service.listPendingRequests()).toEqual([])
    await expectRejection(
      harness.service.claimRequest({
        requestId: pending.request.requestId,
        pollSecret: pending.request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )
    await expectRejection(
      harness.service.claimRequest({
        requestId: approved.request.requestId,
        pollSecret: approved.request.pollSecret,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )
    await expectRejection(
      harness.service.submitRequest({
        challengeId: unconsumed.challengeId,
        challengeSecret: unconsumed.payload.challengeSecret,
        device: DEVICE,
        clientIp: CLIENT_IP
      }),
      'PAIRING_EXPIRED'
    )
    expect(harness.service.authenticateDevice(issued.token)?.id).toBe(issued.deviceId)
    expect(harness.service.listDevices()).toHaveLength(1)
  })
})
