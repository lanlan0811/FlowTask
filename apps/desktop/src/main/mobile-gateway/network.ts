import os from 'node:os'
import { MobileGatewayError, type MobilePrivateIPv4Interface } from './types'

export type NetworkInterfacesProvider = () => NodeJS.Dict<os.NetworkInterfaceInfo[]>

export function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.')
  if (parts.length !== 4) return false
  if (parts.some((part) => !/^(0|[1-9][0-9]{0,2})$/.test(part))) return false
  const octets = parts.map((part) => Number(part))
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false
  const [a, b] = octets
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  return a === 192 && b === 168
}

function isEligibleInterfaceInfo(entry: os.NetworkInterfaceInfo): boolean {
  if (entry.internal) return false
  if (String(entry.family) !== 'IPv4') return false
  return isPrivateIPv4(entry.address)
}

function toInterface(
  name: string,
  entry: os.NetworkInterfaceInfo
): MobilePrivateIPv4Interface {
  return {
    name,
    address: entry.address,
    netmask: entry.netmask,
    cidr: entry.cidr ?? null
  }
}

/**
 * 只返回 RFC1918 私有 IPv4、且非内部回环的网卡地址。
 * 169.254/16、100.64/10、公网地址、IPv6 与 0.0.0.0 都不会进入移动网关候选集。
 */
export function listPrivateIPv4Interfaces(
  getInterfaces: NetworkInterfacesProvider = os.networkInterfaces
): MobilePrivateIPv4Interface[] {
  const interfaces = getInterfaces()
  const result: MobilePrivateIPv4Interface[] = []
  const seen = new Set<string>()
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (!isEligibleInterfaceInfo(entry)) continue
      const key = `${name}\u0000${entry.address}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(toInterface(name, entry))
    }
  }
  result.sort((left, right) =>
    left.name === right.name
      ? left.address.localeCompare(right.address)
      : left.name.localeCompare(right.name)
  )
  return result
}

/**
 * 找到用户选择的网卡地址，并验证它仍是当前机器上的私有 IPv4。
 * 地址变化、网卡移除或非私有地址都返回稳定错误码，不会回退到其他接口。
 */
export function findSelectedPrivateIPv4Interface(
  selection: { interfaceName: string; address?: string },
  getInterfaces: NetworkInterfacesProvider = os.networkInterfaces
): MobilePrivateIPv4Interface {
  if (!selection || typeof selection.interfaceName !== 'string' || selection.interfaceName.trim() === '') {
    throw new MobileGatewayError('INVALID_SELECTION', '请选择要绑定的私有 IPv4 网卡')
  }
  if (selection.address !== undefined && !isPrivateIPv4(selection.address)) {
    throw new MobileGatewayError('INTERFACE_NOT_PRIVATE', '只能绑定 RFC1918 私有 IPv4 地址')
  }
  const interfaces = getInterfaces()
  const entries = interfaces[selection.interfaceName]
  if (!entries) {
    throw new MobileGatewayError('INTERFACE_NOT_FOUND', '选择的网卡不存在或已被移除')
  }
  if (selection.address !== undefined) {
    const matched = entries.find(
      (entry) => isEligibleInterfaceInfo(entry) && entry.address === selection.address
    )
    if (!matched) {
      throw new MobileGatewayError('INTERFACE_NOT_FOUND', '选择的私有 IPv4 地址已不存在')
    }
    return toInterface(selection.interfaceName, matched)
  }
  const candidates = entries
    .filter(isEligibleInterfaceInfo)
    .map((entry) => toInterface(selection.interfaceName, entry))
  if (candidates.length === 0) {
    throw new MobileGatewayError('INTERFACE_NOT_FOUND', '选择的网卡没有可用的私有 IPv4 地址')
  }
  if (candidates.length > 1) {
    throw new MobileGatewayError('INVALID_SELECTION', '该网卡有多个私有 IPv4 地址，请明确选择地址')
  }
  return candidates[0]
}
