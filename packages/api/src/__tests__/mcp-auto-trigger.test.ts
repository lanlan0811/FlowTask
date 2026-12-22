import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import type { WriteContext } from '@flowtask/contracts'
import { createTools, executeTool, LocalApiServer, type ToolCallResult } from '../index'

const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

const ui = (): WriteContext => ({ source: 'ui', actor: 'test-user' })
const rest = (): WriteContext => ({ source: 'rest', actor: 'test-rest' })
const MISSING_TASK_ID = '00000000-0000-4000-8000-000000000099'

function setupCore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mcp-auto-'))
  const core = createCore({ dataDir: dir })
  const tools = createTools(core)
  cleanups.push(() => {
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { core, tools, dir }
}

async function callTool(
  test: { core: FlowTaskCore; tools: ReturnType<typeof createTools> },
  name: string,
  args: unknown,
  client = 'auto-direct'
): Promise<{ result: ToolCallResult; value: unknown }> {
  const result = await executeTool(test.core, test.tools, name, args, { client })
  const text = result.content.find((item) => item.type === 'text')?.text ?? 'null'
  return { result, value: JSON.parse(text) }
}

function rows<T = Record<string, unknown>>(core: FlowTaskCore, table: string): T[] {
  return core.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() as T[]
}

function latestJob(core: FlowTaskCore): Record<string, unknown> {
  return rows(core, 'cognitive_automation_jobs').at(-1)!
}

async function startHttpServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mcp-auto-http-'))
  const core = createCore({ dataDir: dir })
  const server = new LocalApiServer(core, core.configStore, { version: 'test-version' })
  const port = await server.start()
  const token = core.configStore.get().apiToken
  cleanups.push(async () => {
    await server.stop()
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { core, port, token }
}

function textResult(result: unknown): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content
  const text = content?.find((item) => item.type === 'text')?.text ?? 'null'
  return JSON.parse(text)
}

describe('MCP 成功写操作自动触发 FCVM V2', () => {
  it('写后同步只注册 created 会话；工作器异步首轮；范围 A 的后续写操作复用同一会话', async () => {
    const test = setupCore()
    const { core } = test
    const dependency = core.tasks.create({ title: '依赖任务（UI 创建）' }, ui())

    const startSpy = vi.spyOn(core.cognitive, 'start')
    const created = await callTool(
      test,
      'manage_tasks',
      { action: 'create', title: '自动触发范围根任务' },
      'agent-scope'
    )
    expect(created.result.isError).not.toBe(true)
    expect(startSpy).not.toHaveBeenCalled()
    const root = created.value as { id: string }
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
    const session = core.cognitive.listSessions({ rootTaskId: root.id }).items[0]!
    expect(session).toMatchObject({
      status: 'created',
      origin: 'mcp-auto',
      controller: 'auto',
      goalEpoch: 1,
      triggerTool: 'task_created',
      triggerClient: 'agent-scope'
    })
    expect(core.cognitive.getSession(session.id).cycleCount).toBe(0)
    expect(latestJob(core)).toMatchObject({
      status: 'start_pending',
      outcome: 'created',
      root_task_id: root.id,
      session_id: session.id,
      cause: 'task_created',
      actor_client: 'agent-scope'
    })

    expect(core.cognitive.processAutomationJobs(new Date())).toBe(1)
    expect(startSpy).toHaveBeenCalledTimes(1)
    startSpy.mockRestore()
    expect(core.cognitive.getSession(session.id).session.status).not.toBe('created')
    expect(latestJob(core)).toMatchObject({ status: 'succeeded', outcome: 'started', attempts: 1 })

    const expectReused = async (name: string, args: unknown, expectedValue?: object) => {
      const response = await callTool(test, name, args, 'agent-scope')
      expect(response.result.isError).not.toBe(true)
      if (expectedValue) expect(response.value).toMatchObject(expectedValue)
      expect(latestJob(core)).toMatchObject({
        status: 'succeeded',
        outcome: 'reused',
        session_id: session.id,
        goal_epoch: 1
      })
      expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
      return response
    }

    await expectReused(
      'manage_tasks',
      { action: 'update', taskId: root.id, status: 'in_progress' },
      { id: root.id, status: 'in_progress' }
    )
    await expectReused(
      'manage_tasks',
      { action: 'report_progress', taskId: root.id, percent: 20, note: '范围验证' },
      { id: root.id, progressPercent: 20 }
    )
    const criteriaResponse = await expectReused('manage_tasks', {
      action: 'update_criteria',
      taskId: root.id,
      operations: [{ op: 'add', content: '范围验收标准' }]
    })
    const criterionId = (criteriaResponse.value as { criteria: Array<{ id: string }> }).criteria[0]!
      .id
    await expectReused('manage_tasks', {
      action: 'move',
      taskId: root.id,
      parentId: null,
      position: 0
    })
    await expectReused('manage_tasks', {
      action: 'set_dependencies',
      taskId: root.id,
      dependsOnTaskIds: [dependency.id]
    })
    await expectReused('manage_tasks', {
      action: 'set_dependencies',
      taskId: root.id,
      dependsOnTaskIds: []
    })
    await expectReused(
      'record_evidence',
      { kind: 'note', taskId: root.id, title: '证据', content: '验证记录' },
      { taskId: root.id }
    )
    await expectReused(
      'record_evidence',
      { kind: 'link', taskId: root.id, title: '链接', content: 'https://example.com/a' },
      { taskId: root.id }
    )
    const issueResponse = await expectReused(
      'manage_issues',
      { action: 'create', taskId: root.id, title: '自动触发问题', severity: 'normal' },
      { taskId: root.id }
    )
    const issueId = (issueResponse.value as { id: string }).id
    await expectReused(
      'manage_issues',
      { action: 'verify', issueId, passed: true, mode: 'ai_self', results: [] },
      { id: issueId, taskId: root.id, status: 'resolved' }
    )
    await expectReused(
      'submit_acceptance',
      {
        taskId: root.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId, result: 'passed' }]
      },
      { task: { id: root.id, status: 'completed' } }
    )
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
  }, 60_000)

  it('只读、头脑风暴、失败/校验失败、UI/REST 写入不产生 outbox 或自动会话', async () => {
    const test = setupCore()
    const { core } = test
    const uiRoot = core.tasks.create({ title: 'UI 根任务' }, ui())
    const restRoot = core.tasks.create({ title: 'REST 根任务' }, rest())
    const uiIssue = core.issues.create({ taskId: uiRoot.id, title: 'UI 问题' }, ui())
    const storm = core.brainstorms.create(
      { title: '不触发风暴', seedIdea: '种子想法' },
      ui()
    )
    const outboxBefore = rows(core, 'cognitive_trigger_outbox').length
    const jobsBefore = rows(core, 'cognitive_automation_jobs').length
    const sessionsBefore = core.cognitive.listSessions().items.length

    const calls: Array<[string, unknown]> = [
      ['get_next_task', {}],
      ['query_tasks', { mode: 'list' }],
      ['query_tasks', { mode: 'detail', taskId: uiRoot.id }],
      ['query_tasks', { mode: 'tree' }],
      ['manage_issues', { action: 'list' }],
      ['manage_issues', { action: 'get', issueId: uiIssue.id }],
      ['manage_brainstorms', { action: 'list' }],
      ['manage_brainstorms', { action: 'get', brainstormId: storm.brainstorm.id }],
      [
        'manage_brainstorms',
        {
          action: 'propose_nodes',
          brainstormId: storm.brainstorm.id,
          nodes: [{ type: 'idea', content: '外部提议不应触发 FCVM' }]
        }
      ],
      ['manage_tasks', { action: 'update', taskId: MISSING_TASK_ID, status: 'in_progress' }],
      ['manage_tasks', { action: 'delete', taskId: MISSING_TASK_ID }],
      ['manage_issues', { action: 'create', taskId: MISSING_TASK_ID, title: '失败调用' }],
      [
        'manage_issues',
        {
          action: 'verify',
          issueId: uiIssue.id,
          passed: true,
          mode: 'user_manual',
          results: []
        }
      ],
      [
        'submit_acceptance',
        { taskId: MISSING_TASK_ID, passed: true, mode: 'ai_self', criteriaResults: [] }
      ],
      ['record_evidence', { kind: 'git_commit', taskId: uiRoot.id, sha: 'deadbeef' }]
    ]
    for (const [name, args] of calls) {
      await callTool(test, name, args, 'agent-no-trigger')
    }
    expect(rows(core, 'cognitive_trigger_outbox')).toHaveLength(outboxBefore)
    expect(rows(core, 'cognitive_automation_jobs')).toHaveLength(jobsBefore)
    expect(core.cognitive.listSessions().items).toHaveLength(sessionsBefore)
    expect(uiRoot.id && restRoot.id).toBeTruthy()
  }, 60_000)

  it('提交后注册抛错不影响 MCP 成功结果和任务写入；outbox 保留并可重放注册', async () => {
    const test = setupCore()
    const { core } = test
    const root = core.tasks.create({ title: '抛错隔离根任务' }, ui())
    const hookSpy = vi.spyOn(core.cognitive, 'onAfterCommit').mockImplementation(() => {
      throw new Error('registration boom')
    })
    const thrown = await callTool(
      test,
      'manage_tasks',
      { action: 'update', taskId: root.id, status: 'in_progress' },
      'agent-iso-throw'
    )
    hookSpy.mockRestore()
    expect(thrown.result.isError).not.toBe(true)
    expect(thrown.value).toMatchObject({ id: root.id, status: 'in_progress' })
    expect(core.tasks.detail(root.id).task.status).toBe('in_progress')
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(0)
    const pending = rows<{ status: string }>(core, 'cognitive_trigger_outbox').filter(
      (row) => row.status === 'pending'
    )
    expect(pending).toHaveLength(1)

    core.cognitive.onAfterCommit()
    const session = core.cognitive.listSessions({ rootTaskId: root.id }).items[0]!
    expect(session).toMatchObject({ status: 'created', controller: 'auto', origin: 'mcp-auto' })
    expect(rows<{ status: string }>(core, 'cognitive_trigger_outbox').every((row) => row.status === 'consumed')).toBe(true)
    expect(core.cognitive.processAutomationJobs(new Date())).toBe(1)
    expect(core.cognitive.getSession(session.id).session.status).not.toBe('created')
  }, 60_000)

  it('Streamable HTTP 入口行为一致：首次写异步注册，只读不重复触发，更新复用同一会话', async () => {
    const test = await startHttpServer()
    const client = new Client({ name: 'auto-http-client', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${test.port}/mcp`),
      {
        requestInit: {
          headers: {
            Authorization: `Bearer ${test.token}`,
            'x-flowtask-client': 'auto-http-client'
          }
        }
      }
    )
    await client.connect(transport)
    try {
      const created = textResult(
        await client.callTool({
          name: 'manage_tasks',
          arguments: { action: 'create', title: 'HTTP 自动触发任务' }
        })
      ) as { id: string; title: string; status: string }
      expect(created).toMatchObject({ title: 'HTTP 自动触发任务', status: 'pending' })
      const sessions = test.core.cognitive.listSessions({ rootTaskId: created.id }).items
      expect(sessions).toHaveLength(1)
      expect(sessions[0]).toMatchObject({
        status: 'created',
        origin: 'mcp-auto',
        controller: 'auto',
        triggerTool: 'task_created',
        triggerClient: 'auto-http-client'
      })
      test.core.cognitive.processAutomationJobs(new Date())

      const jobsBefore = rows(test.core, 'cognitive_automation_jobs').length
      const detail = await client.callTool({
        name: 'query_tasks',
        arguments: { mode: 'detail', taskId: created.id }
      })
      expect(detail.isError).not.toBe(true)
      expect(rows(test.core, 'cognitive_automation_jobs')).toHaveLength(jobsBefore)

      const updated = await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'update', taskId: created.id, status: 'in_progress' }
      })
      expect(updated.isError).not.toBe(true)
      expect(textResult(updated)).toMatchObject({ id: created.id, status: 'in_progress' })
      expect(latestJob(test.core)).toMatchObject({
        status: 'succeeded',
        outcome: 'reused',
        session_id: sessions[0]!.id,
        actor_client: 'auto-http-client'
      })
    } finally {
      await client.close()
    }
  }, 60_000)
})
