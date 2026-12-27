import { afterEach, describe, expect, it } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import { createTestCore, errorCode, mcp, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('外部 AI 经 MCP 根据用户种子新建头脑风暴', () => {
  it('创建 active/idea 风暴与用户种子根节点，并按真实外部来源审计和广播', () => {
    const test = setup()
    const { core } = test
    const events: DomainEvent[] = []
    core.onDomainEvent((event) => events.push(event))

    const detail = core.brainstorms.createFromExternal(
      { title: '  离线整理  ', seedIdea: '  希望断网时也能按主题整理笔记  ' },
      mcp('external-ai')
    )

    expect(detail.brainstorm).toMatchObject({
      title: '离线整理',
      seedIdea: '希望断网时也能按主题整理笔记',
      stage: 'idea',
      status: 'active'
    })
    expect(detail.nodes).toHaveLength(1)
    expect(detail.nodes[0]).toMatchObject({
      parentId: null,
      type: 'idea',
      content: '希望断网时也能按主题整理笔记',
      status: 'accepted',
      source: 'user'
    })
    const audit = core.logs.audit({
      action: 'brainstorm.create',
      entityId: detail.brainstorm.id,
      limit: 1
    }).items[0]
    expect(audit).toMatchObject({
      source: 'mcp',
      actor: 'external-ai',
      entityType: 'brainstorm'
    })
    expect(audit?.summary).toContain('离线整理')
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'brainstorms.changed',
        action: 'brainstorm.create',
        source: 'mcp',
        entityId: detail.brainstorm.id
      })
    )
  })

  it('外部入口拒绝界面来源，界面创建入口保持仅界面可用且空值仍被校验', () => {
    const test = setup()
    const { core } = test

    expect(
      errorCode(() =>
        core.brainstorms.createFromExternal({ title: '错位入口', seedIdea: '种子' }, ui())
      )
    ).toBe('FORBIDDEN')
    expect(
      errorCode(() =>
        core.brainstorms.create({ title: '界面入口', seedIdea: '种子' }, mcp())
      )
    ).toBe('FORBIDDEN')
    expect(
      errorCode(() =>
        core.brainstorms.createFromExternal({ title: '   ', seedIdea: '种子' }, mcp())
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        core.brainstorms.createFromExternal({ title: '标题', seedIdea: '   ' }, mcp())
      )
    ).toBe('VALIDATION_FAILED')
  })
})
