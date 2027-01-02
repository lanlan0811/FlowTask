import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { VisualizerStore } from '../store'
import { ArtifactStore } from './artifact-store'
import { ArtifactIndexer } from './engine'
import { GitAdapter, GitAdapterError, parseGitStatus } from './git'

let directory: string | null = null
let base: VisualizerStore | null = null

afterEach(() => {
  base?.close()
  base = null
  if (directory) {
    try {
      const stack = [directory]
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
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch {
      // Git 在 Windows 上可能保留只读索引文件；清理失败不改变测试断言结果。
    }
  }
  directory = null
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : os.devNull,
      GIT_OPTIONAL_LOCKS: '0'
    }
  }).trim()
}

function makeRepo(): { cwd: string; repo: string } {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-artifact-git-'))
  const repo = path.join(directory, 'repo')
  fs.mkdirSync(repo)
  git(repo, ['init'])
  git(repo, ['config', 'user.email', 'fixture@example.com'])
  git(repo, ['config', 'user.name', 'Fixture'])
  fs.writeFileSync(path.join(repo, 'tracked.txt'), 'v1\n', 'utf8')
  git(repo, ['add', 'tracked.txt'])
  git(repo, ['commit', '-m', 'init', '--no-gpg-sign'])
  return { cwd: repo, repo }
}

describe('artifact Git adapter', () => {
  it('解析 porcelain -z 的修改、未跟踪、删除和重命名条目', () => {
    const entries = parseGitStatus(' M a.txt\0?? b.txt\0 D c.txt\0R  new.txt\0old.txt\0')
    expect(entries).toEqual([
      { path: 'a.txt', status: ' M', deleted: false },
      { path: 'b.txt', status: '??', deleted: false },
      { path: 'c.txt', status: ' D', deleted: true },
      { path: 'new.txt', status: 'R ', deleted: false }
    ])
  })

  it('显式刷新记录 Git 变更但不归因 Agent、不改动仓库', async () => {
    const { cwd } = makeRepo()
    fs.writeFileSync(path.join(cwd, 'tracked.txt'), 'v2\n', 'utf8')
    fs.writeFileSync(path.join(cwd, 'new.md'), '# New\n', 'utf8')
    const beforeHead = git(cwd, ['rev-parse', 'HEAD'])
    const beforeStatus = git(cwd, ['status', '--porcelain=v1'])
    base = await VisualizerStore.open(path.join(directory!, 'visualizer.sqlite'))
    const store = new ArtifactStore(base!.database)
    const indexer = new ArtifactIndexer({ store })
    const adapter = new GitAdapter(indexer)
    const result = await adapter.refresh('session-git', cwd)
    await indexer.drain('session-git')
    expect(result).toEqual({ changed: 2, recorded: 2, skipped: 0 })
    const listed = store.listArtifacts({ sessionId: 'session-git' })
    expect(listed.total).toBe(2)
    const tracked = listed.artifacts.find((item) => item.name === 'tracked.txt')!
    const untracked = listed.artifacts.find((item) => item.name === 'new.md')!
    expect(tracked.sourceAgentId).toBeUndefined()
    expect(untracked.sourceAgentId).toBeUndefined()
    expect(tracked.latestConfidence).toBe('correlated')
    const provenance = store.listProvenance(tracked.id)
    expect(provenance[0]).toMatchObject({
      sourceType: 'git',
      confidence: 'correlated',
      toolCallId: 'git:status:observation'
    })
    expect(provenance[0]?.evidence).toMatchObject({ attribution: 'none' })
    const versions = store.listVersions(tracked.id)
    expect(versions[0]?.sourceEventSeq).toBeUndefined()
    expect(git(cwd, ['rev-parse', 'HEAD'])).toBe(beforeHead)
    expect(git(cwd, ['status', '--porcelain=v1'])).toBe(beforeStatus)
  })

  it('拒绝工作目录位于仓库子目录时访问仓库根', async () => {
    const { repo } = makeRepo()
    const child = path.join(repo, 'sub')
    fs.mkdirSync(child)
    base = await VisualizerStore.open(path.join(directory!, 'visualizer.sqlite'))
    const store = new ArtifactStore(base!.database)
    const adapter = new GitAdapter(new ArtifactIndexer({ store }))
    await expect(adapter.refresh('session-child', child)).rejects.toMatchObject<Partial<GitAdapterError>>({
      code: 'repo_root_outside'
    })
  })
})
