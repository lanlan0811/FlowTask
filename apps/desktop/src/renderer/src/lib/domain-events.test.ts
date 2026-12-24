import { describe, expect, it } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import { queryPrefixesForEvent } from './domain-events'

const base: Omit<DomainEvent, 'type'> = {
  id: 'event-1',
  action: 'test',
  source: 'mcp',
  createdAt: '2026-01-01T00:00:00.000Z'
}

describe('领域事件到查询族的映射', () => {
  it('任务写入只刷新任务/日志/门禁相关查询，不刷新外观与设置', () => {
    const prefixes = queryPrefixesForEvent({ ...base, type: 'tasks.changed' })
    expect(prefixes).toContain('tasks')
    expect(prefixes).toContain('task')
    expect(prefixes).not.toContain('appearance')
    expect(prefixes).not.toContain('settings')
    expect(prefixes).not.toContain('cognitive')
  })
  it('外观设置事件刷新 settings 与 appearance，不刷新任务', () => {
    expect(queryPrefixesForEvent({ ...base, type: 'settings.changed' })).toEqual(['settings', 'appearance'])
  })
  it('未知事件只回退到任务族，绝不返回整库刷新', () => {
    const prefixes = queryPrefixesForEvent({ ...base, type: 'unknown.family' as DomainEvent['type'] })
    expect(prefixes).toEqual(['tasks', 'task'])
  })
})
