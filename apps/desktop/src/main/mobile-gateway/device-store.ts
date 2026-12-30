import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { resolveGrantedCapabilities } from './capabilities'
import { MobileGatewayError } from './types'

const STORE_VERSION = 1
const DEVICE_STATE_FILE = 'devices.json'

export interface MobileDeviceRecord {
  id: string
  name: string
  platform: 'android'
  appVersion: string
  permissions: string[]
  tokenHash: string
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  lastSeenAt: string | null
}

export type MobileDevicePublicInfo = Omit<MobileDeviceRecord, 'tokenHash'>

export type MobileDeviceAuthenticationResult =
  | { status: 'active'; device: MobileDevicePublicInfo }
  | { status: 'revoked'; device: MobileDevicePublicInfo }
  | { status: 'expired'; device: MobileDevicePublicInfo }
  | { status: 'invalid' }

export type MobileDeviceStatus = 'active' | 'revoked' | 'expired' | 'missing'

export interface MobileDeviceStatusResult {
  status: MobileDeviceStatus
  device: MobileDevicePublicInfo | null
}

interface StoredDeviceState {
  version: 1
  devices: MobileDeviceRecord[]
}

export function hashMobileDeviceToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** 设备 Token 为 256 位随机不透明值（32 字节 base64url），没有可解析结构。 */
export function createMobileDeviceToken(): string {
  return randomBytes(32).toString('base64url')
}

function safeEqualHex(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}

function publicInfo(record: MobileDeviceRecord): MobileDevicePublicInfo {
  const { tokenHash: _tokenHash, ...info } = record
  return { ...info, permissions: [...record.permissions] }
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && !Number.isNaN(Date.parse(value))
}

function isValidRecord(value: unknown): value is MobileDeviceRecord {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    record.id.length > 0 &&
    record.id.length <= 100 &&
    typeof record.name === 'string' &&
    record.name.length > 0 &&
    record.name.length <= 100 &&
    record.platform === 'android' &&
    typeof record.appVersion === 'string' &&
    record.appVersion.length > 0 &&
    record.appVersion.length <= 64 &&
    Array.isArray(record.permissions) &&
    record.permissions.every((permission) => typeof permission === 'string' && permission.length <= 80) &&
    typeof record.tokenHash === 'string' &&
    /^[a-f0-9]{64}$/.test(record.tokenHash) &&
    isIsoDate(record.createdAt) &&
    isIsoDate(record.expiresAt) &&
    (record.revokedAt === null || isIsoDate(record.revokedAt)) &&
    (record.lastSeenAt === null || isIsoDate(record.lastSeenAt))
  )
}

function statusOfRecord(record: MobileDeviceRecord, now: Date): 'active' | 'revoked' | 'expired' {
  if (record.revokedAt !== null) return 'revoked'
  if (now.getTime() >= Date.parse(record.expiresAt)) return 'expired'
  return 'active'
}

/**
 * Gateway 自己的设备安全状态：只保存 Token 哈希、权限与到期，不保存 Token 明文。
 * 文件位于独立安全目录（与 Core 数据/备份/回滚隔离），原子替换并以 0600 权限写入。
 */
export class MobileDeviceStore {
  readonly securityDir: string
  readonly statePath: string
  private records: MobileDeviceRecord[]

  constructor(options: { securityDir: string }) {
    this.securityDir = path.resolve(options.securityDir)
    this.statePath = path.join(this.securityDir, DEVICE_STATE_FILE)
    this.records = this.load()
  }

  get filePath(): string {
    return this.statePath
  }

  listDevices(): MobileDevicePublicInfo[] {
    return this.records.map(publicInfo)
  }

  getDevice(deviceId: string): MobileDevicePublicInfo | null {
    const record = this.records.find((item) => item.id === deviceId)
    return record ? publicInfo(record) : null
  }

  addDevice(record: MobileDeviceRecord): MobileDevicePublicInfo {
    if (!isValidRecord(record)) {
      throw new MobileGatewayError('INVALID_REQUEST', '设备记录格式无效')
    }
    if (this.records.some((item) => item.id === record.id)) {
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备 ID 已存在')
    }
    if (this.records.some((item) => item.tokenHash === record.tokenHash)) {
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备 Token 哈希已存在')
    }
    this.records.push({ ...record, permissions: [...record.permissions] })
    try {
      this.persist()
    } catch (error) {
      this.records.pop()
      throw error
    }
    return publicInfo(record)
  }

  /**
   * 桌面端更新设备能力：默认拒绝且自动包含固有能力，未知能力被拒绝。
   * 持久化失败会恢复内存旧权限并 fail closed；成功后调用方必须关闭该设备现有 WSS。
   */
  setPermissions(deviceId: string, requestedPermissions: unknown): MobileDevicePublicInfo {
    const permissions = resolveGrantedCapabilities(requestedPermissions)
    const record = this.records.find((item) => item.id === deviceId)
    if (!record) throw new MobileGatewayError('DEVICE_NOT_FOUND', '移动设备不存在')
    if (
      record.permissions.length === permissions.length &&
      record.permissions.every((permission, index) => permission === permissions[index])
    ) {
      return publicInfo(record)
    }
    const previous = record.permissions
    record.permissions = [...permissions]
    try {
      this.persist()
    } catch (error) {
      record.permissions = previous
      throw error
    }
    return publicInfo(record)
  }

  /**
   * 撤销设备；撤销立即生效且不可逆，重复撤销保持原撤销时间。
   * 撤销时间以调用方注入时钟生成，持久化失败回滚内存并 fail closed。
   */
  revokeDevice(deviceId: string, revokedAt: string): MobileDevicePublicInfo {
    if (typeof revokedAt !== 'string' || !isIsoDate(revokedAt)) {
      throw new MobileGatewayError('INVALID_REQUEST', '设备撤销时间无效')
    }
    const record = this.records.find((item) => item.id === deviceId)
    if (!record) throw new MobileGatewayError('DEVICE_NOT_FOUND', '移动设备不存在')
    if (record.revokedAt !== null) return publicInfo(record)
    record.revokedAt = new Date(revokedAt).toISOString()
    try {
      this.persist()
    } catch (error) {
      record.revokedAt = null
      throw error
    }
    return publicInfo(record)
  }

  /**
   * 永久移除已撤销或已过期设备记录。仍可访问的设备必须先显式撤销，
   * 避免删除绕过断连与审计；持久化失败恢复原记录并保持 fail closed。
   */
  removeDeviceRecord(deviceId: string, now: Date): MobileDevicePublicInfo {
    const index = this.records.findIndex((item) => item.id === deviceId)
    if (index < 0) throw new MobileGatewayError('DEVICE_NOT_FOUND', '移动设备不存在')
    const record = this.records[index]!
    if (statusOfRecord(record, now) === 'active') {
      throw new MobileGatewayError('DEVICE_ACTIVE', '该设备仍可访问，请先撤销访问再删除记录')
    }
    const [removed] = this.records.splice(index, 1)
    try {
      this.persist()
    } catch (error) {
      this.records.splice(index, 0, removed!)
      throw error
    }
    return publicInfo(removed!)
  }

  /**
   * 校验 Token 哈希、撤销状态与 90 天到期；绝不回退明文或接受过期/撤销设备。
   * 调用方应使用恒定时间路径，不在错误信息中回显 Token/哈希。
   */
  authenticateToken(token: string, now: Date): MobileDevicePublicInfo | null {
    const result = this.verifyToken(token, now)
    return result.status === 'active' ? result.device : null
  }

  /**
   * 认证并区分 revoked/expired/invalid，供网关给出稳定错误码与关闭现有连接；
   * 只有持有正确 Token 的设备才会看到 revoked/expired 状态差异。
   */
  verifyToken(token: string, now: Date): MobileDeviceAuthenticationResult {
    if (typeof token !== 'string' || token.length < 32 || token.length > 200) {
      return { status: 'invalid' }
    }
    const digest = hashMobileDeviceToken(token)
    for (const record of this.records) {
      if (!safeEqualHex(record.tokenHash, digest)) continue
      const status = statusOfRecord(record, now)
      if (status === 'revoked') return { status: 'revoked', device: publicInfo(record) }
      if (status === 'expired') return { status: 'expired', device: publicInfo(record) }
      return { status: 'active', device: publicInfo(record) }
    }
    return { status: 'invalid' }
  }

  /** 按设备 ID + 注入时钟评估当前状态，用于 WSS 到期定时器与连接登记时的二次校验。 */
  getDeviceStatus(deviceId: string, now: Date): MobileDeviceStatusResult {
    const record = this.records.find((item) => item.id === deviceId)
    if (!record) return { status: 'missing', device: null }
    return { status: statusOfRecord(record, now), device: publicInfo(record) }
  }

  private load(): MobileDeviceRecord[] {
    if (!fs.existsSync(this.statePath)) return []
    let parsed: unknown
    try {
      parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8'))
    } catch {
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备安全状态文件无法解析，拒绝使用')
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备安全状态文件格式无效')
    }
    const state = parsed as Partial<StoredDeviceState>
    if (state.version !== STORE_VERSION || !Array.isArray(state.devices)) {
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备安全状态文件版本或结构无效')
    }
    if (!state.devices.every(isValidRecord)) {
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备安全状态记录无效')
    }
    const ids = new Set(state.devices.map((item) => item.id))
    const hashes = new Set(state.devices.map((item) => item.tokenHash))
    if (ids.size !== state.devices.length || hashes.size !== state.devices.length) {
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备安全状态存在重复 ID 或 Token 哈希')
    }
    return state.devices.map((record) => ({ ...record, permissions: [...record.permissions] }))
  }

  private persist(): void {
    let tempPath: string | null = null
    try {
      fs.mkdirSync(this.securityDir, { recursive: true, mode: 0o700 })
      fs.chmodSync(this.securityDir, 0o700)
      const state: StoredDeviceState = { version: STORE_VERSION, devices: this.records }
      tempPath = `${this.statePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
      fs.writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      })
      fs.chmodSync(tempPath, 0o600)
      fs.renameSync(tempPath, this.statePath)
      tempPath = null
    } catch {
      if (tempPath) {
        try {
          fs.rmSync(tempPath, { force: true })
        } catch {
          // 清理临时文件失败不改变 fail closed 结果；临时文件只含 Token 哈希。
        }
      }
      throw new MobileGatewayError('DEVICE_STATE_INVALID', '设备安全状态无法保存，已 fail closed')
    }
  }
}
