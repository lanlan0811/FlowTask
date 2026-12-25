import { afterEach, describe, expect, it } from 'vitest'
import { createTestCore, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

describe('审计列表 summaryOnly', () => {
  it('列表不携带 before/after，详情与回滚预览按需读取完整快照', () => {
    const { core } = setup()
    const task = core.tasks.create({ title: '摘要模式' }, ui())
    core.tasks.update({ taskId: task.id, title: '摘要模式-改动' }, ui())
    const full = core.logs.audit({ action: 'task.update', limit: 1 }).items[0]!
    expect(full.before).not.toBeNull()
    expect(full.after).not.toBeNull()

    const summary = core.logs.audit({
      action: 'task.update',
      limit: 1,
      summaryOnly: true
    }).items[0]!
    expect(summary.id).toBe(full.id)
    expect(summary.summary).toBe(full.summary)
    expect(summary.before).toBeNull()
    expect(summary.after).toBeNull()
    expect(summary.rollbackable).toBe(true)

    const detail = core.logs.auditDetail(summary.id)
    expect(detail.before).toEqual(full.before)
    expect(detail.after).toEqual(full.after)
    expect(core.logs.previewRollback(summary.id).canRollback).toBe(true)
  })

  it('from/to 时间过滤仍然生效', () => {
    const { core } = setup()
    core.tasks.create({ title: '时间过滤' }, ui())
    const logs = core.logs.audit({ limit: 10 }).items
    expect(logs.length).toBeGreaterThan(0)
    const future = new Date(Date.now() + 60 * 60_000).toISOString()
    expect(core.logs.audit({ limit: 10, from: future }).items).toHaveLength(0)
    expect(core.logs.audit({ limit: 10, to: future }).items.length).toBeGreaterThan(0)
  })
})
