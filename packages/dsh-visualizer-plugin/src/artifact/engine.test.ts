import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionEventLike } from '../protocol'
import { VisualizerStore } from '../store'
import { ArtifactStore } from './artifact-store'
import { ArtifactIndexer } from './engine'

let directory: string | null = null
let base: VisualizerStore | null = null

afterEach(() => {
  base?.close()
  base = null
  if (directory) fs.rmSync(directory, { recursive: true, force: true })
  directory = null
})

async function setup(options: { snapshotsEnabled?: boolean } = {}) {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-artifact-engine-'))
  const cwd = path.join(directory, 'workspace')
  fs.mkdirSync(cwd, { recursive: true })
  base = await VisualizerStore.open(path.join(directory, 'visualizer.sqlite'), { now: () => 5_000 })
  expect(base).not.toBeNull()
  const store = new ArtifactStore(base!.database, {
    snapshotsEnabled: options.snapshotsEnabled === true,
    now: () => 5_000
  })
  const indexer = new ArtifactIndexer({ store, now: () => 5_000 })
  return { cwd, store, indexer }
}

function call(seq: number, callId: string, name: string, args: Record<string, unknown>): SessionEventLike {
  return {
    type: 'tool/call',
    seq,
    time: 1_000 + seq,
    data: { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) }
  }
}

function result(seq: number, callId: string, text = 'ok', isError = false): SessionEventLike {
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
        content: [{ type: 'text', text }],
        isError
      }
    }
  }
}

describe('ArtifactIndexer', () => {
  it('实时识别创建、重复内容、修改和删除，并记录版本与来源', async () => {
    const { cwd, store, indexer } = await setup({ snapshotsEnabled: true })
    const file = path.join(cwd, 'src', 'main.ts')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'export const value = 1\n', 'utf8')
    await indexer.live('session-live', call(1, 'call-write', 'write', {
      file_path: 'src/main.ts',
      content: 'export const value = 1\n'
    }), { cwd })
    await indexer.live('session-live', result(2, 'call-write'), { cwd })
    await indexer.drain('session-live')
    const artifact = store.getArtifactByIdentity('session-live', 'file:src/main.ts')
    expect(artifact?.status).toBe('available')
    expect(artifact?.type).toBe('code')
    expect(artifact?.contentHash).toBeTruthy()
    expect(artifact?.versionCount).toBe(1)
    expect(store.getSnapshot(artifact!.latestVersionId!)).toBeDefined()

    await indexer.live('session-live', call(3, 'call-same', 'write', {
      file_path: 'src/main.ts',
      content: 'export const value = 1\n'
    }), { cwd })
    await indexer.live('session-live', result(4, 'call-same'), { cwd })
    await indexer.drain('session-live')
    expect(store.getArtifact(artifact!.id)?.versionCount).toBe(1)

    fs.writeFileSync(file, 'export const value = 2\n', 'utf8')
    await indexer.live('session-live', call(5, 'call-edit', 'edit', {
      file_path: 'src/main.ts',
      old_string: 'value = 1',
      new_string: 'value = 2'
    }), { cwd })
    await indexer.live('session-live', result(6, 'call-edit'), { cwd })
    await indexer.drain('session-live')
    expect(store.getArtifact(artifact!.id)?.versionCount).toBe(2)
    expect(store.getArtifact(artifact!.id)?.status).toBe('updated')

    fs.rmSync(file)
    await indexer.live('session-live', call(7, 'call-delete', 'apply_patch', {
      input: '*** Begin Patch\n*** Delete File: src/main.ts\n*** End Patch'
    }), { cwd })
    await indexer.live('session-live', result(8, 'call-delete'), { cwd })
    await indexer.drain('session-live')
    const deleted = store.getArtifact(artifact!.id)
    expect(deleted?.status).toBe('deleted')
    expect(deleted?.versionCount).toBe(3)
    expect(store.getStateAtCursor(artifact!.id, 6)).toMatchObject({ visible: true, version: 2 })
    expect(store.getStateAtCursor(artifact!.id, 8)).toMatchObject({ visible: true, status: 'deleted' })
  })

  it('历史回填不把当前文件内容冒充过去版本，仅增加当前观察版本', async () => {
    const { cwd, store, indexer } = await setup({ snapshotsEnabled: true })
    fs.writeFileSync(path.join(cwd, 'report.md'), '# Final\n', 'utf8')
    const events: SessionEventLike[] = [
      call(10, 'call-history', 'write', { file_path: 'report.md', content: '# Final\n' }),
      result(11, 'call-history')
    ]
    await indexer.backfill('session-history', events, { cwd })
    await indexer.drain('session-history')
    const artifact = store.getArtifactByIdentity('session-history', 'file:report.md')
    expect(artifact).toBeDefined()
    const versions = store.listVersions(artifact!.id)
    expect(versions).toHaveLength(2)
    const eventVersion = versions.find((version) => version.sourceEventSeq === 11)
    const observedVersion = versions.find((version) => version.sourceEventSeq === undefined)
    expect(eventVersion?.changeType).toBe('unknown')
    expect(eventVersion?.contentHash).toBeUndefined()
    expect(store.getSnapshot(eventVersion!.id)).toBeUndefined()
    expect(observedVersion?.contentHash).toBeTruthy()
    expect(store.getSnapshot(observedVersion!.id)).toBeDefined()
    expect(store.getStateAtCursor(artifact!.id, 11)).toMatchObject({
      visible: true,
      version: eventVersion?.version
    })
    expect(store.getStateAtCursor(artifact!.id, 12)?.versionId).toBe(eventVersion?.id)
  })

  it('越权路径只记录未验证产物，不读取目录外文件', async () => {
    const { cwd, store, indexer } = await setup()
    fs.writeFileSync(path.join(directory!, 'outside.txt'), 'secret', 'utf8')
    await indexer.live('session-outside', call(1, 'call-out', 'write', {
      file_path: '../outside.txt',
      content: 'x'
    }), { cwd })
    await indexer.live('session-outside', result(2, 'call-out'), { cwd })
    await indexer.drain('session-outside')
    const listed = store.listArtifacts({ sessionId: 'session-outside' })
    expect(listed.total).toBe(1)
    expect(listed.artifacts[0]?.status).toBe('unverified')
    expect(listed.artifacts[0]?.relativePath).toBeUndefined()
    expect(JSON.stringify(listed.artifacts[0])).not.toContain('../outside')
    expect(store.listVersions(listed.artifacts[0]!.id)).toHaveLength(0)
  })

  it('补丁移动建立明确替代关系，失败结果与纯读取不产生产物', async () => {
    const { cwd, store, indexer } = await setup()
    fs.writeFileSync(path.join(cwd, 'old.txt'), 'moved', 'utf8')
    fs.renameSync(path.join(cwd, 'old.txt'), path.join(cwd, 'new.txt'))
    await indexer.live('session-move', call(1, 'call-move', 'apply_patch', {
      input: '*** Begin Patch\n*** Update File: old.txt\n*** Move to: new.txt\n@@\n-moved\n+moved\n*** End Patch'
    }), { cwd })
    await indexer.live('session-move', result(2, 'call-move'), { cwd })
    await indexer.live('session-move', call(3, 'call-read', 'read', { file_path: 'new.txt' }), { cwd })
    await indexer.live('session-move', result(4, 'call-read'), { cwd })
    await indexer.live('session-move', call(5, 'call-failed', 'write', { file_path: 'failed.txt', content: 'x' }), { cwd })
    await indexer.live('session-move', result(6, 'call-failed', 'failed', true), { cwd })
    await indexer.drain('session-move')
    const target = store.getArtifactByIdentity('session-move', 'file:new.txt')
    const source = store.getArtifactByIdentity('session-move', 'file:old.txt')
    expect(target).toBeDefined()
    expect(source?.status).toBe('deleted')
    expect(store.listRelations(target!.id)).toContainEqual(expect.objectContaining({
      sourceArtifactId: target!.id,
      targetArtifactId: source!.id,
      relationType: 'supersedes'
    }))
    expect(store.getArtifactByIdentity('session-move', 'file:failed.txt')).toBeUndefined()
    expect(store.listArtifacts({ sessionId: 'session-move' }).total).toBe(2)
  })

  it('不同 Agent/Session 修改同一路径时保留独立产物与父 Agent 关系', async () => {
    const { cwd, store, indexer } = await setup()
    fs.writeFileSync(path.join(cwd, 'shared.md'), '# shared\n', 'utf8')
    const events: SessionEventLike[] = [
      call(1, 'call-shared', 'write', { file_path: 'shared.md', content: '# shared\n' }),
      result(2, 'call-shared')
    ]
    await indexer.backfill('session-parent', events, { cwd })
    await indexer.backfill('session-child', events, { cwd, parentSessionId: 'session-parent' })
    await indexer.drain()
    const parent = store.getArtifactByIdentity('session-parent', 'file:shared.md')
    const child = store.getArtifactByIdentity('session-child', 'file:shared.md')
    expect(parent).toBeDefined()
    expect(child).toBeDefined()
    expect(parent?.id).not.toBe(child?.id)
    expect(parent?.sourceAgentId).toBe('session-parent')
    expect(child?.sourceAgentId).toBe('session-child')
    expect(child?.parentAgentId).toBe('session-parent')
    expect(store.listArtifacts({ sessionId: 'session-parent' }).total).toBe(1)
    expect(store.listArtifacts({ sessionId: 'session-child' }).total).toBe(1)
  })

  it('重复回填/实时事件幂等，缓存清空后可重建元数据', async () => {
    const { cwd, store, indexer } = await setup()
    fs.writeFileSync(path.join(cwd, 'rebuild.md'), '# rebuild\n', 'utf8')
    const events: SessionEventLike[] = [
      call(1, 'call-rebuild', 'write', { file_path: 'rebuild.md', content: '# rebuild\n' }),
      result(2, 'call-rebuild')
    ]
    await indexer.backfill('session-rebuild', events, { cwd })
    await indexer.backfill('session-rebuild', events, { cwd })
    await indexer.live('session-rebuild', events[0]!, { cwd })
    await indexer.live('session-rebuild', events[1]!, { cwd })
    await indexer.drain('session-rebuild')
    const before = store.getArtifactByIdentity('session-rebuild', 'file:rebuild.md')
    expect(before?.versionCount).toBe(2)
    store.resetSessionArtifacts('session-rebuild')
    expect(store.getArtifactByIdentity('session-rebuild', 'file:rebuild.md')).toBeUndefined()
    await indexer.backfill('session-rebuild', events, { cwd })
    await indexer.drain('session-rebuild')
    const rebuilt = store.getArtifactByIdentity('session-rebuild', 'file:rebuild.md')
    expect(rebuilt?.versionCount).toBe(2)
    expect(rebuilt?.status).toBe('available')
  })

  it('同一文件多次修改产生多个内容版本，不同 Agent 的不同文件保持独立', async () => {
    const { cwd, store, indexer } = await setup({ snapshotsEnabled: true })
    const file = path.join(cwd, 'iterations.md')
    fs.writeFileSync(file, '# v1\n', 'utf8')
    await indexer.live('session-iterations', call(1, 'c1', 'write', { file_path: 'iterations.md', content: '# v1\n' }), { cwd })
    await indexer.live('session-iterations', result(2, 'c1'), { cwd })
    for (const [index, version] of ['# v2\n', '# v3\n'].entries()) {
      fs.writeFileSync(file, version, 'utf8')
      const base = 3 + index * 2
      await indexer.live('session-iterations', call(base, `c${base}`, 'edit', {
        file_path: 'iterations.md',
        old_string: '# v1',
        new_string: version.trim()
      }), { cwd })
      await indexer.live('session-iterations', result(base + 1, `c${base}`), { cwd })
    }
    await indexer.drain('session-iterations')
    const iterations = store.getArtifactByIdentity('session-iterations', 'file:iterations.md')
    expect(iterations?.versionCount).toBe(3)
    expect(store.listVersions(iterations!.id).filter((version) => version.contentHash)).toHaveLength(3)

    fs.writeFileSync(path.join(cwd, 'parent.md'), '# parent\n', 'utf8')
    fs.writeFileSync(path.join(cwd, 'child.md'), '# child\n', 'utf8')
    await indexer.backfill('agent-parent', [
      call(1, 'p1', 'write', { file_path: 'parent.md', content: '# parent\n' }),
      result(2, 'p1')
    ], { cwd })
    await indexer.backfill('agent-child', [
      call(1, 'k1', 'write', { file_path: 'child.md', content: '# child\n' }),
      result(2, 'k1')
    ], { cwd, parentSessionId: 'agent-parent' })
    await indexer.drain()
    expect(store.listArtifacts({ sessionId: 'agent-parent' }).artifacts.map((item) => item.name)).toEqual(['parent.md'])
    expect(store.listArtifacts({ sessionId: 'agent-child' }).artifacts.map((item) => item.name)).toEqual(['child.md'])
  })
})
