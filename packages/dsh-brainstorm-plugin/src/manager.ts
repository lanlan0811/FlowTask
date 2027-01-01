import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// DSH credential records use "<owner>/<id>"; the owner must match this bundle's package name.
export const CREDENTIAL_KEY = 'flowtask-brainstorm-dsh/bridge'
export const BRIDGE_PROTOCOL_VERSION = 1

export type CanvasBridgeState = 'online' | 'offline' | 'unpaired' | 'incompatible'

export interface CanvasBridgeStatus {
  state: CanvasBridgeState
  protocolVersion: number | null
  appVersion: string | null
  label: string | null
  message: string | null
}

export interface BridgeCredentialRecord {
  kind: 'grant'
  payload: unknown
}

export interface BridgeCredentialStore {
  readRecord(key: string): Promise<BridgeCredentialRecord | undefined>
  modifyRecord(
    key: string,
    mutate: (current: BridgeCredentialRecord | undefined) => Promise<BridgeCredentialRecord | undefined>
  ): Promise<BridgeCredentialRecord | undefined>
  deleteRecord(key: string): Promise<void>
}

interface StoredCredential {
  credential: string
  clientId: string
  label: string
}

interface Discovery {
  endpoint: string
  protocolVersion: number
  appVersion: string
}

export interface ManagerOptions {
  credentials: BridgeCredentialStore
  pluginVersion: string
  discoveryPaths?: string[]
  fetchImpl?: typeof fetch
}

export class CanvasBridgeManagerError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
  }
}

function defaultDiscoveryPaths(): string[] {
  const explicit = process.env.FLOWTASK_CANVAS_BRIDGE_DISCOVERY?.trim()
  if (explicit) return [path.resolve(explicit)]
  const dataDir = process.env.FLOWTASK_DATA_DIR?.trim()
  if (dataDir) return [path.join(path.resolve(dataDir), 'canvas-bridge.json')]
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming')
    return [path.join(appData, 'flowtask-desktop', 'canvas-bridge.json')]
  }
  if (process.platform === 'darwin') {
    return [path.join(os.homedir(), 'Library', 'Application Support', 'flowtask-desktop', 'canvas-bridge.json')]
  }
  return [path.join(os.homedir(), '.config', 'flowtask-desktop', 'canvas-bridge.json')]
}

function parseDiscovery(raw: unknown): Discovery | 'incompatible' | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (record.service !== 'flowtask-canvas-bridge') return null
  if (!Number.isInteger(record.port) || (record.port as number) < 1 || (record.port as number) > 65535) return null
  if (typeof record.protocolVersion !== 'number') return null
  if (record.protocolVersion !== BRIDGE_PROTOCOL_VERSION) return 'incompatible'
  return {
    endpoint: `http://127.0.0.1:${record.port as number}`,
    protocolVersion: record.protocolVersion,
    appVersion: typeof record.appVersion === 'string' ? record.appVersion : ''
  }
}

function parseCredential(record: BridgeCredentialRecord | undefined): StoredCredential | null {
  if (!record || record.kind !== 'grant') return null
  const payload = record.payload
  if (!payload || typeof payload !== 'object') return null
  const value = payload as Record<string, unknown>
  if (
    typeof value.credential !== 'string' ||
    value.credential.length < 32 ||
    typeof value.clientId !== 'string' ||
    typeof value.label !== 'string'
  ) {
    return null
  }
  return { credential: value.credential, clientId: value.clientId, label: value.label }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text()
  if (!text) return {}
  try {
    const parsed = JSON.parse(text) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function bridgeError(payload: Record<string, unknown>, fallbackCode: string, fallbackMessage: string): CanvasBridgeManagerError {
  const error = payload.error
  if (error && typeof error === 'object') {
    const detail = error as Record<string, unknown>
    return new CanvasBridgeManagerError(
      typeof detail.code === 'string' ? detail.code : fallbackCode,
      typeof detail.message === 'string' ? detail.message : fallbackMessage,
      detail.details
    )
  }
  return new CanvasBridgeManagerError(fallbackCode, fallbackMessage)
}

export class CanvasBridgeManager {
  private readonly fetchImpl: typeof fetch
  private readonly discoveryPaths: string[]
  private credential: StoredCredential | null = null
  private connected = false
  private message: string | null = null
  private disposed = false
  private seq = 0
  private waiters = new Set<(value: { seq: number; changed: boolean }) => void>()
  private currentAbort: AbortController | null = null
  private lastRevision: number | null = null
  private sleepWake: (() => void) | null = null
  private started = false
  private monitorPromise: Promise<void> | null = null

  constructor(private readonly options: ManagerOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.discoveryPaths = options.discoveryPaths ?? defaultDiscoveryPaths()
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    const record = await this.options.credentials.readRecord(CREDENTIAL_KEY)
    this.credential = parseCredential(record)
    this.monitorPromise = this.monitor()
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.currentAbort?.abort()
    this.wake()
    this.resolveWaiters({ seq: this.seq, changed: false })
    await this.monitorPromise?.catch(() => undefined)
  }

  status(): CanvasBridgeStatus {
    const discovery = this.findDiscovery()
    if (discovery === 'incompatible') {
      return {
        state: 'incompatible',
        protocolVersion: this.readProtocol(),
        appVersion: null,
        label: this.credential?.label ?? null,
        message: 'FlowTask 画布桥协议版本不兼容，请升级 FlowTask 或 DSH 插件'
      }
    }
    if (!this.credential) {
      return {
        state: 'unpaired',
        protocolVersion: discovery?.protocolVersion ?? null,
        appVersion: discovery?.appVersion ?? null,
        label: null,
        message: this.message
      }
    }
    return {
      state: discovery && this.connected ? 'online' : 'offline',
      protocolVersion: discovery?.protocolVersion ?? null,
      appVersion: discovery?.appVersion ?? null,
      label: this.credential.label,
      message: this.message
    }
  }

  async pair(code: string): Promise<CanvasBridgeStatus> {
    const discovery = this.requireDiscovery()
    const response = await this.fetchImpl(`${discovery.endpoint}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: code.trim(), label: `DSH 桌面端 · FlowTask 插件 ${this.options.pluginVersion}` }),
      signal: AbortSignal.timeout(15_000)
    }).catch(() => {
      throw new CanvasBridgeManagerError('BRIDGE_UNAVAILABLE', '无法连接 FlowTask 画布桥，请确认 FlowTask 桌面端正在运行')
    })
    const payload = await readJson(response)
    if (!response.ok) throw bridgeError(payload, 'PAIR_FAILED', '配对失败，请确认配对码')
    const data = payload.data as Record<string, unknown> | undefined
    if (!data || typeof data.credential !== 'string' || typeof data.clientId !== 'string') {
      throw new CanvasBridgeManagerError('PAIR_FAILED', 'FlowTask 返回的配对结果无效')
    }
    this.credential = {
      credential: data.credential,
      clientId: data.clientId,
      label: typeof data.label === 'string' ? data.label : 'DSH 桌面端'
    }
    await this.options.credentials.modifyRecord(CREDENTIAL_KEY, async () => ({
      kind: 'grant',
      payload: this.credential
    }))
    this.message = null
    this.kick()
    this.notify()
    return this.status()
  }

  async unpair(): Promise<void> {
    this.credential = null
    this.connected = false
    this.message = null
    await this.options.credentials.deleteRecord(CREDENTIAL_KEY)
    this.kick()
    this.notify()
  }

  async query(input: unknown): Promise<unknown> {
    const payload = await this.request('/v1/query', input)
    return payload.data
  }

  async command(input: unknown): Promise<{ revision: number | null; data: unknown }> {
    const payload = await this.request('/v1/command', input)
    return {
      revision: typeof payload.revision === 'number' ? payload.revision : null,
      data: payload.data
    }
  }

  waitForChange(since: number, timeoutMs = 15_000): Promise<{ seq: number; changed: boolean }> {
    if (since < this.seq) return Promise.resolve({ seq: this.seq, changed: true })
    return new Promise((resolve) => {
      let done = false
      const finish = (value: { seq: number; changed: boolean }): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.waiters.delete(finish)
        resolve(value)
      }
      const timer = setTimeout(() => finish({ seq: this.seq, changed: false }), timeoutMs)
      this.waiters.add(finish)
    })
  }

  private async request(pathname: string, input: unknown): Promise<Record<string, unknown>> {
    const discovery = this.requireDiscovery()
    if (!this.credential) throw new CanvasBridgeManagerError('NOT_PAIRED', '尚未与 FlowTask 配对')
    const response = await this.fetchImpl(`${discovery.endpoint}${pathname}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.credential.credential}`
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000)
    }).catch(() => {
      this.connected = false
      this.message = '无法连接 FlowTask 画布桥，请确认 FlowTask 桌面端正在运行'
      this.notify()
      throw new CanvasBridgeManagerError('BRIDGE_UNAVAILABLE', this.message)
    })
    const payload = await readJson(response)
    if (response.status === 401) {
      await this.revokeLocalCredential('配对已失效，请在 FlowTask 中重新生成配对码并配对')
      throw new CanvasBridgeManagerError('UNAUTHORIZED', '配对已失效，请重新配对')
    }
    if (!response.ok || payload.ok !== true) {
      throw bridgeError(payload, 'BRIDGE_ERROR', 'FlowTask 画布桥请求失败')
    }
    return payload
  }

  private async revokeLocalCredential(message: string): Promise<void> {
    this.credential = null
    this.connected = false
    this.message = message
    await this.options.credentials.deleteRecord(CREDENTIAL_KEY)
    this.currentAbort?.abort()
    this.notify()
  }

  private readDiscoveryRaw(): unknown | null {
    for (const candidate of this.discoveryPaths) {
      try {
        if (!fs.existsSync(candidate)) continue
        return JSON.parse(fs.readFileSync(candidate, 'utf8')) as unknown
      } catch {
        // 损坏或清理中的发现文件不作为连接依据
      }
    }
    return null
  }

  private readProtocol(): number | null {
    const raw = this.readDiscoveryRaw()
    if (!raw || typeof raw !== 'object') return null
    const value = (raw as Record<string, unknown>).protocolVersion
    return typeof value === 'number' ? value : null
  }

  private findDiscovery(): Discovery | 'incompatible' | null {
    return parseDiscovery(this.readDiscoveryRaw())
  }

  private requireDiscovery(): Discovery {
    const discovery = this.findDiscovery()
    if (discovery === 'incompatible') {
      throw new CanvasBridgeManagerError('INCOMPATIBLE_PROTOCOL', 'FlowTask 画布桥协议版本不兼容')
    }
    if (!discovery) {
      throw new CanvasBridgeManagerError('BRIDGE_UNAVAILABLE', '未发现 FlowTask 画布桥，请先启动 FlowTask 桌面端')
    }
    return discovery
  }

  private async monitor(): Promise<void> {
    while (!this.disposed) {
      const discovery = this.findDiscovery()
      const credential = this.credential
      if (!credential || discovery === null || discovery === 'incompatible') {
        if (discovery === 'incompatible') this.message = 'FlowTask 画布桥协议版本不兼容'
        this.connected = false
        await this.sleep(1500)
        continue
      }
      const controller = new AbortController()
      this.currentAbort = controller
      try {
        // Short polling replaces the former permanent SSE request. DSH stops
        // its host before installing an app update; no request may outlive
        // that stop or keep the host process alive.
        const response = await this.fetchImpl(`${discovery.endpoint}/v1/changes`, {
          headers: {
            authorization: `Bearer ${credential.credential}`,
            connection: 'close'
          },
          signal: controller.signal
        })
        if (response.status === 401) {
          await this.revokeLocalCredential('配对已失效，请在 FlowTask 中重新生成配对码并配对')
          continue
        }
        if (!response.ok) throw new Error('changes unavailable')
        const payload = (await response.json()) as { ok?: boolean; revision?: number }
        if (payload.ok !== true || typeof payload.revision !== 'number') {
          throw new Error('changes response invalid')
        }
        this.connected = true
        this.message = null
        if (this.lastRevision === null) {
          this.lastRevision = payload.revision
        } else if (this.lastRevision !== payload.revision) {
          this.lastRevision = payload.revision
          this.seq += 1
          this.notify()
        }
      } catch {
        if (this.disposed) break
        this.connected = false
        if (!controller.signal.aborted) {
          this.message = '无法连接 FlowTask 画布桥，请确认 FlowTask 桌面端正在运行'
          this.notify()
        }
      } finally {
        if (this.currentAbort === controller) this.currentAbort = null
      }
      if (!this.disposed && !controller.signal.aborted) await this.sleep(1500)
    }
  }

  private kick(): void {
    this.currentAbort?.abort()
    this.wake()
  }

  private notify(): void {
    this.seq += 1
    const value = { seq: this.seq, changed: true }
    this.resolveWaiters(value)
  }

  private resolveWaiters(value: { seq: number; changed: boolean }): void {
    for (const waiter of [...this.waiters]) waiter(value)
  }

  private wake(): void {
    this.sleepWake?.()
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer)
        if (this.sleepWake === finish) this.sleepWake = null
        resolve()
      }
      const timer = setTimeout(finish, ms)
      this.sleepWake = finish
    })
  }
}
