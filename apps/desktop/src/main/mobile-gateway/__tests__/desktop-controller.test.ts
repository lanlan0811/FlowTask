import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { MobileAccessSnapshot } from '@flowtask/contracts'
import type { SecretProtector } from '../dpapi'
import {
  createMobileDesktopController
} from '../desktop-controller'
import { MobileGatewayManager } from '../gateway'
import type { NetworkInterfacesProvider } from '../network'
import { MobilePairingService } from '../pairing'
import { MobileDeviceAccessService } from '../access'
import type { MobileGatewayListenOptions, MobileGatewayTransportFactory } from '../types'

const START = '2026-12-28T00:00:00.000Z'
const DEVICE = { name: 'Vivo Y37', platform: 'android' as const, appVersion: '1.0.0' }

class MemoryProtector implements SecretProtector {
  async protect(plaintext: Buffer): Promise<Buffer> {
    return Buffer.concat([Buffer.from('test-sealed:'), plaintext])
  }

  async unprotect(sealed: Buffer): Promise<Buffer> {
    const prefix = Buffer.from('test-sealed:')
    if (!sealed.subarray(0, prefix.length).equals(prefix)) throw new Error('invalid seal')
    return sealed.subarray(prefix.length)
  }
}

function entry(address: string): os.NetworkInterfaceInfo {
  return {
    address,
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal: false,
    cidr: `${address}/24`
  } as os.NetworkInterfaceInfo
}

const cleanupTasks: Array<() => Promise<void> | void> = []
const temporaryDirs: string[] = []

afterEach(async () => {
  for (const cleanup of cleanupTasks.splice(0).reverse()) {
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

function tempDir(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  temporaryDirs.push(directory)
  return directory
}

async function createHarness() {
  const dataDir = tempDir('flowtask-mobile-controller-data-')
  const securityDir = tempDir('flowtask-mobile-controller-security-')
  const clock = { current: new Date(START) }
  let interfaces: os.NetworkInterfaceInfo[] = [entry('192.168.50.10')]
  const provider: NetworkInterfacesProvider = () => ({ Ethernet: interfaces })
  const calls: MobileGatewayListenOptions[] = []
  let closes = 0
  const createTransport: MobileGatewayTransportFactory = (options) => {
    calls.push(options)
    return {
      port: options.port,
      close: async () => {
        closes += 1
      }
    }
  }
  const controller = createMobileDesktopController({
    dataDir,
    securityDir,
    desktopVersion: '2.6.6',
    serverName: 'FlowTask Test',
    port: 47443,
    now: () => clock.current,
    getNetworkInterfaces: provider,
    createTransport,
    protector: new MemoryProtector(),
    logFilePath: null,
    monitorIntervalMs: 0
  })
  cleanupTasks.push(() => controller.shutdown())
  const internals = controller as unknown as {
    gateway: MobileGatewayManager
    pairing: MobilePairingService
    access: MobileDeviceAccessService
  }
  return {
    controller,
    internals,
    clock,
    calls,
    getCloses: () => closes,
    setInterfaces: (next: os.NetworkInterfaceInfo[]) => {
      interfaces = next
    }
  }
}

describe('M1-05 移动访问桌面控制器', () => {
  it('默认关闭且不监听；显式启用后生成本地二维码并共享 TLS/配对/设备服务；关闭立即释放监听并清空挑战', async () => {
    const harness = await createHarness()
    const initial = harness.controller.getSnapshot()
    expect(initial.gateway).toMatchObject({
      enabled: false,
      running: false,
      phase: 'stopped',
      address: null,
      port: null,
      lastErrorCode: null
    })
    expect(initial.interfaces).toEqual([
      { name: 'Ethernet', address: '192.168.50.10', netmask: '255.255.255.0', cidr: '192.168.50.10/24' }
    ])
    expect(initial.challenge).toBeNull()
    expect(initial.pendingRequests).toEqual([])
    expect(initial.devices).toEqual([])
    expect(initial.capabilities).toHaveLength(15)
    expect(initial.capabilities.filter((item) => item.category === 'inherent').map((item) => item.id)).toEqual([
      'device:read',
      'device:revoke-self'
    ])
    expect(initial.serverName).toBe('FlowTask Test')
    expect(initial.desktopVersion).toBe('2.6.6')
    expect(harness.calls).toHaveLength(0)
    expect(JSON.stringify(initial)).not.toContain('challengeSecret')
    expect(JSON.stringify(initial)).not.toContain('tokenHash')

    const enabled = await harness.controller.enable({
      interfaceName: 'Ethernet',
      address: '192.168.50.10'
    })
    expect(harness.calls).toHaveLength(1)
    expect(harness.calls[0]).toMatchObject({ host: '192.168.50.10', port: 47443 })
    expect(typeof harness.calls[0]?.configureApp).toBe('function')
    expect(enabled.gateway).toMatchObject({
      enabled: true,
      running: true,
      phase: 'running',
      interfaceName: 'Ethernet',
      address: '192.168.50.10',
      port: 47443,
      lastErrorCode: null
    })
    expect(enabled.challenge).toMatchObject({
      host: '192.168.50.10',
      port: 47443,
      serverId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      caFingerprint: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      expiresAt: new Date(Date.parse(START) + 120_000).toISOString()
    })
    expect(enabled.challenge?.qrSvg).toContain('<svg')
    expect(JSON.stringify(enabled)).not.toContain('challengeSecret')
    expect(JSON.stringify(enabled)).not.toContain('tokenHash')

    const refreshed = await harness.controller.refreshChallenge()
    expect(refreshed.challenge?.expiresAt).toBe(enabled.challenge?.expiresAt)

    const disabled = await harness.controller.disable()
    expect(harness.getCloses()).toBe(1)
    expect(disabled.gateway).toMatchObject({
      enabled: false,
      running: false,
      phase: 'stopped',
      port: null
    })
    expect(disabled.challenge).toBeNull()
    expect(disabled.pendingRequests).toEqual([])
    await harness.controller.disable()
    expect(harness.getCloses()).toBe(1)
  })

  it('审批/领取通过共享安全状态生效；设备列表仅返回界面字段；权限修改、断开与撤销一致更新', async () => {
    const harness = await createHarness()
    await harness.controller.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    const challenge = await harness.internals.pairing.createChallenge({
      host: '192.168.50.10',
      port: 47443
    })
    const request = await harness.internals.pairing.submitRequest({
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: '192.168.50.50'
    })
    let snapshot: MobileAccessSnapshot = harness.controller.getSnapshot()
    expect(snapshot.pendingRequests).toEqual([
      {
        requestId: request.requestId,
        device: DEVICE,
        requestedAt: START,
        expiresAt: challenge.expiresAt
      }
    ])
    expect(JSON.stringify(snapshot)).not.toContain(request.pollSecret)

    await expect(
      harness.controller.approveRequest({ requestId: request.requestId, permissions: ['tasks:write'] })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(harness.controller.getSnapshot().pendingRequests).toHaveLength(1)

    snapshot = await harness.controller.approveRequest({
      requestId: request.requestId,
      permissions: ['tasks:read', 'tasks:update']
    })
    expect(snapshot.pendingRequests).toEqual([])
    const claimed = await harness.internals.pairing.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: '192.168.50.50'
    })
    if (claimed.status !== 'approved') throw new Error('approved request must issue a token')
    snapshot = harness.controller.getSnapshot()
    expect(snapshot.devices).toHaveLength(1)
    const device = snapshot.devices[0]!
    expect(device).toMatchObject({
      id: claimed.deviceId,
      name: DEVICE.name,
      platform: 'android',
      appVersion: DEVICE.appVersion,
      permissions: ['device:read', 'device:revoke-self', 'tasks:read', 'tasks:update'],
      status: 'active',
      connections: 0,
      revokedAt: null
    })
    expect(JSON.stringify(snapshot)).not.toContain(claimed.token)
    expect(JSON.stringify(snapshot)).not.toContain('tokenHash')
    expect(harness.internals.access.authorizeRequest(`Bearer ${claimed.token}`, 'tasks:read').device.id).toBe(
      claimed.deviceId
    )

    snapshot = await harness.controller.updatePermissions(claimed.deviceId, ['evidence:read'])
    expect(snapshot.devices[0]?.permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'evidence:read'
    ])
    expect(() =>
      harness.internals.access.authorizeRequest(`Bearer ${claimed.token}`, 'tasks:read')
    ).toThrowError(expect.objectContaining({ code: 'INSUFFICIENT_PERMISSION' }))
    expect(
      harness.controller.getSnapshot().devices[0]?.permissions
    ).toEqual(['device:read', 'device:revoke-self', 'evidence:read'])

    snapshot = await harness.controller.disconnectDevice(claimed.deviceId)
    expect(snapshot.devices[0]?.connections).toBe(0)
    await expect(harness.controller.disconnectDevice('f0000000-0000-4000-8000-000000000499')).rejects.toMatchObject(
      { code: 'NOT_FOUND' }
    )

    await expect(harness.controller.deleteDeviceRecord(claimed.deviceId)).rejects.toMatchObject({
      code: 'STATE_CONFLICT'
    })
    snapshot = await harness.controller.revokeDevice(claimed.deviceId)
    expect(snapshot.devices[0]).toMatchObject({ status: 'revoked', revokedAt: START })
    expect(() =>
      harness.internals.access.authorizeRequest(`Bearer ${claimed.token}`, 'device:read')
    ).toThrowError(expect.objectContaining({ code: 'DEVICE_REVOKED' }))
    snapshot = await harness.controller.deleteDeviceRecord(claimed.deviceId)
    expect(snapshot.devices).toEqual([])
    expect(() =>
      harness.internals.access.authorizeRequest(`Bearer ${claimed.token}`, 'device:read')
    ).toThrowError(expect.objectContaining({ code: 'UNAUTHENTICATED' }))
    await expect(
      harness.controller.rejectRequest('f0000000-0000-4000-8000-000000000499')
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('无效网卡安全失败且不监听；未启用时刷新二维码拒绝；关闭/网卡变化清理挑战与待审批请求', async () => {
    const harness = await createHarness()
    await expect(
      harness.controller.enable({ interfaceName: 'Missing', address: '192.168.50.10' })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(harness.calls).toHaveLength(0)
    const failed = harness.controller.getSnapshot()
    expect(failed.gateway).toMatchObject({
      enabled: false,
      running: false,
      phase: 'stopped'
    })
    expect(failed.gatewayError).toMatchObject({ code: 'INTERFACE_NOT_FOUND' })
    expect(failed.gatewayError?.message).toContain('所选网卡不存在')
    expect(failed.challenge).toBeNull()
    await expect(harness.controller.refreshChallenge()).rejects.toMatchObject({
      code: 'STATE_CONFLICT'
    })

    await harness.controller.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    const challenge = await harness.internals.pairing.createChallenge({
      host: '192.168.50.10',
      port: 47443
    })
    await harness.internals.pairing.submitRequest({
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: '192.168.50.50'
    })
    expect(harness.controller.getSnapshot().pendingRequests).toHaveLength(1)
    harness.setInterfaces([entry('192.168.50.11')])
    expect(await harness.internals.gateway.revalidateNetwork()).toBe(false)
    const stopped = harness.controller.getSnapshot()
    expect(stopped.gateway).toMatchObject({
      enabled: false,
      running: false,
      phase: 'error',
      lastErrorCode: 'NETWORK_CHANGED'
    })
    expect(stopped.gatewayError?.message).toContain('网卡地址已变化')
    expect(stopped.challenge).toBeNull()
    expect(stopped.pendingRequests).toEqual([])
    expect(harness.getCloses()).toBe(1)
  })

  it('重置安全身份：关闭监听、撤销全部既有设备并轮换 CA/serverId；旧 Token 立即失效', async () => {
    const harness = await createHarness()
    const first = await harness.controller.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    const challenge = await harness.internals.pairing.createChallenge({
      host: '192.168.50.10',
      port: 47443
    })
    const request = await harness.internals.pairing.submitRequest({
      challengeId: challenge.challengeId,
      challengeSecret: challenge.payload.challengeSecret,
      device: DEVICE,
      clientIp: '192.168.50.50'
    })
    await harness.internals.pairing.approveRequest(request.requestId, { permissions: ['tasks:read'] })
    const claimed = await harness.internals.pairing.claimRequest({
      requestId: request.requestId,
      pollSecret: request.pollSecret,
      clientIp: '192.168.50.50'
    })
    if (claimed.status !== 'approved') throw new Error('approved request must issue a token')

    const rotated = await harness.controller.rotateSecurityIdentity()
    expect(rotated.gateway).toMatchObject({ enabled: false, running: false, phase: 'stopped' })
    expect(rotated.devices[0]).toMatchObject({
      id: claimed.deviceId,
      status: 'revoked',
      revokedAt: START
    })
    expect(rotated.challenge).toBeNull()
    expect(() =>
      harness.internals.access.authorizeRequest(`Bearer ${claimed.token}`, 'device:read')
    ).toThrowError(expect.objectContaining({ code: 'DEVICE_REVOKED' }))
    expect(harness.getCloses()).toBe(1)

    const refreshed = await harness.controller.enable({
      interfaceName: 'Ethernet',
      address: '192.168.50.10'
    })
    expect(refreshed.challenge?.serverId).not.toBe(first.challenge?.serverId)
    expect(refreshed.challenge?.caFingerprint).not.toBe(first.challenge?.caFingerprint)
  })
})
