import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestCore, errorCode, mcp, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
const hasGit = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0

function comparablePath(value: string): string {
  const resolved = fs.realpathSync.native(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('证据与附件', () => {
  it('支持笔记、链接与文件附件，并可关联问题与验收标准', () => {
    const test = setup()
    const { core } = test
    const task = core.tasks.create({ title: '任务', acceptanceCriteria: [{ content: '标准' }] }, ui())
    const criterion = core.tasks.detail(task.id).criteria[0]!
    const issue = core.issues.create({ taskId: task.id, title: '问题' }, ui())

    const note = core.evidence.add(
      {
        taskId: task.id,
        kind: 'note',
        title: '复现记录',
        content: '**步骤**\n\n1. 打开页面',
        issueId: issue.id,
        criterionId: criterion.id
      },
      mcp()
    )
    expect(note.kind).toBe('note')
    expect(note.source).toBe('mcp')
    expect(note.issueId).toBe(issue.id)
    expect(note.criterionId).toBe(criterion.id)
    expect(note.artifact).toBeNull()

    const link = core.evidence.add(
      { taskId: task.id, kind: 'link', title: '报告', content: 'https://example.com/report' },
      ui()
    )
    expect(link.kind).toBe('link')
    expect(
      errorCode(() =>
        core.evidence.add(
          { taskId: task.id, kind: 'link', title: '坏链接', content: 'javascript:alert(1)' },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')
    expect(
      errorCode(() =>
        core.evidence.add(
          {
            taskId: task.id,
            kind: 'note',
            title: '错误关联',
            content: '内容',
            issueId: '00000000-0000-4000-8000-000000000000'
          },
          ui()
        )
      )
    ).toBe('VALIDATION_FAILED')

    const filePath = path.join(test.dir, 'sample.txt')
    fs.writeFileSync(filePath, 'hello artifact')
    expect(
      errorCode(() => core.evidence.uploadFile({ taskId: task.id }, filePath, mcp()))
    ).toBe('FORBIDDEN')
    const fileEvidence = core.evidence.uploadFile({ taskId: task.id }, filePath, ui())
    expect(fileEvidence.kind).toBe('file')
    expect(fileEvidence.artifact?.originalName).toBe('sample.txt')
    expect(fileEvidence.artifact?.size).toBe(Buffer.byteLength('hello artifact'))
    expect(fileEvidence.artifact?.sha256).toHaveLength(64)
    const artifactPath = path.join(core.dataDir, fileEvidence.artifact!.relativePath)
    expect(fs.existsSync(artifactPath)).toBe(true)
    expect(core.evidence.list({ taskId: task.id })).toHaveLength(3)

    core.evidence.delete({ evidenceId: fileEvidence.id }, ui())
    expect(fs.existsSync(artifactPath)).toBe(false)
    expect(core.evidence.list({ taskId: task.id })).toHaveLength(2)
  })

  it('删除任务时清理无引用附件', () => {
    const test = setup()
    const { core } = test
    const task = core.tasks.create({ title: '任务' }, ui())
    const filePath = path.join(test.dir, 'attachment.bin')
    fs.writeFileSync(filePath, Buffer.from([1, 2, 3, 4]))
    const evidence = core.evidence.uploadFile({ taskId: task.id }, filePath, ui())
    const artifactPath = path.join(core.dataDir, evidence.artifact!.relativePath)
    expect(fs.existsSync(artifactPath)).toBe(true)
    core.tasks.deleteTask({ taskId: task.id }, ui())
    expect(fs.existsSync(artifactPath)).toBe(false)
  })
})

describe.skipIf(!hasGit)('Git 只读关联', () => {
  function createRepo(rootDir: string): { repo: string; sha: string } {
    const repo = path.join(rootDir, 'repo')
    fs.mkdirSync(repo, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'FlowTask Test'], { cwd: repo })
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'initial commit'], { cwd: repo })
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
    return { repo, sha }
  }

  it('绑定仓库、记录提交、子树继承与只读日志/详情', async () => {
    const test = setup()
    const { core } = test
    const { repo, sha } = createRepo(test.dir)
    const root = core.tasks.create({ title: '根任务' }, ui())
    const child = core.tasks.create({ title: '子任务', parentId: root.id }, ui())

    await expect(core.git.recordCommit({ taskId: root.id, sha }, ui())).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    })

    const repoEntity = await core.git.bindRepo({ taskId: root.id, path: repo }, ui())
    expect(comparablePath(repoEntity.path)).toBe(comparablePath(repo))
    const commit = await core.git.recordCommit({ taskId: root.id, sha }, ui())
    expect(commit.sha).toBe(sha)
    expect(commit.subject).toBe('initial commit')
    expect(commit.author).toBe('FlowTask Test')
    expect(commit.filesChanged).toBe(1)
    expect(commit.insertions).toBe(1)
    const again = await core.git.recordCommit({ taskId: root.id, sha: sha.slice(0, 8) }, ui())
    expect(again.id).toBe(commit.id)
    expect(core.git.listCommits({ taskId: root.id })).toHaveLength(1)

    // 子树继承最近祖先绑定
    const childCommit = await core.git.recordCommit({ taskId: child.id, sha }, ui())
    expect(childCommit.taskId).toBe(child.id)
    expect(core.git.resolveEffectiveRepo(child.id)?.ownerTaskId).toBe(root.id)

    const log = await core.git.repoLog({ taskId: root.id, limit: 5 })
    expect(log).toHaveLength(1)
    expect(log[0]!.sha).toBe(sha)
    expect(log[0]!.subject).toBe('initial commit')
    const show = await core.git.showCommit({ taskId: root.id, sha: sha.slice(0, 8) })
    expect(show.sha).toBe(sha)
    expect(show.stat).toContain('README.md')

    await expect(core.git.recordCommit({ taskId: root.id, sha: 'deadbeef' }, ui())).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    })
    await expect(core.git.bindRepo({ taskId: root.id, path: test.dir }, ui())).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    })

    expect(core.logs.audit({ action: 'git.repo.bind', limit: 5 }).items.length).toBeGreaterThan(0)
    expect(core.logs.audit({ action: 'git.commit.record', limit: 5 }).items.length).toBeGreaterThanOrEqual(2)
  })
})
