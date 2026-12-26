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

function generatedStorm(test: TestCore, title: string) {
  const { core } = test
  const created = core.brainstorms.create({ title, seedIdea: `${title}种子` }, ui())
  const id = created.brainstorm.id
  const seed = created.nodes[0]!
  const requirement = core.brainstorms.createNode(
    { brainstormId: id, parentId: seed.id, type: 'requirement', content: `${title}需求` },
    ui()
  )
  core.brainstorms.createNode(
    { brainstormId: id, parentId: requirement.id, type: 'acceptance', content: `${title}验收` },
    ui()
  )
  const version = core.brainstorms.finalize({ brainstormId: id, acknowledgeWarnings: true }, ui())
  const generated = core.brainstorms.generateTasks({ brainstormId: id, versionId: version.id }, ui())
  return { id, versionId: version.id, generated }
}

describe('头脑风暴整条软删除', () => {
  it('进行中整条删除后隐藏、阻止迟到写入，并保留任务来源与历史行', () => {
    const test = setup()
    const { core } = test
    const { id, versionId, generated } = generatedStorm(test, '可删除风暴')
    const live = core.brainstorms.get(id)
    expect(live.nodes.length).toBeGreaterThan(1)
    const revision = live.brainstorm.revision

    expect(
      errorCode(() =>
        core.brainstorms.deleteStorm({ brainstormId: id, expectedRevision: revision }, mcp())
      )
    ).toBe('FORBIDDEN')
    expect(
      errorCode(() =>
        core.brainstorms.deleteStorm({ brainstormId: id, expectedRevision: revision - 1 }, ui())
      )
    ).toBe('STATE_CONFLICT')
    expect(core.brainstorms.get(id).brainstorm.title).toBe('可删除风暴')

    const deleted = core.brainstorms.deleteStorm(
      { brainstormId: id, expectedRevision: revision },
      ui('delete-test')
    )
    expect(deleted).toMatchObject({ id })
    expect(Date.parse(deleted.deletedAt)).not.toBeNaN()

    expect(core.brainstorms.list().items.map((item) => item.id)).not.toContain(id)
    expect(core.brainstorms.counts()).toEqual({ all: 0, active: 0, archived: 0 })
    expect(errorCode(() => core.brainstorms.get(id))).toBe('NOT_FOUND')
    expect(errorCode(() => core.brainstorms.overview(id))).toBe('NOT_FOUND')
    expect(errorCode(() => core.brainstorms.readiness(id))).toBe('NOT_FOUND')
    expect(errorCode(() => core.brainstorms.traceability(id))).toBe('NOT_FOUND')
    expect(errorCode(() => core.brainstorms.similarProposals(id))).toBe('NOT_FOUND')
    expect(errorCode(() => core.brainstorms.version(versionId))).toBe('NOT_FOUND')
    expect(
      errorCode(() =>
        core.brainstorms.deleteStorm({ brainstormId: id, expectedRevision: revision + 1 }, ui())
      )
    ).toBe('NOT_FOUND')
    expect(
      errorCode(() =>
        core.brainstorms.proposeNodes(
          { brainstormId: id, nodes: [{ type: 'idea', content: '迟到提议不能复活' }] },
          mcp()
        )
      )
    ).toBe('NOT_FOUND')
    expect(
      errorCode(() =>
        core.brainstorms.createNode(
          { brainstormId: id, parentId: null, type: 'idea', content: '迟到节点' },
          ui()
        )
      )
    ).toBe('NOT_FOUND')

    const rows = (table: string) =>
      (core.sqlite.prepare(`SELECT count(*) AS count FROM ${table} WHERE brainstorm_id = ?`).get(id) as {
        count: number
      }).count
    expect(rows('brainstorm_nodes')).toBeGreaterThan(0)
    expect(rows('brainstorm_versions')).toBe(1)
    expect(rows('brainstorm_task_links')).toBe(generated.linkCount)
    expect(rows('brainstorm_generations')).toBe(1)

    const sources = generated.createdTaskIds
      .flatMap((taskId) => core.tasks.detail(taskId).brainstormSources ?? [])
      .filter((source) => source.brainstormId === id)
    expect(sources.length).toBeGreaterThan(0)
    expect(sources.every((source) => source.brainstormDeletedAt === deleted.deletedAt)).toBe(true)
    expect(generated.createdTaskIds.every((taskId) => core.tasks.detail(taskId).task.id === taskId)).toBe(true)

    const audit = core.sqlite
      .prepare(
        "SELECT before, after FROM audit_logs WHERE entity_id = ? AND action = 'brainstorm.delete'"
      )
      .get(id) as { before: string; after: string } | undefined
    expect(audit).toBeTruthy()
    expect(JSON.parse(audit!.after)).toMatchObject({ id, status: 'active', deletedAt: deleted.deletedAt })
  })

  it('已归档整条可删，已删除不占计数或新列表，不影响其他风暴', () => {
    const test = setup()
    const { core } = test
    const archived = generatedStorm(test, '已归档风暴')
    const kept = core.brainstorms.create({ title: '保留风暴', seedIdea: '保留种子' }, ui())
    core.brainstorms.update({ brainstormId: archived.id, status: 'archived' }, ui())
    const archivedRevision = core.brainstorms.get(archived.id).brainstorm.revision
    expect(
      errorCode(() =>
        core.brainstorms.createNode(
          { brainstormId: archived.id, parentId: null, type: 'idea', content: '仍应只读' },
          ui()
        )
      )
    ).toBe('STATE_CONFLICT')

    const result = core.brainstorms.deleteStorm(
      { brainstormId: archived.id, expectedRevision: archivedRevision },
      ui()
    )
    expect(result.id).toBe(archived.id)
    expect(core.brainstorms.counts()).toEqual({ all: 1, active: 1, archived: 0 })
    expect(core.brainstorms.list().items.map((item) => item.id)).toEqual([kept.brainstorm.id])
    expect(core.brainstorms.list({ status: 'archived' }).items).toEqual([])
    expect(core.brainstorms.list({ status: 'active' }).items.map((item) => item.id)).toEqual([
      kept.brainstorm.id
    ])
    expect(core.brainstorms.get(kept.brainstorm.id).nodes).toHaveLength(1)
  })
})
