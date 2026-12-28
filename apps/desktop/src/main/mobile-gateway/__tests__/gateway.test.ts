import os from 'node:os'
import { describe, expect, it } from 'vitest'
import { MobileGatewayManager } from '../gateway'
import type {
  MobileGatewayListenOptions,
  MobileGatewayTlsMaterial,
  MobileGatewayTransport,
  MobileGatewayTransportFactory
} from '../types'
import type { NetworkInterfacesProvider } from '../network'

function entry(address: string, internal = false): os.NetworkInterfaceInfo {
  return {
    address,
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal,
    cidr: `${address}/24`
  } as os.NetworkInterfaceInfo
}

const TLS_FIXTURE: MobileGatewayTlsMaterial = {
  key: 'fixture-private-key-not-a-real-key',
  cert: 'fixture-certificate-not-a-real-cert'
}

function setup(interfaces: os.NetworkInterfaceInfo[] = [entry('192.168.50.10')]) {
  let current: os.NetworkInterfaceInfo[] = interfaces
  const provider: NetworkInterfacesProvider = () => ({
    Ethernet: current,
    Loopback: [entry('127.0.0.1', true)],
    Public: [entry('8.8.8.8')]
  })
  const calls: MobileGatewayListenOptions[] = []
  let closes = 0
  const logs: string[] = []
  const createTransport: MobileGatewayTransportFactory = (options) => {
    calls.push(options)
    const transport: MobileGatewayTransport = {
      port: 47443,
      close: async () => {
        closes += 1
      }
    }
    return transport
  }
  const manager = new MobileGatewayManager({
    dataDir: os.tmpdir(),
    port: 47443,
    getTlsMaterial: () => TLS_FIXTURE,
    createTransport,
    getNetworkInterfaces: provider,
    now: () => new Date('2026-12-28T00:00:00.000Z'),
    logFilePath: null,
    logSink: (line) => logs.push(line),
    monitorIntervalMs: 0
  })
  return {
    manager,
    calls,
    logs,
    getCloses: () => closes,
    setInterfaces: (next: os.NetworkInterfaceInfo[]) => {
      current = next
    }
  }
}

describe('Mobile Gateway 生命周期', () => {
  it('默认关闭且没有任何监听动作', () => {
    const { manager, calls, logs } = setup()
    expect(manager.getStatus()).toMatchObject({
      enabled: false,
      running: false,
      phase: 'stopped',
      address: null,
      port: null,
      lastErrorCode: null
    })
    expect(manager.listInterfaces().map((item) => item.address)).toEqual(['192.168.50.10'])
    expect(calls).toHaveLength(0)
    expect(logs).toHaveLength(0)
  })

  it('明确启用后只绑定选定的私有 IPv4 与 TLS 端口，并把 TLS 透传给传输层', async () => {
    const { manager, calls, logs } = setup()
    const status = await manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ host: '192.168.50.10', port: 47443, tls: TLS_FIXTURE })
    expect(calls[0]?.host).not.toBe('0.0.0.0')
    expect(status).toMatchObject({
      enabled: true,
      running: true,
      phase: 'running',
      interfaceName: 'Ethernet',
      address: '192.168.50.10',
      port: 47443,
      lastErrorCode: null
    })
    const parsed = logs.map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(parsed.map((item) => item.event)).toEqual([
      'gateway.start.requested',
      'gateway.started'
    ])
    expect(logs.join('\n')).not.toContain('fixture-private-key-not-a-real-key')
    expect(logs.join('\n')).not.toContain('fixture-certificate-not-a-real-cert')
  })

  it.each([
    ['公网地址', { interfaceName: 'Public', address: '8.8.8.8' }, 'INTERFACE_NOT_PRIVATE'],
    ['通配地址', { interfaceName: 'Ethernet', address: '0.0.0.0' }, 'INTERFACE_NOT_PRIVATE'],
    ['回环地址', { interfaceName: 'Loopback', address: '127.0.0.1' }, 'INTERFACE_NOT_PRIVATE'],
    ['不存在的网卡', { interfaceName: 'Missing', address: '192.168.50.10' }, 'INTERFACE_NOT_FOUND'],
    ['已消失的地址', { interfaceName: 'Ethernet', address: '192.168.50.11' }, 'INTERFACE_NOT_FOUND']
  ])('拒绝%s，不调用传输工厂且保持关闭', async (_label, selection, expectedCode) => {
    const { manager, calls, logs } = setup()
    await expect(manager.enable(selection)).rejects.toMatchObject({ code: expectedCode })
    expect(calls).toHaveLength(0)
    expect(manager.getStatus()).toMatchObject({
      enabled: false,
      running: false,
      phase: 'stopped',
      port: null
    })
    expect(logs.map((line) => JSON.parse(line).event)).toEqual(['gateway.start.refused'])
  })

  it('无 TLS 材料时 fail closed，不创建监听器', async () => {
    const calls: MobileGatewayListenOptions[] = []
    const logs: string[] = []
    const manager = new MobileGatewayManager({
      dataDir: os.tmpdir(),
      port: 47443,
      getTlsMaterial: () => null,
      createTransport: (options) => {
        calls.push(options)
        return { port: 47443, close: async () => undefined }
      },
      getNetworkInterfaces: () => ({ Ethernet: [entry('192.168.50.10')] }),
      logFilePath: null,
      logSink: (line) => logs.push(line),
      monitorIntervalMs: 0
    })
    await expect(
      manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    ).rejects.toMatchObject({ code: 'TLS_UNAVAILABLE' })
    expect(calls).toHaveLength(0)
    expect(manager.getStatus()).toMatchObject({
      enabled: false,
      running: false,
      phase: 'error',
      lastErrorCode: 'TLS_UNAVAILABLE',
      port: null
    })
    expect(logs.map((line) => JSON.parse(line).event)).toContain('gateway.start.failed')
  })

  it('监听启动失败时清理状态并只记录错误码，不泄露异常原文', async () => {
    const logs: string[] = []
    let factoryCalls = 0
    const manager = new MobileGatewayManager({
      dataDir: os.tmpdir(),
      getTlsMaterial: () => TLS_FIXTURE,
      createTransport: () => {
        factoryCalls += 1
        throw new Error('bind failed: token=secret-token-value at C:\\secret\\path')
      },
      getNetworkInterfaces: () => ({ Ethernet: [entry('192.168.50.10')] }),
      logFilePath: null,
      logSink: (line) => logs.push(line),
      monitorIntervalMs: 0
    })
    await expect(
      manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    ).rejects.toBeInstanceOf(Error)
    expect(factoryCalls).toBe(1)
    expect(manager.getStatus()).toMatchObject({
      enabled: false,
      running: false,
      phase: 'error',
      lastErrorCode: 'START_FAILED'
    })
    const joined = logs.join('\n')
    expect(joined).not.toContain('secret-token-value')
    expect(joined).not.toContain('C:\\\\secret\\\\path')
    const failed = JSON.parse(logs.find((line) => line.includes('gateway.start.failed'))!)
    expect(failed.errorCode).toBe('START_FAILED')
  })

  it('关闭/退出会释放传输并保持幂等；故障态 disable 恢复为 stopped', async () => {
    const { manager, getCloses } = setup()
    await manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    const disabled = await manager.disable()
    expect(getCloses()).toBe(1)
    expect(disabled).toMatchObject({ enabled: false, running: false, phase: 'stopped', port: null })
    expect(manager.listInterfaces()).toHaveLength(1)
    await manager.disable()
    expect(getCloses()).toBe(1)
    await manager.shutdown()
    expect(getCloses()).toBe(1)
  })

  it('网卡地址变化后立即关闭并 fail closed，不自动换地址或回退其他网卡', async () => {
    const { manager, calls, logs, getCloses, setInterfaces } = setup()
    await manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    setInterfaces([entry('192.168.50.11')])
    expect(await manager.revalidateNetwork()).toBe(false)
    expect(getCloses()).toBe(1)
    expect(calls).toHaveLength(1)
    expect(manager.getStatus()).toMatchObject({
      enabled: false,
      running: false,
      phase: 'error',
      address: '192.168.50.10',
      port: null,
      lastErrorCode: 'NETWORK_CHANGED'
    })
    expect(logs.some((line) => JSON.parse(line).event === 'gateway.network_changed')).toBe(true)
    expect(await manager.revalidateNetwork()).toBe(true)
    expect(getCloses()).toBe(1)
    expect(calls).toHaveLength(1)
  })

  it('绑定期间网卡消失会在真实监听前失败', async () => {
    let current: os.NetworkInterfaceInfo[] = [entry('192.168.50.10')]
    let releaseTls: (() => void) | null = null
    const calls: MobileGatewayListenOptions[] = []
    const manager = new MobileGatewayManager({
      dataDir: os.tmpdir(),
      getTlsMaterial: () =>
        new Promise<MobileGatewayTlsMaterial>((resolve) => {
          releaseTls = () => resolve(TLS_FIXTURE)
        }),
      createTransport: (options) => {
        calls.push(options)
        return { port: 47443, close: async () => undefined }
      },
      getNetworkInterfaces: () => ({ Ethernet: current }),
      logFilePath: null,
      monitorIntervalMs: 0
    })
    const enabling = manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    const settled = enabling.then(
      () => null,
      (error: unknown) => error
    )
    for (let attempt = 0; attempt < 10 && releaseTls === null; attempt += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    current = [entry('192.168.50.11')]
    releaseTls!()
    expect(await settled).toMatchObject({ code: 'NETWORK_CHANGED' })
    expect(calls).toHaveLength(0)
    expect(manager.getStatus()).toMatchObject({
      enabled: false,
      running: false,
      phase: 'error',
      lastErrorCode: 'NETWORK_CHANGED'
    })
  })

  it('重复 enable 在已经运行时拒绝，不创建第二个监听器', async () => {
    const { manager, calls, getCloses } = setup()
    await manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    await expect(
      manager.enable({ interfaceName: 'Ethernet', address: '192.168.50.10' })
    ).rejects.toMatchObject({ code: 'ALREADY_RUNNING' })
    expect(calls).toHaveLength(1)
    await manager.shutdown()
    expect(getCloses()).toBe(1)
  })
})
