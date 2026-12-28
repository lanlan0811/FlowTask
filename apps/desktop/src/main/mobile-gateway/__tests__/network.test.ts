import type os from 'node:os'
import { describe, expect, it } from 'vitest'
import {
  findSelectedPrivateIPv4Interface,
  isPrivateIPv4,
  listPrivateIPv4Interfaces,
  type NetworkInterfacesProvider
} from '../network'
import type { MobileGatewayError } from '../types'

function capturedError(operation: () => unknown): MobileGatewayError {
  try {
    operation()
  } catch (error) {
    return error as MobileGatewayError
  }
  throw new Error('预期抛出 MobileGatewayError，但操作成功')
}

function entry(
  address: string,
  options: { internal?: boolean; family?: string; netmask?: string } = {}
): os.NetworkInterfaceInfo {
  return {
    address,
    netmask: options.netmask ?? '255.255.255.0',
    family: options.family ?? 'IPv4',
    mac: '00:00:00:00:00:00',
    internal: options.internal ?? false,
    cidr: `${address}/24`
  } as os.NetworkInterfaceInfo
}

describe('Mobile Gateway 私有 IPv4 网卡筛选', () => {
  it('只接受 RFC1918 地址，拒绝回环、链路本地、CGNAT、公网和非法格式', () => {
    for (const address of ['10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.1.20']) {
      expect(isPrivateIPv4(address), address).toBe(true)
    }
    for (const address of [
      '0.0.0.0',
      '127.0.0.1',
      '169.254.1.1',
      '100.64.0.1',
      '8.8.8.8',
      '172.15.255.255',
      '172.32.0.1',
      '192.167.1.1',
      '192.169.1.1',
      '::1',
      'not-an-ip',
      '192.168.1',
      '192.168.01.1'
    ]) {
      expect(isPrivateIPv4(address), address).toBe(false)
    }
  })

  it('只列出非 internal 的私有 IPv4，过滤 IPv6/公网/链路本地并按名称和地址稳定排序', () => {
    const provider: NetworkInterfacesProvider = () => ({
      'Wi-Fi': [entry('192.168.1.20'), entry('192.168.1.20'), entry('fe80::1', { family: 'IPv6' })],
      Ethernet: [entry('10.0.0.8'), entry('169.254.10.2')],
      Loopback: [entry('127.0.0.1', { internal: true })],
      Public: [entry('8.8.8.8')],
      Broken: [entry('not-an-ip')]
    })
    expect(listPrivateIPv4Interfaces(provider)).toEqual([
      { name: 'Ethernet', address: '10.0.0.8', netmask: '255.255.255.0', cidr: '10.0.0.8/24' },
      { name: 'Wi-Fi', address: '192.168.1.20', netmask: '255.255.255.0', cidr: '192.168.1.20/24' }
    ])
  })

  it('选择失败不会回退到其他网卡，并返回稳定错误码', () => {
    const provider: NetworkInterfacesProvider = () => ({
      Single: [entry('192.168.5.6')],
      Multi: [entry('192.168.6.7'), entry('192.168.6.8')],
      Loopback: [entry('127.0.0.1', { internal: true })]
    })
    expect(findSelectedPrivateIPv4Interface({ interfaceName: 'Single' }, provider).address).toBe(
      '192.168.5.6'
    )
    expect(findSelectedPrivateIPv4Interface({ interfaceName: 'Single', address: '192.168.5.6' }, provider).address).toBe(
      '192.168.5.6'
    )
    expect(
      capturedError(() =>
        findSelectedPrivateIPv4Interface({ interfaceName: '', address: '192.168.5.6' }, provider)
      ).code
    ).toBe('INVALID_SELECTION')
    expect(
      capturedError(() =>
        findSelectedPrivateIPv4Interface({ interfaceName: 'Single', address: '8.8.8.8' }, provider)
      ).code
    ).toBe('INTERFACE_NOT_PRIVATE')
    expect(
      capturedError(() =>
        findSelectedPrivateIPv4Interface({ interfaceName: 'Missing' }, provider)
      ).code
    ).toBe('INTERFACE_NOT_FOUND')
    expect(
      capturedError(() =>
        findSelectedPrivateIPv4Interface({ interfaceName: 'Single', address: '192.168.5.7' }, provider)
      ).code
    ).toBe('INTERFACE_NOT_FOUND')
    expect(
      capturedError(() =>
        findSelectedPrivateIPv4Interface({ interfaceName: 'Loopback', address: '127.0.0.1' }, provider)
      ).code
    ).toBe('INTERFACE_NOT_PRIVATE')
    expect(
      capturedError(() => findSelectedPrivateIPv4Interface({ interfaceName: 'Multi' }, provider)).code
    ).toBe('INVALID_SELECTION')
  })
})
