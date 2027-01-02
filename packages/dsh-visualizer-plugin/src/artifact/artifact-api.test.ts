import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionEventLike, SessionHeaderLike, SessionQueryLike, SessionStreamMessage } from '../protocol'
import { VisualizerService } from '../service'
import { VisualizerStore } from '../store'

const cleanup: (() => void | Promise<void>)[] = []

afterEach(async () => {
  for (const action of cleanup.splice(0).reverse()) await action()
})

function toolCall(seq: number, callId: string, name: string, args: Record<string, unknown>): SessionEventLike {
  return {
    type: 'tool/call',
    seq,
    time: 1_000 + seq,
    data: { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) }
  }
}

function toolResult(seq: number, callId: string): SessionEventLike {
  return {
    type: 'tool/result',
    seq,
    time: 1_000 + seq,
    data: {
      turn: 1,
      step: 1,
      message: {
        role: 'tool',
        toolCallId: callId,
        content: [{ type: 'text', text: 'ok' }]
      }
    }
  }
}

async function setup() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-artifact-api-'))
  const cwd = path.join(directory, 'workspace')
  fs.mkdirSync(cwd, { recursive: true })
  const file = path.join(cwd, 'report.md')
  fs.writeFileSync(file, '# Report v1\nAuthorization: Bearer secret-token\n', 'utf8')
  const header: SessionHeaderLike = {
    id: 'artifact-session',
    createdAt: 1_000,
    cwd,
    version: 4,
    isSeeded: false
  }
  const events: SessionEventLike[] = [
    toolCall(1, 'call-write', 'write', { file_path: 'report.md', content: '# Report v1\n' }),
    toolResult(2, 'call-write')
  ]
  const query: SessionQueryLike = {
    async listSessions() {
      return [{ header, live: true, persisted: true }]
    },
    async readSession() {
      return { session: header, inheritedEventCount: 0, events }
    }
  }
  const store = await VisualizerStore.open(path.join(directory, 'visualizer.sqlite'))
  const service = new VisualizerService({
    sessionQuery: query,
    store,
    pluginVersion: 'test',
    artifactSnapshots: true
  })
  cleanup.push(() => removeTree(directory))
  cleanup.push(() => service.dispose())
  await service.start()
  await service.getSnapshot(header.id)
  const server = http.createServer((request, response) => {
    void service.handleRequest(request, response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing address')
  const base = `http://127.0.0.1:${address.port}/flowtask-visualizer/api`
  return { service, base, cwd, file, header }
}

function removeTree(target: string): void {
  try {
    const stack = [target]
    while (stack.length > 0) {
      const current = stack.pop()!
      const stat = fs.lstatSync(current)
      if (stat.isDirectory()) {
        fs.chmodSync(current, 0o777)
        for (const child of fs.readdirSync(current)) stack.push(path.join(current, child))
      } else {
        fs.chmodSync(current, 0o666)
      }
    }
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  } catch {
    // Windows 上 Git 索引文件可能只读，清理失败不影响接口断言。
  }
}

async function json<T>(response: Response): Promise<T> {
  return await response.json() as T
}

describe('Artifact API integration', () => {
  it('列表、详情、预览、脱敏和历史无快照拒绝均通过只读接口工作', async () => {
    const { base } = await setup()
    const listResponse = await fetch(`${base}/artifacts?sessionId=artifact-session`)
    expect(listResponse.status).toBe(200)
    const list = await json<{
      ok: boolean
      total: number
      artifacts: Array<{ id: string; status: string; latestVersionId: string }>
    }>(listResponse)
    expect(list.ok).toBe(true)
    expect(list.total).toBe(1)
    const artifact = list.artifacts[0]!
    expect(artifact.status).toBe('available')

    const detailResponse = await fetch(`${base}/artifacts/${artifact.id}`)
    const detail = await json<{
      versions: Array<{ id: string; sourceEventSeq?: number; changeType: string }>
    }>(detailResponse)
    expect(detail.versions).toHaveLength(2)
    const historical = detail.versions.find((version) => version.sourceEventSeq === 2)!
    const current = detail.versions.find((version) => version.sourceEventSeq === undefined)!

    const previewResponse = await fetch(`${base}/artifacts/${artifact.id}/preview`)
    const preview = await json<{ preview: { kind: string; text: string; source: string } }>(previewResponse)
    expect(preview.preview.kind).toBe('markdown')
    expect(preview.preview.source).toBe('current')
    expect(preview.preview.text).toContain('# Report v1')
    expect(preview.preview.text).not.toContain('secret-token')
    expect(preview.preview.text).toContain('[REDACTED]')

    const historicalPreview = await fetch(`${base}/artifacts/${artifact.id}/preview?versionId=${historical.id}`)
    expect(historicalPreview.status).toBe(409)
    const historicalBody = await json<{ code: string }>(historicalPreview)
    expect(historicalBody.code).toBe('snapshot_unavailable')

    const diff = await fetch(`${base}/artifacts/${artifact.id}/diff?from=${historical.id}&to=${current.id}`)
    expect(diff.status).toBe(409)
    expect((await json<{ code: string }>(diff)).code).toBe('snapshot_unavailable')
    const invalid = await fetch(`${base}/artifacts/not-an-id`)
    expect(invalid.status).toBe(400)
  })

  it('实时编辑、版本差异和显式重新验证保持回放语义', async () => {
    const { service, base, file, header } = await setup()
    const initialList = await json<{ artifacts: Array<{ id: string }> }>(
      await fetch(`${base}/artifacts?sessionId=${header.id}`)
    )
    const artifactId = initialList.artifacts[0]!.id
    fs.writeFileSync(file, '# Report v2\nAuthorization: Bearer secret-token\n', 'utf8')
    await service.onSessionEvent({ id: header.id }, toolCall(3, 'call-edit', 'edit', {
      file_path: 'report.md',
      old_string: '# Report v1',
      new_string: '# Report v2'
    }))
    await service.onSessionEvent({ id: header.id }, toolResult(4, 'call-edit'))
    const detail = await json<{
      versions: Array<{ id: string; sourceEventSeq?: number; version: number; changeType: string }>
    }>(await fetch(`${base}/artifacts/${artifactId}`))
    expect(detail.versions.length).toBe(3)
    const versions = [...detail.versions].sort((left, right) => left.version - right.version)
    const diffResponse = await fetch(`${base}/artifacts/${artifactId}/diff?from=${versions[1]!.id}&to=${versions[2]!.id}`)
    expect(diffResponse.status).toBe(200)
    const diff = await json<{ diff: { added: number; removed: number; changes: unknown[] } }>(diffResponse)
    expect(diff.diff.added).toBeGreaterThan(0)
    expect(diff.diff.removed).toBeGreaterThan(0)
    expect(JSON.stringify(diff)).not.toContain('secret-token')

    fs.writeFileSync(file, '# Report v3\n', 'utf8')
    const revalidated = await json<{
      versions: Array<{ sourceEventSeq?: number; version: number }>
    }>(await fetch(`${base}/artifacts/${artifactId}/revalidate`))
    expect(revalidated.versions.length).toBe(4)
    const newest = revalidated.versions.reduce((left, right) => left.version > right.version ? left : right)
    expect(newest.sourceEventSeq).toBeUndefined()
    const replay = await json<{ artifacts: unknown[] }>(
      await fetch(`${base}/artifacts?sessionId=${header.id}&atSeq=4`)
    )
    expect(replay.artifacts).toHaveLength(1)
  })

  it('Session 流发送仅含标识的 Artifact 通知', async () => {
    const { service, base, file, header } = await setup()
    const initialList = await json<{ artifacts: Array<{ id: string }> }>(
      await fetch(`${base}/artifacts?sessionId=${header.id}`)
    )
    const artifactId = initialList.artifacts[0]!.id
    const controller = new AbortController()
    const response = await fetch(`${base}/sessions/${header.id}/stream?afterRevision=999999`, {
      signal: controller.signal
    })
    expect(response.status).toBe(200)
    const reader = response.body?.getReader()
    if (!reader) throw new Error('missing stream')
    let initialBuffer = ''
    let ready = false
    while (!ready) {
      const chunk = await reader.read()
      if (chunk.done || !chunk.value) break
      initialBuffer += new TextDecoder().decode(chunk.value)
      const lines = initialBuffer.split('\n')
      initialBuffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        const message = JSON.parse(line) as SessionStreamMessage
        if (message.type === 'snapshot') ready = true
      }
    }
    expect(ready).toBe(true)
    fs.writeFileSync(file, '# Report live\n', 'utf8')
    await service.onSessionEvent({ id: header.id }, toolCall(3, 'call-live', 'write', {
      file_path: 'report.md',
      content: '# Report live\n'
    }))
    await service.onSessionEvent({ id: header.id }, toolResult(4, 'call-live'))
    let found = false
    for (let attempt = 0; attempt < 20 && !found; attempt += 1) {
      const chunk = await reader.read()
      if (chunk.done || !chunk.value) break
      const text = new TextDecoder().decode(chunk.value)
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        const message = JSON.parse(line) as SessionStreamMessage
        if (message.type === 'artifact') {
          expect(message.notification.artifactId).toBe(artifactId)
          expect(JSON.stringify(message)).not.toContain('# Report live')
          found = true
        }
      }
    }
    expect(found).toBe(true)
    controller.abort()
    await reader.cancel().catch(() => undefined)
  })

  it('Git 只读刷新接口记录外部变更且不伪造 Agent 归因', async () => {
    const { base, cwd, header } = await setup()
    execFileSync('git', ['init'], { cwd, windowsHide: true, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'fixture@example.com'], { cwd, windowsHide: true })
    execFileSync('git', ['config', 'user.name', 'Fixture'], { cwd, windowsHide: true })
    fs.writeFileSync(path.join(cwd, 'untracked.md'), '# Git observed\n', 'utf8')
    const response = await fetch(`${base}/artifacts/git/refresh?sessionId=${header.id}`)
    expect(response.status).toBe(200)
    const result = await json<{ changed: number; recorded: number; skipped: number }>(response)
    expect(result.changed).toBeGreaterThanOrEqual(1)
    expect(result.recorded).toBeGreaterThanOrEqual(1)
    const list = await json<{ artifacts: Array<{ name: string; sourceAgentId?: string }> }>(
      await fetch(`${base}/artifacts?sessionId=${header.id}&keyword=untracked`)
    )
    const gitArtifact = list.artifacts.find((item) => item.name === 'untracked.md')
    expect(gitArtifact).toBeDefined()
    expect(gitArtifact?.sourceAgentId).toBeUndefined()
  })
})
