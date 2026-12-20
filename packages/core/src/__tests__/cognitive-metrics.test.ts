import { afterEach, describe, expect, it } from 'vitest'
import { createTestCore, fcvm, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function startSession(core: TestCore['core'], rootTaskId: string) {
  const { session } = core.cognitive.createSession({ rootTaskId }, fcvm())
  core.cognitive.start(session.id, 'start', fcvm())
  return session
}

describe('FCVM 证据覆盖率口径', () => {
  it('没有验收标准时任务级与标准级覆盖率都是 0，不再伪装成 100%', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create({ title: '无标准任务' }, ui())
    const session = startSession(core, root.id)
    const cycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    expect(cycle.evaluation.evidenceCoverage).toMatchObject({
      tasksWithEvidence: 0,
      tasksWithCriteria: 0,
      coverageRatio: 0,
      criteriaWithEvidence: 0,
      criteriaCoverageRatio: 0
    })
  })

  it('标准级按 criterionId 去重计，任务级只看任务是否任意有证据', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create(
      {
        title: '三标准任务',
        acceptanceCriteria: [{ content: '标准一' }, { content: '标准二' }, { content: '标准三' }]
      },
      ui()
    )
    const criteria = core.tasks.detail(root.id).criteria
    expect(criteria).toHaveLength(3)
    const evidence = core.evidence.add(
      {
        taskId: root.id,
        kind: 'note',
        title: '一条绑定标准的证据',
        content: '证据内容',
        criterionId: criteria[0]!.id
      },
      ui()
    )
    core.evidence.add(
      {
        taskId: root.id,
        kind: 'note',
        title: '同一标准再加一条',
        content: '不应重复计',
        criterionId: criteria[0]!.id
      },
      ui()
    )
    core.evidence.add(
      { taskId: root.id, kind: 'note', title: '未绑定标准的证据', content: '不计入标准级' },
      ui()
    )
    expect(evidence.id).toBeTruthy()
    const session = startSession(core, root.id)
    const cycle = core.cognitive.listCycles({ sessionId: session.id }).items[0]!
    const coverage = cycle.evaluation.evidenceCoverage
    expect(coverage.tasksWithEvidence).toBe(1)
    expect(coverage.tasksWithCriteria).toBe(1)
    expect(coverage.coverageRatio).toBe(1)
    expect(coverage.criteriaWithEvidence).toBe(1)
    expect(coverage.criteriaCoverageRatio).toBe(0.3333)
    expect(cycle.perception.tasks[0]!.criteria.withEvidence).toBe(1)
  })

  it('旧状态缺少标准级字段时可读，并在下一轮补齐', () => {
    const test = setup()
    const core = test.core
    const root = core.tasks.create(
      { title: '旧状态', acceptanceCriteria: [{ content: '标准' }] },
      ui()
    )
    const session = startSession(core, root.id)
    const row = core.sqlite
      .prepare('SELECT state FROM cognitive_states WHERE session_id = ?')
      .get(session.id) as { state: string }
    const legacy = JSON.parse(row.state) as {
      perception: { evidenceCoverage: Record<string, unknown> }
    }
    delete legacy.perception.evidenceCoverage.criteriaWithEvidence
    delete legacy.perception.evidenceCoverage.criteriaCoverageRatio
    core.sqlite
      .prepare('UPDATE cognitive_states SET state = ? WHERE session_id = ?')
      .run(JSON.stringify(legacy), session.id)

    const readable = core.cognitive.getSession(session.id)
    expect(readable.state?.state.perception.evidenceCoverage.criteriaWithEvidence).toBeUndefined()

    core.cognitive.step(session.id, 'step-refill-metrics', fcvm())
    const refreshed = core.cognitive.getSession(session.id)
    expect(refreshed.state?.state.perception.evidenceCoverage.criteriaWithEvidence).toBe(0)
    expect(refreshed.state?.state.perception.evidenceCoverage.criteriaCoverageRatio).toBe(0)
  })
})
