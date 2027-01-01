import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import { CanvasBridgeServer } from '../../api/src/canvas-bridge'
import {
  CanvasBridgeManager,
  CREDENTIAL_KEY,
  type BridgeCredentialRecord,
  type BridgeCredentialStore
} from './manager'

class MemoryCredentials implements BridgeCredentialStore {
  records = new Map<string, BridgeCredentialRecord>()

  async readRecord(key: string): Promise<BridgeCredentialRecord | undefined> {
    return this.records.get(key)
  }

  async modifyRecord(
    key: string,
    mutate: (current: BridgeCredentialRecord | undefined) => Promise<BridgeCredentialRecord | undefined>
  ): Promise<BridgeCredentialRecord | undefined> {
    const next = await mutate(this.records.get(key))
    if (next) this.records.set(key, next)
    return this.records.get(key)
  }

  async deleteRecord(key: string): Promise<void> {
    this.records.delete(key)
  }
}

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-dsh-host-'))
  const core: FlowTaskCore = createCore({ dataDir: dir })
  const server = new CanvasBridgeServer({
    core,
    appVersion: '2.5.3-test',
    discoveryPath: path.join(dir, 'canvas-bridge.json')
  })
  await server.start()
  const credentials = new MemoryCredentials()
  const manager = new CanvasBridgeManager({
    credentials,
    pluginVersion: '2.5.3-test',
    discoveryPaths: [path.join(dir, 'canvas-bridge.json')]
  })
  await manager.start()
  cleanups.push(async () => {
    await manager.dispose()
    await server.stop()
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { dir, core, server, credentials, manager }
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('等待 DSH Host 状态超时')
}

describe('DSH Host 画布管理器', () => {
  it('配对后经同源管理器读写画布，长期凭据仅存 DSH 凭据记录且不进入状态', async () => {
    const test = await setup()
    expect(CREDENTIAL_KEY).toMatch(/^[a-z0-9.-]+\/[a-z0-9.-]+$/)
    expect(test.manager.status()).toMatchObject({ state: 'unpaired', message: null })
    const { code } = test.server.createPairingCode()
    const pairStatus = await test.manager.pair(code)
    expect(pairStatus.state).not.toBe('unpaired')
    await waitFor(() => test.manager.status().state === 'online')

    const stored = test.credentials.records.get(CREDENTIAL_KEY)
    expect(stored?.kind).toBe('grant')
    const payload = stored?.payload as { credential: string }
    expect(payload.credential.length).toBeGreaterThan(40)
    expect(JSON.stringify(test.manager.status())).not.toContain(payload.credential)

    const created = await test.manager.command({
      type: 'brainstorm.create',
      input: { title: 'DSH Host 测试', seedIdea: '种子' }
    })
    expect(created.revision).toBe(0)
    const detail = created.data as { brainstorm: { id: string }; nodes: Array<{ id: string }> }
    const brainstormId = detail.brainstorm.id
    const list = await test.manager.query({ type: 'brainstorm.list', input: {} })
    expect(JSON.stringify(list)).toContain('DSH Host 测试')
    const overview = await test.manager.query({
      type: 'brainstorm.overview',
      input: { brainstormId }
    })
    expect((overview as { brainstorm: { revision: number } }).brainstorm.revision).toBe(0)

    const changed = test.manager.waitForChange(0)
    await test.manager.command({
      type: 'brainstorm.update',
      input: { brainstormId, title: '改标题', expectedRevision: 0 }
    })
    await expect(changed).resolves.toMatchObject({ changed: true })

    await test.manager.unpair()
    expect(test.manager.status().state).toBe('unpaired')
    expect(test.credentials.records.has(CREDENTIAL_KEY)).toBe(false)
    await expect(
      test.manager.command({ type: 'brainstorm.create', input: { title: 'x', seedIdea: 'y' } })
    ).rejects.toMatchObject({ code: 'NOT_PAIRED' })
  })

  it('协议版本不兼容时报告 incompatible 且不退化到旧协议', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-dsh-incompatible-'))
    const discovery = path.join(dir, 'canvas-bridge.json')
    fs.writeFileSync(discovery, JSON.stringify({ service: 'flowtask-canvas-bridge', port: 1, protocolVersion: 99 }))
    const manager = new CanvasBridgeManager({
      credentials: new MemoryCredentials(),
      pluginVersion: '2.5.3-test',
      discoveryPaths: [discovery]
    })
    await manager.start()
    expect(manager.status().state).toBe('incompatible')
    await expect(manager.query({ type: 'brainstorm.list', input: {} })).rejects.toMatchObject({
      code: 'INCOMPATIBLE_PROTOCOL'
    })
    await manager.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('dispose 不等待 FlowTask 关闭，也不保留长期请求', async () => {
    const test = await setup()
    const { code } = test.server.createPairingCode()
    await test.manager.pair(code)
    await waitFor(() => test.manager.status().state === 'online')
    const started = Date.now()
    await test.manager.dispose()
    expect(Date.now() - started).toBeLessThan(1_000)
    // FlowTask 仍在运行；DSH Host 一侧的轮询和请求已自行结束。
    expect(test.server.endpoint).not.toBeNull()
  })
})
