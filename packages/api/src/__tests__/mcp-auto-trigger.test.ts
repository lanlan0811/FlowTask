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
const AUTO_ACTIONS = ['created', 'started', 'reused', 'skipped', 'failed'].map(
  (action) => `cognitive.auto_trigger.${action}`
)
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

function autoAudits(core: FlowTaskCore) {
  return AUTO_ACTIONS.flatMap(
    (action) => core.logs.audit({ action, limit: 100 }).items
  )
}

function addedAutoAudits(core: FlowTaskCore, beforeIds: Set<string>) {
  return autoAudits(core).filter((item) => !beforeIds.has(item.id))
}

function auditIds(core: FlowTaskCore): Set<string> {
  return new Set(autoAudits(core).map((item) => item.id))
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

describe('MCP 成功写操作自动触发 FCVM', () => {
  it('范围 A 的每个写操作路径都触发一次并复用同一自动会话', async () => {
    const test = setupCore()
    const { core } = test
    const dependency = core.tasks.create({ title: '依赖任务（UI 创建）' }, ui())

    let ids = auditIds(core)
    const created = await callTool(
      test,
      'manage_tasks',
      { action: 'create', title: '自动触发范围根任务' },
      'agent-scope'
    )
    expect(created.result.isError).not.toBe(true)
    const root = created.value as { id: string }
    const added = addedAutoAudits(core, ids)
    expect(added).toHaveLength(1)
    expect(added[0]!.action).toBe('cognitive.auto_trigger.created')
    expect(added[0]!.source).toBe('fcvm')
    expect(added[0]!.after).toMatchObject({
      action: 'created',
      tool: 'manage_tasks',
      client: 'agent-scope',
      rootTaskId: root.id
    })
    const sessionId = (added[0]!.after as { sessionId: string }).sessionId
    expect(sessionId).toBeTruthy()
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
    expect(core.cognitive.getSession(sessionId).session).toMatchObject({
      origin: 'mcp-auto',
      triggerTool: 'manage_tasks',
      triggerClient: 'agent-scope'
    })

    const expectReusedTrigger = async (
      name: string,
      args: unknown,
      expectedValue?: object
    ) => {
      ids = auditIds(core)
      const response = await callTool(test, name, args, 'agent-scope')
      expect(response.result.isError).not.toBe(true)
      if (expectedValue !== undefined) expect(response.value).toMatchObject(expectedValue)
      const newAudits = addedAutoAudits(core, ids)
      expect(newAudits).toHaveLength(1)
      expect(newAudits[0]!.action).toBe('cognitive.auto_trigger.reused')
      expect(newAudits[0]!.source).toBe('fcvm')
      expect(newAudits[0]!.after).toMatchObject({
        action: 'reused',
        tool: name,
        client: 'agent-scope',
        rootTaskId: root.id,
        sessionId
      })
      expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(1)
      return response
    }

    await expectReusedTrigger(
      'manage_tasks',
      { action: 'update', taskId: root.id, status: 'in_progress' },
      { id: root.id, status: 'in_progress' }
    )
    await expectReusedTrigger(
      'manage_tasks',
      { action: 'report_progress', taskId: root.id, percent: 20, note: '范围验证' },
      { id: root.id, progressPercent: 20 }
    )
    const criteriaResponse = await expectReusedTrigger('manage_tasks', {
      action: 'update_criteria',
      taskId: root.id,
      operations: [{ op: 'add', content: '范围验收标准' }]
    })
    const criterionId = (criteriaResponse.value as { criteria: Array<{ id: string }> }).criteria[0]!
      .id
    await expectReusedTrigger('manage_tasks', {
      action: 'move',
      taskId: root.id,
      parentId: null,
      position: 0
    })
    await expectReusedTrigger('manage_tasks', {
      action: 'set_dependencies',
      taskId: root.id,
      dependsOnTaskIds: [dependency.id]
    })
    await expectReusedTrigger('manage_tasks', {
      action: 'set_dependencies',
      taskId: root.id,
      dependsOnTaskIds: []
    })
    await expectReusedTrigger(
      'record_evidence',
      { kind: 'note', taskId: root.id, title: '证据', content: '验证记录' },
      { taskId: root.id }
    )
    await expectReusedTrigger(
      'record_evidence',
      { kind: 'link', taskId: root.id, title: '链接', content: 'https://example.com/a' },
      { taskId: root.id }
    )
    const issueResponse = await expectReusedTrigger(
      'manage_issues',
      { action: 'create', taskId: root.id, title: '自动触发问题', severity: 'normal' },
      { taskId: root.id }
    )
    const issueId = (issueResponse.value as { id: string }).id
    await expectReusedTrigger(
      'manage_issues',
      { action: 'verify', issueId, passed: true, mode: 'ai_self', results: [] },
      { id: issueId, taskId: root.id, status: 'resolved' }
    )
    await expectReusedTrigger(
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
    const triggeredTools = new Set(
      autoAudits(core).map((item) => (item.after as { tool?: string }).tool)
    )
    expect([...triggeredTools].sort()).toEqual([
      'manage_issues',
      'manage_tasks',
      'record_evidence',
      'submit_acceptance'
    ])
  }, 60_000)

  it('只读、manage_brainstorms、失败/校验失败调用与 UI/REST 写入不触发', async () => {
    const test = setupCore()
    const { core } = test
    const uiRoot = core.tasks.create({ title: 'UI 根任务' }, ui())
    const restRoot = core.tasks.create({ title: 'REST 根任务' }, rest())
    core.tasks.update({ taskId: uiRoot.id, status: 'in_progress' }, ui())
    core.tasks.update({ taskId: restRoot.id, status: 'in_progress' }, rest())
    const uiIssue = core.issues.create({ taskId: uiRoot.id, title: 'UI 问题' }, ui())
    const storm = core.brainstorms.create(
      { title: '不触发风暴', seedIdea: '种子想法' },
      ui()
    )
    const idsBefore = auditIds(core)
    const sessionCountBefore = core.cognitive.listSessions().items.length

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
    expect(addedAutoAudits(core, idsBefore)).toHaveLength(0)
    expect(core.cognitive.listSessions().items).toHaveLength(sessionCountBefore)
  }, 60_000)

  it('自动编排抛错或返回失败时保持 MCP 成功结果与任务写入，并留下集成日志', async () => {
    const test = setupCore()
    const { core } = test
    const root = core.tasks.create({ title: '抛错隔离根任务' }, ui())
    const throwSpy = vi
      .spyOn(core.cognitive, 'autoTriggerFromMcpWrite')
      .mockImplementationOnce(() => {
        throw new Error('auto boom')
      })
    const thrown = await callTool(
      test,
      'manage_tasks',
      { action: 'update', taskId: root.id, status: 'in_progress' },
      'agent-iso-throw'
    )
    throwSpy.mockRestore()
    expect(thrown.result.isError).not.toBe(true)
    expect(thrown.value).toMatchObject({ id: root.id, status: 'in_progress' })
    expect(core.tasks.detail(root.id).task.status).toBe('in_progress')
    expect(core.cognitive.listSessions({ rootTaskId: root.id }).items).toHaveLength(0)
    let integration = core.logs
      .integrations({ kind: 'mcp', toolOrRoute: 'manage_tasks', limit: 50 })
      .items.find(
        (log) =>
          log.client === 'agent-iso-throw' &&
          !log.ok &&
          log.requestSummary.includes('"autoTrigger":true')
      )
    expect(integration).toBeTruthy()
    expect(integration!.requestSummary).toContain('auto boom')

    const secondRoot = core.tasks.create({ title: '启动失败隔离根任务' }, ui())
    const startSpy = vi.spyOn(core.cognitive, 'start').mockImplementationOnce(() => {
      throw new Error('start boom')
    })
    const startFailed = await callTool(
      test,
      'manage_tasks',
      { action: 'update', taskId: secondRoot.id, status: 'in_progress' },
      'agent-iso-start'
    )
    startSpy.mockRestore()
    expect(startFailed.result.isError).not.toBe(true)
    expect(startFailed.value).toMatchObject({ id: secondRoot.id, status: 'in_progress' })
    expect(core.tasks.detail(secondRoot.id).task.status).toBe('in_progress')
    expect(core.cognitive.listSessions({ rootTaskId: secondRoot.id }).items).toMatchObject([
      { status: 'created', origin: 'mcp-auto' }
    ])
    const failedAudit = core.logs
      .audit({ action: 'cognitive.auto_trigger.failed', limit: 10 })
      .items.find((item) => (item.after as { client?: string }).client === 'agent-iso-start')
    expect(failedAudit).toBeTruthy()
    expect(failedAudit!.after).toMatchObject({ reason: 'start_failed' })
    integration = core.logs
      .integrations({ kind: 'mcp', toolOrRoute: 'manage_tasks', limit: 50 })
      .items.find(
        (log) =>
          log.client === 'agent-iso-start' &&
          !log.ok &&
          log.requestSummary.includes('"autoTrigger":true')
      )
    expect(integration).toBeTruthy()
    expect(integration!.requestSummary).toContain('start_failed')
  }, 60_000)

  it('Streamable HTTP 入口按 MCP 客户端触发，只读调用不重复触发，返回结构不变', async () => {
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
        origin: 'mcp-auto',
        triggerTool: 'manage_tasks',
        triggerClient: 'auto-http-client'
      })

      const idsBeforeReads = auditIds(test.core)
      const detail = await client.callTool({
        name: 'query_tasks',
        arguments: { mode: 'detail', taskId: created.id }
      })
      expect(detail.isError).not.toBe(true)
      expect(addedAutoAudits(test.core, idsBeforeReads)).toHaveLength(0)
      expect(test.core.cognitive.listSessions({ rootTaskId: created.id }).items).toHaveLength(1)

      const idsBeforeUpdate = auditIds(test.core)
      const updated = await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'update', taskId: created.id, status: 'in_progress' }
      })
      expect(updated.isError).not.toBe(true)
      expect(textResult(updated)).toMatchObject({ id: created.id, status: 'in_progress' })
      const added = addedAutoAudits(test.core, idsBeforeUpdate)
      expect(added).toHaveLength(1)
      expect(added[0]!.action).toBe('cognitive.auto_trigger.reused')
      expect(added[0]!.after).toMatchObject({
        tool: 'manage_tasks',
        client: 'auto-http-client',
        sessionId: sessions[0]!.id
      })
      expect(test.core.cognitive.listSessions({ rootTaskId: created.id }).items).toHaveLength(1)
    } finally {
      await client.close()
    }
  }, 60_000)
})
