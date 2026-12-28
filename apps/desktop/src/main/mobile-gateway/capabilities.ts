import { MobileGatewayError } from './types'

/**
 * 1.0.0 冻结的 15 项移动能力目录（docs/mobile/api.md §6 / m0-core-mapping §5）。
 * 读写与敏感只读分开；固有能力自动授予且不可移除；其余默认拒绝。
 */
export const MOBILE_CAPABILITY_CATALOG = [
  { id: 'device:read', category: 'inherent', grantable: false, label: '读取当前设备与连接信息' },
  { id: 'device:revoke-self', category: 'inherent', grantable: false, label: '撤销当前设备访问' },
  { id: 'dashboard:read', category: 'read', grantable: true, label: '读取首页与关注项' },
  { id: 'activity:read', category: 'read', grantable: true, label: '读取动态历史' },
  { id: 'tasks:read', category: 'read', grantable: true, label: '读取任务列表与详情' },
  { id: 'tasks:create', category: 'write', grantable: true, label: '创建任务' },
  { id: 'tasks:update', category: 'write', grantable: true, label: '更新任务' },
  { id: 'tasks:progress', category: 'write', grantable: true, label: '上报任务进度' },
  { id: 'issues:read', category: 'read', grantable: true, label: '读取问题列表与详情' },
  { id: 'issues:create', category: 'write', grantable: true, label: '创建问题' },
  { id: 'evidence:read', category: 'sensitive_read', grantable: true, label: '读取证据与 Git 提交' },
  { id: 'evidence:create', category: 'write', grantable: true, label: '创建文本或链接证据' },
  { id: 'runs:read', category: 'sensitive_read', grantable: true, label: '读取运行与认知会话记录' },
  { id: 'gates:read', category: 'sensitive_read', grantable: true, label: '读取交付门禁只读信息' },
  { id: 'audit:read', category: 'sensitive_read', grantable: true, label: '读取审计摘要历史' }
] as const

export type MobileCapability = (typeof MOBILE_CAPABILITY_CATALOG)[number]['id']
export type MobileCapabilityCategory = (typeof MOBILE_CAPABILITY_CATALOG)[number]['category']
export type MobileCapabilityDefinition = (typeof MOBILE_CAPABILITY_CATALOG)[number]

const CAPABILITY_BY_ID = new Map<string, MobileCapabilityDefinition>(
  MOBILE_CAPABILITY_CATALOG.map((definition) => [definition.id, definition])
)

export const MOBILE_CAPABILITIES: readonly MobileCapability[] = MOBILE_CAPABILITY_CATALOG.map(
  (definition) => definition.id
)

export const INHERENT_DEVICE_PERMISSIONS: readonly MobileCapability[] = MOBILE_CAPABILITY_CATALOG.filter(
  (definition) => definition.category === 'inherent'
).map((definition) => definition.id)

/** 当前已实现并可通过 /connection 公布的能力；M2 实现业务路由时再扩展。 */
export const IMPLEMENTED_MOBILE_CAPABILITIES: readonly MobileCapability[] = [
  'device:read',
  'device:revoke-self'
]

export function isMobileCapability(value: unknown): value is MobileCapability {
  return typeof value === 'string' && CAPABILITY_BY_ID.has(value)
}

export function getMobileCapabilityDefinition(
  capability: MobileCapability
): MobileCapabilityDefinition {
  const definition = CAPABILITY_BY_ID.get(capability)
  if (!definition) throw new MobileGatewayError('INVALID_REQUEST', '移动能力不在冻结目录中')
  return definition
}

/**
 * 将桌面审批选择映射为实际授予的权限：自动包含固有能力，拒绝未知能力名，
 * 去重并按目录稳定排序。空选择只得到两个固有能力（默认拒绝业务权限）。
 */
export function resolveGrantedCapabilities(requested: unknown): MobileCapability[] {
  if (requested !== undefined && !Array.isArray(requested)) {
    throw new MobileGatewayError('INVALID_REQUEST', '设备权限列表无效')
  }
  const values = (requested ?? []) as unknown[]
  if (values.length > MOBILE_CAPABILITY_CATALOG.length) {
    throw new MobileGatewayError('INVALID_REQUEST', '设备权限列表超出冻结能力目录')
  }
  const granted = new Set<MobileCapability>(INHERENT_DEVICE_PERMISSIONS)
  for (const value of values) {
    if (!isMobileCapability(value)) {
      throw new MobileGatewayError('INVALID_REQUEST', '设备权限名称不在冻结能力目录中')
    }
    granted.add(value)
  }
  return MOBILE_CAPABILITY_CATALOG.filter((definition) => granted.has(definition.id)).map(
    (definition) => definition.id
  )
}

/** 用于认证上下文与安全文件旧记录：只承认目录内能力，并始终包含固有能力。 */
export function effectiveDeviceCapabilities(storedPermissions: readonly string[]): MobileCapability[] {
  const granted = new Set<MobileCapability>(INHERENT_DEVICE_PERMISSIONS)
  for (const permission of storedPermissions) {
    if (isMobileCapability(permission)) granted.add(permission)
  }
  return MOBILE_CAPABILITY_CATALOG.filter((definition) => granted.has(definition.id)).map(
    (definition) => definition.id
  )
}

export function hasMobileCapability(
  permissions: readonly string[],
  required: MobileCapability
): boolean {
  if (!isMobileCapability(required)) return false
  if (INHERENT_DEVICE_PERMISSIONS.includes(required)) return true
  return effectiveDeviceCapabilities(permissions).includes(required)
}

export function capabilitiesSatisfied(
  permissions: readonly string[],
  required: readonly MobileCapability[]
): boolean {
  return required.every((capability) => hasMobileCapability(permissions, capability))
}

/** 事件只能按当前设备权限接收；未知事件名默认拒绝。 */
export const MOBILE_EVENT_CAPABILITIES = {
  'task.changed': 'tasks:read',
  'issue.changed': 'issues:read',
  'evidence.changed': 'evidence:read',
  'git.changed': 'evidence:read',
  'cognitive.changed': 'runs:read',
  'delivery_gate.changed': 'gates:read',
  'dashboard.changed': 'dashboard:read',
  'activity.changed': 'activity:read'
} as const satisfies Record<string, MobileCapability>

export type MobileEventName = keyof typeof MOBILE_EVENT_CAPABILITIES

export function canReceiveMobileEvent(
  permissions: readonly string[],
  eventName: string
): boolean {
  if (!Object.prototype.hasOwnProperty.call(MOBILE_EVENT_CAPABILITIES, eventName)) return false
  return hasMobileCapability(
    permissions,
    MOBILE_EVENT_CAPABILITIES[eventName as MobileEventName]
  )
}
