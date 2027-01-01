import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import type { WriteContext } from '@flowtask/contracts'
import { LocalApiServer } from '../index'

interface RunningTest {
  core: FlowTaskCore
  server: LocalApiServer
  dir: string
  port: number
  token: string
  cleanup: () => Promise<void>
}

const cleanups: Array<() => Promise<void>> = []

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

async function startServer(): Promise<RunningTest> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mcp-test-'))
  const core = createCore({ dataDir: dir })
  core.configStore.setPort(await freePort())
  const server = new LocalApiServer(core, core.configStore, { version: 'test-version' })
  const port = await server.start()
  const token = core.configStore.get().apiToken
  const cleanup = async () => {
    await server.stop()
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
  cleanups.push(cleanup)
  return { core, server, dir, port, token, cleanup }
}

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

const ui = (): WriteContext => ({ source: 'ui', actor: 'test-user' })
const EXPECTED_TOOLS = [
  'get_next_task',
  'query_tasks',
  'manage_tasks',
  'submit_acceptance',
  'manage_issues',
  'record_evidence',
  'manage_brainstorms',
  'manage_delivery_gate'
]

function textResult(result: unknown): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content
  const text = content?.find((item) => item.type === 'text')?.text ?? 'null'
  return JSON.parse(text)
}

async function connectHttp(test: RunningTest, clientName: string): Promise<Client> {
  const client = new Client({ name: clientName, version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${test.port}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${test.token}`,
        'x-flowtask-client': clientName
      }
    }
  })
  await client.connect(transport)
  return client
}

describe('MCP Streamable HTTP（官方 SDK）', () => {
  it('恰好 8 个粗粒度工具，schema 顶层均为 object，未认证请求被拒绝', async () => {
    const test = await startServer()
    const unauth = await fetch(`http://127.0.0.1:${test.port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    })
    expect(unauth.status).toBe(401)

    const client = await connectHttp(test, 'mcp-http-test')
    try {
      expect(client.getServerVersion()).toMatchObject({ name: 'flowtask', version: 'test-version' })
      expect(client.getInstructions()).toContain('严格串行')
      expect(client.getInstructions()).toContain('manage_brainstorms(action=create')
      const tools = await client.listTools()
      expect(tools.tools.map((tool) => tool.name)).toEqual(EXPECTED_TOOLS)
      for (const tool of tools.tools) {
        expect(tool.title).toBeTruthy()
        expect(tool.description).toBeTruthy()
        expect(tool.inputSchema.type).toBe('object')
        expect(tool.annotations).toBeTruthy()
      }
      const actionTool = tools.tools.find((tool) => tool.name === 'manage_tasks')!
      expect(actionTool.inputSchema.oneOf).toBeTruthy()
      expect(actionTool.inputSchema.type).toBe('object')
    } finally {
      await client.close()
    }
  })

  it('report_progress 只接受进行中任务和合法进度', async () => {
    const test = await startServer()
    const client = await connectHttp(test, 'mcp-progress-test')
    try {
      const created = textResult(
        await client.callTool({
          name: 'manage_tasks',
          arguments: { action: 'create', title: '进度校验任务' }
        })
      ) as { id: string }
      const pending = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: created.id,
          percent: 10,
          note: '尚未开始'
        }
      })
      expect(pending.isError).toBe(true)
      expect(textResult(pending)).toMatchObject({ error: { code: 'STATE_CONFLICT' } })

      await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'update', taskId: created.id, status: 'in_progress' }
      })
      const tooHigh = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: created.id,
          percent: 100,
          note: '尚未验收'
        }
      })
      expect(tooHigh.isError).toBe(true)
      expect(textResult(tooHigh)).toMatchObject({ error: { code: 'VALIDATION_FAILED' } })
      const blank = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: created.id,
          percent: 20,
          note: '   '
        }
      })
      expect(blank.isError).toBe(true)
      expect(textResult(blank)).toMatchObject({ error: { code: 'VALIDATION_FAILED' } })

      const reported = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: created.id,
          percent: 20,
          note: '参数校验完成'
        }
      })
      expect(reported.isError).not.toBe(true)
      expect(textResult(reported)).toMatchObject({ progressPercent: 20 })

      await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'update', taskId: created.id, status: 'completed' }
      })
      const late = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: created.id,
          percent: 50,
          note: '完成后补报'
        }
      })
      expect(late.isError).toBe(true)
      expect(textResult(late)).toMatchObject({ error: { code: 'STATE_CONFLICT' } })
      const detail = textResult(
        await client.callTool({
          name: 'query_tasks',
          arguments: { mode: 'detail', taskId: created.id }
        })
      ) as { task: { progressPercent: number; status: string } }
      expect(detail.task).toMatchObject({ status: 'completed', progressPercent: 100 })
    } finally {
      await client.close()
    }
  })

  it('完整外部 AI 工作流：领取任务→查询→管理→证据→验收→问题→提议，并记录调用日志', async () => {
    const test = await startServer()
    const client = await connectHttp(test, 'mcp-http-test')
    try {
      // get_next_task 初始为空
      const initial = await client.callTool({ name: 'get_next_task', arguments: {} })
      expect(initial.isError).not.toBe(true)
      expect(textResult(initial)).toBeNull()

      // manage_tasks create/update/update_criteria/move/set_dependencies
      const created = textResult(
        await client.callTool({
          name: 'manage_tasks',
          arguments: {
            action: 'create',
            title: '外部任务',
            acceptanceCriteria: [{ content: '可以运行' }]
          }
        })
      ) as { id: string }
      const second = textResult(
        await client.callTool({
          name: 'manage_tasks',
          arguments: { action: 'create', title: '第二个任务', tags: ['外部'] }
        })
      ) as { id: string }
      const started = await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'update', taskId: created.id, status: 'in_progress' }
      })
      expect(textResult(started)).toMatchObject({ id: created.id, status: 'in_progress' })
      const progress = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: created.id,
          percent: 30,
          note: '已完成外部任务接口实现'
        }
      })
      expect(progress.isError).not.toBe(true)
      expect(textResult(progress)).toMatchObject({
        id: created.id,
        status: 'in_progress',
        progressPercent: 30,
        progressNote: '已完成外部任务接口实现'
      })
      const criteria = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'update_criteria',
          taskId: created.id,
          operations: [{ op: 'add', content: '补充标准' }]
        }
      })
      expect((textResult(criteria) as { criteria: unknown[] }).criteria).toHaveLength(2)
      const dependencies = await client.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'set_dependencies',
          taskId: created.id,
          dependsOnTaskIds: [second.id]
        }
      })
      expect(textResult(dependencies)).toMatchObject({ dependsOnTaskIds: [second.id] })
      const moved = await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'move', taskId: second.id, parentId: null, position: 0 }
      })
      expect(textResult(moved)).toMatchObject({ title: '第二个任务' })

      // query_tasks 三种模式
      const detail = textResult(
        await client.callTool({ name: 'query_tasks', arguments: { mode: 'detail', taskId: created.id } })
      ) as { task: { id: string }; criteria: unknown[]; dependsOn: unknown[] }
      expect(detail.task.id).toBe(created.id)
      expect(detail.criteria).toHaveLength(2)
      expect(detail.dependsOn).toHaveLength(1)
      const list = textResult(
        await client.callTool({ name: 'query_tasks', arguments: { mode: 'list', limit: 10 } })
      ) as { items: unknown[]; nextCursor: string | null }
      expect(list.items.length).toBeGreaterThanOrEqual(2)
      expect(list.nextCursor).toBeNull()
      const tree = textResult(
        await client.callTool({ name: 'query_tasks', arguments: { mode: 'tree', maxDepth: 5 } })
      ) as unknown[]
      expect(tree).toHaveLength(2)

      // record_evidence note/link；未绑定仓库的 git_commit 返回工具错误
      const note = textResult(
        await client.callTool({
          name: 'record_evidence',
          arguments: { kind: 'note', taskId: created.id, title: '执行记录', content: '测试通过' }
        })
      ) as { kind: string }
      expect(note.kind).toBe('note')
      const link = textResult(
        await client.callTool({
          name: 'record_evidence',
          arguments: {
            kind: 'link',
            taskId: created.id,
            title: '构建日志',
            content: 'https://example.com/build'
          }
        })
      ) as { kind: string }
      expect(link.kind).toBe('link')
      const gitCommit = await client.callTool({
        name: 'record_evidence',
        arguments: { kind: 'git_commit', taskId: created.id, sha: 'deadbeef' }
      })
      expect(gitCommit.isError).toBe(true)

      // submit_acceptance 失败自动生成问题，manage_issues 处理闭环
      const failedAcceptance = await client.callTool({
        name: 'submit_acceptance',
        arguments: {
          taskId: created.id,
          passed: false,
          mode: 'ai_self',
          notes: '第一次验收失败',
          criteriaResults: [
            { criterionId: (detail.criteria[0] as { id: string }).id, result: 'rejected' },
            { criterionId: (detail.criteria[1] as { id: string }).id, result: 'passed' }
          ]
        }
      })
      expect(failedAcceptance.isError).not.toBe(true)
      const failurePayload = textResult(failedAcceptance) as {
        task: { status: string }
        issues: Array<{ id: string; title: string; criteria: Array<{ id: string }> }>
      }
      expect(failurePayload.task.status).toBe('in_progress')
      expect(failurePayload.issues).toHaveLength(1)
      const issue = failurePayload.issues[0]!

      const issueList = textResult(
        await client.callTool({
          name: 'manage_issues',
          arguments: { action: 'list', taskId: created.id }
        })
      ) as { items: unknown[] }
      expect(issueList.items).toHaveLength(1)
      const issueDetail = textResult(
        await client.callTool({ name: 'manage_issues', arguments: { action: 'get', issueId: issue.id } })
      ) as { id: string }
      expect(issueDetail.id).toBe(issue.id)
      const verified = await client.callTool({
        name: 'manage_issues',
        arguments: {
          action: 'verify',
          issueId: issue.id,
          passed: true,
          mode: 'ai_self',
          results: [{ criterionId: issue.criteria[0]!.id, result: 'passed' }]
        }
      })
      expect(verified.isError).not.toBe(true)
      expect(textResult(verified)).toMatchObject({ status: 'resolved' })
      const issueCreated = await client.callTool({
        name: 'manage_issues',
        arguments: { action: 'create', taskId: created.id, title: '额外问题', severity: 'normal' }
      })
      expect(issueCreated.isError).not.toBe(true)
      const extraIssue = textResult(issueCreated) as { id: string }
      const extraVerified = await client.callTool({
        name: 'manage_issues',
        arguments: {
          action: 'verify',
          issueId: extraIssue.id,
          passed: true,
          mode: 'ai_self',
          results: []
        }
      })
      expect(extraVerified.isError).not.toBe(true)

      // 验收通过完成
      const passedAcceptance = await client.callTool({
        name: 'submit_acceptance',
        arguments: {
          taskId: created.id,
          passed: true,
          mode: 'ai_self',
          criteriaResults: [
            { criterionId: (detail.criteria[0] as { id: string }).id, result: 'passed' },
            { criterionId: (detail.criteria[1] as { id: string }).id, result: 'passed' }
          ]
        }
      })
      expect(passedAcceptance.isError).not.toBe(true)
      expect(textResult(passedAcceptance)).toMatchObject({
        task: { status: 'completed', progressPercent: 100 }
      })

      // manage_brainstorms list/get/propose_nodes
      const storm = test.core.brainstorms.create(
        { title: '外部风暴', seedIdea: '种子想法' },
        ui()
      )
      const seedId = storm.nodes[0]!.id
      const storms = textResult(
        await client.callTool({ name: 'manage_brainstorms', arguments: { action: 'list' } })
      ) as { items: Array<{ id: string }> }
      expect(storms.items.map((item) => item.id)).toContain(storm.brainstorm.id)
      const stormDetail = textResult(
        await client.callTool({
          name: 'manage_brainstorms',
          arguments: { action: 'get', brainstormId: storm.brainstorm.id }
        })
      ) as { nodes: unknown[] }
      expect(stormDetail.nodes).toHaveLength(1)
      const proposed = textResult(
        await client.callTool({
          name: 'manage_brainstorms',
          arguments: {
            action: 'propose_nodes',
            brainstormId: storm.brainstorm.id,
            nodes: [
              { tempId: 'p1', parentId: seedId, type: 'requirement', content: '外部提议需求' },
              { tempId: 'p2', parentId: 'p1', type: 'acceptance', content: '外部验收' }
            ]
          }
        })
      ) as { nodes: Array<{ status: string; source: string }>; idMap: Record<string, string> }
      expect(proposed.nodes).toHaveLength(2)
      expect(proposed.nodes.every((node) => node.status === 'proposed' && node.source === 'external')).toBe(true)
      expect(Object.keys(proposed.idMap)).toEqual(['p1', 'p2'])

      // 错误路径：非法 action、未知工具、删除动作都不存在
      const invalidAction = await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'delete', taskId: created.id }
      })
      expect(invalidAction.isError).toBe(true)
      const unknownTool = await client.callTool({ name: 'delete_task', arguments: {} })
      expect(unknownTool.isError).toBe(true)
      const modeIssue = textResult(
        await client.callTool({
          name: 'manage_issues',
          arguments: { action: 'create', taskId: created.id, title: '模式问题', severity: 'normal' }
        })
      ) as { id: string }
      const invalidIssueMode = await client.callTool({
        name: 'manage_issues',
        arguments: {
          action: 'verify',
          issueId: modeIssue.id,
          passed: true,
          mode: 'user_manual',
          results: []
        }
      })
      expect(invalidIssueMode.isError).toBe(true)

      // 调用日志记录了客户端标识、工具与耗时
      const integrations = test.core.logs.integrations({ kind: 'mcp', limit: 100 })
      const getNextLog = integrations.items.find((log) => log.toolOrRoute === 'get_next_task')
      expect(getNextLog?.client).toBe('mcp-http-test')
      expect(getNextLog?.ok).toBe(true)
      expect(integrations.items.some((log) => log.toolOrRoute === 'delete_task' && !log.ok)).toBe(true)
    } finally {
      await client.close()
    }
  })
})

describe('stdio 桥（子进程 → REST → 主服务）', () => {
  it('通过 Electron 可执行文件运行单文件桥并完成工具列表与调用', async () => {
    const test = await startServer()
    const bridgePath = path.resolve(process.cwd(), 'packages/mcp-stdio/dist/index.cjs')
    expect(fs.existsSync(bridgePath)).toBe(true)
    const client = new Client({ name: 'mcp-stdio-test', version: '1.0.0' })
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bridgePath],
      cwd: process.cwd(),
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        FLOWTASK_DATA_DIR: test.dir,
        FLOWTASK_CLIENT: 'stdio-bridge-test'
      }
    })
    try {
      await client.connect(transport)
      expect(client.getInstructions()).toContain('严格串行')
      expect(client.getInstructions()).toContain('CONCURRENT_CALL_REJECTED')
      const tools = await client.listTools()
      expect(tools.tools.map((tool) => tool.name)).toEqual(EXPECTED_TOOLS)
      const created = await client.callTool({
        name: 'manage_tasks',
        arguments: { action: 'create', title: 'stdio 创建的任务' }
      })
      expect(created.isError).not.toBe(true)
      const createdTask = textResult(created) as { id: string }
      const next = await client.callTool({ name: 'get_next_task', arguments: {} })
      expect(next.isError).not.toBe(true)
      expect(textResult(next)).toMatchObject({ task: { title: 'stdio 创建的任务' } })
      const sessions = test.core.cognitive.listSessions({ rootTaskId: createdTask.id }).items
      expect(sessions).toHaveLength(1)
      expect(sessions[0]).toMatchObject({
        origin: 'mcp-auto',
        triggerTool: 'task_created',
        triggerClient: 'stdio-bridge-test'
      })
      const invalid = await client.callTool({
        name: 'query_tasks',
        arguments: { mode: 'detail', taskId: 'not-a-uuid' }
      })
      expect(invalid.isError).toBe(true)
      const logs = test.core.logs.integrations({ kind: 'mcp', limit: 50 })
      const nextLog = logs.items.find((log) => log.toolOrRoute === 'get_next_task')
      expect(nextLog?.client).toBe('stdio-bridge-test')
      expect(nextLog?.ok).toBe(true)
    } finally {
      await client.close()
    }
  })
})
