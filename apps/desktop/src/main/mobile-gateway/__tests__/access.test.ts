import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MobileDeviceAccessService,
  type MobileAuditEvent,
  type MobileAuthorizedDevice
} from '../access'
import { MobileConnectionRegistry, type MobileGatewayConnection } from '../connections'
import {
  MobileDeviceStore,
  hashMobileDeviceToken,
  type MobileDeviceRecord
} from '../device-store'
import { MobileGatewayLogger } from '../logger'
import { MobileGatewayError } from '../types'

const START = '2026-12-28T00:00:00.000Z'
const DAY_MS = 24 * 60 * 60 * 1000
const DEVICE_A_ID = 'a0000000-0000-4000-8000-000000000401'
const DEVICE_B_ID = 'b0000000-0000-4000-8000-000000000402'
const DEVICE_C_ID = 'c0000000-0000-4000-8000-000000000403'
const TOKEN_A = 'A'.repeat(43)
const TOKEN_B = 'B'.repeat(43)
const TOKEN_C = 'C'.repeat(43)

const temporaryDirs: string[] = []
const harnesses: Array<{ access: MobileDeviceAccessService }> = []

function temporaryDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-access-'))
  temporaryDirs.push(directory)
  return directory
}

afterEach(() => {
  for (const harness of harnesses.splice(0)) {
    try {
      harness.access.shutdown()
    } catch {
      // 清理尽力而为
    }
  }
  vi.useRealTimers()
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

function bearer(token: string): string {
  return `Bearer ${token}`
}

function deviceRecord(
  id: string,
  name: string,
  token: string,
  permissions: string[],
  overrides: Partial<MobileDeviceRecord> = {}
): MobileDeviceRecord {
  const start = Date.parse(START)
  return {
    id,
    name,
    platform: 'android',
    appVersion: '1.0.0',
    permissions: [...new Set(['device:read', 'device:revoke-self', ...permissions])],
    tokenHash: hashMobileDeviceToken(token),
    createdAt: new Date(start).toISOString(),
    expiresAt: new Date(start + 90 * DAY_MS).toISOString(),
    revokedAt: null,
    lastSeenAt: null,
    ...overrides
  }
}

class FakeConnection implements MobileGatewayConnection {
  readonly closed: Array<{ code: number; reason: string }> = []

  close(code: number, reason: string): void {
    this.closed.push({ code, reason })
  }
}

function createHarness(options: { useSystemClock?: boolean; auditThrows?: boolean } = {}) {
  const securityDir = temporaryDir()
  const store = new MobileDeviceStore({ securityDir })
  store.addDevice(
    deviceRecord(DEVICE_A_ID, 'Vivo Y37', TOKEN_A, [
      'tasks:read',
      'tasks:update',
      'evidence:read'
    ])
  )
  store.addDevice(
    deviceRecord(DEVICE_B_ID, 'Pixel 9', TOKEN_B, ['issues:read'])
  )
  const clock = { current: new Date(START) }
  const lines: string[] = []
  const auditEvents: MobileAuditEvent[] = []
  const connections = new MobileConnectionRegistry()
  const logger = new MobileGatewayLogger({
    sink: (line) => lines.push(line),
    ...(options.useSystemClock ? {} : { now: () => clock.current })
  })
  const access = new MobileDeviceAccessService({
    store,
    connections,
    logger,
    ...(options.useSystemClock ? {} : { now: () => clock.current }),
    audit: async (event) => {
      if (options.auditThrows) throw new Error('audit offline')
      auditEvents.push(event)
    }
  })
  harnesses.push({ access })
  return {
    securityDir,
    store,
    access,
    connections,
    clock,
    lines,
    auditEvents,
    advance(ms: number): void {
      clock.current = new Date(clock.current.getTime() + ms)
    },
    setNow(value: Date | string): void {
      clock.current = new Date(value)
    }
  }
}

function expectSyncError(action: () => unknown, code: string): void {
  let caught: unknown = null
  try {
    action()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(MobileGatewayError)
  expect((caught as MobileGatewayError).code).toBe(code)
}

describe('移动设备鉴权、权限即时生效、撤销与 WSS 关闭', () => {
  it('仅接受单个精确 Bearer 请求头；设备各有独立权限，新设备默认只有固有能力', () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), ['tasks:read'], {
      remoteAddress: '192.168.1.50'
    })
    expect(authA.device.id).toBe(DEVICE_A_ID)
    expect(authA.permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'tasks:read',
      'tasks:update',
      'evidence:read'
    ])
    expect(harness.access.authorizeRequest(`bearer ${TOKEN_A}`, 'device:read').device.id).toBe(
      DEVICE_A_ID
    )
    expect(
      harness.access.authorizeRequest(bearer(TOKEN_A), ['tasks:read', 'tasks:update']).device.id
    ).toBe(DEVICE_A_ID)

    for (const header of [
      undefined,
      null,
      '',
      `Basic ${TOKEN_A}`,
      `Bearer ${TOKEN_A} extra`,
      `Bearer ${TOKEN_A}, ${bearer(TOKEN_B)}`,
      `Bearer ${'x'.repeat(42)}`,
      `Bearer ${'!'.repeat(43)}`,
      `Bearer ${'x'.repeat(44)}`,
      [`Bearer ${TOKEN_A}`],
      [`Bearer ${TOKEN_A}`, `Bearer ${TOKEN_B}`],
      bearer('D'.repeat(43)),
      'Bearer token-with whitespace'
    ]) {
      expectSyncError(
        () => harness.access.authorizeRequest(header as never, 'device:read'),
        'UNAUTHENTICATED'
      )
    }

    // 设备 B 只有 issues:read，不能借用设备 A 的权限；A 不能获得 B 的授权或未授予能力。
    expect(harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read').device.id).toBe(
      DEVICE_B_ID
    )
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_B), 'tasks:read'),
      'INSUFFICIENT_PERMISSION'
    )
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_B), 'tasks:update'),
      'INSUFFICIENT_PERMISSION'
    )
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'issues:read'),
      'INSUFFICIENT_PERMISSION'
    )
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'gates:read'),
      'INSUFFICIENT_PERMISSION'
    )
    expectSyncError(
      () =>
        harness.access.authorizeRequest(bearer(TOKEN_A), ['tasks:read', 'gates:read']),
      'INSUFFICIENT_PERMISSION'
    )

    harness.store.addDevice(deviceRecord(DEVICE_C_ID, 'New Phone', TOKEN_C, []))
    const authC = harness.access.authorizeRequest(bearer(TOKEN_C), 'device:read')
    expect(authC.device.id).toBe(DEVICE_C_ID)
    expect(authC.permissions).toEqual(['device:read', 'device:revoke-self'])
    for (const capability of ['tasks:read', 'dashboard:read', 'evidence:read', 'audit:read'] as const) {
      expectSyncError(
        () => harness.access.authorizeRequest(bearer(TOKEN_C), capability),
        'INSUFFICIENT_PERMISSION'
      )
    }

    expect(harness.lines.join('\n')).not.toContain(TOKEN_A)
    expect(harness.lines.join('\n')).not.toContain(TOKEN_B)
    expect(harness.lines.join('\n')).not.toContain('Bearer')
  })

  it('权限变更即时生效：无需重新配对，移除能力后下次请求失败并立即关闭现有 WSS（4403），设备间隔离', () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const authB = harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read')
    const connA1 = new FakeConnection()
    const connA2 = new FakeConnection()
    const connB = new FakeConnection()
    harness.access.registerConnection(authA, connA1)
    harness.access.registerConnection(authA, connA2)
    harness.access.registerConnection(authB, connB)
    expect(harness.connections.countForDevice(DEVICE_A_ID)).toBe(2)
    expect(harness.connections.countForDevice(DEVICE_B_ID)).toBe(1)

    const updated = harness.access.updatePermissions(DEVICE_A_ID, ['tasks:read', 'evidence:read'])
    expect(updated.permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'tasks:read',
      'evidence:read'
    ])
    expect(connA1.closed).toEqual([{ code: 4403, reason: 'permissions_changed' }])
    expect(connA2.closed).toEqual([{ code: 4403, reason: 'permissions_changed' }])
    expect(connB.closed).toEqual([])
    expect(harness.connections.countForDevice(DEVICE_A_ID)).toBe(0)
    expect(harness.connections.countForDevice(DEVICE_B_ID)).toBe(1)

    // 下一次请求立即按新权限校验；无需重新配对/登录。
    expect(harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read').device.id).toBe(DEVICE_A_ID)
    expect(harness.access.authorizeRequest(bearer(TOKEN_A), 'evidence:read').device.id).toBe(DEVICE_A_ID)
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:update'),
      'INSUFFICIENT_PERMISSION'
    )
  })

  it('权限变更持久化与校验失败不改状态；无效能力拒绝且不影响其他设备', () => {
    const harness = createHarness()
    const before = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:update')
    expect(before.permissions).toContain('tasks:update')
    const conn = new FakeConnection()
    harness.access.registerConnection(before, conn)
    expectSyncError(
      () => harness.access.updatePermissions(DEVICE_A_ID, ['tasks:write']),
      'INVALID_REQUEST'
    )
    expectSyncError(
      () => harness.access.updatePermissions(DEVICE_A_ID, 'tasks:read'),
      'INVALID_REQUEST'
    )
    expectSyncError(
      () => harness.access.updatePermissions('d0000000-0000-4000-8000-000000000499', ['tasks:read']),
      'DEVICE_NOT_FOUND'
    )
    expect(conn.closed).toEqual([])
    expect(harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:update').permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'tasks:read',
      'tasks:update',
      'evidence:read'
    ])

    const persisted = JSON.parse(fs.readFileSync(harness.store.filePath, 'utf8')) as {
      devices: Array<{ id: string; permissions: string[]; revokedAt: string | null }>
    }
    expect(persisted.devices.find((item) => item.id === DEVICE_A_ID)?.permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'tasks:read',
      'tasks:update',
      'evidence:read'
    ])
    const reloaded = new MobileDeviceStore({ securityDir: harness.securityDir })
    expect(
      reloaded.getDevice(DEVICE_A_ID)?.permissions
    ).toEqual(['device:read', 'device:revoke-self', 'tasks:read', 'tasks:update', 'evidence:read'])
    expect(reloaded.getDevice(DEVICE_B_ID)?.permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'issues:read'
    ])
    expect(persisted.devices.every((item) => item.revokedAt === null)).toBe(true)
    harness.access.shutdown()
    expect(conn.closed).toContainEqual({ code: 1012, reason: 'gateway_shutdown' })
  })

  it('撤销立即生效：REST 鉴权拒绝，现有 WSS 以 4401 全部关闭；其他设备不受影响；设备只能撤销自己', async () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const authB = harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read')
    const connA1 = new FakeConnection()
    const connA2 = new FakeConnection()
    const connB = new FakeConnection()
    harness.access.registerConnection(authA, connA1)
    harness.access.registerConnection(authA, connA2)
    harness.access.registerConnection(authB, connB)

    // 即使调用方额外传入设备 B 的 ID，也只撤销已认证上下文中的设备 A。
    const revokeSelfWithExtra = harness.access.revokeSelf.bind(harness.access) as (
      context: MobileAuthorizedDevice,
      extra: unknown
    ) => Promise<unknown>
    const revoked = await revokeSelfWithExtra(authA, { deviceId: DEVICE_B_ID })
    expect(revoked).toMatchObject({ id: DEVICE_A_ID, revokedAt: harness.clock.current.toISOString() })
    expect(connA1.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])
    expect(connA2.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])
    expect(connB.closed).toEqual([])
    expect(harness.connections.countForDevice(DEVICE_A_ID)).toBe(0)
    expect(harness.connections.countForDevice(DEVICE_B_ID)).toBe(1)

    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'device:read'),
      'DEVICE_REVOKED'
    )
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read'),
      'DEVICE_REVOKED'
    )
    expect(harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read').device.id).toBe(
      DEVICE_B_ID
    )

    expect(harness.auditEvents).toEqual([
      {
        actor: { deviceId: DEVICE_A_ID, deviceName: 'Vivo Y37' },
        action: 'device.revoke',
        entityType: 'device',
        entityId: DEVICE_A_ID,
        summary: '设备主动撤销访问'
      }
    ])
    expect(JSON.stringify(harness.auditEvents)).not.toContain(TOKEN_A)
    expect(JSON.stringify(harness.auditEvents)).not.toContain(TOKEN_B)

    const persisted = JSON.parse(fs.readFileSync(harness.store.filePath, 'utf8')) as {
      devices: Array<{ id: string; revokedAt: string | null; permissions: string[] }>
    }
    expect(persisted.devices.find((item) => item.id === DEVICE_A_ID)?.revokedAt).toBe(
      harness.clock.current.toISOString()
    )
    expect(persisted.devices.find((item) => item.id === DEVICE_B_ID)?.revokedAt).toBeNull()
    const rawFile = fs.readFileSync(harness.store.filePath, 'utf8')
    expect(rawFile).not.toContain(TOKEN_A)
    expect(rawFile).not.toContain(TOKEN_B)

    const reloaded = new MobileDeviceStore({ securityDir: harness.securityDir })
    expect(reloaded.verifyToken(TOKEN_A, harness.clock.current).status).toBe('revoked')
    expect(reloaded.verifyToken(TOKEN_B, harness.clock.current).status).toBe('active')
    expect(reloaded.authenticateToken(TOKEN_A, harness.clock.current)).toBeNull()

    // 重复撤销保持幂等，不重复写移动审计。
    await harness.access.revokeDevice(DEVICE_A_ID)
    expect(harness.auditEvents).toHaveLength(1)

    // 桌面端可撤销另一台设备，立即关闭其 WSS；不会冒用被撤销设备写移动审计。
    const revokedB = await harness.access.revokeDevice(DEVICE_B_ID)
    expect(revokedB.revokedAt).not.toBeNull()
    expect(connB.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])
    expect(harness.auditEvents).toHaveLength(1)
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read'),
      'DEVICE_REVOKED'
    )

    const joined = harness.lines.join('\n')
    expect(joined).toContain('gateway.device.revoked')
    expect(joined).toContain('gateway.ws.closed')
    expect(joined).toContain('DEVICE_REVOKED')
    expect(joined).not.toContain(TOKEN_A)
    expect(joined).not.toContain(TOKEN_B)
    expect(joined).not.toContain('Bearer')
  })

  it('撤销/到期后拒绝 WSS 登记，设备到期鉴权失败会关闭既有连接', async () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const authB = harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read')
    const liveA = new FakeConnection()
    harness.access.registerConnection(authA, liveA)

    const revokedConn = new FakeConnection()
    await harness.access.revokeSelf(authB)
    expectSyncError(
      () => harness.access.registerConnection(authB, revokedConn),
      'DEVICE_REVOKED'
    )
    expect(revokedConn.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])

    // 权限被安全存储直接改写后（绕过 access 的广播）旧上下文登记也应被拒绝。
    harness.store.setPermissions(DEVICE_A_ID, ['tasks:read'])
    const staleConn = new FakeConnection()
    expectSyncError(
      () => harness.access.registerConnection(authA, staleConn),
      'INSUFFICIENT_PERMISSION'
    )
    expect(staleConn.closed).toEqual([{ code: 4403, reason: 'permissions_changed' }])

    // 到期：无任何后续请求触发的 WSS 主动关闭由独立定时器测试覆盖；这里验证到期鉴权与兜底关闭。
    harness.advance(90 * DAY_MS)
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read'),
      'UNAUTHENTICATED'
    )
    expect(liveA.closed).toEqual([{ code: 4401, reason: 'device_expired' }])
    expect(harness.lines.join('\n')).toContain('device_expired')
    expect(harness.lines.join('\n')).not.toContain(TOKEN_A)
  })

  it('删除记录仅限已撤销或已过期设备，关闭残留连接且不冒充设备写移动审计', async () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const authB = harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read')
    const liveA = new FakeConnection()
    const liveB = new FakeConnection()
    harness.access.registerConnection(authA, liveA)
    harness.access.registerConnection(authB, liveB)

    await expect(harness.access.deleteDeviceRecord(DEVICE_A_ID)).rejects.toMatchObject({
      code: 'DEVICE_ACTIVE'
    })
    expect(harness.store.getDevice(DEVICE_A_ID)).not.toBeNull()
    expect(liveA.closed).toEqual([])

    await harness.access.revokeDevice(DEVICE_B_ID)
    expect(liveB.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])
    await harness.access.deleteDeviceRecord(DEVICE_B_ID)
    expect(harness.store.getDevice(DEVICE_B_ID)).toBeNull()
    expectSyncError(() => harness.access.authorizeRequest(bearer(TOKEN_B), 'device:read'), 'UNAUTHENTICATED')

    harness.advance(90 * DAY_MS)
    await harness.access.deleteDeviceRecord(DEVICE_A_ID)
    expect(liveA.closed).toEqual([{ code: 4401, reason: 'device_removed' }])
    expect(harness.store.listDevices()).toEqual([])
    expect(harness.auditEvents).toEqual([])
    const joined = harness.lines.join('\n')
    expect(joined).toContain('gateway.device.deleted')
    expect(joined).not.toContain(TOKEN_A)
    expect(joined).not.toContain(TOKEN_B)
    expect(joined).not.toContain('Bearer')

    const reloaded = new MobileDeviceStore({ securityDir: harness.securityDir })
    expect(reloaded.authenticateToken(TOKEN_A, harness.clock.current)).toBeNull()
    expect(reloaded.authenticateToken(TOKEN_B, harness.clock.current)).toBeNull()
  })

  it('撤销全部设备可供 CA 轮换调用：逐台持久化撤销、关闭全部 WSS 且不伪造移动审计', async () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const authB = harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read')
    const connA = new FakeConnection()
    const connB = new FakeConnection()
    harness.access.registerConnection(authA, connA)
    harness.access.registerConnection(authB, connB)
    const revoked = await harness.access.revokeAllDevices()
    expect(revoked.map((device) => device.id).sort()).toEqual([DEVICE_A_ID, DEVICE_B_ID])
    expect(revoked.every((device) => device.revokedAt === harness.clock.current.toISOString())).toBe(true)
    expect(connA.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])
    expect(connB.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])
    expect(harness.connections.total()).toBe(0)
    expect(harness.auditEvents).toEqual([])
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'device:read'),
      'DEVICE_REVOKED'
    )
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_B), 'device:read'),
      'DEVICE_REVOKED'
    )
    expect(await harness.access.revokeAllDevices()).toEqual([])
    const reloaded = new MobileDeviceStore({ securityDir: harness.securityDir })
    expect(reloaded.listDevices().every((device) => device.revokedAt !== null)).toBe(true)
    expect(harness.lines.join('\n')).toContain('gateway.devices.revoked_all')
    expect(harness.lines.join('\n')).not.toContain(TOKEN_A)
    expect(harness.lines.join('\n')).not.toContain(TOKEN_B)
  })

  it('桌面断开连接仅以 1012 关闭现有 WSS，不撤销设备，设备仍可重新鉴权', async () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const connA = new FakeConnection()
    harness.access.registerConnection(authA, connA)
    expect(harness.access.connectionCount(DEVICE_A_ID)).toBe(1)
    expect(harness.access.disconnectDevice(DEVICE_A_ID)).toBe(1)
    expect(connA.closed).toEqual([{ code: 1012, reason: 'desktop_disconnect' }])
    expect(harness.access.connectionCount(DEVICE_A_ID)).toBe(0)
    expect(harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read').device.id).toBe(DEVICE_A_ID)
    expect(harness.access.listDevices().find((item) => item.id === DEVICE_A_ID)?.revokedAt).toBeNull()
    expectSyncError(
      () => harness.access.disconnectDevice('f0000000-0000-4000-8000-000000000499'),
      'DEVICE_NOT_FOUND'
    )
    expect(harness.lines.join('\n')).toContain('gateway.device.disconnected')
    expect(harness.lines.join('\n')).not.toContain(TOKEN_A)
  })

  it('资源级复核：已授权上下文在权限移除或撤销后立即失效，不依赖重新解析 Token', async () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    expect(harness.access.revalidateContext(authA, 'tasks:read').permissions).toEqual(
      authA.permissions
    )
    expect(harness.access.revalidateContext(authA).device.id).toBe(DEVICE_A_ID)

    harness.access.updatePermissions(DEVICE_A_ID, ['evidence:read'])
    expect(harness.access.revalidateContext(authA).permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'evidence:read'
    ])
    expectSyncError(
      () => harness.access.revalidateContext(authA, 'tasks:read'),
      'INSUFFICIENT_PERMISSION'
    )
    expectSyncError(
      () => harness.access.revalidateContext(authA, ['tasks:update', 'evidence:read']),
      'INSUFFICIENT_PERMISSION'
    )
    expect(
      harness.access.authorizeRequest(bearer(TOKEN_A), 'evidence:read').device.id
    ).toBe(DEVICE_A_ID)

    const refreshed = harness.access.authorizeRequest(bearer(TOKEN_A), 'evidence:read')
    await harness.access.revokeSelf(refreshed)
    expectSyncError(() => harness.access.revalidateContext(authA, 'device:read'), 'DEVICE_REVOKED')
    expectSyncError(() => harness.access.revalidateContext(authA), 'DEVICE_REVOKED')
    expect(harness.lines.join('\n')).not.toContain(TOKEN_A)
  })

  it('凭证到期后无需下一次请求，到期定时器也会以 4401 主动关闭现有 WSS', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(START))
    const harness = createHarness({ useSystemClock: true })
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const authB = harness.access.authorizeRequest(bearer(TOKEN_B), 'issues:read')
    const connA = new FakeConnection()
    const connB = new FakeConnection()
    harness.access.registerConnection(authA, connA)
    harness.access.registerConnection(authB, connB)

    // 90 天超过 Node 单次 setTimeout 上限，内部按最大间隔分段重排；不等待真实时间。
    vi.advanceTimersByTime(90 * DAY_MS - 1)
    expect(connA.closed).toEqual([])
    expect(connB.closed).toEqual([])
    expect(harness.connections.total()).toBe(2)

    vi.advanceTimersByTime(1)
    expect(connA.closed).toEqual([{ code: 4401, reason: 'device_expired' }])
    expect(connB.closed).toEqual([{ code: 4401, reason: 'device_expired' }])
    expect(harness.connections.total()).toBe(0)
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_A), 'device:read'),
      'UNAUTHENTICATED'
    )
    const joined = harness.lines.join('\n')
    expect(joined).toContain('gateway.ws.closed')
    expect(joined).toContain('ws.expiry')
    expect(joined).toContain('device_expired')
    expect(joined).not.toContain(TOKEN_A)
    expect(joined).not.toContain(TOKEN_B)
  })

  it('审计入口失败不阻断已生效撤销并留下脱敏安全日志', async () => {
    const harness = createHarness({ auditThrows: true })
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const connA = new FakeConnection()
    harness.access.registerConnection(authA, connA)
    const revoked = await harness.access.revokeSelf(authA)
    expect(revoked.revokedAt).not.toBeNull()
    expect(connA.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])
    expect(harness.auditEvents).toEqual([])
    const joined = harness.lines.join('\n')
    expect(joined).toContain('gateway.audit.failed')
    expect(joined).toContain('audit_unavailable')
    expect(joined).not.toContain(TOKEN_A)
    expect(joined).not.toContain('audit offline')
  })

  it('安全日志覆盖认证允许/拒绝、权限拒绝、权限变化、WSS 与撤销，且不含 Token 或原始头', async () => {
    const harness = createHarness()
    const authA = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    expectSyncError(
      () => harness.access.authorizeRequest(bearer(TOKEN_B), 'tasks:read'),
      'INSUFFICIENT_PERMISSION'
    )
    expectSyncError(
      () => harness.access.authorizeRequest('Bearer invalid', 'device:read'),
      'UNAUTHENTICATED'
    )
    harness.access.updatePermissions(DEVICE_A_ID, ['tasks:read'])
    const forcedReconnect = harness.access.authorizeRequest(bearer(TOKEN_A), 'tasks:read')
    const staleConn = new FakeConnection()
    expectSyncError(
      () => harness.access.registerConnection(authA, staleConn),
      'INSUFFICIENT_PERMISSION'
    )
    expect(staleConn.closed).toEqual([{ code: 4403, reason: 'permissions_changed' }])
    const reconnected = new FakeConnection()
    const unregisterReconnected = harness.access.registerConnection(forcedReconnect, reconnected)
    unregisterReconnected()
    const liveConn = new FakeConnection()
    harness.access.registerConnection(forcedReconnect, liveConn)
    await harness.access.revokeSelf(forcedReconnect)
    expect(liveConn.closed).toEqual([{ code: 4401, reason: 'device_revoked' }])

    const events = harness.lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    const names = new Set(events.map((entry) => entry.event))
    for (const expected of [
      'gateway.auth.allowed',
      'gateway.auth.denied',
      'gateway.device.permissions_updated',
      'gateway.ws.connected',
      'gateway.ws.disconnected',
      'gateway.ws.closed',
      'gateway.device.revoked'
    ]) {
      expect(names.has(expected), expected).toBe(true)
    }
    expect(names.has('pairing.challenge.created')).toBe(false)
    const denied = events.filter((entry) => entry.event === 'gateway.auth.denied')
    expect(denied.some((entry) => entry.errorCode === 'INSUFFICIENT_PERMISSION')).toBe(true)
    expect(denied.some((entry) => entry.errorCode === 'UNAUTHENTICATED')).toBe(true)
    const raw = harness.lines.join('\n')
    for (const secret of [TOKEN_A, TOKEN_B, bearer(TOKEN_A), bearer(TOKEN_B), 'invalid']) {
      if (secret === 'invalid') {
        expect(raw.match(/"reason":"malformed_authorization"/g)?.length).toBeGreaterThan(0)
      } else {
        expect(raw).not.toContain(secret)
      }
    }
    for (const entry of events) {
      expect(entry).not.toHaveProperty('token')
      expect(entry).not.toHaveProperty('authorization')
      expect(entry).not.toHaveProperty('headers')
    }
  })
})
