import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createCore } from '@flowtask/core'
import { LocalApiServer } from '../index'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mcp-brainstorm-create-'))
  const core = createCore({ dataDir: dir })
  const server = new LocalApiServer(core, core.configStore, { version: 'test-version' })
  const port = await server.start()
  const token = core.configStore.get().apiToken
  cleanups.push(async () => {
    await server.stop()
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const client = new Client({ name: 'mcp-create-test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
          'x-flowtask-client': 'external-ai'
        }
      }
    })
  )
  cleanups.push(async () => {
    await client.close()
  })
  return { core, client }
}

function textResult(result: unknown): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content
  return JSON.parse(content?.find((item) => item.type === 'text')?.text ?? 'null')
}

describe('manage_brainstorms 外部创建动作', () => {
  it('真实 MCP 客户端可按用户种子创建风暴，工具数仍为 8 且审计来源为外部 AI', async () => {
    const { core, client } = await startServer()
    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toEqual([
      'get_next_task',
      'query_tasks',
      'manage_tasks',
      'submit_acceptance',
      'manage_issues',
      'record_evidence',
      'manage_brainstorms',
      'manage_delivery_gate'
    ])

    const created = await client.callTool({
      name: 'manage_brainstorms',
      arguments: {
        action: 'create',
        title: '旅行清单',
        seedIdea: '用户希望把散落的旅行准备事项集中成一个可勾选清单'
      }
    })
    expect(created.isError).not.toBe(true)
    const detail = textResult(created) as {
      brainstorm: {
        id: string
        title: string
        seedIdea: string
        stage: string
        status: string
      }
      nodes: Array<{ content: string; status: string; source: string }>
    }
    expect(detail.brainstorm).toMatchObject({
      title: '旅行清单',
      stage: 'idea',
      status: 'active'
    })
    expect(detail.nodes).toEqual([
      expect.objectContaining({
        content: '用户希望把散落的旅行准备事项集中成一个可勾选清单',
        status: 'accepted',
        source: 'user'
      })
    ])
    const audit = core.logs.audit({
      action: 'brainstorm.create',
      entityId: detail.brainstorm.id,
      limit: 1
    }).items[0]
    expect(audit).toMatchObject({ source: 'mcp', actor: 'external-ai' })
  })
})
