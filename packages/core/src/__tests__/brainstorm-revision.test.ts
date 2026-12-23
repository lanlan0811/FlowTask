import { afterEach, describe, expect, it } from 'vitest'
import { createTestCore, errorCode, mcp, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
function setup(): TestCore {
  const test = createTestCore({ autoRevision: false })
  cleanups.push(test.cleanup)
  return test
}
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function revisionOf(test: TestCore, brainstormId: string): number {
  return test.core.brainstorms.overview(brainstormId).brainstorm.revision
}

function conflictCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (error) {
    return (error as { details?: { code?: string } }).details?.code
  }
  return undefined
}

function base(test: TestCore) {
  const { core } = test
  const created = core.brainstorms.create({ title: '修订测试', seedIdea: '种子' }, ui())
  const stormId = created.brainstorm.id
  expect(created.brainstorm.revision).toBe(0)
  const seed = created.nodes[0]!
  const req = core.brainstorms.createNode(
    {
      brainstormId: stormId,
      parentId: seed.id,
      type: 'requirement',
      content: '需求',
      expectedRevision: 0
    },
    ui()
  )
  const acc = core.brainstorms.createNode(
    {
      brainstormId: stormId,
      parentId: req.id,
      type: 'acceptance',
      content: '验收',
      expectedRevision: 1
    },
    ui()
  )
  expect(revisionOf(test, stormId)).toBe(2)
  return { stormId, seed, req, acc }
}

describe('头脑风暴修订与乐观并发', () => {
  it('缺失或过期修订被拒绝且不写入、不涨修订', () => {
    const test = setup()
    const { core } = test
    const created = core.brainstorms.create({ title: '并发', seedIdea: '种子' }, ui())
    const id = created.brainstorm.id
    const seed = created.nodes[0]!
    expect(revisionOf(test, id)).toBe(0)

    expect(
      errorCode(() =>
        core.brainstorms.createNode({ brainstormId: id, parentId: seed.id, type: 'idea', content: '缺令牌' }, ui())
      )
    ).toBe('STATE_CONFLICT')
    expect(core.brainstorms.get(id).nodes).toHaveLength(1)
    expect(revisionOf(test, id)).toBe(0)

    expect(
      conflictCode(() =>
        core.brainstorms.createNode(
          {
            brainstormId: id,
            parentId: seed.id,
            type: 'idea',
            content: '过期令牌',
            expectedRevision: 99
          },
          ui()
        )
      )
    ).toBe('BRAINSTORM_REVISION_CONFLICT')
    expect(core.brainstorms.get(id).nodes).toHaveLength(1)
    expect(revisionOf(test, id)).toBe(0)

    const node = core.brainstorms.createNode(
      {
        brainstormId: id,
        parentId: seed.id,
        type: 'idea',
        content: '有效写入',
        expectedRevision: 0
      },
      ui()
    )
    expect(revisionOf(test, id)).toBe(1)
    expect(
      conflictCode(() =>
        core.brainstorms.updateNode(
          {
            brainstormId: id,
            nodeId: node.id,
            content: '旧界面覆盖',
            expectedRevision: 0
          },
          ui()
        )
      )
    ).toBe('BRAINSTORM_REVISION_CONFLICT')
    const detail = core.brainstorms.get(id)
    expect(detail.nodes.find((item) => item.id === node.id)?.content).toBe('有效写入')
    expect(revisionOf(test, id)).toBe(1)
    expect(
      errorCode(() =>
        core.brainstorms.proposeNodes(
          { brainstormId: id, nodes: [{ type: 'idea', content: '界面不能走外部提议' }] },
          ui()
        )
      )
    ).toBe('FORBIDDEN')
    expect(revisionOf(test, id)).toBe(1)
  })

  it('更新、提议、审阅、轮次、定稿、生成与归档都推进修订；复用批次不推进', () => {
    const test = setup()
    const { core } = test
    const { stormId, seed, req } = base(test)
    let before = revisionOf(test, stormId)
    core.brainstorms.update({ brainstormId: stormId, expectedRevision: before, title: '改标题' }, ui())
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    core.brainstorms.startRound({ brainstormId: stormId, expectedRevision: before, lens: 'diverge' }, ui())
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    const proposed = core.brainstorms.proposeNodes(
      {
        brainstormId: stormId,
        nodes: [
          { type: 'requirement', content: '外部需求 A', parentId: seed.id },
          { type: 'requirement', content: '外部需求 B', parentId: seed.id },
          { type: 'requirement', content: '外部需求 C', parentId: seed.id }
        ]
      },
      mcp()
    ).nodes
    const [a, b, c] = proposed
    expect(a && b && c).toBeTruthy()
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    core.brainstorms.acceptNode(
      { brainstormId: stormId, nodeId: a!.id, expectedRevision: before },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    core.brainstorms.vote({ brainstormId: stormId, nodeId: a!.id, delta: 1, expectedRevision: before }, ui())
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    core.brainstorms.mergeNodes(
      {
        brainstormId: stormId,
        expectedRevision: before,
        targetNodeId: b!.id,
        sourceNodeIds: [c!.id],
        content: '合并后的需求'
      },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    const roundId = core.brainstorms.get(stormId).rounds?.[0]?.id
    expect(roundId).toBeTruthy()
    core.brainstorms.closeRound(
      { brainstormId: stormId, roundId: roundId!, expectedRevision: before },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    core.brainstorms.updateNode(
      { brainstormId: stormId, nodeId: req.id, content: '需求已修订', expectedRevision: before },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    const version = core.brainstorms.finalize(
      { brainstormId: stormId, expectedRevision: before, acknowledgeWarnings: true },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)
    expect(core.brainstorms.overview(stormId).drift.state).toBe('clean')
    expect('revision' in version.snapshot.brainstorm).toBe(false)

    before = revisionOf(test, stormId)
    const generated = core.brainstorms.generateTasks(
      {
        brainstormId: stormId,
        expectedRevision: before,
        versionId: version.id,
        requestKey: 'revision-generation-key'
      },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)
    const reused = core.brainstorms.generateTasks(
      {
        brainstormId: stormId,
        expectedRevision: before + 1,
        versionId: version.id,
        requestKey: 'revision-generation-key'
      },
      ui()
    )
    expect(reused.reused).toBe(true)
    expect(reused.generationId).toBe(generated.generationId)
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    core.brainstorms.update({ brainstormId: stormId, expectedRevision: before, title: '定稿后改名' }, ui())
    expect(revisionOf(test, stormId)).toBe(before + 1)
    expect(core.brainstorms.overview(stormId).drift.state).toBe('clean')

    before = revisionOf(test, stormId)
    core.brainstorms.update({ brainstormId: stormId, expectedRevision: before, status: 'archived' }, ui())
    expect(revisionOf(test, stormId)).toBe(before + 1)
    const archivedRevision = revisionOf(test, stormId)
    expect(
      errorCode(() =>
        core.brainstorms.createNode(
          {
            brainstormId: stormId,
            parentId: seed.id,
            type: 'idea',
            content: '归档写入',
            expectedRevision: archivedRevision
          },
          ui()
        )
      )
    ).toBe('STATE_CONFLICT')
    expect(revisionOf(test, stormId)).toBe(archivedRevision)
    core.brainstorms.update(
      { brainstormId: stormId, expectedRevision: archivedRevision, status: 'active' },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(archivedRevision + 1)
  })

  it('采纳子树、移动、删除、撤销与 Fork 的修订语义', () => {
    const test = setup()
    const { core } = test
    const { stormId, seed, req, acc } = base(test)

    let before = revisionOf(test, stormId)
    const subtree = core.brainstorms.proposeNodes(
      {
        brainstormId: stormId,
        nodes: [
          { type: 'idea', content: '子树父节点', parentId: seed.id, tempId: 'parent' },
          { type: 'acceptance', content: '子树子节点', parentId: 'parent', tempId: 'child' }
        ]
      },
      mcp()
    ).nodes
    expect(revisionOf(test, stormId)).toBe(before + 1)
    before = revisionOf(test, stormId)
    const accepted = core.brainstorms.acceptSubtree(
      { brainstormId: stormId, nodeId: subtree[0]!.id, expectedRevision: before },
      ui()
    )
    expect(accepted.nodes.filter((node) => subtree.some((item) => item.id === node.id)).every((node) => node.status === 'accepted')).toBe(true)
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    core.brainstorms.moveNode(
      { brainstormId: stormId, nodeId: acc.id, parentId: seed.id, expectedRevision: before },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)
    before = revisionOf(test, stormId)
    core.brainstorms.deleteNode({ brainstormId: stormId, nodeId: acc.id, expectedRevision: before }, ui())
    expect(core.brainstorms.get(stormId).nodes.some((node) => node.id === acc.id)).toBe(false)
    expect(revisionOf(test, stormId)).toBe(before + 1)
    before = revisionOf(test, stormId)
    core.brainstorms.undo({ brainstormId: stormId, expectedRevision: before }, ui())
    expect(core.brainstorms.get(stormId).nodes.some((node) => node.id === acc.id)).toBe(true)
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    const rejected = core.brainstorms.proposeNodes(
      { brainstormId: stormId, nodes: [{ type: 'question', content: '待拒绝', parentId: req.id }] },
      mcp()
    ).nodes[0]!
    expect(revisionOf(test, stormId)).toBe(before + 1)
    before = revisionOf(test, stormId)
    core.brainstorms.rejectNode(
      { brainstormId: stormId, nodeId: rejected.id, expectedRevision: before, reason: '不采用' },
      ui()
    )
    expect(revisionOf(test, stormId)).toBe(before + 1)

    before = revisionOf(test, stormId)
    const version = core.brainstorms.finalize(
      { brainstormId: stormId, expectedRevision: before, acknowledgeWarnings: true },
      ui()
    )
    const afterFinalize = revisionOf(test, stormId)
    const forked = core.brainstorms.fork({ versionId: version.id }, ui())
    expect(forked.brainstorm.revision).toBe(0)
    expect(revisionOf(test, stormId)).toBe(afterFinalize)
  })
})
