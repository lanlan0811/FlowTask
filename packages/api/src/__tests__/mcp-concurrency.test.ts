import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import { LocalApiServer } from '../index'
import { executeTool, type ToolCallResult, type ToolDefinition } from '../tool-registry'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 3000
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`等待超时：${label}`)
    await delay(10)
  }
}

function textResult(result: unknown): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content
  return JSON.parse(content?.find((item) => item.type === 'text')?.text ?? 'null')
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function startServer(): Promise<{
  core: FlowTaskCore
  dir: string
  port: number
  token: string
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mcp-concurrency-'))
  const core = createCore({ dataDir: dir })
  const server = new LocalApiServer(core, core.configStore, { version: 'test-version' })
  const port = await server.start()
  const token = core.configStore.get().apiToken
  cleanups.push(async () => {
    await server.stop()
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { core, dir, port, token }
}

function slowAcceptance(core: FlowTaskCore): {
  taskId: string
  criterionId: string
  started: () => number
  release: () => void
} {
  const task = core.tasks.create(
    { title: '并发工具调用测试任务', acceptanceCriteria: [{ content: '通过并发验收测试' }] },
    { source: 'ui', actor: 'concurrency-test' }
  )
  core.tasks.update(
    { taskId: task.id, status: 'in_progress' },
    { source: 'ui', actor: 'concurrency-test' }
  )
  const criterionId = core.tasks.detail(task.id).criteria[0]!.id
  const realSubmit = core.acceptance.submit.bind(core.acceptance)
  const gate = deferred<void>()
  let started = 0
  core.acceptance.submit = (async (...args: Parameters<typeof realSubmit>) => {
    started += 1
    await gate.promise
    return realSubmit(...args)
  }) as unknown as typeof core.acceptance.submit
  return {
    taskId: task.id,
    criterionId,
    started: () => started,
    release: () => gate.resolve()
  }
}

function submitArguments(slow: { taskId: string; criterionId: string }) {
  return {
    taskId: slow.taskId,
    passed: true,
    mode: 'ai_self',
    criteriaResults: [{ criterionId: slow.criterionId, result: 'passed' }]
  }
}

function callMcp(
  port: number,
  token: string,
  instance: string,
  name: string,
  args: unknown
): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/api/mcp/call`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      connection: 'close',
      'content-type': 'application/json',
      'x-flowtask-client': 'external-ai',
      'x-flowtask-mcp-instance': instance
    },
    body: JSON.stringify({ name, arguments: args })
  })
}

describe('MCP 工具调用单飞并发保护', () => {
  it('stdio 转发的同一实例已有调用在途时立即拒绝第二次，结束后可继续', async () => {
    const { core, port, token } = await startServer()
    const slow = slowAcceptance(core)
    const call = () =>
      callMcp(port, token, 'stdio-instance-0001', 'submit_acceptance', submitArguments(slow))

    const firstPromise = call()
    await waitFor(() => slow.started() === 1, '第一次调用进入工具')
    const secondPromise = call()
    await delay(80)
    const startedWhileFirstInFlight = slow.started()
    slow.release()
    const [first, second] = await Promise.all([firstPromise, secondPromise])

    expect(startedWhileFirstInFlight).toBe(1)
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    const firstBody = (await first.json()) as ToolCallResult
    const secondBody = (await second.json()) as ToolCallResult
    expect(firstBody.isError).not.toBe(true)
    expect(secondBody.isError).toBe(true)
    expect(textResult(secondBody)).toMatchObject({
      error: {
        code: 'CONCURRENT_CALL_REJECTED',
        message: expect.stringContaining('一次只能处理一个工具调用')
      }
    })

    const third = await callMcp(port, token, 'stdio-instance-0001', 'get_next_task', {})
    expect(third.ok).toBe(true)
    const thirdBody = (await third.json()) as ToolCallResult
    expect(thirdBody.isError).not.toBe(true)
    expect(slow.started()).toBe(1)

    const rejectedLog = core.logs.integrations({ kind: 'mcp', limit: 20 }).items.find(
      (log) => log.errorCode === 'CONCURRENT_CALL_REJECTED'
    )
    expect(rejectedLog).toMatchObject({
      toolOrRoute: 'submit_acceptance',
      client: 'external-ai',
      ok: false
    })
  })

  it('不同 stdio 实例互不阻塞，只有同一连接会被拒绝', async () => {
    const { core, port, token } = await startServer()
    const slow = slowAcceptance(core)
    const call = (instance: string) =>
      callMcp(port, token, instance, 'submit_acceptance', submitArguments(slow))

    const firstPromise = call('stdio-instance-aaaa')
    const secondPromise = call('stdio-instance-bbbb')
    await waitFor(() => slow.started() === 2, '两个不同实例都进入工具')
    slow.release()
    const [first, second] = await Promise.all([firstPromise, secondPromise])
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    const bodies = [
      (await first.json()) as ToolCallResult,
      (await second.json()) as ToolCallResult
    ]
    expect(
      bodies.every((body) => {
        const parsed = textResult(body) as { error?: { code?: string } }
        return parsed.error?.code !== 'CONCURRENT_CALL_REJECTED'
      })
    ).toBe(true)
  })

  it('Streamable HTTP 同一 MCP 会话拒绝并行调用，结束后顺序调用成功', async () => {
    const { core, port, token } = await startServer()
    const slow = slowAcceptance(core)
    const client = new Client({ name: 'mcp-concurrency-test', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${token}`,
            Connection: 'close',
            'x-flowtask-client': 'external-ai'
          }
        }
      })
    )
    cleanups.push(async () => {
      await client.close()
    })
    const call = () =>
      client.callTool({
        name: 'submit_acceptance',
        arguments: submitArguments(slow)
      })

    const firstPromise = call()
    await waitFor(() => slow.started() === 1, 'HTTP 第一次调用进入工具')
    const secondPromise = call()
    await delay(100)
    const startedWhileFirstInFlight = slow.started()
    slow.release()
    const [first, second] = await Promise.all([firstPromise, secondPromise])

    expect(startedWhileFirstInFlight).toBe(1)
    expect(first.isError).not.toBe(true)
    expect(second.isError).toBe(true)
    expect(textResult(second)).toMatchObject({
      error: { code: 'CONCURRENT_CALL_REJECTED' }
    })
    const third = await client.callTool({ name: 'get_next_task', arguments: {} })
    expect(third.isError).not.toBe(true)
    expect(slow.started()).toBe(1)
  })

  it('工具异常与超时都会释放单飞状态，后续调用可重新进入', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-mcp-guard-release-'))
    const core = createCore({ dataDir: dir })
    cleanups.push(async () => {
      core.close()
      fs.rmSync(dir, { recursive: true, force: true })
    })

    let throwCalls = 0
    const throwing: ToolDefinition = {
      name: 'throwing_tool',
      title: '异常工具',
      description: '验证异常释放',
      inputSchema: z.object({}),
      annotations: { title: '异常工具' },
      handler: () => {
        throwCalls += 1
        if (throwCalls === 1) throw new Error('boom')
        return { ok: true }
      }
    }
    const context = { client: 'release-test', connectionKey: 'release-connection' }
    const failed = await executeTool(core, [throwing], 'throwing_tool', {}, context)
    expect(failed.isError).toBe(true)
    const afterFailure = await executeTool(core, [throwing], 'throwing_tool', {}, context)
    expect(afterFailure.isError).not.toBe(true)
    expect(throwCalls).toBe(2)

    vi.useFakeTimers()
    try {
      let timeoutCalls = 0
      const hanging: ToolDefinition = {
        name: 'hanging_tool',
        title: '超时工具',
        description: '验证超时释放',
        inputSchema: z.object({}),
        annotations: { title: '超时工具' },
        handler: () => {
          timeoutCalls += 1
          if (timeoutCalls === 1) return new Promise<never>(() => undefined)
          return { ok: true }
        }
      }
      const first = executeTool(
        core,
        [hanging],
        'hanging_tool',
        {},
        { client: 'timeout-test', connectionKey: 'timeout-connection' }
      )
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(30_000)
      const timedOut = await first
      expect(timedOut.isError).toBe(true)
      const next = await executeTool(
        core,
        [hanging],
        'hanging_tool',
        {},
        { client: 'timeout-test', connectionKey: 'timeout-connection' }
      )
      expect(next.isError).not.toBe(true)
      expect(timeoutCalls).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('真实 stdio 桥发送每进程实例标识，同桥并行调用被服务端拒绝', async () => {
    const { core, dir } = await startServer()
    const slow = slowAcceptance(core)
    const bridgePath = path.resolve(process.cwd(), 'packages/mcp-stdio/dist/index.cjs')
    const client = new Client({ name: 'mcp-stdio-concurrency-test', version: '1.0.0' })
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bridgePath],
      cwd: process.cwd(),
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        FLOWTASK_DATA_DIR: dir,
        FLOWTASK_CLIENT: 'stdio-concurrency-test'
      }
    })
    cleanups.push(async () => {
      await client.close()
    })
    await client.connect(transport)
    const call = () =>
      client.callTool({
        name: 'submit_acceptance',
        arguments: submitArguments(slow)
      })

    const firstPromise = call()
    await waitFor(() => slow.started() === 1, 'stdio 第一次调用进入工具')
    const secondPromise = call()
    await delay(100)
    const startedWhileFirstInFlight = slow.started()
    slow.release()
    const [first, second] = await Promise.all([firstPromise, secondPromise])
    expect(startedWhileFirstInFlight).toBe(1)
    expect(first.isError).not.toBe(true)
    expect(second.isError).toBe(true)
    expect(textResult(second)).toMatchObject({
      error: { code: 'CONCURRENT_CALL_REJECTED' }
    })
  })
})
