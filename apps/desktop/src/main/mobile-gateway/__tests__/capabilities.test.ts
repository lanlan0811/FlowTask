import { describe, expect, it } from 'vitest'
import {
  INHERENT_DEVICE_PERMISSIONS,
  MOBILE_CAPABILITIES,
  MOBILE_CAPABILITY_CATALOG,
  MOBILE_EVENT_CAPABILITIES,
  canReceiveMobileEvent,
  capabilitiesSatisfied,
  effectiveDeviceCapabilities,
  hasMobileCapability,
  isMobileCapability,
  resolveGrantedCapabilities
} from '../capabilities'
import { MobileGatewayError } from '../types'

function expectInvalid(action: () => unknown): void {
  let caught: unknown = null
  try {
    action()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(MobileGatewayError)
  expect((caught as MobileGatewayError).code).toBe('INVALID_REQUEST')
}

describe('移动能力目录与默认拒绝', () => {
  it('冻结 15 项能力：2 固有、4 普通只读、5 写入、4 敏感只读', () => {
    expect(MOBILE_CAPABILITIES).toEqual([
      'device:read',
      'device:revoke-self',
      'dashboard:read',
      'activity:read',
      'tasks:read',
      'tasks:create',
      'tasks:update',
      'tasks:progress',
      'issues:read',
      'issues:create',
      'evidence:read',
      'evidence:create',
      'runs:read',
      'gates:read',
      'audit:read'
    ])
    expect(MOBILE_CAPABILITY_CATALOG).toHaveLength(15)
    const categories = MOBILE_CAPABILITY_CATALOG.reduce<Record<string, number>>((counts, item) => {
      counts[item.category] = (counts[item.category] ?? 0) + 1
      return counts
    }, {})
    expect(categories).toEqual({ inherent: 2, read: 4, write: 5, sensitive_read: 4 })
    expect(INHERENT_DEVICE_PERMISSIONS).toEqual(['device:read', 'device:revoke-self'])
    expect(
      MOBILE_CAPABILITY_CATALOG.filter((item) => !item.grantable).map((item) => item.id)
    ).toEqual(['device:read', 'device:revoke-self'])
    expect(new Set(MOBILE_CAPABILITIES).size).toBe(15)
    expect(MOBILE_CAPABILITY_CATALOG.every((item) => typeof item.label === 'string' && item.label.length > 0)).toBe(true)
  })

  it('新设备只自动获得两个固有能力；审批可选能力按目录稳定排序并拒绝未知能力', () => {
    expect(resolveGrantedCapabilities(undefined)).toEqual(['device:read', 'device:revoke-self'])
    expect(resolveGrantedCapabilities([])).toEqual(['device:read', 'device:revoke-self'])
    expect(resolveGrantedCapabilities(['device:read', 'device:revoke-self'])).toEqual([
      'device:read',
      'device:revoke-self'
    ])
    expect(
      resolveGrantedCapabilities(['tasks:update', 'tasks:read', 'evidence:read', 'tasks:read'])
    ).toEqual([
      'device:read',
      'device:revoke-self',
      'tasks:read',
      'tasks:update',
      'evidence:read'
    ])
    expectInvalid(() => resolveGrantedCapabilities(['tasks:write']))
    expectInvalid(() => resolveGrantedCapabilities(['workspace.read']))
    expectInvalid(() => resolveGrantedCapabilities(['admin']))
    expectInvalid(() => resolveGrantedCapabilities(['tasks:read', 42]))
    expectInvalid(() => resolveGrantedCapabilities('tasks:read'))
    expectInvalid(() => resolveGrantedCapabilities(Array.from({ length: 16 }, () => 'tasks:read')))
    expect(isMobileCapability('tasks:read')).toBe(true)
    expect(isMobileCapability('tasks:write')).toBe(false)
  })

  it('读写与敏感只读互不隐含；每项授权只覆盖自身能力，固有能力始终可用', () => {
    const readOnly = effectiveDeviceCapabilities(['tasks:read'])
    expect(readOnly).toEqual(['device:read', 'device:revoke-self', 'tasks:read'])
    expect(hasMobileCapability(readOnly, 'tasks:read')).toBe(true)
    expect(hasMobileCapability(readOnly, 'tasks:update')).toBe(false)
    expect(hasMobileCapability(readOnly, 'tasks:create')).toBe(false)
    expect(hasMobileCapability(readOnly, 'evidence:read')).toBe(false)
    expect(hasMobileCapability(readOnly, 'device:read')).toBe(true)
    expect(hasMobileCapability(readOnly, 'device:revoke-self')).toBe(true)

    const writer = effectiveDeviceCapabilities(['tasks:update'])
    expect(hasMobileCapability(writer, 'tasks:update')).toBe(true)
    expect(hasMobileCapability(writer, 'tasks:read')).toBe(false)
    expect(hasMobileCapability(writer, 'evidence:read')).toBe(false)

    const sensitive = effectiveDeviceCapabilities(['evidence:read', 'runs:read', 'gates:read', 'audit:read'])
    expect(hasMobileCapability(sensitive, 'evidence:read')).toBe(true)
    expect(hasMobileCapability(sensitive, 'tasks:read')).toBe(false)
    expect(hasMobileCapability(sensitive, 'tasks:update')).toBe(false)
    expect(capabilitiesSatisfied(sensitive, ['evidence:read', 'runs:read'])).toBe(true)
    expect(capabilitiesSatisfied(sensitive, ['evidence:read', 'tasks:read'])).toBe(false)
    expect(capabilitiesSatisfied(sensitive, [])).toBe(true)

    // 安全文件中的未知/历史权限不会扩权；目录外能力永远不被承认。
    const normalized = effectiveDeviceCapabilities(['unknown:admin', 'tasks:read', 'mobile:all', 'tasks:read'])
    expect(normalized).toEqual(['device:read', 'device:revoke-self', 'tasks:read'])
    expect(hasMobileCapability(normalized, 'unknown:admin' as never)).toBe(false)
    expect(hasMobileCapability([], 'tasks:read')).toBe(false)
    expect(hasMobileCapability([], 'device:read')).toBe(true)
  })

  it('WSS 通知仅按冻结事件表与对应能力放行，未知事件默认拒绝', () => {
    expect(MOBILE_EVENT_CAPABILITIES).toEqual({
      'task.changed': 'tasks:read',
      'issue.changed': 'issues:read',
      'evidence.changed': 'evidence:read',
      'git.changed': 'evidence:read',
      'cognitive.changed': 'runs:read',
      'delivery_gate.changed': 'gates:read',
      'dashboard.changed': 'dashboard:read',
      'activity.changed': 'activity:read'
    })
    const permissions = effectiveDeviceCapabilities(['tasks:read', 'evidence:read', 'dashboard:read'])
    expect(canReceiveMobileEvent(permissions, 'task.changed')).toBe(true)
    expect(canReceiveMobileEvent(permissions, 'evidence.changed')).toBe(true)
    expect(canReceiveMobileEvent(permissions, 'git.changed')).toBe(true)
    expect(canReceiveMobileEvent(permissions, 'dashboard.changed')).toBe(true)
    expect(canReceiveMobileEvent(permissions, 'issue.changed')).toBe(false)
    expect(canReceiveMobileEvent(permissions, 'cognitive.changed')).toBe(false)
    expect(canReceiveMobileEvent(permissions, 'delivery_gate.changed')).toBe(false)
    expect(canReceiveMobileEvent(permissions, 'activity.changed')).toBe(false)
    expect(canReceiveMobileEvent(permissions, 'task.changed.extra')).toBe(false)
    expect(canReceiveMobileEvent(permissions, 'constructor')).toBe(false)
    expect(canReceiveMobileEvent(permissions, '__proto__')).toBe(false)
    expect(canReceiveMobileEvent(effectiveDeviceCapabilities(['tasks:update']), 'task.changed')).toBe(false)
  })
})
