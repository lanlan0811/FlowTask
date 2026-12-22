import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { inArray } from 'drizzle-orm'
import {
  DELIVERY_SCHEMA_VERSION,
  type DeliveryPolicy,
  type DeliverySnapshot
} from '@flowtask/contracts'
import type { CoreContext } from '../../context'
import {
  acceptanceCriteria,
  acceptanceSubmissions,
  artifacts,
  evidence,
  issueCriteria,
  issueVerifications,
  issues,
  taskDependencies,
  tasks
} from '../../db/schema'
import { getSubtreeIds } from '../shared'
import { hashJson, sha256Hex, stableStringify } from './hash'
import { policyFingerprint } from './policy'
import { isExcluded, MAX_FILES, SnapshotError, SnapshotReader } from './snapshot-reader'

interface FileFingerprint {
  path: string
  kind: 'file' | 'missing' | 'symlink' | 'submodule'
  executable: boolean
  size: number | null
  sha256: string | null
  linkTarget?: string
  submodule?: {
    indexedCommit: string
    initialized: boolean
    head: string | null
    workingTreeFingerprint: string | null
    untrackedFilesFingerprint: string | null
  }
}

interface FileSnapshot {
  workingTreeFingerprint: string
  untrackedFilesFingerprint: string
  gitHeadSha: string | null
}

const GIT_TIMEOUT_MS = 20_000

function byId<T extends { id: string }>(left: T, right: T): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

function normalizeForMatch(relative: string): string {
  return relative.replace(/\\/g, '/').replace(/^\.\/+/, '')
}

function findGitMarker(start: string): string | null {
  let current = path.resolve(start)
  for (let depth = 0; depth < 40; depth += 1) {
    if (fs.existsSync(path.join(current, '.git'))) return current
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

function git(cwd: string, args: string[], input?: string): string {
  const result = spawnSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    input,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true
  })
  if (result.error) throw result.error
  if (result.status !== 0 && !(input !== undefined && result.status === 1)) {
    throw new Error((result.stderr || `git ${args[0] ?? ''} 失败`).trim().slice(0, 500))
  }
  return result.stdout
}

function gitList(cwd: string, args: string[]): string[] {
  return git(cwd, args)
    .split('\0')
    .filter(Boolean)
}

function walkFiles(root: string, relativeStart: string, visit: (absolute: string) => void): void {
  const start = path.resolve(root, relativeStart)
  const stat = fs.lstatSync(start)
  if (stat.isFile() || stat.isSymbolicLink()) {
    visit(start)
    return
  }
  if (!stat.isDirectory()) return
  const stack = [start]
  while (stack.length > 0) {
    const directory = stack.pop()!
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const full = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        visit(full)
      }
    }
  }
}

function addIfInsideWorkspace(
  workspaceRoot: string,
  absolute: string,
  target: Map<string, string>
): void {
  const relative = path.relative(workspaceRoot, absolute)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return
  }
  target.set(normalizeForMatch(relative), absolute)
}

// Windows Git 会展开 Junction，漏掉空/断开的链接。由文件系统枚举，
// 按目录层批量询问 Git 忽略规则，不通过 Junction 遍历外部目录。
function windowsUntracked(
  root: string,
  tracked: Map<string, string>,
  excluded: string[],
  untracked: Map<string, string>
): void {
  let directories = [root]
  while (directories.length) {
    const candidates: Array<{ relative: string; absolute: string; directory: boolean }> = []
    for (const dir of directories) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.toLowerCase() === '.git') continue
        const absolute = path.join(dir, entry.name)
        const relative = normalizeForMatch(path.relative(root, absolute))
        if (tracked.has(relative) || isExcluded(relative, excluded)) continue
        candidates.push({ relative, absolute, directory: entry.isDirectory() })
      }
    }
    if (!candidates.length) break
    const input = candidates.map(({ relative }) => relative + '\0').join('')
    const ignored = new Set(git(root, ['check-ignore', '--stdin', '-z'], input).split('\0'))
    directories = []
    for (const { relative, absolute, directory } of candidates) {
      if (ignored.has(relative)) continue
      if (directory && !fs.existsSync(path.join(absolute, '.git'))) directories.push(absolute)
      else untracked.set(relative, absolute)
    }
  }
}

function hashEntries(entries: FileFingerprint[]): string {
  return hashJson(
    [...entries].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  )
}

function captureFiles(policy: DeliveryPolicy, submoduleDepth = 0, counted = new Set<string>()): FileSnapshot {
  if (submoduleDepth > 8) throw new Error('交付快照的子模块嵌套层级超过上限')
  const configuredRoot = policy.workspaceRoot
  if (!configuredRoot) {
    throw new SnapshotError('尚未绑定交付工作区，请绑定根任务或子树内的 Git 仓库后重新验证')
  }
  const workspaceRoot = fs.realpathSync.native(configuredRoot)
  if (!fs.statSync(workspaceRoot).isDirectory()) throw new Error('绑定工作区不是目录')

  const excluded = policy.snapshotExcludePaths
  const reader = new SnapshotReader(workspaceRoot, excluded, counted)
  const gitMarker = findGitMarker(workspaceRoot)
  const selected = new Map<string, string>()
  const tracked = new Map<string, string>()
  const untracked = new Map<string, string>()
  const gitlinks = new Map<string, string>()
  let gitHeadSha: string | null = null

  if (gitMarker) {
    const top = fs.realpathSync.native(git(workspaceRoot, ['rev-parse', '--show-toplevel']).trim())
    try {
      const head = git(workspaceRoot, ['rev-parse', '--verify', 'HEAD']).trim()
      if (/^[0-9a-fA-F]{40,128}$/.test(head)) gitHeadSha = head
    } catch {
      // 空仓库/尚无提交时仍可对工作区内容生成快照。
      gitHeadSha = null
    }

    const addFromGit = (target: Map<string, string>, args: string[]) => {
      for (const relativeRepo of gitList(top, args)) {
        const absolute = path.resolve(top, relativeRepo.split('/').join(path.sep))
        addIfInsideWorkspace(workspaceRoot, absolute, target)
      }
    }
    for (const entry of git(top, ['ls-files', '--stage', '-z']).split('\0')) {
      const tab = entry.indexOf('\t')
      if (tab < 0) continue
      const [mode, objectId] = entry.slice(0, tab).split(' ')
      if (mode !== '160000' || !objectId) continue
      const relativeRepo = entry.slice(tab + 1)
      const absolute = path.resolve(top, relativeRepo.split('/').join(path.sep))
      const relative = path.relative(workspaceRoot, absolute)
      if (
        !relative ||
        relative === '..' ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
      ) {
        continue
      }
      gitlinks.set(normalizeForMatch(relative), objectId)
    }
    addFromGit(tracked, ['ls-files', '-z', '--cached'])
    if (process.platform === 'win32') windowsUntracked(workspaceRoot, tracked, excluded, untracked)
    else addFromGit(untracked, ['ls-files', '-z', '--others', '--exclude-standard'])
    for (const relative of policy.snapshotIncludePaths) {
      const start = path.resolve(workspaceRoot, relative)
      if (isExcluded(relative, excluded)) continue
      const link = reader.firstLink(start)
      if (link) {
        addIfInsideWorkspace(workspaceRoot, link, untracked)
        continue
      }
      if (!fs.existsSync(start)) continue
      walkFiles(workspaceRoot, relative, (absolute) => addIfInsideWorkspace(workspaceRoot, absolute, untracked))
    }
    for (const group of [tracked, untracked]) {
      for (const [relative, absolute] of group) {
        if (isExcluded(relative, excluded)) continue
        const link = reader.firstLink(absolute)
        if (link && link !== absolute) {
          group.delete(relative)
          addIfInsideWorkspace(workspaceRoot, link, group)
        } else {
          selected.set(relative, absolute)
        }
      }
    }
  } else {
    walkFiles(workspaceRoot, '.', (absolute) => {
      const relative = normalizeForMatch(path.relative(workspaceRoot, absolute))
      if (!relative || relative === '.git' || relative.startsWith('.git/') || isExcluded(relative, excluded)) {
        return
      }
      selected.set(relative, absolute)
      untracked.set(relative, absolute)
    })
  }

  if (selected.size > MAX_FILES) {
    throw new SnapshotError(`绑定工作区文件数超过上限 ${MAX_FILES}，请配置快照排除路径`)
  }
  const entries: FileFingerprint[] = []
  for (const [relative, absolute] of selected) {
    const indexedCommit = gitlinks.get(relative)
    if (!indexedCommit || fs.lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink()) {
      entries.push(reader.fingerprint(relative, absolute))
      continue
    }
    let initialized = false
    let subHead: string | null = null
    let subWorking: string | null = null
    let subUntracked: string | null = null
    if (fs.existsSync(absolute)) {
      const realSubmodule = fs.realpathSync.native(absolute)
      const relToWorkspace = path.relative(workspaceRoot, realSubmodule)
      if (
        relToWorkspace === '..' ||
        relToWorkspace.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relToWorkspace)
      ) {
        throw new Error(`子模块 ${relative} 指向工作区外部`)
      }
      if (fs.existsSync(path.join(absolute, '.git'))) {
        const nested = captureFiles(
          {
            ...policy,
            workspaceRoot: absolute,
            snapshotIncludePaths: [],
            snapshotExcludePaths: excluded
              .filter((prefix) => prefix.startsWith(relative + '/'))
              .map((prefix) => prefix.slice(relative.length + 1))
          },
          submoduleDepth + 1, counted
        )
        initialized = true
        subHead = nested.gitHeadSha
        subWorking = nested.workingTreeFingerprint
        subUntracked = nested.untrackedFilesFingerprint
      }
    }
    entries.push({
      path: relative,
      kind: 'submodule',
      executable: false,
      size: null,
      sha256: null,
      submodule: {
        indexedCommit,
        initialized,
        head: subHead,
        workingTreeFingerprint: subWorking,
        untrackedFilesFingerprint: subUntracked
      }
    })
  }
  const untrackedEntries = [...untracked.entries()]
    .filter(([relative]) => !isExcluded(relative, excluded))
    .map(([relative, absolute]) => reader.fingerprint(relative, absolute))
  return {
    workingTreeFingerprint: hashEntries(entries),
    untrackedFilesFingerprint: hashEntries(untrackedEntries),
    gitHeadSha
  }
}

function captureDatabaseFacts(
  ctx: CoreContext,
  rootTaskId: string
): Pick<
  DeliverySnapshot,
  'taskStructureHash' | 'acceptanceHash' | 'issueStateHash' | 'evidenceHash'
> {
  const subtreeIds = getSubtreeIds(ctx, rootTaskId)
  if (subtreeIds.length === 0) throw new Error('根任务不存在')

  const taskRows = ctx.db.select().from(tasks).where(inArray(tasks.id, subtreeIds)).all()
  const depRows = ctx.db
    .select()
    .from(taskDependencies)
    .where(inArray(taskDependencies.taskId, subtreeIds))
    .all()
  const subtreeSet = new Set(subtreeIds)
  const externalDependencyIds = [
    ...new Set(
      depRows
        .map((row) => row.dependsOnTaskId)
        .filter((taskId) => !subtreeSet.has(taskId))
    )
  ]
  const externalDependencyRows = externalDependencyIds.length
    ? ctx.db.select().from(tasks).where(inArray(tasks.id, externalDependencyIds)).all()
    : []
  const criterionRows = ctx.db
    .select()
    .from(acceptanceCriteria)
    .where(inArray(acceptanceCriteria.taskId, subtreeIds))
    .all()
  const submissionRows = ctx.db
    .select()
    .from(acceptanceSubmissions)
    .where(inArray(acceptanceSubmissions.taskId, subtreeIds))
    .all()
  const issueRows = ctx.db.select().from(issues).where(inArray(issues.taskId, subtreeIds)).all()
  const issueIds = issueRows.map((row) => row.id)
  const issueCriterionRows = issueIds.length
    ? ctx.db.select().from(issueCriteria).where(inArray(issueCriteria.issueId, issueIds)).all()
    : []
  const issueVerificationRows = issueIds.length
    ? ctx.db
        .select()
        .from(issueVerifications)
        .where(inArray(issueVerifications.issueId, issueIds))
        .all()
    : []
  const evidenceRows = ctx.db.select().from(evidence).where(inArray(evidence.taskId, subtreeIds)).all()
  const artifactIds = [...new Set(evidenceRows.map((row) => row.artifactId).filter((id): id is string => Boolean(id)))]
  const artifactRows = artifactIds.length
    ? ctx.db.select().from(artifacts).where(inArray(artifacts.id, artifactIds)).all()
    : []
  const artifactById = new Map(artifactRows.map((row) => [row.id, row]))

  const taskStructureFact = (row: (typeof taskRows)[number]) => ({
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueAt: row.dueAt,
    blockDeep: row.blockDeep,
    position: row.position,
    tags: [...row.tags].sort()
  })
  const taskStructureHash = hashJson({
    tasks: taskRows.map(taskStructureFact).sort(byId),
    dependencies: depRows
      .map((row) => ({ taskId: row.taskId, dependsOnTaskId: row.dependsOnTaskId }))
      .sort((left, right) =>
        left.taskId.localeCompare(right.taskId) || left.dependsOnTaskId.localeCompare(right.dependsOnTaskId)
      ),
    // task_tree 会读取子树外被依赖任务的当前状态；外部依赖事实必须同样进入
    // 快照，否则只重开外部依赖就能继续复用旧 PASS。
    externalDependencyTasks: externalDependencyRows.map(taskStructureFact).sort(byId)
  })

  const acceptanceHash = hashJson({
    criteria: criterionRows
      .map((row) => ({
        id: row.id,
        taskId: row.taskId,
        content: row.content,
        status: row.status,
        requireManualReview: row.requireManualReview,
        position: row.position
      }))
      .sort(byId),
    submissions: submissionRows
      .map((row) => ({
        id: row.id,
        taskId: row.taskId,
        passed: row.passed,
        mode: row.mode,
        notes: row.notes,
        criteriaResults: row.criteriaResults,
        source: row.source
      }))
      .sort(byId)
  })

  const issueStateHash = hashJson({
    issues: issueRows
      .map((row) => ({
        id: row.id,
        taskId: row.taskId,
        title: row.title,
        description: row.description,
        severity: row.severity,
        status: row.status,
        acceptanceMode: row.acceptanceMode
      }))
      .sort(byId),
    criteria: issueCriterionRows
      .map((row) => ({
        id: row.id,
        issueId: row.issueId,
        content: row.content,
        status: row.status,
        position: row.position
      }))
      .sort(byId),
    verifications: issueVerificationRows
      .map((row) => ({
        id: row.id,
        issueId: row.issueId,
        passed: row.passed,
        mode: row.mode,
        notes: row.notes,
        results: row.results,
        source: row.source
      }))
      .sort(byId)
  })

  const evidenceHash = hashJson(
    evidenceRows
      .map((row) => {
        const artifact = row.artifactId ? artifactById.get(row.artifactId) : undefined
        return {
          id: row.id,
          taskId: row.taskId,
          issueId: row.issueId,
          criterionId: row.criterionId,
          kind: row.kind,
          title: row.title,
          content: row.content,
          proof: artifact
            ? {
                originalName: artifact.originalName,
                mime: artifact.mime,
                size: artifact.size,
                sha256: artifact.sha256
              }
            : null
        }
      })
      .sort(byId)
  )
  return { taskStructureHash, acceptanceHash, issueStateHash, evidenceHash }
}

export function captureDeliverySnapshot(
  ctx: CoreContext,
  rootTaskId: string,
  policy: DeliveryPolicy
): DeliverySnapshot {
  const facts = captureDatabaseFacts(ctx, rootTaskId)
  const policyHash = policyFingerprint(policy)
  const capturedAt = ctx.nowIso()
  let fileSnapshot: FileSnapshot = {
    workingTreeFingerprint: sha256Hex(stableStringify({ workspaceAvailable: false })),
    untrackedFilesFingerprint: sha256Hex('[]'),
    gitHeadSha: null
  }
  let workspaceAvailable = true
  let workspaceError: string | null = null
  let workspaceRoot: string | null = policy.workspaceRoot
  try {
    fileSnapshot = captureFiles(policy)
  } catch (error) {
    workspaceAvailable = false
    workspaceRoot = policy.workspaceRoot
    workspaceError = error instanceof SnapshotError
      ? error.message.slice(0, 1000)
      : '工作区快照不可读取，请检查工作区、Git 状态和访问权限'
  }
  const base = {
    schemaVersion: DELIVERY_SCHEMA_VERSION,
    rootTaskId,
    workspaceRoot,
    workspaceAvailable,
    workspaceError,
    gitHeadSha: fileSnapshot.gitHeadSha,
    workingTreeFingerprint: fileSnapshot.workingTreeFingerprint,
    untrackedFilesFingerprint: fileSnapshot.untrackedFilesFingerprint,
    ...facts,
    policyVersion: policy.version,
    policyFingerprint: policyHash
  }
  const snapshot: DeliverySnapshot = { ...base, capturedAt }
  return snapshot
}

export function snapshotHashOf(snapshot: DeliverySnapshot): string {
  const { capturedAt: _capturedAt, ...base } = snapshot
  return hashJson(base)
}
