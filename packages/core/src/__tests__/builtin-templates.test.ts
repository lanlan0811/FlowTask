import { afterEach, describe, expect, it } from 'vitest'
import { createTestCore, errorCode, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
const BUILT_IN_NAMES = [
  '调研与方案评审',
  '功能开发闭环',
  '缺陷修复闭环',
  '审查与安全加固',
  '版本发布检查'
]

const BUILT_IN_STAGES = [
  ['界定问题与约束', '收集证据与备选方案', '形成建议并评审'],
  ['确认需求与验收', '实现与自测', '集成回归与文档', '交付确认'],
  ['复现与影响范围', '根因定位', '修复与防复发测试', '回归验证与关闭'],
  ['确定基线与范围', '独立审查', '整改与验证', '复核关闭'],
  ['发布范围与说明', '质量门禁全绿', '构建与升级冒烟', '发布与资产核验']
]

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('内置任务模板', () => {
  it('首次列表前置 5 个只读内置模板，不写入 task_templates 表', () => {
    const test = setup()
    const { core } = test
    const tableCount = () =>
      (core.sqlite.prepare('SELECT count(*) AS count FROM task_templates').get() as {
        count: number
      }).count
    expect(tableCount()).toBe(0)

    const page = core.templates.list({ limit: 2 })
    const builtIns = page.items.filter((template) => template.builtIn)
    expect(builtIns.map((template) => template.name)).toEqual(BUILT_IN_NAMES)
    expect(builtIns).toHaveLength(5)
    expect(new Set(builtIns.map((template) => template.id)).size).toBe(5)
    expect(page.nextCursor).toBeNull()
    expect(tableCount()).toBe(0)

    for (const template of builtIns) {
      expect(template.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(template.description.length).toBeGreaterThan(10)
      expect(template.definition.children.map((stage) => stage.title)).toEqual(
        BUILT_IN_STAGES[builtIns.indexOf(template)]
      )
      expect(template.definition.acceptanceCriteria.length).toBeGreaterThan(0)
      expect(template.nodeCount).toBe(1 + template.definition.children.length)
      expect(template.definition.priority).toMatch(/^(low|medium|high|urgent)$/)
      expect(typeof template.definition.blockDeep).toBe('boolean')
      for (const child of template.definition.children) {
        expect(child.acceptanceCriteria.length).toBeGreaterThan(0)
        expect(child.description.length).toBeGreaterThan(10)
      }
      expect(core.templates.get(template.id)).toEqual(template)
    }
    expect(builtIns[0]!.definition.acceptanceCriteria[0]!.requireManualReview).toBe(true)
    expect(builtIns[0]!.definition.children[2]!.acceptanceCriteria[1]!.requireManualReview).toBe(
      true
    )
    expect(builtIns[1]!.definition.acceptanceCriteria[0]!.requireManualReview).toBe(false)
    expect(builtIns[1]!.definition.children[3]!.acceptanceCriteria[0]!.requireManualReview).toBe(
      true
    )
    expect(
      builtIns[2]!.definition.children.some((child) =>
        child.acceptanceCriteria.some((criterion) => criterion.requireManualReview)
      )
    ).toBe(false)
    expect(builtIns[3]!.definition.children[3]!.acceptanceCriteria[0]!.requireManualReview).toBe(
      true
    )
    expect(builtIns[4]!.definition.children[3]!.acceptanceCriteria[1]!.requireManualReview).toBe(
      true
    )
  })

  it('内置模板更新/删除被拒绝，仍可应用为待办任务且不污染用户模板表', () => {
    const test = setup()
    const { core } = test
    const [first] = core.templates.list().items
    expect(first).toBeDefined()
    expect(
      errorCode(() =>
        core.templates.update({ templateId: first!.id, name: '改名' }, ui())
      )
    ).toBe('FORBIDDEN')
    expect(errorCode(() => core.templates.delete(first!.id, ui()))).toBe('FORBIDDEN')
    expect(core.templates.get(first!.id).name).toBe(first!.name)

    const parent = core.tasks.create({ title: '模板父任务' }, ui())
    const applied = core.templates.apply(
      { templateId: first!.id, parentTaskId: parent.id },
      ui()
    )
    expect(applied.createdTaskIds).toHaveLength(first!.nodeCount)
    const root = core.tasks.detail(applied.rootTaskIds[0]!)
    expect(root.task.title).toBe(first!.definition.title)
    expect(root.task.priority).toBe(first!.definition.priority)
    expect(root.task.blockDeep).toBe(first!.definition.blockDeep)
    expect(root.criteria.map((criterion) => criterion.content)).toEqual(
      first!.definition.acceptanceCriteria.map((criterion) => criterion.content)
    )
    expect(core.tasks.detail(parent.id).children[0]!.id).toBe(applied.rootTaskIds[0])
    expect(
      (core.sqlite.prepare('SELECT count(*) AS count FROM task_templates').get() as {
        count: number
      }).count
    ).toBe(0)
  })

  it('内置模板不占用用户模板分页：第一页前置 5 项，后续游标只返回用户模板', () => {
    const test = setup()
    const { core } = test
    const task = core.tasks.create({ title: '可复用任务' }, ui())
    for (const name of ['用户模板一', '用户模板二', '用户模板三']) {
      core.templates.createFromTask({ taskId: task.id, name }, ui())
    }
    const firstPage = core.templates.list({ limit: 2 })
    expect(firstPage.items.slice(0, 5).map((template) => template.name)).toEqual(BUILT_IN_NAMES)
    const firstPageUsers = firstPage.items.slice(5)
    expect(firstPageUsers).toHaveLength(2)
    expect(firstPage.items.filter((template) => template.builtIn)).toHaveLength(5)
    expect(firstPage.nextCursor).toBeTruthy()

    const secondPage = core.templates.list({ limit: 2, cursor: firstPage.nextCursor! })
    expect(secondPage.items).toHaveLength(1)
    expect(secondPage.items.every((template) => !template.builtIn)).toBe(true)
    expect(secondPage.nextCursor).toBeNull()
    expect(
      [...firstPageUsers, ...secondPage.items].map((template) => template.name).sort()
    ).toEqual(['用户模板一', '用户模板二', '用户模板三'].sort())

    const user = firstPage.items.find((template) => !template.builtIn)!
    expect(user.builtIn).toBe(false)
    const updated = core.templates.update({ templateId: user.id, name: '已改名' }, ui())
    expect(updated).toMatchObject({ name: '已改名', builtIn: false })
    core.templates.delete(user.id, ui())
    expect(errorCode(() => core.templates.get(user.id))).toBe('NOT_FOUND')
  })
})
