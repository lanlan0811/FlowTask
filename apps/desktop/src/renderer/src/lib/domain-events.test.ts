import { describe, expect, it, vi } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import type { QueryClient } from '@tanstack/react-query'
import {
  invalidateQueryFamilies,
  QUERY_FAMILY_SETS,
  queryPrefixesForEvent
} from './domain-events'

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
  it('删除整条风暴同时刷新风暴和任务来源，其他风暴更新不刷新任务', () => {
    expect(
      queryPrefixesForEvent({
        ...base,
        type: 'brainstorms.changed',
        action: 'brainstorm.delete'
      })
    ).toEqual(['brainstorms', 'brainstorm', 'logs', 'tasks', 'task'])
    expect(
      queryPrefixesForEvent({
        ...base,
        type: 'brainstorms.changed',
        action: 'brainstorm.update'
      })
    ).toEqual(['brainstorms', 'brainstorm', 'logs'])
    expect(QUERY_FAMILY_SETS.brainstormDelete).toContain('tasks')
  })
})

describe('写后定向失效', () => {
  it('任务写入只按任务族前缀失效且永不传空 queryKey', async () => {
    const calls: Array<{ queryKey: unknown[]; options: unknown }> = []
    const client = {
      invalidateQueries: vi.fn(async (filters: { queryKey: unknown[] }, options: unknown) => {
        calls.push({ queryKey: filters.queryKey, options })
      })
    } as unknown as QueryClient
    await invalidateQueryFamilies(client, QUERY_FAMILY_SETS.taskWrite)
    expect(calls.map((call) => call.queryKey)).toEqual([
      ['tasks'],
      ['task'],
      ['logs'],
      ['deliveryGate']
    ])
    expect(calls.every((call) => call.queryKey.length === 1)).toBe(true)
    expect(calls.every((call) => (call.options as { cancelRefetch?: boolean }).cancelRefetch === false)).toBe(true)
  })
})
