import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { createApiContext, ui, type ApiTestContext } from './helpers'
import { createTools, executeTool, type ToolCallResult } from '../index'

const cleanups: Array<() => void | Promise<void>> = []
const mcp = () => ({ source: 'mcp' as const, actor: 'mcp-binding-test' })

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

function tempDir(prefix: string, files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content, 'utf8')
  }
  cleanups.push(() => {
    makeWritableTree(dir)
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })
  return dir
}

function makeWritableTree(target: string): void {
  try {
    const stat = fs.lstatSync(target)
    if (stat.isDirectory()) {
      fs.chmodSync(target, 0o777)
      for (const entry of fs.readdirSync(target)) makeWritableTree(path.join(target, entry))
    } else if (!stat.isSymbolicLink()) {
      fs.chmodSync(target, 0o666)
    }
  } catch {
    // Git 对象在 Windows 带只读属性；清理时忽略已经消失或无法修改的节点。
  }
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')} failed`)
  return result.stdout
}

function findNodeExecutable(): string {
  const candidates = [
    process.env.npm_node_execpath,
    process.env.NODE,
    ...(process.env.PATH ?? '')
      .split(path.delimiter)
      .flatMap((dir) => [path.join(dir, 'node.exe'), path.join(dir, 'node')])
  ].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) {
    try {
      if (path.isAbsolute(candidate) && fs.statSync(candidate).isFile()) return candidate
    } catch {
      // 继续寻找真实 node
    }
  }
  throw new Error('测试无法定位 node')
}

function gitRepo(prefix: string): string {
  const dir = tempDir(prefix, { 'src/main.txt': 'initial\n' })
  git(dir, ['init'])
  git(dir, ['config', 'user.email', 'bindings@example.test'])
  git(dir, ['config', 'user.name', 'Bindings Test'])
  git(dir, ['add', '.'])
  git(dir, ['commit', '-m', 'initial'])
  return dir
}

function readyRoot(context: ApiTestContext): string {
  const core = context.core
  const root = core.tasks.create(
    { title: '工作区 MCP 绑定根任务', acceptanceCriteria: [{ content: '交付可验证' }] },
    ui()
  )
  const criterionId = core.tasks.detail(root.id).criteria[0]!.id
  core.evidence.add(
    { taskId: root.id, criterionId, kind: 'note', title: '完成证据', content: '可复核' },
    ui()
  )
  core.acceptance.submit(
    {
      taskId: root.id,
      passed: true,
      mode: 'ai_self',
      criteriaResults: [{ criterionId, result: 'passed', evidence: '通过' }]
    },
    ui()
  )
  return root.id
}

function report() {
  return {
    scope: '全套交付',
    findings: [],
    requirements: [
      { requirement: '交付可验证', status: 'covered' as const, evidence: '验收与证据齐全' }
    ],
    conclusion: 'pass' as const,
    summary: '独立复核通过'
  }
}

async function waitFor<T>(read: () => T, ok: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const started = Date.now()
  let value = read()
  while (!ok(value)) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 30))
    value = read()
  }
  return value
}

async function call(
  context: ApiTestContext,
  name: string,
  args: unknown
): Promise<{ result: ToolCallResult; value: any }> {
  const result = await executeTool(context.core, createTools(context.core), name, args, {
    client: 'mcp-binding-test'
  })
  const text = result.content.find((part) => part.type === 'text')?.text ?? 'null'
  return { result, value: JSON.parse(text) }
}

describe('MCP 项目工作区绑定（需求 1）', () => {
  it('AI 可幂等绑定工作区，保留默认策略并在新快照上开启一次验证；终态后显式换工作区可再验证', async () => {
    const context = createApiContext()
    cleanups.push(context.cleanup)
    const ws1 = tempDir('flowtask-bind-ws1-', { 'src/a.txt': 'v1' })
    const ws2 = tempDir('flowtask-bind-ws2-', { 'src/a.txt': 'v2' })
    const core = context.core
    const rootId = readyRoot(context)
    const before = core.deliveryGate.getOverview(rootId)
    const initialChecks = [...(before.policy?.requiredChecks ?? [])]
    const initialOptional = [...(before.policy?.optionalChecks ?? [])]

    const bound = await call(context, 'manage_delivery_gate', {
      action: 'bind_workspace',
      rootTaskId: rootId,
      workspaceRoot: ws1
    })
    expect(bound.result.isError).not.toBe(true)
    expect(bound.value.workspaceSource).toBe('user')
    expect(bound.value.workspaceRoot.toLowerCase()).toBe(fs.realpathSync.native(ws1).toLowerCase())
    expect(bound.value.changed).toBe(true)

    const validating = await waitFor(
      () => core.deliveryGate.getOverview(rootId),
      (overview) => overview.snapshotMatches && overview.currentRun?.status === 'validating'
    )
    const run = validating.currentRun!
    expect(run.attempt).toBeGreaterThan(before.currentRun?.attempt ?? 0)
    expect(validating.policy?.requiredChecks).toEqual(initialChecks)
    expect(validating.policy?.optionalChecks).toEqual(initialOptional)
    expect(validating.policy?.commands).toEqual([])
    expect(validating.policyOrigin).toBe('automatic')
    expect(validating.workspaceSource).toBe('user')
    const version = validating.policy?.version
    const count = core.deliveryGate.listRuns({ rootTaskId: rootId }).items.length

    const replay = await call(context, 'manage_delivery_gate', {
      action: 'bind_workspace',
      rootTaskId: rootId,
      workspaceRoot: ws1
    })
    expect(replay.value).toMatchObject({ changed: false, pinned: false, policyVersion: version })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(core.deliveryGate.listRuns({ rootTaskId: rootId }).items).toHaveLength(count)

    const passed = core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: report(),
        relatedTaskIds: [rootId],
        filePaths: [],
        idempotencyKey: 'bind-ws-pass-001'
      },
      mcp()
    )
    expect(passed.status).toBe('passed')
    expect(core.deliveryGate.getOverview(rootId).completionAllowed).toBe(true)

    const rebound = await call(context, 'manage_delivery_gate', {
      action: 'bind_workspace',
      rootTaskId: rootId,
      workspaceRoot: ws2
    })
    expect(rebound.result.isError).not.toBe(true)
    expect(rebound.value.changed).toBe(true)
    const next = await waitFor(
      () => core.deliveryGate.getOverview(rootId),
      (overview) =>
        overview.currentRun?.id !== run.id &&
        overview.snapshotMatches &&
        overview.currentRun?.status === 'validating'
    )
    expect(next.currentRun!.attempt).toBe(run.attempt + 1)
    expect(core.deliveryGate.getRunDetail(run.id).status).toBe('stale')
    expect(next.policy?.requiredChecks).toEqual(initialChecks)
    expect(next.policy?.workspaceRoot?.toLowerCase()).toBe(fs.realpathSync.native(ws2).toLowerCase())

    const audits = core.sqlite
      .prepare(
        "SELECT source, actor, count(*) AS count FROM audit_logs WHERE action = 'delivery_gate.workspace.bind' GROUP BY source, actor"
      )
      .get()
    expect(audits).toEqual({ source: 'mcp', actor: 'mcp-binding-test', count: 2 })
  })

  it('保留用户策略的命令与模式，拒绝相对/不存在/文件/非根/夹带策略字段及非 MCP 调用', async () => {
    const context = createApiContext()
    cleanups.push(context.cleanup)
    const ws1 = tempDir('flowtask-bind-policy1-', { 'src/a.txt': 'v1' })
    const ws2 = tempDir('flowtask-bind-policy2-', { 'src/a.txt': 'v2' })
    const file = path.join(ws2, 'src', 'a.txt')
    const core = context.core
    const root = core.tasks.create({ title: '保留用户策略根任务' }, ui())
    const child = core.tasks.create({ title: '子任务不能绑定门禁', parentId: root.id }, ui())
    const command = {
      checkKey: 'unit_test' as const,
      executable: findNodeExecutable(),
      args: ['-e', 'process.exit(0)'],
      cwd: '.',
      timeoutMs: 10_000,
      maxOutputBytes: 65_536
    }
    core.deliveryGate.savePolicy(
      {
        rootTaskId: root.id,
        profile: 'custom',
        enforced: false,
        requiredChecks: ['task_tree', 'unit_test'],
        optionalChecks: ['code_review'],
        workspaceRoot: ws1,
        snapshotIncludePaths: ['src'],
        snapshotExcludePaths: ['ignored'],
        commands: [command]
      },
      ui()
    )
    const beforePolicy = core.deliveryGate.getPolicy(root.id)!
    const before = await call(context, 'manage_delivery_gate', {
      action: 'bind_workspace',
      rootTaskId: root.id,
      workspaceRoot: ws2
    })
    expect(before.result.isError).not.toBe(true)
    const policy = core.deliveryGate.getPolicy(root.id)!
    expect(policy).toMatchObject({
      profile: 'custom',
      requiredChecks: beforePolicy.requiredChecks,
      optionalChecks: beforePolicy.optionalChecks,
      workspaceRoot: expect.any(String),
      snapshotIncludePaths: beforePolicy.snapshotIncludePaths,
      snapshotExcludePaths: beforePolicy.snapshotExcludePaths,
      commands: beforePolicy.commands
    })
    expect(policy.version).toBe(beforePolicy.version + 1)
    expect(core.deliveryGate.getOverview(root.id).enforced).toBe(false)
    expect(core.deliveryGate.getOverview(root.id).policyOrigin).toBe('user')

    const cases: Array<[unknown, string, string]> = [
      [{ action: 'bind_workspace', rootTaskId: root.id, workspaceRoot: 'relative/path' }, 'VALIDATION_FAILED', '相对路径'],
      [{ action: 'bind_workspace', rootTaskId: root.id, workspaceRoot: path.join(ws2, 'missing') }, 'VALIDATION_FAILED', '不存在'],
      [{ action: 'bind_workspace', rootTaskId: root.id, workspaceRoot: file }, 'VALIDATION_FAILED', '文件'],
      [{ action: 'bind_workspace', rootTaskId: child.id, workspaceRoot: ws2 }, 'VALIDATION_FAILED', '子任务'],
      [{ action: 'bind_workspace', rootTaskId: root.id, workspaceRoot: ws1, enforced: true }, 'VALIDATION_FAILED', '夹带强制模式']
    ]
    for (const [args, code, label] of cases) {
      const bad = await call(context, 'manage_delivery_gate', args)
      expect(bad.result.isError, label).toBe(true)
      expect(bad.value.error.code, label).toBe(code)
    }
    expect(() =>
      core.deliveryGate.bindWorkspace({ rootTaskId: root.id, workspaceRoot: ws1 }, ui())
    ).toThrow(/只接受已认证的外部 AI 调用/)
    expect(core.deliveryGate.getPolicy(root.id)?.commands).toEqual(beforePolicy.commands)
  })
})

describe('MCP 任务 Git 仓库绑定（需求 2）', () => {
  it('绑定真实仓库根且幂等、不写工作树；下游任务继承并可显式覆盖', async () => {
    const context = createApiContext()
    const repo = gitRepo('flowtask-bind-git-a-')
    const repo2 = gitRepo('flowtask-bind-git-b-')
    // 先关闭 Core 释放工作区监听句柄，再清理带只读属性的 Git 临时仓库。
    cleanups.push(context.cleanup)
    const core = context.core
    const root = core.tasks.create({ title: 'Git 绑定根任务' }, ui())
    const child = core.tasks.create({ title: 'Git 继承子任务', parentId: root.id }, ui())
    const nested = path.join(repo, 'src')
    const headBefore = git(repo, ['rev-parse', 'HEAD']).trim()
    const statusBefore = git(repo, ['status', '--porcelain'])

    const first = await call(context, 'manage_tasks', {
      action: 'bind_git_repo',
      taskId: root.id,
      path: nested
    })
    expect(first.result.isError).not.toBe(true)
    const canonical = fs.realpathSync.native(repo)
    expect(first.value.path.toLowerCase()).toBe(canonical.toLowerCase())
    const auditCount = core.sqlite
      .prepare("SELECT count(*) AS count FROM audit_logs WHERE action = 'git.repo.bind' AND source = 'mcp'")
      .get() as { count: number }
    expect(auditCount.count).toBe(1)
    expect(core.git.resolveEffectiveRepo(child.id)).toMatchObject({
      ownerTaskId: root.id,
      repo: { taskId: root.id }
    })
    expect(git(repo, ['rev-parse', 'HEAD']).trim()).toBe(headBefore)
    expect(git(repo, ['status', '--porcelain'])).toBe(statusBefore)

    const replay = await call(context, 'manage_tasks', {
      action: 'bind_git_repo',
      taskId: root.id,
      path: repo
    })
    expect(replay.value.id).toBe(first.value.id)
    expect(
      core.sqlite
        .prepare("SELECT count(*) AS count FROM audit_logs WHERE action = 'git.repo.bind' AND source = 'mcp'")
        .get()
    ).toEqual({ count: 1 })

    const overridden = await call(context, 'manage_tasks', {
      action: 'bind_git_repo',
      taskId: child.id,
      path: repo2
    })
    expect(overridden.result.isError).not.toBe(true)
    expect(core.git.resolveEffectiveRepo(child.id)).toMatchObject({
      ownerTaskId: child.id,
      repo: { path: fs.realpathSync.native(repo2) }
    })

    for (const [input, label] of [
      [{ taskId: root.id, path: 'relative/repo' }, '相对路径'],
      [{ taskId: root.id, path: path.join(repo, 'missing') }, '不存在'],
      [{ taskId: root.id, path: tempDir('flowtask-bind-not-git-') }, '非仓库']
    ] as const) {
      const bad = await call(context, 'manage_tasks', { action: 'bind_git_repo', ...input })
      expect(bad.result.isError, label).toBe(true)
      expect(bad.value.error.code, label).toBe('VALIDATION_FAILED')
    }
  })

  it('唯一仓库经 MCP 绑定后驱动自动门禁；通过后显式换仓库只重开一次，重复同路径不重开', async () => {
    const context = createApiContext()
    const repoA = gitRepo('flowtask-bind-gate-a-')
    const repoB = gitRepo('flowtask-bind-gate-b-')
    // 先关闭 Core 释放工作区监听句柄，再清理带只读属性的 Git 临时仓库。
    cleanups.push(context.cleanup)
    const core = context.core
    const rootId = readyRoot(context)
    const initial = core.deliveryGate.getOverview(rootId)
    expect(initial.policy?.workspaceRoot).toBeNull()

    const bindA = await call(context, 'manage_tasks', {
      action: 'bind_git_repo',
      taskId: rootId,
      path: repoA
    })
    expect(bindA.result.isError).not.toBe(true)
    const active = await waitFor(
      () => core.deliveryGate.getOverview(rootId),
      (overview) =>
        overview.snapshotMatches &&
        overview.currentRun?.status === 'validating' &&
        overview.policy?.workspaceRoot !== null
    )
    expect(active.policy?.workspaceRoot?.toLowerCase()).toBe(fs.realpathSync.native(repoA).toLowerCase())
    expect(active.workspaceSource).toBe('automatic')
    const run = active.currentRun!
    const passed = core.deliveryGate.submitReview(
      {
        runId: run.id,
        snapshotHash: run.snapshotHash,
        review: report(),
        relatedTaskIds: [rootId],
        filePaths: ['src/main.txt'],
        idempotencyKey: 'git-bind-auto-pass-001'
      },
      mcp()
    )
    expect(passed.status).toBe('passed')
    const runsAfterPass = core.deliveryGate.listRuns({ rootTaskId: rootId }).items.length

    const bindB = await call(context, 'manage_tasks', {
      action: 'bind_git_repo',
      taskId: rootId,
      path: repoB
    })
    expect(bindB.result.isError).not.toBe(true)
    const rebound = await waitFor(
      () => core.deliveryGate.getOverview(rootId),
      (overview) =>
        overview.currentRun?.id !== run.id &&
        overview.policy?.workspaceRoot?.toLowerCase() === fs.realpathSync.native(repoB).toLowerCase() &&
        overview.currentRun?.status === 'validating'
    )
    expect(rebound.currentRun!.attempt).toBe(run.attempt + 1)
    expect(core.deliveryGate.listRuns({ rootTaskId: rootId }).items).toHaveLength(runsAfterPass + 1)

    const replay = await call(context, 'manage_tasks', {
      action: 'bind_git_repo',
      taskId: rootId,
      path: repoB
    })
    expect(replay.result.isError).not.toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(core.deliveryGate.listRuns({ rootTaskId: rootId }).items).toHaveLength(runsAfterPass + 1)
  })
})
