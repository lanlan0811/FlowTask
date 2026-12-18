import { afterEach, describe, expect, it } from 'vitest'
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

function buildStorm(test: TestCore) {
  const { core } = test
  const detail = core.brainstorms.create({ title: '登录优化', seedIdea: '让登录流程更顺滑' }, ui())
  const stormId = detail.brainstorm.id
  const seed = detail.nodes[0]!
  const req1 = core.brainstorms.createNode(
    { brainstormId: stormId, parentId: seed.id, type: 'requirement', content: '缩短登录步骤' },
    ui()
  )
  const acc1 = core.brainstorms.createNode(
    { brainstormId: stormId, parentId: req1.id, type: 'acceptance', content: '两步内完成登录' },
    ui()
  )
  const req2 = core.brainstorms.createNode(
    { brainstormId: stormId, parentId: req1.id, type: 'requirement', content: '支持记住登录状态' },
    ui()
  )
  const acc2 = core.brainstorms.createNode(
    { brainstormId: stormId, parentId: req2.id, type: 'acceptance', content: '一小时后仍保持登录' },
    ui()
  )
  return { stormId, seed, req1, acc1, req2, acc2 }
}

describe('头脑风暴提议、定稿与生成任务', () => {
  it('外部只能提议；父节点未采纳时不能采纳；拒绝级联拒绝提议后代', () => {
    const test = setup()
    const { core } = test
    const { stormId, req1 } = buildStorm(test)
    const proposed = core.brainstorms.proposeNodes(
      {
        brainstormId: stormId,
        nodes: [
          { tempId: 'parent', parentId: req1.id, type: 'requirement', content: '外部需求' },
          { tempId: 'child', parentId: 'parent', type: 'acceptance', content: '外部验收' }
        ]
      },
      mcp()
    )
    expect(proposed.nodes).toHaveLength(2)
    expect(proposed.nodes.every((node) => node.status === 'proposed' && node.source === 'external')).toBe(true)
    const parentId = proposed.idMap.parent!
    const childId = proposed.idMap.child!
    expect(proposed.nodes[0]!.parentId).toBe(req1.id)
    expect(proposed.nodes[1]!.parentId).toBe(parentId)

    expect(
      errorCode(() =>
        core.brainstorms.acceptNode({ brainstormId: stormId, nodeId: childId }, ui())
      )
    ).toBe('STATE_CONFLICT')
    expect(
      errorCode(() =>
        core.brainstorms.acceptNode({ brainstormId: stormId, nodeId: parentId }, mcp())
      )
    ).toBe('FORBIDDEN')

    const rejected = core.brainstorms.rejectNode({ brainstormId: stormId, nodeId: parentId }, ui())
    expect(rejected.nodes.find((node) => node.id === parentId)!.status).toBe('rejected')
    expect(rejected.nodes.find((node) => node.id === childId)!.status).toBe('rejected')

    const proposed2 = core.brainstorms.proposeNodes(
      {
        brainstormId: stormId,
        nodes: [{ tempId: 'solo', parentId: req1.id, type: 'risk', content: '外部风险' }]
      },
      mcp()
    )
    const accepted = core.brainstorms.acceptNode(
      { brainstormId: stormId, nodeId: proposed2.idMap.solo! },
      ui()
    )
    expect(accepted.nodes.find((node) => node.id === proposed2.idMap.solo)!.status).toBe('accepted')
    expect(
      errorCode(() =>
        core.brainstorms.createNode(
          { brainstormId: stormId, parentId: parentId, type: 'answer', content: '挂在被拒绝节点下' },
          ui()
        )
      )
    ).toBe('STATE_CONFLICT')
  })

  it('定稿要求至少一个已采纳需求，并生成不可变版本快照', () => {
    const test = setup()
    const { core } = test
    const fresh = core.brainstorms.create({ title: '空风暴', seedIdea: '种子' }, ui())
    expect(
      errorCode(() =>
        core.brainstorms.finalize({ brainstormId: fresh.brainstorm.id }, ui())
      )
    ).toBe('VALIDATION_FAILED')

    const { stormId } = buildStorm(test)
    expect(
      errorCode(() => core.brainstorms.finalize({ brainstormId: stormId }, mcp()))
    ).toBe('FORBIDDEN')
    const version = core.brainstorms.finalize(
      { brainstormId: stormId, note: '第一版' },
      ui()
    )
    expect(version.versionNo).toBe(1)
    expect(version.snapshot.nodes.length).toBeGreaterThanOrEqual(5)
    expect(version.note).toBe('第一版')
    const detail = core.brainstorms.get(stormId)
    expect(detail.brainstorm.stage).toBe('finalized')
    expect(detail.versions).toHaveLength(1)

    const version2 = core.brainstorms.finalize(
      { brainstormId: stormId, note: '第二版' },
      ui()
    )
    expect(version2.versionNo).toBe(2)
    expect(core.brainstorms.get(stormId).versions).toHaveLength(2)
  })

  it('生成任务按已采纳需求嵌套、验收节点变为标准，其他节点忽略并可挂现有父任务', () => {
    const test = setup()
    const { core } = test
    const { stormId, req1, req2 } = buildStorm(test)
    const version = core.brainstorms.finalize({ brainstormId: stormId }, ui())

    const preview = core.brainstorms.generatePreview({
      brainstormId: stormId,
      versionId: version.id
    })
    expect(preview.mode).toBe('new_root')
    expect(preview.rootTitle).toBe('登录优化')
    expect(preview.tasks).toHaveLength(1)
    expect(preview.tasks[0]!.title).toBe('缩短登录步骤')
    expect(preview.tasks[0]!.criteria).toEqual(['两步内完成登录'])
    expect(preview.tasks[0]!.children).toHaveLength(1)
    expect(preview.tasks[0]!.children[0]!.title).toBe('支持记住登录状态')
    expect(preview.tasks[0]!.children[0]!.criteria).toEqual(['一小时后仍保持登录'])
    expect(preview.ignoredNodeCount).toBe(1) // 种子想法节点

    const result = core.brainstorms.generateTasks(
      { brainstormId: stormId, versionId: version.id },
      ui()
    )
    expect(result.rootTaskIds).toHaveLength(1)
    expect(result.createdTaskIds).toHaveLength(3)
    expect(result.linkCount).toBe(2)
    const tree = core.tasks.tree()
    const wrapper = tree.find((node) => node.id === result.rootTaskIds[0])!
    expect(wrapper.title).toBe('登录优化')
    expect(wrapper.children).toHaveLength(1)
    const reqTask = wrapper.children[0]!
    expect(reqTask.title).toBe('缩短登录步骤')
    expect(reqTask.status).toBe('pending')
    expect(core.tasks.detail(reqTask.id).criteria.map((criterion) => criterion.content)).toEqual(['两步内完成登录'])
    expect(reqTask.children[0]!.title).toBe('支持记住登录状态')
    expect(core.tasks.detail(reqTask.children[0]!.id).criteria.map((criterion) => criterion.content)).toEqual([
      '一小时后仍保持登录'
    ])
    expect(core.tasks.detail(wrapper.id).issues).toHaveLength(0)
    const detail = core.brainstorms.get(stormId)
    expect(detail.links).toHaveLength(2)
    expect(detail.links.map((link) => link.nodeId).sort()).toEqual([req1.id, req2.id].sort())
    const audit = core.logs.audit({ action: 'brainstorm.generate_tasks', limit: 1 }).items[0]!
    expect(audit.rollbackable).toBe(true)

    const existingParent = core.tasks.create({ title: '现有父任务' }, ui())
    const attached = core.brainstorms.generateTasks(
      { brainstormId: stormId, versionId: version.id, parentTaskId: existingParent.id },
      ui()
    )
    expect(attached.rootTaskIds).toHaveLength(1)
    expect(attached.createdTaskIds).toHaveLength(2)
    expect(core.tasks.detail(existingParent.id).children[0]!.title).toBe('缩短登录步骤')
  })

  it('可从版本 fork 新风暴并重映射节点 ID，外部不能生成任务', () => {
    const test = setup()
    const { core } = test
    const { stormId } = buildStorm(test)
    const version = core.brainstorms.finalize({ brainstormId: stormId }, ui())
    const original = core.brainstorms.get(stormId)
    expect(
      errorCode(() =>
        core.brainstorms.generateTasks(
          { brainstormId: stormId, versionId: version.id },
          mcp()
        )
      )
    ).toBe('FORBIDDEN')

    const forked = core.brainstorms.fork({ versionId: version.id }, ui())
    expect(forked.brainstorm.forkedFromVersionId).toBe(version.id)
    expect(forked.brainstorm.stage).toBe('structure')
    expect(forked.nodes).toHaveLength(original.nodes.length)
    const oldIds = new Set(original.nodes.map((node) => node.id))
    expect(forked.nodes.every((node) => !oldIds.has(node.id))).toBe(true)
    const forkedSeed = forked.nodes.find((node) => node.parentId === null)!
    expect(forked.nodes.filter((node) => node.parentId === forkedSeed.id)).toHaveLength(1)
  })
})
