import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  MobileDeviceStore,
  createMobileDeviceToken,
  hashMobileDeviceToken,
  type MobileDeviceRecord
} from '../device-store'
import { MobileGatewayError } from '../types'

const temporaryDirs: string[] = []

function temporaryDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mobile-devices-'))
  temporaryDirs.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

const CREATED_AT = '2026-12-28T00:00:00.000Z'
const EXPIRES_AT = '2027-03-28T00:00:00.000Z'

function deviceRecord(overrides: Partial<MobileDeviceRecord> = {}): MobileDeviceRecord {
  return {
    id: randomUUID(),
    name: 'Pixel 9',
    platform: 'android',
    appVersion: '1.0.0',
    permissions: ['tasks:read'],
    tokenHash: hashMobileDeviceToken(`token-${randomUUID()}`),
    createdAt: CREATED_AT,
    expiresAt: EXPIRES_AT,
    revokedAt: null,
    lastSeenAt: null,
    ...overrides
  }
}

function expectCode(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(MobileGatewayError)
  expect((error as MobileGatewayError).code).toBe(code)
}

describe('移动设备安全存储', () => {
  it('Token 为 256 位随机不透明值，只保存 SHA-256 哈希且不暴露在公开信息中', () => {
    const first = createMobileDeviceToken()
    const second = createMobileDeviceToken()
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(first).not.toBe(second)
    expect(Buffer.from(first, 'base64url')).toHaveLength(32)
    const digest = hashMobileDeviceToken(first)
    expect(digest).toBe(createHash('sha256').update(first, 'utf8').digest('hex'))
    expect(digest).toMatch(/^[a-f0-9]{64}$/)

    const store = new MobileDeviceStore({ securityDir: temporaryDir() })
    const rawToken = `plain-${first}`
    const record = deviceRecord({ tokenHash: hashMobileDeviceToken(rawToken) })
    const added = store.addDevice(record)
    expect('tokenHash' in added).toBe(false)
    expect(added).not.toHaveProperty('tokenHash')
    expect(added.permissions).toEqual(record.permissions)
    expect(added.permissions).not.toBe(record.permissions)
    const rawFile = fs.readFileSync(store.filePath, 'utf8')
    expect(rawFile).not.toContain(rawToken)
    expect(rawFile).toContain(record.tokenHash)
    expect(store.listDevices()[0]).not.toHaveProperty('tokenHash')
    expect(store.getDevice(record.id)).toEqual(added)
    expect(store.authenticateToken(rawToken, new Date(CREATED_AT))).toEqual(added)
    expect(store.authenticateToken('wrong-token', new Date(CREATED_AT))).toBeNull()
  })

  it('设备记录持久化、重载后可认证；到期边界、撤销与错误 Token 均拒绝', () => {
    const securityDir = temporaryDir()
    const store = new MobileDeviceStore({ securityDir })
    const activeToken = createMobileDeviceToken()
    const active = deviceRecord({
      name: 'Vivo Y37',
      appVersion: '1.0.0+1',
      permissions: ['tasks:read', 'tasks:update'],
      tokenHash: hashMobileDeviceToken(activeToken)
    })
    store.addDevice(active)
    const revokedToken = createMobileDeviceToken()
    store.addDevice(
      deviceRecord({
        revokedAt: CREATED_AT,
        tokenHash: hashMobileDeviceToken(revokedToken)
      })
    )

    const state = JSON.parse(fs.readFileSync(store.filePath, 'utf8')) as {
      version: number
      devices: MobileDeviceRecord[]
    }
    expect(state.version).toBe(1)
    expect(state.devices).toHaveLength(2)
    expect(state.devices[0]).toMatchObject({
      id: active.id,
      name: active.name,
      platform: 'android',
      appVersion: active.appVersion,
      permissions: active.permissions,
      tokenHash: active.tokenHash,
      createdAt: active.createdAt,
      expiresAt: active.expiresAt,
      revokedAt: null,
      lastSeenAt: null
    })

    const reloaded = new MobileDeviceStore({ securityDir })
    expect(reloaded.listDevices()).toHaveLength(2)
    expect(reloaded.authenticateToken(activeToken, new Date(CREATED_AT))).toMatchObject({
      id: active.id,
      permissions: active.permissions
    })
    expect(reloaded.authenticateToken(revokedToken, new Date(CREATED_AT))).toBeNull()
    expect(reloaded.authenticateToken(activeToken, new Date(EXPIRES_AT))).toBeNull()
    expect(
      reloaded.authenticateToken(activeToken, new Date(Date.parse(EXPIRES_AT) - 1))
    ).not.toBeNull()
    expect(reloaded.authenticateToken('', new Date(CREATED_AT))).toBeNull()
    expect(reloaded.authenticateToken('x'.repeat(43), new Date(CREATED_AT))).toBeNull()
  })

  it('损坏、版本不符、字段无效或重复的设备状态文件 fail closed', () => {
    const cases: Array<{ name: string; content: string }> = [
      { name: 'invalid-json', content: '{not-json' },
      { name: 'wrong-version', content: JSON.stringify({ version: 2, devices: [] }) },
      { name: 'not-object', content: JSON.stringify([]) },
      { name: 'missing-devices', content: JSON.stringify({ version: 1 }) },
      {
        name: 'bad-record',
        content: JSON.stringify({ version: 1, devices: [{ ...deviceRecord(), tokenHash: 'nope' }] })
      },
      {
        name: 'bad-permissions',
        content: JSON.stringify({
          version: 1,
          devices: [{ ...deviceRecord(), permissions: [123] }]
        })
      }
    ]
    for (const entry of cases) {
      const securityDir = temporaryDir()
      fs.writeFileSync(path.join(securityDir, 'devices.json'), entry.content, 'utf8')
      let caught: unknown = null
      try {
        new MobileDeviceStore({ securityDir })
      } catch (error) {
        caught = error
      }
      expect(caught, entry.name).toBeInstanceOf(MobileGatewayError)
      expect((caught as MobileGatewayError).code, entry.name).toBe('DEVICE_STATE_INVALID')
    }

    const securityDir = temporaryDir()
    const first = deviceRecord()
    const second = deviceRecord({ id: first.id })
    fs.writeFileSync(
      path.join(securityDir, 'devices.json'),
      JSON.stringify({ version: 1, devices: [first, second] }),
      'utf8'
    )
    expect(() => new MobileDeviceStore({ securityDir })).toThrowError(
      expect.objectContaining({ code: 'DEVICE_STATE_INVALID' })
    )
  })

  it('重复设备 ID 或 Token 哈希被拒绝；持久化失败回滚内存记录且 fail closed', () => {
    const securityDir = temporaryDir()
    const store = new MobileDeviceStore({ securityDir })
    const first = deviceRecord()
    store.addDevice(first)
    expect(() => store.addDevice({ ...first, tokenHash: hashMobileDeviceToken('other') })).toThrowError(
      expect.objectContaining({ code: 'DEVICE_STATE_INVALID' })
    )
    expect(() =>
      store.addDevice({ ...deviceRecord(), tokenHash: first.tokenHash })
    ).toThrowError(expect.objectContaining({ code: 'DEVICE_STATE_INVALID' }))
    expect(store.listDevices()).toHaveLength(1)

    const blockedDir = temporaryDir()
    const blockedPath = path.join(blockedDir, 'not-a-directory')
    fs.writeFileSync(blockedPath, 'blocking file', 'utf8')
    const failingStore = new MobileDeviceStore({ securityDir: blockedPath })
    expect(failingStore.listDevices()).toEqual([])
    let caught: unknown = null
    try {
      failingStore.addDevice(deviceRecord())
    } catch (error) {
      caught = error
    }
    expectCode(caught, 'DEVICE_STATE_INVALID')
    expect(failingStore.listDevices()).toEqual([])
    expect(failingStore.authenticateToken(createMobileDeviceToken(), new Date(CREATED_AT))).toBeNull()
    expect(fs.existsSync(path.join(blockedPath, 'devices.json'))).toBe(false)
  })

  it('verifyToken 区分有效/撤销/到期/无效；权限更新规范化并持久化，撤销不可逆且幂等', () => {
    const securityDir = temporaryDir()
    const store = new MobileDeviceStore({ securityDir })
    const activeToken = createMobileDeviceToken()
    const active = deviceRecord({ tokenHash: hashMobileDeviceToken(activeToken) })
    store.addDevice(active)
    const revokedToken = createMobileDeviceToken()
    const revoked = deviceRecord({
      tokenHash: hashMobileDeviceToken(revokedToken),
      revokedAt: CREATED_AT
    })
    store.addDevice(revoked)

    expect(store.verifyToken(activeToken, new Date(CREATED_AT))).toMatchObject({
      status: 'active',
      device: { id: active.id }
    })
    expect(store.verifyToken(activeToken, new Date(EXPIRES_AT)).status).toBe('expired')
    expect(store.verifyToken(revokedToken, new Date(CREATED_AT)).status).toBe('revoked')
    expect(store.verifyToken('x'.repeat(43), new Date(CREATED_AT))).toEqual({ status: 'invalid' })
    expect(store.verifyToken('short', new Date(CREATED_AT))).toEqual({ status: 'invalid' })
    expect(store.getDeviceStatus(active.id, new Date(CREATED_AT)).status).toBe('active')
    expect(store.getDeviceStatus(active.id, new Date(EXPIRES_AT)).status).toBe('expired')
    expect(store.getDeviceStatus(revoked.id, new Date(CREATED_AT)).status).toBe('revoked')
    expect(store.getDeviceStatus('missing', new Date(CREATED_AT))).toEqual({
      status: 'missing',
      device: null
    })

    expect(() => store.setPermissions(active.id, ['tasks:write'])).toThrowError(
      expect.objectContaining({ code: 'INVALID_REQUEST' })
    )
    expect(() => store.setPermissions('missing', ['tasks:read'])).toThrowError(
      expect.objectContaining({ code: 'DEVICE_NOT_FOUND' })
    )
    const updated = store.setPermissions(active.id, ['tasks:update', 'tasks:read'])
    expect(updated.permissions).toEqual([
      'device:read',
      'device:revoke-self',
      'tasks:read',
      'tasks:update'
    ])
    const unchanged = store.setPermissions(active.id, ['tasks:read', 'tasks:update'])
    expect(unchanged.permissions).toEqual(updated.permissions)

    const reloaded = new MobileDeviceStore({ securityDir })
    expect(reloaded.getDevice(active.id)?.permissions).toEqual(updated.permissions)
    expect(() => reloaded.revokeDevice('missing', CREATED_AT)).toThrowError(
      expect.objectContaining({ code: 'DEVICE_NOT_FOUND' })
    )
    expect(() => reloaded.revokeDevice(active.id, 'not-a-date')).toThrowError(
      expect.objectContaining({ code: 'INVALID_REQUEST' })
    )
    const firstRevoke = reloaded.revokeDevice(active.id, CREATED_AT)
    expect(firstRevoke.revokedAt).toBe(CREATED_AT)
    const secondRevoke = reloaded.revokeDevice(active.id, EXPIRES_AT)
    expect(secondRevoke.revokedAt).toBe(CREATED_AT)
    expect(reloaded.verifyToken(activeToken, new Date(CREATED_AT)).status).toBe('revoked')
    expect(reloaded.authenticateToken(activeToken, new Date(CREATED_AT))).toBeNull()
    const reread = new MobileDeviceStore({ securityDir })
    expect(reread.verifyToken(activeToken, new Date(CREATED_AT)).status).toBe('revoked')
    expect(reread.getDevice(active.id)?.revokedAt).toBe(CREATED_AT)
    expect(reread.getDevice(active.id)?.permissions).toEqual(updated.permissions)
  })

  it('权限更新或撤销持久化失败时回滚内存状态并 fail closed', () => {
    const securityDir = temporaryDir()
    const store = new MobileDeviceStore({ securityDir })
    const token = createMobileDeviceToken()
    const record = deviceRecord({ tokenHash: hashMobileDeviceToken(token) })
    store.addDevice(record)
    fs.rmSync(store.filePath)
    fs.mkdirSync(store.filePath)

    expect(() => store.setPermissions(record.id, ['tasks:update'])).toThrowError(
      expect.objectContaining({ code: 'DEVICE_STATE_INVALID' })
    )
    expect(store.getDevice(record.id)?.permissions).toEqual(['tasks:read'])
    expect(() => store.revokeDevice(record.id, CREATED_AT)).toThrowError(
      expect.objectContaining({ code: 'DEVICE_STATE_INVALID' })
    )
    expect(store.getDevice(record.id)?.revokedAt).toBeNull()
    expect(store.verifyToken(token, new Date(CREATED_AT)).status).toBe('active')
    expect(fs.readdirSync(securityDir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('只允许删除已撤销或已过期记录；活动设备拒绝，删除后旧 Token 永久失效', () => {
    const securityDir = temporaryDir()
    const store = new MobileDeviceStore({ securityDir })
    const activeToken = createMobileDeviceToken()
    const expiredToken = createMobileDeviceToken()
    const revokedToken = createMobileDeviceToken()
    const active = deviceRecord({ tokenHash: hashMobileDeviceToken(activeToken) })
    const expired = deviceRecord({
      tokenHash: hashMobileDeviceToken(expiredToken),
      expiresAt: CREATED_AT
    })
    const revoked = deviceRecord({
      tokenHash: hashMobileDeviceToken(revokedToken),
      revokedAt: CREATED_AT
    })
    store.addDevice(active)
    store.addDevice(expired)
    store.addDevice(revoked)
    const now = new Date(Date.parse(CREATED_AT) + 1_000)

    expect(() => store.removeDeviceRecord(active.id, now)).toThrowError(
      expect.objectContaining({ code: 'DEVICE_ACTIVE' })
    )
    expect(store.getDevice(active.id)).not.toBeNull()
    expect(store.authenticateToken(activeToken, now)?.id).toBe(active.id)

    expect(store.removeDeviceRecord(expired.id, now)).toMatchObject({ id: expired.id })
    expect(store.removeDeviceRecord(revoked.id, now)).toMatchObject({ id: revoked.id })
    expect(store.verifyToken(expiredToken, now).status).toBe('invalid')
    expect(store.verifyToken(revokedToken, now).status).toBe('invalid')
    expect(() => store.removeDeviceRecord(expired.id, now)).toThrowError(
      expect.objectContaining({ code: 'DEVICE_NOT_FOUND' })
    )

    const reloaded = new MobileDeviceStore({ securityDir })
    expect(reloaded.listDevices().map((item) => item.id)).toEqual([active.id])
    expect(reloaded.authenticateToken(expiredToken, now)).toBeNull()
    expect(reloaded.authenticateToken(revokedToken, now)).toBeNull()
    const raw = fs.readFileSync(reloaded.filePath, 'utf8')
    expect(raw).not.toContain(expiredToken)
    expect(raw).not.toContain(revokedToken)
  })

  it('删除记录持久化失败时恢复原记录并保持 fail closed', () => {
    const securityDir = temporaryDir()
    const store = new MobileDeviceStore({ securityDir })
    const token = createMobileDeviceToken()
    const record = deviceRecord({
      tokenHash: hashMobileDeviceToken(token),
      revokedAt: CREATED_AT
    })
    store.addDevice(record)
    fs.rmSync(store.filePath)
    fs.mkdirSync(store.filePath)

    expect(() => store.removeDeviceRecord(record.id, new Date(CREATED_AT))).toThrowError(
      expect.objectContaining({ code: 'DEVICE_STATE_INVALID' })
    )
    expect(store.getDevice(record.id)?.revokedAt).toBe(CREATED_AT)
    expect(store.verifyToken(token, new Date(CREATED_AT)).status).toBe('revoked')
    expect(fs.readdirSync(securityDir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})
