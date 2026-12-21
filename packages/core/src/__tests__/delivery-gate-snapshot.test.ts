import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { DELIVERY_BASE_CHECKS, type DeliveryPolicy } from '@flowtask/contracts'
import { captureDeliverySnapshot, snapshotHashOf } from '../services/delivery-gate/snapshot'
import { createTestCore, ui } from './helpers'
import {
  addProofAndAccept,
  createReadyRoot,
  makeTempDir,
  saveBasePolicy
} from './delivery-gate-helpers'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function runGit(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')} 失败`)
  return result.stdout
}

function initGitRepo(dir: string): void {
  runGit(dir, ['init'])
  runGit(dir, ['config', 'user.email', 'gate-test@example.test'])
  runGit(dir, ['config', 'user.name', 'Gate Test'])
  fs.writeFileSync(path.join(dir, '.gitignore'), 'ignored/\n', 'utf8')
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src', 'main.txt'), 'initial\n', 'utf8')
  runGit(dir, ['add', '.'])
  runGit(dir, ['commit', '-m', 'initial'])
}

function windowsShortPath(dir: string): string {
  if (process.platform !== 'win32') return dir
  const script = `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${dir.replace(/'/g, "''")}').ShortPath`
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true
  })
  return result.status === 0 ? result.stdout.trim() || dir : dir
}

function savePolicyVariant(
  core: ReturnType<typeof createTestCore>['core'],
  rootId: string,
  workspaceRoot: string,
  variant: Partial<{ snapshotIncludePaths: string[]; snapshotExcludePaths: string[] }> = {}
): DeliveryPolicy {
  core.deliveryGate.savePolicy(
    {
      rootTaskId: rootId,
      profile: 'development',
      enforced: true,
      requiredChecks: [...DELIVERY_BASE_CHECKS],
      optionalChecks: [],
      workspaceRoot,
      snapshotIncludePaths: variant.snapshotIncludePaths ?? [],
      snapshotExcludePaths: variant.snapshotExcludePaths ?? [],
      commands: []
    },
    ui()
  )
  return core.deliveryGate.getPolicy(rootId)!
}

describe('Delivery Snapshot 内容指纹', () => {
  it('时间/mtime 不改变哈希；非 Git 工作区内容变化会改变哈希且遵守排除路径', () => {
    let now = Date.parse('2026-01-01T00:00:00.000Z')
    const test = createTestCore({ now: () => new Date(now) })
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-snapshot-', {
      'src/app.txt': 'v1',
      'logs/runtime.log': 'line-1'
    })
    cleanups.push(ws.cleanup)
    const root = test.core.tasks.create({ title: '非 Git 快照根' }, ui())
    let policy = savePolicyVariant(test.core, root.id, ws.path, { snapshotExcludePaths: ['logs'] })
    const first = captureDeliverySnapshot(test.core.context, root.id, policy)
    now += 60_000
    fs.utimesSync(path.join(ws.path, 'src/app.txt'), new Date(), new Date(now))
    const second = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(second.capturedAt).not.toBe(first.capturedAt)
    expect(snapshotHashOf(second)).toBe(snapshotHashOf(first))
    expect(first.workspaceAvailable).toBe(true)
    expect(first.gitHeadSha).toBeNull()

    fs.writeFileSync(path.join(ws.path, 'logs/runtime.log'), 'line-2', 'utf8')
    const logChanged = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(snapshotHashOf(logChanged)).toBe(snapshotHashOf(first))

    fs.writeFileSync(path.join(ws.path, 'src/app.txt'), 'v2', 'utf8')
    const contentChanged = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(contentChanged.workingTreeFingerprint).not.toBe(first.workingTreeFingerprint)
    expect(snapshotHashOf(contentChanged)).not.toBe(snapshotHashOf(first))

    fs.writeFileSync(path.join(ws.path, 'new.txt'), 'untracked', 'utf8')
    const untracked = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(untracked.untrackedFilesFingerprint).not.toBe(contentChanged.untrackedFilesFingerprint)
    expect(snapshotHashOf(untracked)).not.toBe(snapshotHashOf(contentChanged))

    policy = savePolicyVariant(test.core, root.id, ws.path, { snapshotExcludePaths: [] })
    expect(policy.version).toBe(2)
    const nowIncluded = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(nowIncluded.policyVersion).toBe(2)
  })

  it('Git HEAD、跟踪文件、未跟踪文件、忽略产物 include 都会改变对应指纹', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-git-snapshot-')
    cleanups.push(ws.cleanup)
    initGitRepo(ws.path)
    const root = test.core.tasks.create({ title: 'Git 快照根' }, ui())
    let policy = savePolicyVariant(test.core, root.id, ws.path)
    const s1 = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(s1.gitHeadSha).not.toBeNull()
    expect(s1.workspaceAvailable).toBe(true)

    fs.writeFileSync(path.join(ws.path, 'src/main.txt'), 'changed tracked\n', 'utf8')
    const s2 = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(snapshotHashOf(s2)).not.toBe(snapshotHashOf(s1))
    expect(s2.workingTreeFingerprint).not.toBe(s1.workingTreeFingerprint)

    fs.writeFileSync(path.join(ws.path, 'src/new.txt'), 'new untracked\n', 'utf8')
    const s3 = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(snapshotHashOf(s3)).not.toBe(snapshotHashOf(s2))
    expect(s3.untrackedFilesFingerprint).not.toBe(s2.untrackedFilesFingerprint)

    runGit(ws.path, ['add', '.'])
    runGit(ws.path, ['commit', '-m', 'change tracked and add new'])
    const s4 = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(s4.gitHeadSha).not.toBe(s1.gitHeadSha)
    expect(snapshotHashOf(s4)).not.toBe(snapshotHashOf(s3))

    // 默认 Git 跟踪集合忽略 ignored/；显式 include 后忽略产物的内容变化才计入。
    fs.mkdirSync(path.join(ws.path, 'ignored'), { recursive: true })
    fs.writeFileSync(path.join(ws.path, 'ignored', 'bundle.bin'), 'artifact-v1', 'utf8')
    const withoutInclude = captureDeliverySnapshot(test.core.context, root.id, policy)
    fs.writeFileSync(path.join(ws.path, 'ignored', 'bundle.bin'), 'artifact-v2', 'utf8')
    const stillWithoutInclude = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(snapshotHashOf(stillWithoutInclude)).toBe(snapshotHashOf(withoutInclude))

    policy = savePolicyVariant(test.core, root.id, ws.path, { snapshotIncludePaths: ['ignored'] })
    const included1 = captureDeliverySnapshot(test.core.context, root.id, policy)
    fs.writeFileSync(path.join(ws.path, 'ignored', 'bundle.bin'), 'artifact-v3', 'utf8')
    const included2 = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(snapshotHashOf(included2)).not.toBe(snapshotHashOf(included1))
  })

  it('Windows 8.3 短路径经 native realpath 规范化后仍能捕获 Git 工作区变化', () => {
    if (process.platform !== 'win32') return
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-git-short-path-', {})
    cleanups.push(ws.cleanup)
    initGitRepo(ws.path)
    const shortPath = windowsShortPath(ws.path)
    // 某些磁盘禁用 8.3 名称时 FSO 会返回原路径；该情况下此用例仍验证 canonical path。
    const root = test.core.tasks.create({ title: 'Git 短路径根' }, ui())
    const policy = savePolicyVariant(test.core, root.id, shortPath)
    expect(policy.workspaceRoot).toBe(fs.realpathSync.native(ws.path))
    const before = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(before.workspaceAvailable).toBe(true)
    fs.writeFileSync(path.join(ws.path, 'src', 'main.txt'), 'changed through canonical workspace\n', 'utf8')
    const after = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(snapshotHashOf(after)).not.toBe(snapshotHashOf(before))
  })

  it('任务结构、验收、问题、任务证据、策略版本变化分别改变事实哈希', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-facts-', { 'app.txt': 'stable' })
    cleanups.push(ws.cleanup)
    const root = test.core.tasks.create({ title: '事实哈希根任务' }, ui())
    let policy = saveBasePolicy(test.core, root.id, ws.path)
    const base = captureDeliverySnapshot(test.core.context, root.id, policy)

    const criterion = test.core.acceptance.addCriterion(
      { taskId: root.id, content: '可核验标准' },
      ui()
    )[0]!
    const afterCriterion = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(afterCriterion.acceptanceHash).not.toBe(base.acceptanceHash)

    test.core.evidence.add(
      { taskId: root.id, criterionId: criterion.id, kind: 'note', title: '证据', content: '实际结果' },
      ui()
    )
    const afterEvidence = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(afterEvidence.evidenceHash).not.toBe(afterCriterion.evidenceHash)

    test.core.issues.create({ taskId: root.id, title: '待修复问题' }, ui())
    const afterIssue = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(afterIssue.issueStateHash).not.toBe(afterEvidence.issueStateHash)
    expect(afterIssue.acceptanceHash).toBe(afterEvidence.acceptanceHash)

    test.core.tasks.create({ title: '新增子任务', parentId: root.id }, ui())
    const afterStructure = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(afterStructure.taskStructureHash).not.toBe(afterIssue.taskStructureHash)

    policy = saveBasePolicy(test.core, root.id, ws.path)
    const afterPolicy = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(afterPolicy.policyVersion).toBe(2)
    expect(afterPolicy.policyFingerprint).not.toBe(afterStructure.policyFingerprint)
    expect(snapshotHashOf(afterPolicy)).not.toBe(snapshotHashOf(afterStructure))

    const added = test.core.tasks.create(
      { title: '完整完成任务', parentId: root.id, acceptanceCriteria: [{ content: '完成标准' }] },
      ui()
    )
    const addedCriterion = test.core.tasks.detail(added.id).criteria[0]!
    addProofAndAccept(test.core, added.id, addedCriterion.id)
    const afterAcceptance = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(afterAcceptance.acceptanceHash).not.toBe(afterPolicy.acceptanceHash)
  })

  it('子树外被依赖任务的状态与内容进入快照，重开后哈希必须变化', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const ws = makeTempDir('flowtask-gate-external-dependency-', { 'src/a.txt': 'v1' })
    cleanups.push(ws.cleanup)
    const root = createReadyRoot(test.core)
    const external = createReadyRoot(test.core)
    test.core.tasks.setDependencies(
      { taskId: root.rootId, dependsOnTaskIds: [external.rootId] },
      ui()
    )
    const policy = saveBasePolicy(test.core, root.rootId, ws.path)
    const before = captureDeliverySnapshot(test.core.context, root.rootId, policy)

    test.core.tasks.update({ taskId: external.rootId, status: 'pending' }, ui())
    const after = captureDeliverySnapshot(test.core.context, root.rootId, policy)
    expect(after.taskStructureHash).not.toBe(before.taskStructureHash)
    expect(snapshotHashOf(after)).not.toBe(snapshotHashOf(before))

    test.core.tasks.update({ taskId: external.rootId, title: '外部依赖更名' }, ui())
    const renamed = captureDeliverySnapshot(test.core.context, root.rootId, policy)
    expect(renamed.taskStructureHash).not.toBe(after.taskStructureHash)
  })

  it('Git 子模块的 HEAD 与工作树内容变化都会改变快照', () => {
    const test = createTestCore()
    cleanups.push(test.cleanup)
    const outer = makeTempDir('flowtask-gate-sub-outer-', {})
    const inner = makeTempDir('flowtask-gate-sub-inner-', {})
    cleanups.push(outer.cleanup, inner.cleanup)
    for (const dir of [outer.path, inner.path]) {
      runGit(dir, ['init'])
      runGit(dir, ['config', 'user.email', 'gate-test@example.test'])
      runGit(dir, ['config', 'user.name', 'Gate Test'])
    }
    fs.writeFileSync(path.join(inner.path, 'lib.txt'), 'inside submodule v1\n', 'utf8')
    runGit(inner.path, ['add', '.'])
    runGit(inner.path, ['commit', '-m', 'initial submodule'])
    fs.writeFileSync(path.join(outer.path, 'README.md'), 'outer\n', 'utf8')
    runGit(outer.path, ['add', 'README.md'])
    runGit(outer.path, ['commit', '-m', 'initial outer'])
    const relativeInner = path.relative(outer.path, inner.path).replace(/\\/g, '/')
    runGit(outer.path, [
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      relativeInner,
      'sub'
    ])
    runGit(outer.path, ['commit', '-m', 'add submodule'])

    const root = test.core.tasks.create({ title: 'Git 子模块根任务' }, ui())
    const policy = saveBasePolicy(test.core, root.id, outer.path)
    const base = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(base.workspaceAvailable).toBe(true)

    fs.writeFileSync(path.join(outer.path, 'sub', 'lib.txt'), 'dirty submodule worktree\n', 'utf8')
    const dirty = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(dirty.workspaceAvailable).toBe(true)
    expect(snapshotHashOf(dirty)).not.toBe(snapshotHashOf(base))

    runGit(path.join(outer.path, 'sub'), ['config', 'user.email', 'gate-test@example.test'])
    runGit(path.join(outer.path, 'sub'), ['config', 'user.name', 'Gate Test'])
    runGit(path.join(outer.path, 'sub'), ['add', '.'])
    runGit(path.join(outer.path, 'sub'), ['commit', '-m', 'advance submodule head'])
    const advanced = captureDeliverySnapshot(test.core.context, root.id, policy)
    expect(advanced.workspaceAvailable).toBe(true)
    expect(snapshotHashOf(advanced)).not.toBe(snapshotHashOf(dirty))
  })
})
