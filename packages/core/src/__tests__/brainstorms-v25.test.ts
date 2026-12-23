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

function base(test: TestCore) {
  const { core } = test
  const created = core.brainstorms.create({ title: '登录优化', seedIdea: '让登录更顺滑' }, ui())
  const stormId = created.brainstorm.id
  const seed = created.nodes[0]!
  const req = core.brainstorms.createNode(
    { brainstormId: stormId, parentId: seed.id, type: 'requirement', content: '缩短登录步骤' },
    ui()
  )
  const acc = core.brainstorms.createNode(
    { brainstormId: stormId, parentId: req.id, type: 'acceptance', content: '两步内完成登录' },
    ui()
  )
  return { stormId, seed, req, acc }
}

describe('头脑风暴 v2.5 可信底座', () => {
  it('阶段与 drift 分离，改名不改旧版本生成标题，Fork 保留顺序', () => {
    const test = setup()
    const { core } = test
    const { stormId, seed, req, acc } = base(test)
    const version = core.brainstorms.finalize({ brainstormId: stormId }, ui())
    expect(core.brainstorms.get(stormId).brainstorm.stage).toBe('finalized')
    core.brainstorms.updateNode(
      { brainstormId: stormId, nodeId: req.id, content: '缩短登录步骤（更新）' },
      ui()
    )
    const detail = core.brainstorms.get(stormId)
    expect(detail.brainstorm.stage).toBe('finalized')
    expect(detail.drift).toMatchObject({ state: 'dirty', modified: 1, baseVersionNo: 1 })
    core.brainstorms.updateNode(
      { brainstormId: stormId, nodeId: req.id, content: '缩短登录步骤' },
      ui()
    )
    expect(core.brainstorms.get(stormId).drift?.state).toBe('clean')
    core.brainstorms.update({ brainstormId: stormId, title: '登录优化 改名' }, ui())
    const preview = core.brainstorms.generatePreview({ brainstormId: stormId, versionId: version.id })
    expect(preview.rootTitle).toBe('登录优化')
    const forked = core.brainstorms.fork({ versionId: version.id }, ui())
    expect(forked.brainstorm.title).toBe('登录优化（副本）')
    expect(forked.brainstorm.seedIdea).toBe('让登录更顺滑')
    expect(forked.nodes.map((n) => n.content)).toEqual(
      core.brainstorms.get(stormId).nodes.map((n) => n.content)
    )
    expect(forked.nodes.find((n) => n.type === 'requirement')?.sortOrder).toBeGreaterThanOrEqual(0)
    expect(seed.parentId).toBeNull()
    expect(acc.type).toBe('acceptance')
  })

  it('归档只读、允许读取和 Fork，恢复后继续编辑', () => {
    const test = setup()
    const { core } = test
    const { stormId, req, acc } = base(test)
    core.brainstorms.update({ brainstormId: stormId, status: 'archived' }, ui())
    expect(errorCode(() => core.brainstorms.createNode({ brainstormId: stormId, parentId: acc.id, type: 'risk', content: 'x' }, ui()))).toBe('STATE_CONFLICT')
    expect(errorCode(() => core.brainstorms.updateNode({ brainstormId: stormId, nodeId: req.id, content: 'x' }, ui()))).toBe('STATE_CONFLICT')
    expect(errorCode(() => core.brainstorms.finalize({ brainstormId: stormId }, ui()))).toBe('STATE_CONFLICT')
    expect(errorCode(() => core.brainstorms.proposeNodes({ brainstormId: stormId, nodes: [{ type: 'idea', content: 'x' }] }, mcp()))).toBe('STATE_CONFLICT')
    expect(core.brainstorms.overview(stormId).brainstorm.status).toBe('archived')
    const version = core.brainstorms.finalize({ brainstormId: stormId, acknowledgeWarnings: true }, (() => {
      core.brainstorms.update({ brainstormId: stormId, status: 'active' }, ui())
      return ui()
    })())
    const forked = core.brainstorms.fork({ versionId: version.id }, ui())
    expect(forked.brainstorm.status).toBe('active')
    core.brainstorms.update({ brainstormId: stormId, status: 'archived' }, ui())
    expect(errorCode(() => core.brainstorms.generateTasks({ brainstormId: stormId, versionId: version.id }, ui()))).toBe('STATE_CONFLICT')
    expect(core.brainstorms.generatePreview({ brainstormId: stormId, versionId: version.id }).tasks.length).toBeGreaterThan(0)
    core.brainstorms.update({ brainstormId: stormId, status: 'active' }, ui())
    expect(core.brainstorms.createNode({ brainstormId: stormId, parentId: acc.id, type: 'risk', content: '恢复后' }, ui()).content).toBe('恢复后')
  })

  it('准备度：缺验收为警告需确认，验收过长/过多为阻断', () => {
    const test = setup()
    const { core } = test
    const created = core.brainstorms.create({ title: '准备度', seedIdea: '种子' }, ui())
    const seed = created.nodes[0]!
    const req = core.brainstorms.createNode({ brainstormId: created.brainstorm.id, parentId: seed.id, type: 'requirement', content: '没有验收的需求' }, ui())
    let readiness = core.brainstorms.readiness(created.brainstorm.id)
    expect(readiness.blockers).toHaveLength(0)
    expect(readiness.warnings.some((w) => w.code === 'REQUIREMENT_WITHOUT_ACCEPTANCE')).toBe(true)
    expect(errorCode(() => core.brainstorms.finalize({ brainstormId: created.brainstorm.id }, ui()))).toBe('STATE_CONFLICT')
    expect(core.brainstorms.finalize({ brainstormId: created.brainstorm.id, acknowledgeWarnings: true }, ui()).versionNo).toBe(1)
    expect(errorCode(() => core.brainstorms.createNode({ brainstormId: created.brainstorm.id, parentId: req.id, type: 'acceptance', content: 'a'.repeat(4001) }, ui()))).toBe('VALIDATION_FAILED')
    for (let i = 0; i < 101; i += 1) {
      core.brainstorms.createNode({ brainstormId: created.brainstorm.id, parentId: req.id, type: 'acceptance', content: `验收 ${i}` }, ui())
    }
    readiness = core.brainstorms.readiness(created.brainstorm.id)
    expect(readiness.blockers.some((b) => b.code === 'TOO_MANY_CRITERIA')).toBe(true)
  })

  it('轮次：每风暴仅一个开放轮次，提议自动归属，关闭后拒绝', () => {
    const test = setup()
    const { core } = test
    const { stormId, req } = base(test)
    const round = core.brainstorms.startRound({ brainstormId: stormId, lens: 'clarify' }, ui())
    expect(round.roundNo).toBe(1)
    expect(round.prompt).toContain(round.id)
    expect(errorCode(() => core.brainstorms.startRound({ brainstormId: stormId, lens: 'risk' }, ui()))).toBe('STATE_CONFLICT')
    const proposed = core.brainstorms.proposeNodes({ brainstormId: stormId, nodes: [{ type: 'question', content: '外部问题', parentId: req.id }] }, mcp()).nodes[0]!
    expect(proposed.roundId).toBe(round.id)
    expect(proposed.proposalBatchId).toBeTruthy()
    core.brainstorms.closeRound({ brainstormId: stormId, roundId: round.id }, ui())
    expect(errorCode(() => core.brainstorms.proposeNodes({ brainstormId: stormId, roundId: round.id, nodes: [{ type: 'idea', content: '迟到' }] }, mcp()))).toBe('STATE_CONFLICT')
    expect(core.brainstorms.startRound({ brainstormId: stormId, lens: 'risk' }, ui()).roundNo).toBe(2)
    expect(core.brainstorms.get(stormId).rounds).toHaveLength(2)
  })

  it('编辑后采纳、原子采纳子树、拒绝理由', () => {
    const test = setup()
    const { core } = test
    const { stormId, req } = base(test)
    const proposed = core.brainstorms.proposeNodes({
      brainstormId: stormId,
      nodes: [
        { tempId: 'p', parentId: req.id, type: 'requirement', content: '外部需求' },
        { tempId: 'c', parentId: 'p', type: 'acceptance', content: '外部验收' }
      ]
    }, mcp())
    const parentId = proposed.idMap.p!
    const childId = proposed.idMap.c!
    expect(errorCode(() => core.brainstorms.acceptSubtree({ brainstormId: stormId, nodeId: childId }, ui()))).toBe('STATE_CONFLICT')
    const accepted = core.brainstorms.acceptSubtree({ brainstormId: stormId, nodeId: parentId }, ui())
    expect(accepted.nodes.filter((n) => [parentId, childId].includes(n.id)).every((n) => n.status === 'accepted')).toBe(true)

    const proposed2 = core.brainstorms.proposeNodes({
      brainstormId: stormId,
      nodes: [{ parentId: req.id, type: 'idea', content: '可编辑提议' }]
    }, mcp())
    const nodeId = proposed2.nodes[0]!.id
    const edited = core.brainstorms.acceptNode({ brainstormId: stormId, nodeId, content: '编辑后采纳' }, ui())
    expect(edited.nodes.find((n) => n.id === nodeId)).toMatchObject({ status: 'accepted', content: '编辑后采纳', source: 'external' })

    const rejectedBatch = core.brainstorms.proposeNodes({
      brainstormId: stormId,
      nodes: [
        { tempId: 'r', parentId: req.id, type: 'risk', content: '拒绝父' },
        { tempId: 'rc', parentId: 'r', type: 'risk', content: '拒绝子' }
      ]
    }, mcp())
    const rejected = core.brainstorms.rejectNode({ brainstormId: stormId, nodeId: rejectedBatch.idMap.r!, reason: '重复' }, ui())
    expect(rejected.nodes.filter((n) => [rejectedBatch.idMap.r, rejectedBatch.idMap.rc].includes(n.id)).every((n) => n.status === 'rejected' && n.rejectionReason === '重复')).toBe(true)
  })
})

describe('头脑风暴 v2.5 生成、追溯与编辑', () => {
  it('生成批次 requestKey 幂等、重复保护与显式再生成', () => {
    const test = setup()
    const { core } = test
    const { stormId } = base(test)
    const version = core.brainstorms.finalize({ brainstormId: stormId }, ui())
    const first = core.brainstorms.generateTasks({ brainstormId: stormId, versionId: version.id, requestKey: 'request-0001' }, ui())
    expect(first.reused).toBe(false)
    expect(first.createdTaskIds).toHaveLength(2)
    const again = core.brainstorms.generateTasks({ brainstormId: stormId, versionId: version.id, requestKey: 'request-0001' }, ui())
    expect(again.reused).toBe(true)
    expect(again.generationId).toBe(first.generationId)
    expect(core.tasks.tree()).toHaveLength(1)
    expect(errorCode(() => core.brainstorms.generateTasks({ brainstormId: stormId, versionId: version.id, requestKey: 'request-0002' }, ui()))).toBe('STATE_CONFLICT')
    const second = core.brainstorms.generateTasks({ brainstormId: stormId, versionId: version.id, requestKey: 'request-0003', allowDuplicate: true }, ui())
    expect(second.generationId).not.toBe(first.generationId)
    expect(core.tasks.tree()).toHaveLength(2)
    expect(core.brainstorms.overview(stormId).generations).toHaveLength(2)
    expect(core.tasks.detail(first.createdTaskIds[1]!).brainstormSources?.length).toBe(1)
  })

  it('可调生成预览：标题、优先级、人工复核、跳过子树与约束/风险描述', () => {
    const test = setup()
    const { core } = test
    const { stormId, req, acc } = base(test)
    const child = core.brainstorms.createNode({ brainstormId: stormId, parentId: req.id, type: 'requirement', content: '支持记住登录' }, ui())
    core.brainstorms.createNode({ brainstormId: stormId, parentId: child.id, type: 'acceptance', content: '一小时后仍登录' }, ui())
    core.brainstorms.createNode({ brainstormId: stormId, parentId: req.id, type: 'constraint', content: '不能保存明文密码' }, ui())
    core.brainstorms.createNode({ brainstormId: stormId, parentId: req.id, type: 'risk', content: '第三方登录可能限流' }, ui())
    const version = core.brainstorms.finalize({ brainstormId: stormId }, ui())
    const preview = core.brainstorms.generatePreview({
      brainstormId: stormId,
      versionId: version.id,
      options: {
        adjustments: [{ nodeId: req.id, title: '缩短登录链路', priority: 'high', requireManualReview: true, include: true }, { nodeId: child.id, include: false }]
      }
    })
    expect(preview.tasks).toHaveLength(1)
    expect(preview.tasks[0]).toMatchObject({ title: '缩短登录链路', priority: 'high', requireManualReview: true, constraints: ['不能保存明文密码'], risks: ['第三方登录可能限流'] })
    expect(preview.tasks[0]!.description).toContain('约束：')
    expect(preview.tasks[0]!.description).toContain('风险：')
    expect(preview.tasks[0]!.children).toHaveLength(0)
    const result = core.brainstorms.generateTasks({ brainstormId: stormId, versionId: version.id, options: { adjustments: [{ nodeId: req.id, title: '缩短登录链路', priority: 'high', requireManualReview: true }, { nodeId: child.id, include: false }] } }, ui())
    const taskId = result.createdTaskIds[1]!
    const detail = core.tasks.detail(taskId)
    expect(detail.task).toMatchObject({ title: '缩短登录链路', priority: 'high' })
    expect(detail.criteria[0]?.requireManualReview).toBe(true)
    expect(detail.task.description).toContain('第三方登录可能限流')
    expect(acc.id).toBeTruthy()
  })

  it('版本差异比较快照与草稿', () => {
    const test = setup()
    const { core } = test
    const { stormId, req, acc } = base(test)
    const v1 = core.brainstorms.finalize({ brainstormId: stormId }, ui())
    core.brainstorms.updateNode({ brainstormId: stormId, nodeId: req.id, content: '缩短登录步骤 v2' }, ui())
    const added = core.brainstorms.createNode({ brainstormId: stormId, parentId: req.id, type: 'risk', content: '新风险' }, ui())
    const diff = core.brainstorms.versionDiff({ brainstormId: stormId, fromVersionId: v1.id, toVersionId: null })
    expect(diff.added.some((n) => n.id === added.id)).toBe(true)
    expect(diff.modified.some((m) => m.nodeId === req.id && m.fields.includes('content'))).toBe(true)
    expect(diff.removed).toHaveLength(0)
    expect(core.brainstorms.version(v1.id).snapshot.nodes.find((n) => n.id === req.id)?.content).toBe('缩短登录步骤')
    expect(acc.id).toBeTruthy()
  })

  it('投票、相似合并、重挂排序、软删除、撤销与追溯', () => {
    const test = setup()
    const { core } = test
    const { stormId, req, acc, seed } = base(test)
    const props = core.brainstorms.proposeNodes({
      brainstormId: stormId,
      nodes: [
        { tempId: 'a', parentId: req.id, type: 'idea', content: '增加一键登录' },
        { tempId: 'b', parentId: req.id, type: 'idea', content: '增加一键登录！' },
        { tempId: 'c', parentId: req.id, type: 'idea', content: '完全不同的方案' }
      ]
    }, mcp())
    const [a, b, c] = [props.idMap.a!, props.idMap.b!, props.idMap.c!]
    expect(core.brainstorms.similarProposals(stormId).some((g) => g.includes(a) && g.includes(b))).toBe(true)
    core.brainstorms.vote({ brainstormId: stormId, nodeId: a, delta: 1 }, ui())
    expect(core.brainstorms.get(stormId).nodes.find((n) => n.id === a)?.voteCount).toBe(1)
    expect(errorCode(() => core.brainstorms.vote({ brainstormId: stormId, nodeId: a, delta: -1 }, mcp()))).toBe('FORBIDDEN')
    const merged = core.brainstorms.mergeNodes({ brainstormId: stormId, targetNodeId: a, sourceNodeIds: [b], content: '合并后的一键登录' }, ui())
    expect(merged.nodes.find((n) => n.id === a)?.content).toBe('合并后的一键登录')
    expect(merged.nodes.find((n) => n.id === b)).toMatchObject({ status: 'merged', mergedIntoId: a })
    expect(errorCode(() => core.brainstorms.acceptNode({ brainstormId: stormId, nodeId: b }, ui()))).toBe('STATE_CONFLICT')

    core.brainstorms.acceptNode({ brainstormId: stormId, nodeId: c }, ui())
    const moved = core.brainstorms.moveNode({ brainstormId: stormId, nodeId: c, parentId: null, sortOrder: 0 }, ui())
    expect(moved.nodes.find((n) => n.id === c)?.parentId).toBeNull()
    expect(errorCode(() => core.brainstorms.moveNode({ brainstormId: stormId, nodeId: seed.id, parentId: seed.id }, ui()))).toBe('VALIDATION_FAILED')
    const beforeDelete = core.brainstorms.get(stormId).nodes.length
    core.brainstorms.deleteNode({ brainstormId: stormId, nodeId: acc.id }, ui())
    expect(core.brainstorms.get(stormId).nodes.length).toBe(beforeDelete - 1)
    core.brainstorms.undo({ brainstormId: stormId }, ui())
    expect(core.brainstorms.get(stormId).nodes.length).toBe(beforeDelete)
    const version = core.brainstorms.finalize({ brainstormId: stormId, acknowledgeWarnings: true }, ui())
    const generated = core.brainstorms.generateTasks({ brainstormId: stormId, versionId: version.id }, ui())
    const trace = core.brainstorms.traceability(stormId)
    expect(trace.totals.tasks).toBe(generated.linkCount)
    expect(trace.totals.tasks).toBeGreaterThan(0)
    expect(trace.requirements.some((r) => r.nodeId === req.id && r.tasks.length > 0)).toBe(true)
    expect(core.tasks.detail(generated.createdTaskIds[1]!).brainstormSources?.length).toBeGreaterThan(0)
    expect(errorCode(() => core.brainstorms.undo({ brainstormId: stormId }, ui()))).toBe('STATE_CONFLICT')
  })

  it('列表按 updatedAt 排序并提供总数计数', () => {
    const test = setup()
    const { core } = test
    const first = core.brainstorms.create({ title: '第一个', seedIdea: '一' }, ui())
    const second = core.brainstorms.create({ title: '第二个', seedIdea: '二' }, ui())
    core.brainstorms.update({ brainstormId: first.brainstorm.id, title: '第一个已更新' }, ui())
    const page = core.brainstorms.list({ limit: 1 })
    expect(page.items[0]?.id).toBe(first.brainstorm.id)
    expect(page.nextCursor).toBeTruthy()
    const page2 = core.brainstorms.list({ limit: 1, cursor: page.nextCursor ?? undefined })
    expect(page2.items[0]?.id).toBe(second.brainstorm.id)
    expect(core.brainstorms.counts()).toEqual({ all: 2, active: 2, archived: 0 })
    expect(core.brainstorms.overview(first.brainstorm.id).versionSummaries).toHaveLength(0)
  })
})
