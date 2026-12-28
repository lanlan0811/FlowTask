import {
  INHERENT_DEVICE_PERMISSIONS,
  MOBILE_CAPABILITIES,
  MOBILE_CAPABILITY_CATALOG,
  MOBILE_EVENT_CAPABILITIES,
  canReceiveMobileEvent,
  effectiveMobileCapabilities,
  findMobileCapabilityDefinition,
  hasMobileCapability,
  isMobileCapability,
  mobileCapabilitiesSatisfied,
  resolveMobileGrantedCapabilities,
  type MobileCapability,
  type MobileCapabilityCategory,
  type MobileCapabilityDefinition,
  type MobileEventName
} from '@flowtask/mobile-contracts'
import { MobileGatewayError } from './types'

export {
  INHERENT_DEVICE_PERMISSIONS,
  MOBILE_CAPABILITIES,
  MOBILE_CAPABILITY_CATALOG,
  MOBILE_EVENT_CAPABILITIES,
  canReceiveMobileEvent,
  hasMobileCapability,
  isMobileCapability
}
export type { MobileCapability, MobileCapabilityCategory, MobileCapabilityDefinition, MobileEventName }

/** M2-04 已实现冻结的全部 REST 移动能力；M2-05 的 WSS 沿用同一能力集合。 */
export const IMPLEMENTED_MOBILE_CAPABILITIES: readonly MobileCapability[] = [...MOBILE_CAPABILITIES]

export function getMobileCapabilityDefinition(
  capability: MobileCapability
): MobileCapabilityDefinition {
  const definition = findMobileCapabilityDefinition(capability)
  if (!definition) throw new MobileGatewayError('INVALID_REQUEST', '移动能力不在冻结目录中')
  return definition
}

/**
 * 将桌面审批选择映射为实际授予的权限：自动包含固有能力，拒绝未知能力名，
 * 去重并按目录稳定排序。空选择只得到两个固有能力（默认拒绝业务权限）。
 */
export function resolveGrantedCapabilities(requested: unknown): MobileCapability[] {
  const resolved = resolveMobileGrantedCapabilities(requested)
  if (!resolved.ok || !resolved.value) {
    throw new MobileGatewayError('INVALID_REQUEST', resolved.message ?? '设备权限列表无效')
  }
  return resolved.value
}

/** 用于认证上下文与安全文件旧记录：只承认目录内能力，并始终包含固有能力。 */
export function effectiveDeviceCapabilities(storedPermissions: readonly string[]): MobileCapability[] {
  return effectiveMobileCapabilities(storedPermissions)
}

export function capabilitiesSatisfied(
  permissions: readonly string[],
  required: readonly MobileCapability[]
): boolean {
  return mobileCapabilitiesSatisfied(permissions, required)
}
