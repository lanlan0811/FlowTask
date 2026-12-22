import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import { createTools, executeTool, type ToolCallResult } from '../index'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function setup(): { core: FlowTaskCore; tools: ReturnType<typeof createTools> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-gate-auto-api-'))
  const core = createCore({ dataDir: dir })
  const tools = createTools(core)
  cleanups.push(() => {
    core.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })
  return { core, tools }
}

async function call(
  context: { core: FlowTaskCore; tools: ReturnType<typeof createTools> },
  name: string,
  args: unknown,
  client = 'delivery-gate-auto-test'
): Promise<{ result: ToolCallResult; value: Record<string, any> }> {
  const result = await executeTool(context.core, context.tools, name, args, { client })
  const text = result.content.find((item) => item.type === 'text')?.text ?? 'null'
  return { result, value: JSON.parse(text) }
}

describe('MCP 自动强制门禁指引', () => {
  it('最后一次验收自动附带回执且不依赖 FCVM 自动触发开关；缺工作区引导阻断而非要求用户启用', async () => {
    const context = setup()
    const { core } = context
    const root = await call(context, 'manage_tasks', {
      action: 'create',
      title: 'MCP 自动门禁根任务',
      acceptanceCriteria: [{ content: '交付标准已完成' }]
    })
    expect(root.result.isError).not.toBe(true)
    const rootId = root.value.id as string
    const criterionId = core.tasks.detail(rootId).criteria[0]!.id
    await call(context, 'record_evidence', {
      kind: 'note',
      taskId: rootId,
      criterionId,
      title: '验证记录',
      content: '真实测试通过'
    })
    const accepted = await call(context, 'submit_acceptance', {
      taskId: rootId,
      passed: true,
      mode: 'ai_self',
      criteriaResults: [{ criterionId, result: 'passed', evidence: '真实通过' }]
    })
    expect(accepted.result.isError).not.toBe(true)
    expect(accepted.value.task).toMatchObject({ id: rootId, status: 'completed' })
    expect(accepted.value.deliveryGate).toMatchObject({
      required: true,
      enforced: true,
      policyOrigin: 'automatic',
      workspaceBound: false,
      completionAllowed: false
    })
    expect(accepted.value.deliveryGate.runId).toBeTruthy()
    expect(accepted.value.deliveryGate.status).toBe('blocked')
    expect(accepted.value.deliveryGate.blockingCodes).toContain('workspace_unbound')
    expect(accepted.value.deliveryGate.nextAction).toContain('工作区')
    expect(accepted.value.deliveryGate.nextAction).not.toContain('启用')
    const firstSession = core.cognitive.listSessions({ rootTaskId: rootId }).items[0]
    expect(firstSession?.origin).toBe('mcp-auto')
    expect(firstSession?.status).not.toBe('completed')

    // 关闭的只是 MCP 自动创建 FCVM 会话的开关；默认门禁仍自动安装并对完成保持阻断。
    core.settings.updatePreferences({ fcvmAutoTriggerOnMcp: false }, { source: 'ui', actor: 'test' })
    const second = await call(context, 'manage_tasks', {
      action: 'create',
      title: '关闭自动 FCVM 后的门禁根任务',
      acceptanceCriteria: [{ content: '仍然自动强制' }]
    })
    const secondId = second.value.id as string
    const secondCriterion = core.tasks.detail(secondId).criteria[0]!.id
    await call(context, 'record_evidence', {
      kind: 'note',
      taskId: secondId,
      criterionId: secondCriterion,
      title: '验证记录',
      content: '真实测试通过'
    })
    const secondAccepted = await call(context, 'submit_acceptance', {
      taskId: secondId,
      passed: true,
      mode: 'ai_self',
      criteriaResults: [{ criterionId: secondCriterion, result: 'passed', evidence: '真实通过' }]
    })
    expect(secondAccepted.value.deliveryGate).toMatchObject({
      enforced: true,
      policyOrigin: 'automatic',
      workspaceBound: false,
      completionAllowed: false
    })
    expect(core.cognitive.listSessions({ rootTaskId: secondId }).items).toHaveLength(0)
    expect(core.deliveryGate.getOverview(secondId).currentRun?.status).toBe('blocked')
  })
})
