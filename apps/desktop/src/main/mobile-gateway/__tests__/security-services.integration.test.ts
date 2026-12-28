import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore } from '@flowtask/core'
import { MobileDeviceAccessService, type MobileAuditEvent } from '../access'
import { MobileConnectionRegistry, type MobileGatewayConnection } from '../connections'
import {
  MobileDeviceStore,
  hashMobileDeviceToken,
  type MobileDeviceRecord
} from '../device-store'
import { MobileGatewayLogger } from '../logger'
import { MobilePairingService } from '../pairing'

const temporaryDirs: string[] = []
const cleanups: Array<() => void | Promise<void>> = []

function temporaryDir(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  temporaryDirs.push(directory)
  return directory
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup()
    } catch {
      // 清理尽力而为
    }
  }
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

const IDENTITY = {
  serverId: '0b6f7c9e-6b1d-4a4e-9f2a-1a6f3f3b8f11',
  caFingerprint: `sha256:${'a'.repeat(64)}`
}
const DEVICE = { name: 'Vivo Y37', platform: 'android' as const, appVersion: '1.0.0' }
const QUERY = { host: '192.168.1.241', port: 47443 }
const CLIENT_IP = '192.168.1.50'

async function pairAndClaim(pairing: MobilePairingService) {
  const challenge = await pairing.createChallenge(QUERY)
  const request = await pairing.submitRequest({
    challengeId: challenge.challengeId,
    challengeSecret: challenge.payload.challengeSecret,
    device: DEVICE,
    clientIp: CLIENT_IP
  })
  await pairing.approveRequest(request.requestId, { permissions: ['tasks:read'] })
  const claimed = await pairing.claimRequest({
    requestId: request.requestId,
    pollSecret: request.pollSecret,
    clientIp: CLIENT_IP
  })
  if (claimed.status !== 'approved') throw new Error('claim must issue a token')
  return { claimed, challenge, request }
}

describe('配对、设备鉴权与 Core 可信审计集成', () => {
  it('同一安全存储上的配对服务与鉴权服务互通：新设备立即鉴权，权限修改与撤销即时一致', async () => {
    const securityDir = temporaryDir('flowtask-mobile-shared-')
    const lines: string[] = []
    const logger = new MobileGatewayLogger({ sink: (line) => lines.push(line) })
    const store = new MobileDeviceStore({ securityDir })
    const pairing = new MobilePairingService({
      deviceStore: store,
      getIdentity: async () => IDENTITY,
      logger
    })
    const auditEvents: MobileAuditEvent[] = []
    const access = new MobileDeviceAccessService({
      store,
      logger,
      audit: (event) => {
        auditEvents.push(event)
      }
    })
    cleanups.push(() => {
      access.shutdown()
    })

    const { claimed } = await pairAndClaim(pairing)
    expect(access.authorizeRequest(`Bearer ${claimed.token}`, 'tasks:read').device.id).toBe(
      claimed.deviceId
    )
    expect(() => access.authorizeRequest(`Bearer ${claimed.token}`, 'tasks:update')).toThrowError(
      expect.objectContaining({ code: 'INSUFFICIENT_PERMISSION' })
    )
    expect(() => access.authorizeRequest(`Bearer ${claimed.token}`, 'evidence:read')).toThrowError(
      expect.objectContaining({ code: 'INSUFFICIENT_PERMISSION' })
    )

    const updated = access.updatePermissions(claimed.deviceId, ['tasks:update'])
    expect(updated.permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'tasks:update'
    ])
    expect(pairing.authenticateDevice(claimed.token)?.permissions).toEqual(updated.permissions)
    expect(() => access.authorizeRequest(`Bearer ${claimed.token}`, 'tasks:read')).toThrowError(
      expect.objectContaining({ code: 'INSUFFICIENT_PERMISSION' })
    )
    expect(access.authorizeRequest(`Bearer ${claimed.token}`, 'tasks:update').device.id).toBe(
      claimed.deviceId
    )

    const auth = access.authorizeRequest(`Bearer ${claimed.token}`, 'tasks:update')
    await access.revokeSelf(auth)
    expect(pairing.authenticateDevice(claimed.token)).toBeNull()
    expect(() => access.authorizeRequest(`Bearer ${claimed.token}`, 'device:read')).toThrowError(
      expect.objectContaining({ code: 'DEVICE_REVOKED' })
    )
    expect(auditEvents).toHaveLength(1)
    expect(store.getDevice(claimed.deviceId)?.revokedAt).not.toBeNull()
    expect(lines.join('\n')).toContain('pairing.request.claim')
    expect(lines.join('\n')).not.toContain(claimed.token)
  })

  it('设备自行撤销通过 Core 可信移动审计入口落盘，审计仅含设备归属与动作而无 Token', async () => {
    const coreDir = temporaryDir('flowtask-mobile-core-')
    const securityDir = temporaryDir('flowtask-mobile-audit-')
    const core = createCore({ dataDir: coreDir })
    cleanups.push(() => core.close())
    const store = new MobileDeviceStore({ securityDir })
    const token = 'T'.repeat(43)
    const deviceId = 'e0000000-0000-4000-8000-000000000405'
    const start = Date.parse('2026-12-28T00:00:00.000Z')
    const record: MobileDeviceRecord = {
      id: deviceId,
      name: 'Vivo Y37',
      platform: 'android',
      appVersion: '1.0.0',
      permissions: ['device:read', 'device:revoke-self', 'tasks:read'],
      tokenHash: hashMobileDeviceToken(token),
      createdAt: new Date(start).toISOString(),
      expiresAt: new Date(start + 90 * 24 * 60 * 60 * 1000).toISOString(),
      revokedAt: null,
      lastSeenAt: null
    }
    store.addDevice(record)
    const lines: string[] = []
    const connections = new MobileConnectionRegistry()
    const access = new MobileDeviceAccessService({
      store,
      connections,
      logger: new MobileGatewayLogger({ sink: (line) => lines.push(line) }),
      audit: (event) => {
        core.mobile.recordAudit(event)
      }
    })
    cleanups.push(() => {
      access.shutdown()
    })

    const auth = access.authorizeRequest(`Bearer ${token}`, 'tasks:read')
    const closedCodes: Array<{ code: number; reason: string }> = []
    const connection: MobileGatewayConnection = {
      close(code, reason) {
        closedCodes.push({ code, reason })
      }
    }
    access.registerConnection(auth, connection)
    await access.revokeSelf(auth)
    expect(closedCodes).toEqual([{ code: 4401, reason: 'device_revoked' }])

    const page = core.logs.audit({ source: 'mobile' })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({
      source: 'mobile',
      actor: 'Vivo Y37',
      deviceId,
      action: 'device.revoke',
      entityType: 'device',
      entityId: deviceId,
      before: null,
      after: null,
      rollbackable: false
    })
    expect(JSON.stringify(page.items)).not.toContain(token)
    expect(lines.join('\n')).not.toContain(token)
    const row = core.sqlite
      .prepare("SELECT source, actor, device_id, before, after FROM audit_logs WHERE source = 'mobile'")
      .get() as { source: string; actor: string; device_id: string; before: string | null; after: string | null }
    expect(row).toEqual({
      source: 'mobile',
      actor: 'Vivo Y37',
      device_id: deviceId,
      before: null,
      after: null
    })
    expect(() => core.mobile.recordAudit({ ...page.items[0], source: 'ui' } as never)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_FAILED' })
    )
    expect(() => access.authorizeRequest(`Bearer ${token}`, 'device:read')).toThrowError(
      expect.objectContaining({ code: 'DEVICE_REVOKED' })
    )
  })
})
