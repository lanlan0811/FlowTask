import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import {
  MobileDeviceAccessService,
  type MobileAuditEvent
} from '../access'
import { MobileDeviceStore } from '../device-store'
import { MobileGatewayLogger } from '../logger'
import { registerMobileApiRoutes } from '../mobile-api'
import {
  MobilePairingService,
  type MobilePairingServiceOptions
} from '../pairing'

const START = '2026-12-28T00:00:00.000Z'
const IDENTITY = {
  serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
  caFingerprint: `sha256:${'a'.repeat(64)}`
}
const CHALLENGE_INPUT = { host: '192.168.50.10', port: 47443 }
const DEVICE = { name: 'Vivo Y37', platform: 'android' as const, appVersion: '1.0.0' }

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup()
    } catch {
      // 清理尽力而为
    }
  }
})

async function createHarness(options: {
  pairing?: Partial<MobilePairingServiceOptions>
  desktopVersion?: string
  serverName?: string
} = {}) {
  const securityDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-api-'))
  cleanups.push(() => fs.rmSync(securityDir, { recursive: true, force: true }))
  const clock = { current: new Date(START) }
  const lines: string[] = []
  const auditEvents: MobileAuditEvent[] = []
  const logger = new MobileGatewayLogger({
    sink: (line) => lines.push(line),
    now: () => clock.current
  })
  const store = new MobileDeviceStore({ securityDir })
  const access = new MobileDeviceAccessService({
    store,
    now: () => clock.current,
    logger,
    audit: (event) => {
      auditEvents.push(event)
    }
  })
  const pairing = new MobilePairingService({
    deviceStore: store,
    getIdentity: async () => IDENTITY,
    now: () => clock.current,
    logger,
    ...options.pairing
  })
  const app: FastifyInstance = Fastify({ logger: false, bodyLimit: 256 * 1024 })
  registerMobileApiRoutes(app, {
    pairing,
    access,
    getIdentity: async () => IDENTITY,
    desktopVersion: options.desktopVersion ?? '2.6.6',
    serverName: options.serverName ?? 'FlowTask Test',
    now: () => clock.current
  })
  await app.ready()
  cleanups.push(async () => {
    await app.close()
    access.shutdown()
  })
  const challenge = await pairing.createChallenge(CHALLENGE_INPUT)
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
  const submit = (overrides: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    app.inject({
      method: 'POST',
      url: '/mobile/v1/pairing/requests',
      headers: { 'content-type': 'application/json', ...extra },
      payload: {
        challengeId: challenge.challengeId,
        challengeSecret: challenge.payload.challengeSecret,
        device: DEVICE,
        ...overrides
      }
    })
  const claim = (requestId: string, pollSecret: string, extra: Record<string, unknown> = {}) =>
    app.inject({
      method: 'POST',
      url: `/mobile/v1/pairing/requests/${requestId}/claim`,
      headers: { 'content-type': 'application/json', ...extra },
      payload: { pollSecret }
    })
  const pair = async (permissions: string[] = ['tasks:read']) => {
    const newChallenge = await pairing.createChallenge(CHALLENGE_INPUT)
    const submitted = await app.inject({
      method: 'POST',
      url: '/mobile/v1/pairing/requests',
      headers: { 'content-type': 'application/json' },
      payload: {
        challengeId: newChallenge.challengeId,
        challengeSecret: newChallenge.payload.challengeSecret,
        device: DEVICE
      }
    })
    expect(submitted.statusCode).toBe(202)
    const requestBody = submitted.json() as {
      requestId: string
      pollSecret: string
      expiresAt: string
    }
    await pairing.approveRequest(requestBody.requestId, { permissions })
    const claimed = await app.inject({
      method: 'POST',
      url: `/mobile/v1/pairing/requests/${requestBody.requestId}/claim`,
      headers: { 'content-type': 'application/json' },
      payload: { pollSecret: requestBody.pollSecret }
    })
    expect(claimed.statusCode).toBe(200)
    return {
      challenge: newChallenge,
      request: requestBody,
      response: claimed.json() as {
        status: 'approved'
        deviceId: string
        token: string
        permissions: string[]
        expiresAt: string
        device: { id: string; name: string; permissions: string[] }
      }
    }
  }
  return {
    app,
    store,
    access,
    pairing,
    clock,
    lines,
    auditEvents,
    challenge,
    bearer,
    submit,
    claim,
    pair
  }
}

function errorOf(response: { json: () => unknown }): {
  code: string
  message: string
  requestId: string
} {
  return (response.json() as { error: { code: string; message: string; requestId: string } }).error
}

describe('M1 移动网关 HTTP 端点（Fastify）', () => {
  it('配对提交/待审批轮询/批准后一次领取；未批准不发 Token，领取响应只出现一次明文 Token', async () => {
    const harness = await createHarness()
    const submitted = await harness.submit()
    expect(submitted.statusCode).toBe(202)
    const requestIdHeader = submitted.headers['x-request-id']
    expect(typeof requestIdHeader).toBe('string')
    expect(String(requestIdHeader)).toMatch(/^req_/)
    const created = submitted.json() as {
      status: string
      requestId: string
      pollSecret: string
      expiresAt: string
    }
    expect(created).toMatchObject({ status: 'pending_approval', expiresAt: harness.challenge.expiresAt })
    expect(created.requestId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(created.pollSecret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(JSON.stringify(created)).not.toContain('token"')
    expect(harness.pairing.listPendingRequests()).toHaveLength(1)

    const pending = await harness.claim(created.requestId, created.pollSecret)
    expect(pending.statusCode).toBe(202)
    expect(pending.json()).toEqual({
      status: 'pending_approval',
      expiresAt: harness.challenge.expiresAt
    })
    expect(pending.body).not.toContain('token')
    expect(harness.access.listDevices()).toEqual([])

    const rejected = await harness.claim('00000000-0000-4000-8000-000000000999', created.pollSecret)
    expect(rejected.statusCode).toBe(401)
    expect(errorOf(rejected)).toMatchObject({ code: 'UNAUTHENTICATED' })
    expect(String(rejected.headers['x-request-id'])).toBe(errorOf(rejected).requestId)
    const badSecret = await harness.claim(created.requestId, 'wrong-poll-secret')
    expect(badSecret.statusCode).toBe(401)
    expect(errorOf(badSecret).code).toBe('UNAUTHENTICATED')

    await harness.pairing.approveRequest(created.requestId, {
      permissions: ['tasks:read', 'tasks:update']
    })
    const approved = await harness.claim(created.requestId, created.pollSecret)
    expect(approved.statusCode).toBe(200)
    const approvedBody = approved.json() as {
      status: string
      deviceId: string
      token: string
      permissions: string[]
      device: unknown
      expiresAt: string
    }
    expect(approvedBody).toMatchObject({
      status: 'approved',
      deviceId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      permissions: ['device:read', 'device:revoke-self', 'tasks:read', 'tasks:update']
    })
    expect(approvedBody.device).toMatchObject({
      id: approvedBody.deviceId,
      name: DEVICE.name,
      platform: 'android'
    })
    expect(approvedBody.device).not.toHaveProperty('appVersion')
    expect(approvedBody.device).not.toHaveProperty('permissions')
    expect(approvedBody.device).not.toHaveProperty('tokenHash')
    expect(approved.body).not.toContain(created.pollSecret)
    expect(approved.body).not.toContain(harness.challenge.payload.challengeSecret)

    const replay = await harness.claim(created.requestId, created.pollSecret)
    expect(replay.statusCode).toBe(410)
    expect(errorOf(replay)).toMatchObject({ code: 'PAIRING_EXPIRED' })
    const challengeReplay = await harness.submit()
    expect(challengeReplay.statusCode).toBe(410)

    const deviceList = harness.access.listDevices()
    expect(deviceList).toHaveLength(1)
    const deviceFile = fs.readFileSync(harness.store.filePath, 'utf8')
    expect(deviceFile).not.toContain(approvedBody.token)
    expect(deviceFile).not.toContain(created.pollSecret)
    expect(harness.lines.join('\n')).not.toContain(approvedBody.token)
    expect(harness.lines.join('\n')).not.toContain(created.pollSecret)
    expect(harness.lines.join('\n')).not.toContain(harness.challenge.payload.challengeSecret)
  })

  it('拒绝与过期映射为 403/410；未知字段与畸形 JSON 返回统一安全错误包和 X-Request-Id', async () => {
    const harness = await createHarness()
    const submitted = await harness.submit()
    const created = submitted.json() as { requestId: string; pollSecret: string }
    await harness.pairing.rejectRequest(created.requestId)
    const rejected = await harness.claim(created.requestId, created.pollSecret)
    expect(rejected.statusCode).toBe(403)
    expect(errorOf(rejected).code).toBe('PAIRING_REJECTED')
    expect(String(rejected.headers['x-request-id'])).toBe(errorOf(rejected).requestId)

    const expiring = await harness.pair()
    harness.clock.current = new Date(Date.parse(expiring.response.expiresAt))
    const expired = await harness.app.inject({
      method: 'GET',
      url: '/mobile/v1/connection',
      headers: harness.bearer(expiring.response.token)
    })
    expect(expired.statusCode).toBe(401)
    expect(errorOf(expired).code).toBe('UNAUTHENTICATED')

    const extra = await harness.submit({ source: 'ui', actor: 'forged' })
    expect(extra.statusCode).toBe(400)
    expect(errorOf(extra).code).toBe('VALIDATION_ERROR')
    expect(String(extra.headers['x-request-id'])).toBe(errorOf(extra).requestId)
    const unknownDeviceField = await harness.submit({ device: { ...DEVICE, token: 'forged' } })
    expect(unknownDeviceField.statusCode).toBe(400)
    expect(errorOf(unknownDeviceField).code).toBe('VALIDATION_ERROR')

    const malformed = await harness.app.inject({
      method: 'POST',
      url: '/mobile/v1/pairing/requests',
      headers: { 'content-type': 'application/json' },
      payload: '{not-json'
    })
    expect(malformed.statusCode).toBe(400)
    expect(errorOf(malformed).code).toBe('VALIDATION_ERROR')
    expect(malformed.body).not.toContain('Unexpected')
    expect(malformed.body).not.toContain('stack')

    const notFound = await harness.app.inject({ method: 'GET', url: '/mobile/v1/unknown' })
    expect(notFound.statusCode).toBe(404)
    expect(errorOf(notFound)).toMatchObject({ code: 'NOT_FOUND' })
    expect(String(notFound.headers['x-request-id'])).toBe(errorOf(notFound).requestId)

    const tooLarge = await harness.app.inject({
      method: 'POST',
      url: '/mobile/v1/pairing/requests',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ padding: 'x'.repeat(300 * 1024) })
    })
    expect(tooLarge.statusCode).toBe(413)
    expect(errorOf(tooLarge).code).toBe('REQUEST_TOO_LARGE')
  })

  it('设备端点需 Bearer：/connection 只列已实现且已授予能力，/device 不含哈希，DELETE 立即撤销并审计', async () => {
    const harness = await createHarness()
    const { response: claimed } = await harness.pair(['tasks:read', 'evidence:read'])
    const auth = harness.bearer(claimed.token)

    const connection = await harness.app.inject({
      method: 'GET',
      url: '/mobile/v1/connection',
      headers: auth
    })
    expect(connection.statusCode).toBe(200)
    const connectionBody = connection.json() as Record<string, unknown>
    expect(connectionBody).toMatchObject({
      status: 'connected',
      serverId: IDENTITY.serverId,
      serverName: 'FlowTask Test',
      apiVersion: 1,
      desktopVersion: '2.6.6',
      serverTime: START,
      capabilities: ['device:read', 'device:revoke-self', 'tasks:read', 'evidence:read']
    })
    expect(JSON.stringify(connectionBody)).not.toContain(claimed.token)
    expect(connectionBody).not.toHaveProperty('token')
    expect(connectionBody).not.toHaveProperty('permissions')

    const device = await harness.app.inject({
      method: 'GET',
      url: '/mobile/v1/device',
      headers: auth
    })
    expect(device.statusCode).toBe(200)
    expect(device.json()).toEqual({
      device: {
        id: claimed.deviceId,
        name: DEVICE.name,
        platform: 'android',
        createdAt: START,
        expiresAt: claimed.expiresAt
      },
      permissions: ['device:read', 'device:revoke-self', 'tasks:read', 'evidence:read'],
      server: {
        serverId: IDENTITY.serverId,
        serverName: 'FlowTask Test',
        apiVersion: 1,
        desktopVersion: '2.6.6'
      },
      serverTime: START
    })
    expect(device.body).not.toContain('tokenHash')
    expect(device.body).not.toContain(claimed.token)

    for (const headers of [
      {},
      { authorization: 'Bearer invalid' },
      { authorization: `Basic ${claimed.token}` },
      { authorization: `Bearer ${claimed.token}, Bearer other` }
    ]) {
      const denied = await harness.app.inject({
        method: 'GET',
        url: '/mobile/v1/connection',
        headers: headers as Record<string, string>
      })
      expect(denied.statusCode).toBe(401)
      expect(errorOf(denied).code).toBe('UNAUTHENTICATED')
    }
    const queryToken = await harness.app.inject({
      method: 'GET',
      url: `/mobile/v1/connection?token=${claimed.token}`
    })
    expect(queryToken.statusCode).toBe(401)
    expect(queryToken.body).not.toContain(claimed.token)

    const revokeWithBody = await harness.app.inject({
      method: 'DELETE',
      url: '/mobile/v1/device',
      headers: { ...auth, 'content-type': 'application/json' },
      payload: { deviceId: 'b0000000-0000-4000-8000-000000000402' }
    })
    expect(revokeWithBody.statusCode).toBe(400)
    expect(errorOf(revokeWithBody).code).toBe('VALIDATION_ERROR')

    const revoked = await harness.app.inject({
      method: 'DELETE',
      url: '/mobile/v1/device',
      headers: auth
    })
    expect(revoked.statusCode).toBe(204)
    expect(revoked.body).toBe('')
    expect(harness.auditEvents).toEqual([
      {
        actor: { deviceId: claimed.deviceId, deviceName: DEVICE.name },
        action: 'device.revoke',
        entityType: 'device',
        entityId: claimed.deviceId,
        summary: '设备主动撤销访问'
      }
    ])
    const afterRevoke = await harness.app.inject({
      method: 'GET',
      url: '/mobile/v1/connection',
      headers: auth
    })
    expect(afterRevoke.statusCode).toBe(401)
    expect(errorOf(afterRevoke).code).toBe('DEVICE_REVOKED')
    expect(harness.store.getDevice(claimed.deviceId)?.revokedAt).not.toBeNull()
    expect(harness.lines.join('\n')).not.toContain(claimed.token)
  })

  it('配对端点按 IP 限速返回 429 与 Retry-After；过期挑战返回 410', async () => {
    const harness = await createHarness({ pairing: { maxPairingRequestsPerIp: 1 } })
    const accepted = await harness.submit()
    expect(accepted.statusCode).toBe(202)
    const next = await harness.pairing.createChallenge(CHALLENGE_INPUT)
    const limited = await harness.app.inject({
      method: 'POST',
      url: '/mobile/v1/pairing/requests',
      headers: { 'content-type': 'application/json' },
      payload: {
        challengeId: next.challengeId,
        challengeSecret: next.payload.challengeSecret,
        device: DEVICE
      }
    })
    expect(limited.statusCode).toBe(429)
    expect(errorOf(limited).code).toBe('RATE_LIMITED')
    expect(limited.headers['retry-after']).toBe('60')

    const expiringHarness = await createHarness()
    expiringHarness.clock.current = new Date(Date.parse(expiringHarness.challenge.expiresAt))
    const expired = await expiringHarness.submit()
    expect(expired.statusCode).toBe(410)
    expect(errorOf(expired).code).toBe('PAIRING_EXPIRED')
  })
})
