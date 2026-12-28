import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackendStatus } from '@flowtask/contracts'
import {
  BACKEND_STARTUP_TIMING,
  BackendHost,
  createRemoteCore,
  type BackendChildProcess,
  type BackendHostOptions
} from '../backend-host'
import {
  BACKEND_PROTOCOL_VERSION,
  type BackendChildMessage,
  type BackendParentMessage,
  type BackendSnapshot
} from '../backend-protocol'
import { BackendRuntimeLog } from '../backend-runtime-log'

vi.mock('electron', () => ({
  utilityProcess: { fork: vi.fn() }
}))

class FakeBackendProcess implements BackendChildProcess {
  readonly pid: number
  sent: BackendParentMessage[] = []
  killCount = 0
  exited = false
  onKill: (() => void) | null = null
  private messageListeners: Array<(message: BackendChildMessage) => void> = []
  private spawnListeners: Array<() => void> = []
  private exitListeners: Array<(code: number) => void> = []

  constructor(pid: number) {
    this.pid = pid
  }

  postMessage(message: BackendParentMessage): void {
    this.sent.push(message)
  }

  kill(): void {
    this.killCount += 1
    this.onKill?.()
  }

  onMessage(listener: (message: BackendChildMessage) => void): void {
    this.messageListeners.push(listener)
  }

  onSpawn(listener: () => void): void {
    this.spawnListeners.push(listener)
  }

  onExit(listener: (code: number) => void): void {
    this.exitListeners.push(listener)
  }

  emitSpawn(): void {
    for (const listener of [...this.spawnListeners]) listener()
  }

  emitMessage(message: BackendChildMessage): void {
    for (const listener of [...this.messageListeners]) listener(message)
  }

  exit(code = 0): void {
    if (this.exited) return
    this.exited = true
    for (const listener of [...this.exitListeners]) listener(code)
  }

  countSent(kind: BackendParentMessage['kind']): number {
    return this.sent.filter((message) => message.kind === kind).length
  }
}

interface Harness {
  host: BackendHost
  children: FakeBackendProcess[]
  statuses: BackendStatus[]
  root: string
  close: () => Promise<void>
}

const roots: string[] = []

function createHarness(overrides: Partial<BackendHostOptions> = {}): Harness {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-backend-host-'))
  roots.push(root)
  const children: FakeBackendProcess[] = []
  const statuses: BackendStatus[] = []
  let nextPid = 4100
  const host = new BackendHost({
    entryPath: 'fake-backend.js',
    dataDir: root,
    appVersion: '2.5.9-test',
    processFactory: () => {
      const child = new FakeBackendProcess(nextPid++)
      children.push(child)
      return child
    },
    runtimeLog: new BackendRuntimeLog(root),
    ...overrides
  })
  host.on('status', (status: BackendStatus) => statuses.push(status))
  return {
    host,
    children,
    statuses,
    root,
    close: async () => {
      const stopping = host.stop().catch(() => undefined)
      // Real utility processes exit after the shutdown handshake; the fake
      // only does so when told. stop() has already set its stopping guard.
      for (const child of children) {
        if (!child.exited) child.exit(0)
      }
      await stopping
    }
  }
}

async function settle(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

function readyMessage(
  host: BackendHost,
  pid: number
): Extract<BackendChildMessage, { kind: 'ready' }> {
  return {
    kind: 'ready',
    protocolVersion: BACKEND_PROTOCOL_VERSION,
    pid,
    snapshot: {
      config: host.getConfig(),
      api: { running: true, port: 3456, error: null },
      bridge: { endpoint: 'http://127.0.0.1:4567', error: null },
      scheduler: {} as BackendSnapshot['scheduler']
    }
  }
}

async function startChild(harness: Harness): Promise<FakeBackendProcess> {
  harness.host.start()
  await settle()
  const child = harness.children[0]
  if (!child) throw new Error('测试夹具没有创建后台进程')
  child.emitSpawn()
  await settle()
  return child
}

async function markReady(harness: Harness, child: FakeBackendProcess): Promise<void> {
  child.emitMessage(readyMessage(harness.host, child.pid))
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 })
  }
})

describe('BackendHost 单代生命周期', () => {
  it('单个调用的就绪等待超时不会改写全局启动状态，随后就绪仍可用', async () => {
    const harness = createHarness({ readyTimeoutMs: 1_000 })
    try {
      const child = await startChild(harness)
      const waiting = harness.host.waitUntilReady().then(
        () => 'ready',
        () => 'timeout'
      )
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(waiting).resolves.toBe('timeout')
      expect(harness.host.getStatus()).toMatchObject({
        phase: 'starting-core',
        lastError: null,
        attempt: 0
      })

      await markReady(harness, child)
      expect(harness.host.getStatus().phase).toBe('ready')
      await expect(harness.host.waitUntilReady()).resolves.toBeUndefined()
    } finally {
      await harness.close()
    }
  })

  it('恢复期间发起的等待会等到下一代就绪，而不是复用旧代失败', async () => {
    const harness = createHarness({ readyTimeoutMs: 5_000 })
    try {
      const first = await startChild(harness)
      first.exit(7)
      expect(harness.host.getStatus()).toMatchObject({ phase: 'recovering', attempt: 1 })

      const waiting = harness.host.waitUntilReady().then(
        () => 'ready',
        () => 'error'
      )
      await vi.advanceTimersByTimeAsync(500)
      await settle()
      expect(harness.children).toHaveLength(2)
      const second = harness.children[1]
      second.emitSpawn()
      await markReady(harness, second)
      await expect(waiting).resolves.toBe('ready')
      expect(harness.host.getStatus()).toMatchObject({
        phase: 'ready',
        attempt: 1,
        generation: 2,
        pid: second.pid
      })
    } finally {
      await harness.close()
    }
  })

  it('恢复出来的一代拿到的是自己的故障配置，不沿用首代配置', async () => {
    const harness = createHarness({
      testFaults: [
        { generation: 1, exitAfterMs: 150, exitCode: 17 },
        { generation: 2, delayCoreMs: 30_000 }
      ]
    })
    try {
      const first = await startChild(harness)
      const firstInit = first.sent.find((message) => message.kind === 'init')
      expect(firstInit?.kind === 'init' ? firstInit.fault : null).toEqual({
        generation: 1,
        exitAfterMs: 150,
        exitCode: 17
      })
      first.exit(17)
      await vi.advanceTimersByTimeAsync(500)
      await settle()
      const second = harness.children[1]
      second.emitSpawn()
      const secondInit = second.sent.find((message) => message.kind === 'init')
      expect(secondInit?.kind === 'init' ? secondInit.fault : null).toEqual({
        generation: 2,
        delayCoreMs: 30_000
      })
    } finally {
      await harness.close()
    }
  })

  it('旧后台不响应关闭时绝不启动下一代，迟到退出后仍保持安全阻断', async () => {
    const harness = createHarness()
    try {
      const first = await startChild(harness)
      const retrying = harness.host.retry()
      await settle()
      expect(harness.host.getStatus().phase).toBe('restarting')
      expect(first.countSent('shutdown')).toBe(1)

      await vi.advanceTimersByTimeAsync(BACKEND_STARTUP_TIMING.shutdownGraceMs)
      expect(first.killCount).toBe(1)
      await vi.advanceTimersByTimeAsync(BACKEND_STARTUP_TIMING.killConfirmMs)
      const blocked = await retrying
      expect(blocked.phase).toBe('blocked')
      expect(harness.children).toHaveLength(1)
      expect(await harness.host.retry()).toMatchObject({
        phase: 'blocked',
        generation: 1
      })

      first.exit(0)
      await settle()
      expect(harness.host.getStatus().phase).toBe('blocked')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(harness.children).toHaveLength(1)
      await expect(harness.host.retry()).resolves.toMatchObject({ phase: 'blocked' })
    } finally {
      await harness.close()
    }
  })

  it('并发重试共享同一轮安全停止，只在确认旧进程退出后创建一个新进程', async () => {
    const harness = createHarness()
    try {
      const first = await startChild(harness)
      first.onKill = () => first.exit(143)

      const one = harness.host.retry()
      const two = harness.host.retry()
      expect(one).toBe(two)
      await settle()
      expect(first.killCount).toBe(0)
      await vi.advanceTimersByTimeAsync(BACKEND_STARTUP_TIMING.shutdownGraceMs)
      const [firstStatus, secondStatus] = await Promise.all([one, two])

      expect(first.killCount).toBe(1)
      expect(harness.children).toHaveLength(2)
      expect(firstStatus).toMatchObject({ generation: 2, pid: 4101, phase: 'starting-core' })
      expect(secondStatus).toBe(firstStatus)

      const second = harness.children[1]
      second.emitSpawn()
      await markReady(harness, second)
      expect(harness.host.getStatus().phase).toBe('ready')
      expect(harness.children).toHaveLength(2)
    } finally {
      await harness.close()
    }
  })

  it('自动恢复没有在短暂就绪时刷新预算，稳定窗口后才把次数清零', async () => {
    const harness = createHarness()
    try {
      const first = await startChild(harness)
      first.exit(1)
      await vi.advanceTimersByTimeAsync(500)
      await settle()
      const second = harness.children[1]
      second.emitSpawn()
      await markReady(harness, second)
      expect(harness.host.getStatus()).toMatchObject({ phase: 'ready', attempt: 1 })

      await vi.advanceTimersByTimeAsync(BACKEND_STARTUP_TIMING.stabilityMs - 1)
      expect(harness.host.getStatus().attempt).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(harness.host.getStatus()).toMatchObject({ phase: 'ready', attempt: 0 })
    } finally {
      await harness.close()
    }
  })

  it('只有当前代的启动监督超时才会失败，旧进程的迟到就绪消息不会翻回就绪', async () => {
    const harness = createHarness()
    try {
      const first = await startChild(harness)
      first.onKill = () => first.exit(143)

      await vi.advanceTimersByTimeAsync(BACKEND_STARTUP_TIMING.stages['starting-core'])
      expect(harness.host.getStatus().phase).toBe('recovering')
      expect(harness.host.getStatus().lastError).toContain('打开数据目录与数据库超过')
      expect(first.countSent('shutdown')).toBe(1)

      first.emitMessage(readyMessage(harness.host, first.pid))
      await settle()
      expect(harness.host.getStatus().phase).toBe('recovering')

      await vi.advanceTimersByTimeAsync(BACKEND_STARTUP_TIMING.shutdownGraceMs)
      await settle()
      expect(first.killCount).toBe(1)
      expect(harness.host.getStatus()).toMatchObject({
        phase: 'recovering',
        attempt: 1
      })

      await vi.advanceTimersByTimeAsync(500)
      await settle()
      expect(harness.children).toHaveLength(2)
      const second = harness.children[1]
      second.emitSpawn()
      await markReady(harness, second)
      expect(harness.host.getStatus()).toMatchObject({
        phase: 'ready',
        generation: 2,
        attempt: 1
      })
    } finally {
      await harness.close()
    }
  })

  it('连续启动失败会用尽自动恢复预算，不再创建更多进程', async () => {
    const harness = createHarness()
    try {
      await startChild(harness)
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        const current = harness.children[harness.children.length - 1]
        current.exit(9)
        expect(harness.host.getStatus()).toMatchObject({ phase: 'recovering', attempt })
        const delay = Math.min(500 * 2 ** (attempt - 1), 10_000)
        await vi.advanceTimersByTimeAsync(delay)
        await settle()
        expect(harness.children).toHaveLength(attempt + 1)
        const next = harness.children[harness.children.length - 1]
        next.emitSpawn()
      }

      harness.children[harness.children.length - 1].exit(9)
      expect(harness.host.getStatus()).toMatchObject({ phase: 'failed', attempt: 6 })
      const count = harness.children.length
      await vi.advanceTimersByTimeAsync(60_000)
      expect(harness.children).toHaveLength(count)
    } finally {
      await harness.close()
    }
  })

  it('初始化失败不自动重启，人工重试才会安全回收并启动下一代', async () => {
    const harness = createHarness()
    try {
      const first = await startChild(harness)
      first.onKill = () => first.exit(1)
      first.emitMessage({
        kind: 'response',
        id: 0,
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: 'FlowTask 后台初始化失败' },
        snapshot: null
      })
      await settle()
      expect(harness.host.getStatus().phase).toBe('failed')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(harness.children).toHaveLength(1)

      const next = await harness.host.retry()
      expect(next).toMatchObject({ phase: 'starting-core', generation: 2, attempt: 0 })
      expect(harness.children).toHaveLength(2)
    } finally {
      await harness.close()
    }
  })

  it('请求级超时只失败该请求，不把就绪后台改成启动失败', async () => {
    const harness = createHarness({ requestTimeoutMs: 2_000 })
    try {
      const child = await startChild(harness)
      await markReady(harness, child)
      const call = harness.host.call<string>('ping').then(
        () => 'ok',
        (error: Error) => error.message
      )
      await settle()
      const request = child.sent.find((message) => message.kind === 'request')
      expect(request?.kind).toBe('request')
      await vi.advanceTimersByTimeAsync(2_000)
      await expect(call).resolves.toContain('响应超时')
      expect(harness.host.getStatus()).toMatchObject({ phase: 'ready', lastError: null })
      expect(child.countSent('cancel')).toBe(1)
    } finally {
      await harness.close()
    }
  })

  it('远程 Core 代理允许主进程通过私有 core.call 使用 mobile.recordAudit', async () => {
    const call = vi.fn().mockResolvedValue({ id: 'audit-id' })
    const remote = createRemoteCore({ call } as unknown as BackendHost)
    const input = {
      actor: { deviceId: 'e0000000-0000-4000-8000-000000000405', deviceName: 'Vivo Y37' },
      action: 'device.revoke',
      entityType: 'device',
      entityId: 'e0000000-0000-4000-8000-000000000405',
      summary: '设备主动撤销访问'
    }
    await expect(remote.mobile.recordAudit(input)).resolves.toEqual({ id: 'audit-id' })
    expect(call).toHaveBeenCalledWith('core.call', {
      service: 'mobile',
      method: 'recordAudit',
      args: [input]
    })
  })
})
