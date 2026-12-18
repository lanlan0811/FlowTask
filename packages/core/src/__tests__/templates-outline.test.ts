import { afterEach, describe, expect, it } from 'vitest'
import { parseOutline } from '../index'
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

describe('大纲解析', () => {
  it('解析 Markdown 列表、复选框与缩进层级', () => {
    const preview = parseOutline(
      [
        '- 根任务',
        '  - [ ] 子任务 A',
        '    1. 孙任务',
        '  - 子任务 B',
        '- 另一个根任务',
        '',
        '  - 另一个根的子任务'
      ].join('\n')
    )
    expect(preview.ok).toBe(true)
    expect(preview.errors).toEqual([])
    expect(preview.total).toBe(6)
    expect(preview.nodes.map((node) => node.title)).toEqual(['根任务', '另一个根任务'])
    expect(preview.nodes[0]!.children.map((node) => node.title)).toEqual(['子任务 A', '子任务 B'])
    expect(preview.nodes[0]!.children[0]!.children[0]!.title).toBe('孙任务')
  })

  it('逐行报告空列表项、非法缩进与超长内容', () => {
    const preview = parseOutline(
      ['  - 根', '    -', '- 非法缩进', `    - ${'x'.repeat(501)}`].join('\n')
    )
    expect(preview.ok).toBe(false)
    expect(preview.errors.map((error) => error.line)).toEqual([2, 3, 4])
    expect(preview.errors[0]!.message).toContain('缺少内容')
  })

  it('解析失败时不写入任何任务', () => {
    const { core } = setup()
    const before = core.tasks.list().items.length
    expect(
      errorCode(() =>
        core.tasks.outlineApply(
          { text: '- 根\n  - 合法\n  -\n    - 后续' },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(core.tasks.list().items.length).toBe(before)
  })

  it('预览后可批量写入并生成审计', () => {
    const { core } = setup()
    const parent = core.tasks.create({ title: '父任务' }, ui())
    const preview = core.tasks.outlinePreview({ text: '- 一\n  - 二\n- 三' })
    expect(preview.ok).toBe(true)
    const result = core.tasks.outlineApply(
      { text: '- 一\n  - 二\n- 三', parentTaskId: parent.id },
      ui()
    )
    expect(result.rootTaskIds).toHaveLength(2)
    expect(result.createdTaskIds).toHaveLength(3)
    const children = core.tasks.detail(parent.id).children
    expect(children.map((task) => task.title)).toEqual(['一', '三'])
    expect(core.tasks.detail(children[0]!.id).children[0]!.title).toBe('二')
    expect(core.tasks.detail(children[0]!.id).task.status).toBe('pending')
    const logs = core.logs.audit({ action: 'task.outline_apply', limit: 1 }).items
    expect(logs).toHaveLength(1)
    expect(logs[0]!.rollbackable).toBe(true)
  })
})

describe('任务模板', () => {
  it('从子树保存模板并在其他父任务下生成整棵待办子树', () => {
    const { core } = setup()
    const root = core.tasks.create(
      {
        title: '发布流程',
        description: '根描述',
        priority: 'high',
        blockDeep: true,
        acceptanceCriteria: [{ content: '发布成功', requireManualReview: true }]
      },
      ui()
    )
    core.tasks.create(
      {
        title: '构建产物',
        description: '子描述',
        priority: 'low',
        parentId: root.id,
        acceptanceCriteria: [{ content: '产物完整' }]
      },
      ui()
    )
    expect(
      errorCode(() =>
        core.templates.createFromTask({ taskId: root.id, name: '非法' }, mcp())
      )
    ).toBe('FORBIDDEN')
    const template = core.templates.createFromTask(
      { taskId: root.id, name: '发布模板', description: '发布用' },
      ui()
    )
    expect(template.nodeCount).toBe(2)
    expect(template.definition.title).toBe('发布流程')
    expect(template.definition.description).toBe('根描述')
    expect(template.definition.priority).toBe('high')
    expect(template.definition.blockDeep).toBe(true)
    expect(template.definition.acceptanceCriteria[0]).toEqual({
      content: '发布成功',
      requireManualReview: true
    })
    expect(template.definition.children[0]!.title).toBe('构建产物')
    expect('status' in template.definition).toBe(false)

    const target = core.tasks.create({ title: '另一个项目' }, ui())
    const applied = core.templates.apply({ templateId: template.id, parentTaskId: target.id }, ui())
    expect(applied.createdTaskIds).toHaveLength(2)
    const appliedRoot = core.tasks.detail(applied.rootTaskIds[0]!)
    expect(appliedRoot.task.status).toBe('pending')
    expect(appliedRoot.task.title).toBe('发布流程')
    expect(appliedRoot.task.priority).toBe('high')
    expect(appliedRoot.task.blockDeep).toBe(true)
    expect(appliedRoot.task.description).toBe('根描述')
    expect(appliedRoot.criteria[0]!.content).toBe('发布成功')
    expect(appliedRoot.criteria[0]!.requireManualReview).toBe(true)
    expect(appliedRoot.criteria[0]!.status).toBe('pending')
    expect(core.tasks.detail(appliedRoot.children[0]!.id).task.title).toBe('构建产物')
    const logs = core.logs.audit({ action: 'template.apply', limit: 1 }).items
    expect(logs[0]!.rollbackable).toBe(true)
  })

  it('模板可重命名与删除，外部来源不能应用或删除', () => {
    const { core } = setup()
    const root = core.tasks.create({ title: '任务' }, ui())
    const template = core.templates.createFromTask({ taskId: root.id, name: '旧名' }, ui())
    expect(
      errorCode(() => core.templates.apply({ templateId: template.id }, mcp()))
    ).toBe('FORBIDDEN')
    const updated = core.templates.update(
      { templateId: template.id, name: '新名', description: '新说明' },
      ui()
    )
    expect(updated.name).toBe('新名')
    expect(updated.description).toBe('新说明')
    core.templates.delete(template.id, ui())
    expect(errorCode(() => core.templates.get(template.id))).toBe('NOT_FOUND')
  })
})
