import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import type { WriteContext } from '@flowtask/contracts'
import { createTools, executeTool, type ToolCallResult } from '../index'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

const ui = (): WriteContext => ({ source: 'ui', actor: 'test-user' })
const fcvm = (): WriteContext => ({ source: 'fcvm', actor: 'test-fcvm' })

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mcp-guidance-'))
  const core = createCore({ dataDir: dir })
  const tools = createTools(core)
  cleanups.push(() => {
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { core, tools }
}

function parse(result: ToolCallResult): unknown {
  const text = result.content.find((item) => item.type === 'text')?.text ?? 'null'
  return JSON.parse(text) as unknown
}

async function getNext(core: FlowTaskCore, tools: ReturnType<typeof createTools>) {
  const result = await executeTool(core, tools, 'get_next_task', {}, { client: 'guidance-test' })
  return parse(result) as Record<string, unknown> | null
}

describe('MCP get_next_task 只读 cognitiveGuidance', () => {
  it('无活跃会话不附加字段；有活跃祖先会话时附带 guidance 且不产生周期；终止后消失', async () => {
    const test = setup()
    const { core, tools } = test
    const root = core.tasks.create({ title: 'MCP 指导根' }, ui())
    const child = core.tasks.create({ title: 'MCP 指导子任务', parentId: root.id }, ui())

    let next = await getNext(core, tools)
    expect(next).not.toBeNull()
    expect(next).not.toHaveProperty('cognitiveGuidance')
    expect(next).toMatchObject({ task: { id: child.id } })

    const session = core.cognitive.createSession({ rootTaskId: root.id }, fcvm()).session
    core.cognitive.start(session.id, 'start', fcvm())
    const before = core.cognitive.getSession(session.id)
    next = await getNext(core, tools)
    const guidance = next?.cognitiveGuidance as Record<string, unknown>
    expect(guidance).toMatchObject({
      sessionId: session.id,
      sessionStatus: 'running',
      decision: 'continue',
      reasonCode: 'task_ready',
      taskId: child.id,
      requiresHuman: false
    })
    expect(typeof guidance.reason).toBe('string')
    const after = core.cognitive.getSession(session.id)
    expect(after.cycleCount).toBe(before.cycleCount)
    expect(after.session.revision).toBe(before.session.revision)
    expect(after.state?.revision).toBe(before.state?.revision)

    core.cognitive.halt(session.id, 'halt-guidance', fcvm())
    next = await getNext(core, tools)
    expect(next).not.toHaveProperty('cognitiveGuidance')
    expect(createTools(core)).toHaveLength(8)
  })

  it('任务树全部完成时 get_next_task 仍返回 null，不因 guidance 改结构', async () => {
    const test = setup()
    const { core, tools } = test
    const root = core.tasks.create(
      { title: '已完成根', acceptanceCriteria: [{ content: '完成' }] },
      ui()
    )
    const criterion = core.tasks.detail(root.id).criteria[0]!
    core.tasks.update({ taskId: root.id, status: 'in_progress' }, ui())
    core.acceptance.submit(
      {
        taskId: root.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: criterion.id, result: 'passed' }]
      },
      ui()
    )
    expect(await getNext(core, tools)).toBeNull()
  })
})
