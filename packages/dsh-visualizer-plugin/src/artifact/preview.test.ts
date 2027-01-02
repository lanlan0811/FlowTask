import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VisualizerStore } from '../store'
import { ArtifactStore } from './artifact-store'
import { ArtifactPreviewService } from './preview'
import type { ArtifactRecord, ArtifactVersionRecord } from './types'

let directory: string | null = null
let base: VisualizerStore | null = null

afterEach(() => {
  base?.close()
  base = null
  if (directory) fs.rmSync(directory, { recursive: true, force: true })
  directory = null
})

function artifact(overrides: Partial<ArtifactRecord> = {}): ArtifactRecord {
  return {
    id: 'art:preview-test',
    sessionId: 'session-preview',
    identityKey: 'file:file.txt',
    type: 'code',
    status: 'available',
    name: 'file.txt',
    relativePath: 'file.txt',
    resourceRef: 'file.txt',
    mimeType: 'text/plain',
    sizeBytes: 10,
    createdAt: 1_000,
    updatedAt: 1_000,
    latestVersionId: 'ver:preview-test',
    latestConfidence: 'verified',
    versionCount: 1,
    metadata: {},
    ...overrides
  }
}

function version(overrides: Partial<ArtifactVersionRecord> = {}): ArtifactVersionRecord {
  return {
    id: 'ver:preview-test',
    artifactId: 'art:preview-test',
    sessionId: 'session-preview',
    version: 1,
    contentHash: 'hash',
    sourceEventSeq: 2,
    sourceType: 'tool-result',
    changeType: 'created',
    createdAt: 1_000,
    dedupeKey: 'seq:2:call:created:hash',
    metadata: {},
    ...overrides
  }
}

async function setup() {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-artifact-preview-'))
  const cwd = path.join(directory, 'workspace')
  fs.mkdirSync(cwd)
  base = await VisualizerStore.open(path.join(directory, 'visualizer.sqlite'))
  const store = new ArtifactStore(base!.database)
  const preview = new ArtifactPreviewService({
    store,
    getContext: async () => ({ cwd, native: true })
  })
  return { cwd, store, preview }
}

describe('artifact preview limits', () => {
  it('超长文本只返回受限预览并标记截断', async () => {
    const { cwd, store, preview } = await setup()
    fs.writeFileSync(path.join(cwd, 'file.ts'), 'a'.repeat(300 * 1024), 'utf8')
    store.upsertArtifact(artifact({
      name: 'file.ts',
      relativePath: 'file.ts',
      resourceRef: 'file.ts',
      mimeType: 'text/typescript'
    }))
    store.insertVersion(version())
    const manifest = await preview.getManifest('art:preview-test', {})
    expect(manifest.kind).toBe('code')
    expect(manifest.truncated).toBe(true)
    expect(Buffer.byteLength(manifest.text ?? '', 'utf8')).toBeLessThan(300 * 1024)
  })

  it('超大图片只返回元数据并拒绝二进制预览', async () => {
    const { cwd, store, preview } = await setup()
    const buffer = Buffer.alloc(11 * 1024 * 1024)
    buffer.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
    fs.writeFileSync(path.join(cwd, 'large.png'), buffer)
    store.upsertArtifact(artifact({
      type: 'image',
      name: 'large.png',
      relativePath: 'large.png',
      resourceRef: 'large.png',
      mimeType: 'image/png',
      sizeBytes: buffer.length
    }))
    store.insertVersion(version())
    const manifest = await preview.getManifest('art:preview-test', {})
    expect(manifest.kind).toBe('binary')
    expect(manifest.truncated).toBe(true)
    expect(manifest.message).toContain('超出')
    await expect(preview.getBinaryTarget('art:preview-test', {})).rejects.toMatchObject({ status: 413 })
  })
})
