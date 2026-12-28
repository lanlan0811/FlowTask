import fs from 'node:fs'
import http, { type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import type { DomainEvent } from '@flowtask/contracts'
import {
  MOBILE_WS_CLOSE_CODES,
  validateMobileEventNotification,
  type MobileEventNotification
} from '@flowtask/mobile-contracts'
import { MobileDeviceAccessService } from '../access'
import { hashMobileDeviceToken, MobileDeviceStore, type MobileDeviceRecord } from '../device-store'
import {
  MOBILE_WS_LIMITS,
  projectMobileEventNotifications,
  type MobileEventHub,
  type MobileEventLimitOptions
} from '../events'
import { MobileGatewayLogger } from '../logger'
import { MobilePairingService } from '../pairing'
import { registerMobileApiRoutes } from '../mobile-api'

const DAY_MS = 24 * 60 * 60 * 1000
const IDENTITY = {
  serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
  caFingerprint: `sha256:${'a'.repeat(64)}`
}
const TOKEN_A = 'A'.repeat(43)
const TOKEN_B = 'B'.repeat(43)
const TOKEN_C = 'C'.repeat(43)
const TOKEN_D = 'D'.repeat(43)
const TOKEN_EXPIRED = 'E'.repeat(43)
const DEVICE_A = 'a0000000-0000-4000-8000-000000000501'
const DEVICE_B = 'b0000000-0000-4000-8000-000000000502'
const DEVICE_C = 'c0000000-0000-4000-8000-000000000503'
const DEVICE_D = 'd0000000-0000-4000-8000-000000000504'
const DEVICE_EXPIRED = 'e0000000-0000-4000-8000-000000000505'
const TASK_A = '11111111-1111-4111-8111-111111111111'
const TASK_B = '22222222-2222-4222-8222-222222222222'
const TASK_C = '33333333-3333-4333-8333-333333333333'
const TASK_D = '44444444-4444-4444-8444-444444444444'
const ISSUE_A = '55555555-5555-4555-8555-555555555555'
const EVIDENCE_A = '66666666-6666-4666-8666-666666666666'
const SESSION_A = '77777777-7777-4777-8777-777777777777'
const RUN_A = '88888888-8888-4888-8888-888888888888'
const ALL_READ = [
  'dashboard:read',
  'activity:read',
  'tasks:read',
  'issues:read',
  'evidence:read',
  'runs:read',
  'gates:read'
]

interface DeviceSpec {
  id: string
  token: string
  permissions?: string[]
  name?: string
  expiresAt?: string
}

interface Harness {
  app: FastifyInstance
  hub: MobileEventHub
  access: MobileDeviceAccessService
  store: MobileDeviceStore
  logs: string[]
  port: number
  rootDir: string
}

interface TestClient {
  ws: WebSocket
  messages: MobileEventNotification[]
  invalidMessages: string[]
  closes: Array<{ code: number; reason: string }>
}

interface RejectedUpgrade {
  statusCode: number
  body: string
  headers: IncomingHttpHeaders
}

const harnesses: Harness[] = []
const activeClients = new Set<WebSocket>()

afterEach(async () => {
  for (const client of activeClients) {
    try {
      client.terminate()
    } catch {
      // 清理尽力而为
    }
  }
  activeClients.clear()
  for (const harness of harnesses.splice(0)) {
    try {
      harness.access.shutdown()
    } catch {
      // 清理尽力而为
    }
    try {
      await harness.app.close()
    } catch {
      // 清理尽力而为
    }
    fs.rmSync(harness.rootDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

async function createHarness(options: {
  devices: DeviceSpec[]
  limits?: MobileEventLimitOptions
}): Promise<Harness> {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-wss-'))
  const logs: string[] = []
  const logger = new MobileGatewayLogger({ sink: (line) => logs.push(line) })
  const store = new MobileDeviceStore({ securityDir: path.join(rootDir, 'security') })
  const access = new MobileDeviceAccessService({ store, logger })
  const pairing = new MobilePairingService({
    deviceStore: store,
    getIdentity: async () => IDENTITY,
    logger
  })
  for (const device of options.devices) addTestDevice(store, device)
  const app = Fastify({ logger: false })
  const hub = registerMobileApiRoutes(app, {
    pairing,
    access,
    getIdentity: async () => IDENTITY,
    desktopVersion: '2.6.6',
    serverName: 'FlowTask WSS Test',
    logger,
    ...(options.limits ? { eventLimits: options.limits } : {})
  })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const port = (app.server.address() as AddressInfo).port
  const harness = { app, hub, access, store, logs, port, rootDir }
  harnesses.push(harness)
  return harness
}

function addTestDevice(store: MobileDeviceStore, device: DeviceSpec): void {
  const nowMs = Date.now()
  const record: MobileDeviceRecord = {
    id: device.id,
    name: device.name ?? `WSS 设备 ${device.id.slice(0, 4)}`,
    platform: 'android',
    appVersion: '1.0.0',
    permissions: [
      ...new Set(['device:read', 'device:revoke-self', ...(device.permissions ?? [])])
    ],
    tokenHash: hashMobileDeviceToken(device.token),
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: device.expiresAt ?? new Date(nowMs + 90 * DAY_MS).toISOString(),
    revokedAt: null,
    lastSeenAt: null
  }
  store.addDevice(record)
}

function eventsUrl(port: number, pathname = '/mobile/v1/events'): string {
  return `ws://127.0.0.1:${port}${pathname}`
}

function collectRejection(response: {
  request: http.ClientRequest
  headers: IncomingHttpHeaders
  statusCode: number | undefined
  body: string
}): RejectedUpgrade {
  response.request.destroy()
  return {
    statusCode: response.statusCode ?? 0,
    headers: response.headers,
    body: response.body
  }
}

function openEventsSocket(
  port: number,
  token: string,
  options: { path?: string; autoPong?: boolean } = {}
): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(eventsUrl(port, options.path), {
      headers: { authorization: `Bearer ${token}` },
      ...(options.autoPong === undefined ? {} : { autoPong: options.autoPong })
    })
    const client: TestClient = { ws, messages: [], invalidMessages: [], closes: [] }
    let opened = false
    ws.on('message', (data) => {
      try {
        client.messages.push(JSON.parse(data.toString()) as MobileEventNotification)
      } catch {
        client.invalidMessages.push(data.toString())
      }
    })
    ws.on('close', (code, reason) => {
      client.closes.push({ code, reason: reason.toString() })
    })
    ws.once('open', () => {
      opened = true
      activeClients.add(ws)
      resolve(client)
    })
    ws.on('error', (error) => {
      if (!opened) reject(error)
    })
    ws.once('unexpected-response', (request, response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
      response.on('end', () => {
        const rejected = collectRejection({
          request,
          headers: response.headers,
          statusCode: response.statusCode,
          body: Buffer.concat(chunks).toString('utf8')
        })
        reject(new Error(`WSS 握手被拒绝：HTTP ${rejected.statusCode}`))
      })
    })
  })
}

function rejectedUpgrade(
  port: number,
  options: { token?: string; path?: string } = {}
): Promise<RejectedUpgrade> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(eventsUrl(port, options.path), {
      ...(options.token ? { headers: { authorization: `Bearer ${options.token}` } } : {})
    })
    let settled = false
    ws.once('open', () => {
      settled = true
      ws.close()
      reject(new Error('WSS 握手意外成功'))
    })
    ws.once('unexpected-response', (request, response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
      response.on('end', () => {
        if (settled) return
        settled = true
        resolve(
          collectRejection({
            request,
            headers: response.headers,
            statusCode: response.statusCode,
            body: Buffer.concat(chunks).toString('utf8')
          })
        )
      })
    })
    ws.on('error', (error) => {
      if (!settled) reject(error)
    })
  })
}

function httpGetJson(
  port: number,
  pathname: string,
  token?: string
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method: 'GET',
        headers: token ? { authorization: `Bearer ${token}` } : {}
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
        response.on('end', () => {
          resolve({
            statusCode: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8')
          })
        })
      }
    )
    request.on('error', reject)
    request.end()
  })
}

function errorOf(body: string): {
  code: string
  message: string
  requestId: string
  details?: Record<string, unknown>
} {
  return (JSON.parse(body) as { error: { code: string; message: string; requestId: string } }).error
}

async function waitFor(check: () => boolean, label: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() >= deadline) throw new Error(`等待超时：${label}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function waitForMessages(
  client: TestClient,
  count: number,
  label: string,
  timeoutMs = 3000
): Promise<void> {
  await waitFor(() => client.messages.length >= count, `${label}（当前 ${client.messages.length}）`, timeoutMs)
}

async function waitForClose(
  client: TestClient,
  timeoutMs = 3000
): Promise<{ code: number; reason: string }> {
  await waitFor(() => client.closes.length > 0, '等待 WSS 关闭', timeoutMs)
  return client.closes[0]!
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let eventSeq = 0
function coreEvent(
  overrides: Partial<DomainEvent> & Pick<DomainEvent, 'type' | 'action'>
): DomainEvent {
  eventSeq += 1
  return {
    id: `20000000-0000-4000-8000-${eventSeq.toString(16).padStart(12, '0')}`,
    type: overrides.type,
    action: overrides.action,
    source: overrides.source ?? 'ui',
    createdAt: overrides.createdAt ?? '2026-12-28T10:00:00.000Z',
    ...(overrides.entityId === undefined ? {} : { entityId: overrides.entityId }),
    ...(overrides.scopeTaskIds === undefined ? {} : { scopeTaskIds: overrides.scopeTaskIds }),
    ...(overrides.actor ? { actor: overrides.actor } : {}),
    ...(overrides.batchId ? { batchId: overrides.batchId } : {})
  }
}

describe('M2-05 Gateway WSS 变更通知', () => {
  it('握手只接受 /mobile/v1/events 的 Bearer 认证、GET Upgrade 与空查询，拒绝状态统一脱敏', async () => {
    const harness = await createHarness({
      devices: [
        { id: DEVICE_A, token: TOKEN_A, permissions: ALL_READ },
        { id: DEVICE_B, token: TOKEN_B, permissions: ['tasks:read'] },
        {
          id: DEVICE_EXPIRED,
          token: TOKEN_EXPIRED,
          permissions: ['tasks:read'],
          expiresAt: new Date(Date.now() - 1000).toISOString()
        }
      ]
    })

    const noAuth = await rejectedUpgrade(harness.port)
    expect(noAuth.statusCode).toBe(401)
    expect(errorOf(noAuth.body).code).toBe('UNAUTHENTICATED')
    expect(noAuth.headers['x-request-id']).toMatch(/^req_/)
    expect(String(noAuth.headers['x-request-id'])).toBe(errorOf(noAuth.body).requestId)

    const badToken = await rejectedUpgrade(harness.port, { token: 'Z'.repeat(43) })
    expect(badToken.statusCode).toBe(401)
    expect(errorOf(badToken.body).code).toBe('UNAUTHENTICATED')

    const queryToken = await rejectedUpgrade(harness.port, {
      path: `/mobile/v1/events?token=${TOKEN_A}`
    })
    expect(queryToken.statusCode).toBe(401)
    expect(errorOf(queryToken.body).code).toBe('UNAUTHENTICATED')

    const unknownPath = await rejectedUpgrade(harness.port, {
      path: '/mobile/v1/not-events',
      token: TOKEN_A
    })
    expect(unknownPath.statusCode).toBe(404)
    expect(errorOf(unknownPath.body).code).toBe('NOT_FOUND')

    const queryWithAuth = await rejectedUpgrade(harness.port, {
      path: `/mobile/v1/events?token=${TOKEN_A}`,
      token: TOKEN_A
    })
    expect(queryWithAuth.statusCode).toBe(400)
    expect(errorOf(queryWithAuth.body).code).toBe('VALIDATION_ERROR')

    const expired = await rejectedUpgrade(harness.port, { token: TOKEN_EXPIRED })
    expect(expired.statusCode).toBe(401)
    expect(errorOf(expired.body).code).toBe('UNAUTHENTICATED')

    const plainGet = await httpGetJson(harness.port, '/mobile/v1/events', TOKEN_B)
    expect(plainGet.statusCode).toBe(404)
    expect(errorOf(plainGet.body).code).toBe('NOT_FOUND')

    const client = await openEventsSocket(harness.port, TOKEN_A)
    await waitFor(() => harness.hub.connectionCount === 1, '连接登记')
    client.ws.close(1000, 'done')
    await waitFor(() => harness.hub.connectionCount === 0, '连接注销')
    expect((await waitForClose(client)).code).toBe(1000)

    await harness.access.revokeDevice(DEVICE_A)
    const revoked = await rejectedUpgrade(harness.port, { token: TOKEN_A })
    expect(revoked.statusCode).toBe(401)
    expect(errorOf(revoked.body).code).toBe('DEVICE_REVOKED')
    expect(harness.logs.join('\n')).not.toContain(TOKEN_A)
    expect(harness.logs.join('\n')).not.toContain(TOKEN_B)
    expect(harness.logs.join('\n')).not.toContain(TOKEN_EXPIRED)
  })

  it('领域事件投影仅输出白名单最小失效信息，覆盖固定类型映射与任务受影响范围', () => {
    const now = new Date('2026-12-28T11:00:00.000Z')
    const cases: Array<{
      event: DomainEvent
      type: MobileEventNotification['type']
      resourceType: MobileEventNotification['resourceType']
      resourceId: string
    }> = [
      {
        event: coreEvent({
          type: 'tasks.changed',
          action: 'task.update',
          entityId: TASK_A,
          scopeTaskIds: [TASK_A]
        }),
        type: 'task.changed',
        resourceType: 'task',
        resourceId: TASK_A
      },
      {
        event: coreEvent({
          type: 'issues.changed',
          action: 'issue.update',
          entityId: ISSUE_A,
          scopeTaskIds: [TASK_A]
        }),
        type: 'issue.changed',
        resourceType: 'issue',
        resourceId: ISSUE_A
      },
      {
        event: coreEvent({
          type: 'evidence.changed',
          action: 'evidence.create',
          entityId: EVIDENCE_A,
          scopeTaskIds: [TASK_A]
        }),
        type: 'evidence.changed',
        resourceType: 'evidence',
        resourceId: EVIDENCE_A
      },
      {
        event: coreEvent({
          type: 'git.changed',
          action: 'git.commit.record',
          entityId: TASK_A,
          scopeTaskIds: [TASK_A]
        }),
        type: 'git.changed',
        resourceType: 'git_commit',
        resourceId: TASK_A
      },
      {
        event: coreEvent({
          type: 'cognitive.changed',
          action: 'cognitive.session.create',
          entityId: SESSION_A
        }),
        type: 'cognitive.changed',
        resourceType: 'cognitive_session',
        resourceId: SESSION_A
      },
      {
        event: coreEvent({
          type: 'delivery_gate.changed',
          action: 'delivery_gate.created',
          entityId: RUN_A,
          scopeTaskIds: [TASK_A]
        }),
        type: 'delivery_gate.changed',
        resourceType: 'delivery_gate',
        resourceId: RUN_A
      }
    ]

    for (const item of cases) {
      const notifications = projectMobileEventNotifications(item.event, now)
      expect(notifications.map((notification) => notification.type)).toEqual([
        item.type,
        'dashboard.changed',
        'activity.changed'
      ])
      expect(notifications[0]).toMatchObject({
        type: item.type,
        resourceType: item.resourceType,
        resourceId: item.resourceId,
        occurredAt: item.event.createdAt
      })
      expect(notifications[1]).toMatchObject({
        type: 'dashboard.changed',
        resourceType: null,
        resourceId: null
      })
      expect(notifications[2]).toMatchObject({
        type: 'activity.changed',
        resourceType: null,
        resourceId: null
      })
      const ids = notifications.map((notification) => notification.eventId)
      expect(new Set(ids).size).toBe(ids.length)
      for (const notification of notifications) {
        expect(validateMobileEventNotification(notification).ok).toBe(true)
        expect(Object.keys(notification).sort()).toEqual([
          'eventId',
          'occurredAt',
          'resourceId',
          'resourceType',
          'type'
        ])
      }
    }

    for (const type of [
      'brainstorms.changed',
      'templates.changed',
      'logs.changed',
      'settings.changed'
    ] as const) {
      expect(
        projectMobileEventNotifications(
          coreEvent({ type, action: `${type}.write`, entityId: TASK_A }),
          now
        )
      ).toEqual([])
    }

    const scoped = projectMobileEventNotifications(
      coreEvent({
        type: 'tasks.changed',
        action: 'task.move',
        entityId: TASK_A,
        scopeTaskIds: [TASK_A, TASK_B, TASK_A]
      }),
      now
    )
    const scopedIds = scoped
      .filter((notification) => notification.type === 'task.changed')
      .map((notification) => notification.resourceId)
    expect(scopedIds).toEqual([TASK_A, TASK_B])
    expect(new Set(scoped.map((notification) => notification.eventId)).size).toBe(scoped.length)

    const limited = projectMobileEventNotifications(
      coreEvent({
        type: 'tasks.changed',
        action: 'task.outline_apply',
        entityId: TASK_A,
        scopeTaskIds: [TASK_A, TASK_B, TASK_C]
      }),
      now,
      2
    )
    expect(limited.filter((notification) => notification.type === 'task.changed')).toHaveLength(2)

    const emptyScope = projectMobileEventNotifications(
      coreEvent({
        type: 'tasks.changed',
        action: 'task.rollback',
        entityId: '99999999-9999-4999-8999-999999999999',
        scopeTaskIds: []
      }),
      now
    )
    expect(emptyScope.map((notification) => notification.type)).toEqual([
      'dashboard.changed',
      'activity.changed'
    ])

    const legacy = projectMobileEventNotifications(
      coreEvent({ type: 'tasks.changed', action: 'task.update', entityId: TASK_C }),
      now
    )
    expect(legacy[0]).toMatchObject({ type: 'task.changed', resourceId: TASK_C })

    const fallbackTime = projectMobileEventNotifications(
      coreEvent({
        type: 'evidence.changed',
        action: 'evidence.create',
        entityId: EVIDENCE_A,
        createdAt: 'not-a-time'
      }),
      now
    )
    expect(fallbackTime.every((notification) => notification.occurredAt === now.toISOString())).toBe(
      true
    )
    expect(MOBILE_WS_LIMITS).toMatchObject({
      inboundMessageMaxBytes: 4096,
      outboundMessageMaxBytes: 4096,
      maxConnectionsPerDevice: 3,
      maxTotalConnections: 64
    })
  })

  it('按设备能力过滤订阅：只收到已授权类型与最小字段，不支持领域事件不外发', async () => {
    const harness = await createHarness({
      devices: [
        { id: DEVICE_A, token: TOKEN_A, permissions: ALL_READ },
        { id: DEVICE_B, token: TOKEN_B, permissions: ['tasks:read', 'dashboard:read'] },
        { id: DEVICE_C, token: TOKEN_C, permissions: ['issues:read', 'activity:read'] },
        { id: DEVICE_D, token: TOKEN_D, permissions: [] }
      ]
    })
    const allRead = await openEventsSocket(harness.port, TOKEN_A)
    const tasksAndDashboard = await openEventsSocket(harness.port, TOKEN_B)
    const issuesAndActivity = await openEventsSocket(harness.port, TOKEN_C)
    const noBusiness = await openEventsSocket(harness.port, TOKEN_D)

    const sensitiveTaskEvent = {
      ...coreEvent({
        type: 'tasks.changed',
        action: 'task.update',
        entityId: TASK_A,
        scopeTaskIds: [TASK_A],
        actor: 'secret-actor'
      }),
      title: 'secret-title',
      description: 'secret-description'
    } as unknown as DomainEvent
    harness.hub.publishDomainEvent(sensitiveTaskEvent)
    await waitForMessages(allRead, 3, '全权限设备收到任务事件')
    await waitForMessages(tasksAndDashboard, 2, '任务/首页设备收到任务事件')
    await waitForMessages(issuesAndActivity, 1, '问题/动态设备收到全局动态事件')
    await delay(30)
    expect(noBusiness.messages).toHaveLength(0)
    expect(allRead.messages.map((message) => message.type)).toEqual([
      'task.changed',
      'dashboard.changed',
      'activity.changed'
    ])
    expect(tasksAndDashboard.messages.map((message) => message.type)).toEqual([
      'task.changed',
      'dashboard.changed'
    ])
    expect(issuesAndActivity.messages.map((message) => message.type)).toEqual(['activity.changed'])
    expect(allRead.messages[0]).toMatchObject({
      type: 'task.changed',
      resourceType: 'task',
      resourceId: TASK_A
    })

    harness.hub.publishDomainEvent(
      coreEvent({
        type: 'issues.changed',
        action: 'issue.update',
        entityId: ISSUE_A,
        scopeTaskIds: [TASK_A]
      })
    )
    await waitForMessages(allRead, 6, '全权限设备收到问题事件')
    await waitForMessages(tasksAndDashboard, 3, '任务/首页设备收到首页失效')
    await waitForMessages(issuesAndActivity, 3, '问题/动态设备收到问题事件')
    await delay(30)
    expect(noBusiness.messages).toHaveLength(0)
    expect(allRead.messages.slice(3).map((message) => message.type)).toEqual([
      'issue.changed',
      'dashboard.changed',
      'activity.changed'
    ])
    expect(tasksAndDashboard.messages.slice(2).map((message) => message.type)).toEqual([
      'dashboard.changed'
    ])
    expect(issuesAndActivity.messages.slice(1).map((message) => message.type)).toEqual([
      'issue.changed',
      'activity.changed'
    ])
    expect(issuesAndActivity.messages[1]).toMatchObject({
      type: 'issue.changed',
      resourceType: 'issue',
      resourceId: ISSUE_A
    })

    for (const client of [allRead, tasksAndDashboard, issuesAndActivity, noBusiness]) {
      for (const message of client.messages) {
        expect(validateMobileEventNotification(message).ok).toBe(true)
        expect(Object.keys(message).sort()).toEqual([
          'eventId',
          'occurredAt',
          'resourceId',
          'resourceType',
          'type'
        ])
      }
    }
    const serialized = JSON.stringify([
      allRead.messages,
      tasksAndDashboard.messages,
      issuesAndActivity.messages
    ])
    expect(serialized).not.toContain('secret')
    expect(serialized).not.toContain('task.update')
    expect(serialized).not.toContain('issue.update')

    const countsBeforeUnsupported = [
      allRead.messages.length,
      tasksAndDashboard.messages.length,
      issuesAndActivity.messages.length,
      noBusiness.messages.length
    ]
    harness.hub.publishDomainEvent(
      coreEvent({
        type: 'brainstorms.changed',
        action: 'brainstorm.create',
        entityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      })
    )
    await delay(60)
    expect(
      [
        allRead.messages.length,
        tasksAndDashboard.messages.length,
        issuesAndActivity.messages.length,
        noBusiness.messages.length
      ]
    ).toEqual(countsBeforeUnsupported)
    expect(noBusiness.closes).toHaveLength(0)
  })

  it('入站任意订阅/越权消息以 1008 关闭，超过 4 KiB 的入站消息以 1008 拒绝且不会登记为连接', async () => {
    const harness = await createHarness({
      devices: [{ id: DEVICE_A, token: TOKEN_A, permissions: ALL_READ }]
    })

    const subscriber = await openEventsSocket(harness.port, TOKEN_A)
    await waitFor(() => harness.hub.connectionCount === 1, '订阅连接登记')
    subscriber.ws.send(JSON.stringify({ subscribe: 'task.changed' }))
    const protocolClose = await waitForClose(subscriber)
    expect(protocolClose).toEqual({ code: 1008, reason: 'protocol_violation' })
    await waitFor(() => harness.hub.connectionCount === 0, '订阅连接注销')
    expect(subscriber.messages).toHaveLength(0)

    const oversized = await openEventsSocket(harness.port, TOKEN_A)
    await waitFor(() => harness.hub.connectionCount === 1, '超限连接登记')
    oversized.ws.send('x'.repeat(MOBILE_WS_LIMITS.inboundMessageMaxBytes + 64))
    const oversizedClose = await waitForClose(oversized)
    expect(oversizedClose).toEqual({ code: 1008, reason: 'message_too_large' })
    await waitFor(() => harness.hub.connectionCount === 0, '超限连接注销')
    expect(oversized.messages).toHaveLength(0)

    const after = await openEventsSocket(harness.port, TOKEN_A)
    await waitFor(() => harness.hub.connectionCount === 1, '拒绝后可重新连接')
    after.ws.close(1000, 'done')
    await waitFor(() => harness.hub.connectionCount === 0, '最后连接注销')
    expect(JSON.stringify(harness.logs)).not.toContain(TOKEN_A)
    expect(JSON.stringify(harness.logs)).not.toContain('subscribe')
  })

  it('连接数限额：每设备与全局上限在升级前返回 429，释放后可重新连接', async () => {
    const harness = await createHarness({
      devices: [
        { id: DEVICE_A, token: TOKEN_A, permissions: ['tasks:read'] },
        { id: DEVICE_B, token: TOKEN_B, permissions: ['tasks:read'] },
        { id: DEVICE_C, token: TOKEN_C, permissions: ['tasks:read'] }
      ],
      limits: { maxConnectionsPerDevice: 1, maxTotalConnections: 2 }
    })
    const a1 = await openEventsSocket(harness.port, TOKEN_A)
    await waitFor(() => harness.hub.connectionCount === 1, 'A1 连接')

    const perDevice = await rejectedUpgrade(harness.port, { token: TOKEN_A })
    expect(perDevice.statusCode).toBe(429)
    expect(perDevice.headers['retry-after']).toBe('5')
    expect(errorOf(perDevice.body).code).toBe('RATE_LIMITED')
    expect(String(perDevice.headers['x-request-id'])).toBe(errorOf(perDevice.body).requestId)

    const b1 = await openEventsSocket(harness.port, TOKEN_B)
    await waitFor(() => harness.hub.connectionCount === 2, 'B1 连接')

    const total = await rejectedUpgrade(harness.port, { token: TOKEN_C })
    expect(total.statusCode).toBe(429)
    expect(total.headers['retry-after']).toBe('5')
    expect(errorOf(total.body).code).toBe('RATE_LIMITED')

    a1.ws.close(1000, 'released')
    await waitFor(() => harness.hub.connectionCount === 1, 'A1 释放')
    const a2 = await openEventsSocket(harness.port, TOKEN_A)
    await waitFor(() => harness.hub.connectionCount === 2, 'A2 重连')
    a2.ws.close(1000, 'done')
    b1.ws.close(1000, 'done')
    await waitFor(() => harness.hub.connectionCount === 0, '全部释放')
  })

  it('撤销、权限变化、到期与关闭移动访问立即关闭现有 WSS，并返回冻结关闭码', async () => {
    const harness = await createHarness({
      devices: [
        { id: DEVICE_A, token: TOKEN_A, permissions: ALL_READ },
        { id: DEVICE_B, token: TOKEN_B, permissions: ALL_READ },
        { id: DEVICE_D, token: TOKEN_D, permissions: ALL_READ }
      ]
    })
    const a = await openEventsSocket(harness.port, TOKEN_A)
    const b1 = await openEventsSocket(harness.port, TOKEN_B)
    const b2 = await openEventsSocket(harness.port, TOKEN_B)
    const d = await openEventsSocket(harness.port, TOKEN_D)
    await waitFor(() => harness.hub.connectionCount === 4, '四条连接登记')

    await harness.access.revokeDevice(DEVICE_A)
    expect(await waitForClose(a)).toMatchObject({
      code: MOBILE_WS_CLOSE_CODES.revokedOrExpired,
      reason: 'device_revoked'
    })
    const revokedReconnect = await rejectedUpgrade(harness.port, { token: TOKEN_A })
    expect(revokedReconnect.statusCode).toBe(401)
    expect(errorOf(revokedReconnect.body).code).toBe('DEVICE_REVOKED')

    harness.access.updatePermissions(DEVICE_B, ['tasks:read'])
    expect(await waitForClose(b1)).toEqual({
      code: MOBILE_WS_CLOSE_CODES.permissionsChanged,
      reason: 'permissions_changed'
    })
    expect(await waitForClose(b2)).toEqual({
      code: MOBILE_WS_CLOSE_CODES.permissionsChanged,
      reason: 'permissions_changed'
    })
    const b3 = await openEventsSocket(harness.port, TOKEN_B)
    harness.hub.publishDomainEvent(
      coreEvent({ type: 'tasks.changed', action: 'task.update', entityId: TASK_A })
    )
    await waitForMessages(b3, 1, '权限变更后新连接只收到任务通知')
    await delay(30)
    expect(b3.messages.map((message) => message.type)).toEqual(['task.changed'])
    b3.ws.close(1000, 'done')
    await waitFor(() => harness.hub.connectionCount === 1, 'B3 关闭后仅剩 D')

    addTestDevice(harness.store, {
      id: DEVICE_C,
      token: TOKEN_C,
      permissions: ['tasks:read'],
      expiresAt: new Date(Date.now() + 700).toISOString()
    })
    const expiring = await openEventsSocket(harness.port, TOKEN_C)
    await waitFor(() => harness.hub.connectionCount === 2, '即将到期连接登记')
    const expired = await waitForClose(expiring, 4000)
    expect(expired).toMatchObject({
      code: MOBILE_WS_CLOSE_CODES.revokedOrExpired,
      reason: 'device_expired'
    })
    await waitFor(() => harness.hub.connectionCount === 1, '到期连接自动移除')
    const expiredReconnect = await rejectedUpgrade(harness.port, { token: TOKEN_C })
    expect(expiredReconnect.statusCode).toBe(401)
    expect(errorOf(expiredReconnect.body).code).toBe('UNAUTHENTICATED')

    harness.access.shutdown()
    expect(await waitForClose(d)).toEqual({
      code: MOBILE_WS_CLOSE_CODES.gatewayShutdown,
      reason: 'gateway_shutdown'
    })
    expect(harness.hub.connectionCount).toBe(0)
    expect(JSON.stringify(harness.logs)).not.toContain(TOKEN_A)
    expect(JSON.stringify(harness.logs)).not.toContain(TOKEN_B)
    expect(JSON.stringify(harness.logs)).not.toContain(TOKEN_C)
    expect(JSON.stringify(harness.logs)).not.toContain(TOKEN_D)
  })

  it('心跳与空闲限额：响应 pong 的连接保持存活，无 pong 连接在空闲上限后以 1008 关闭', async () => {
    const harness = await createHarness({
      devices: [
        { id: DEVICE_A, token: TOKEN_A, permissions: ['tasks:read'] },
        { id: DEVICE_B, token: TOKEN_B, permissions: ['tasks:read'] }
      ],
      limits: { heartbeatIntervalMs: 50, idleTimeoutMs: 500 }
    })
    const responsive = await openEventsSocket(harness.port, TOKEN_A, { autoPong: true })
    const idle = await openEventsSocket(harness.port, TOKEN_B, { autoPong: false })
    await waitFor(() => harness.hub.connectionCount === 2, '心跳连接登记')

    const idleClose = await waitForClose(idle, 3000)
    expect(idleClose).toEqual({ code: 1008, reason: 'idle_timeout' })
    await waitFor(() => harness.hub.connectionCount === 1, '空闲连接注销')
    await delay(250)
    expect(responsive.closes).toHaveLength(0)
    expect(responsive.ws.readyState).toBe(WebSocket.OPEN)
    expect(
      harness.logs
        .map((line) => JSON.parse(line) as { event: string })
        .some((entry) => entry.event === 'gateway.ws.idle_timeout')
    ).toBe(true)

    responsive.ws.close(1000, 'done')
    await waitFor(() => harness.hub.connectionCount === 0, '响应连接关闭')
  })

  it('重复通知可安全失效、乱序时间戳不伪造顺序字段，断线期间事件不持久回放', async () => {
    const harness = await createHarness({
      devices: [{ id: DEVICE_A, token: TOKEN_A, permissions: ['tasks:read', 'dashboard:read'] }]
    })
    const first = await openEventsSocket(harness.port, TOKEN_A)
    const duplicated = coreEvent({
      type: 'tasks.changed',
      action: 'task.update',
      entityId: TASK_A,
      scopeTaskIds: [TASK_A],
      createdAt: '2026-12-28T10:00:02.000Z'
    })
    harness.hub.publishDomainEvent(duplicated)
    harness.hub.publishDomainEvent(duplicated)
    await waitForMessages(first, 4, '重复通知均送达')
    expect(first.messages.map((message) => message.type)).toEqual([
      'task.changed',
      'dashboard.changed',
      'task.changed',
      'dashboard.changed'
    ])
    expect(new Set(first.messages.map((message) => message.eventId)).size).toBe(4)
    expect(first.messages.every((message) => message.occurredAt === duplicated.createdAt)).toBe(true)

    const outOfOrder = coreEvent({
      type: 'tasks.changed',
      action: 'task.update',
      entityId: TASK_B,
      scopeTaskIds: [TASK_B],
      createdAt: '2026-12-28T10:00:01.000Z'
    })
    harness.hub.publishDomainEvent(outOfOrder)
    await waitForMessages(first, 6, '乱序时间戳事件送达')
    expect(first.messages.slice(4).map((message) => message.type)).toEqual([
      'task.changed',
      'dashboard.changed'
    ])
    expect(first.messages[4]).toMatchObject({
      resourceId: TASK_B,
      occurredAt: '2026-12-28T10:00:01.000Z'
    })
    for (const message of first.messages) {
      expect(Object.keys(message).sort()).toEqual([
        'eventId',
        'occurredAt',
        'resourceId',
        'resourceType',
        'type'
      ])
    }

    first.ws.close(1000, 'offline')
    await waitFor(() => harness.hub.connectionCount === 0, '首个连接关闭')
    harness.hub.publishDomainEvent(
      coreEvent({
        type: 'tasks.changed',
        action: 'task.update',
        entityId: TASK_C,
        scopeTaskIds: [TASK_C],
        createdAt: '2026-12-28T10:00:03.000Z'
      })
    )
    const second = await openEventsSocket(harness.port, TOKEN_A)
    await delay(120)
    expect(second.messages).toHaveLength(0)

    harness.hub.publishDomainEvent(
      coreEvent({
        type: 'tasks.changed',
        action: 'task.update',
        entityId: TASK_D,
        scopeTaskIds: [TASK_D],
        createdAt: '2026-12-28T10:00:04.000Z'
      })
    )
    await waitForMessages(second, 2, '重连后的新事件送达')
    await delay(30)
    expect(second.messages.map((message) => message.type)).toEqual([
      'task.changed',
      'dashboard.changed'
    ])
    expect(second.messages[0]).toMatchObject({ resourceId: TASK_D })
    expect(JSON.stringify(second.messages)).not.toContain(TASK_C)
  })
})
