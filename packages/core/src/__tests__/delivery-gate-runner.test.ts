import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { DeliveryRunnerCommand } from '@flowtask/contracts'
import {
  DeliveryRunner,
  prepareRunnerCommand,
  runDeliveryCommand,
  type DeliveryRunnerOutcome
} from '../services/delivery-gate/runner'
import { findNodeExecutable, makeTempDir } from './delivery-gate-helpers'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function baseCommand(overrides: Partial<DeliveryRunnerCommand> = {}): DeliveryRunnerCommand {
  return {
    checkKey: 'unit_test',
    executable: findNodeExecutable(),
    args: ['-e', 'process.exit(0)'],
    cwd: '.',
    timeoutMs: 5000,
    maxOutputBytes: 65536,
    ...overrides
  }
}

function setup(): { workspace: string; dataDir: string } {
  const workspace = makeTempDir('flowtask-gate-runner-ws-', { 'index.txt': 'runner' })
  const dataDir = makeTempDir('flowtask-gate-runner-data-')
  cleanups.push(workspace.cleanup, dataDir.cleanup)
  return { workspace: workspace.path, dataDir: dataDir.path }
}

async function execute(
  params: { workspace: string; dataDir: string },
  command: DeliveryRunnerCommand,
  signal?: AbortSignal
): Promise<DeliveryRunnerOutcome> {
  return await runDeliveryCommand(
    {
      runId: randomUUID(),
      executionId: randomUUID(),
      command,
      workspaceRoot: params.workspace,
      dataDir: params.dataDir
    },
    signal
  )
}

describe('DeliveryRunner 真实受控执行器', () => {
  it('真实退出码 0/非 0 可追溯，shell:false 下参数原样传递', async () => {
    const setupDirs = setup()
    const literal = '$(echo shell-injected) && echo should-remain-literal'
    const ok = await execute(
      setupDirs,
      baseCommand({ args: ['-e', 'console.log(process.argv[1])', literal] })
    )
    expect(ok.status).toBe('exited')
    expect(ok.exitCode).toBe(0)
    expect(ok.timedOut).toBe(false)
    expect(ok.cancelled).toBe(false)
    expect(ok.stdoutBytes).toBeGreaterThan(0)
    expect(ok.stdoutHash).toMatch(/^[a-f0-9]{64}$/)
    expect(ok.outputLocation).toMatch(/^delivery-gate-logs\//)
    const logDir = path.join(setupDirs.dataDir, ok.outputLocation!)
    expect(fs.readFileSync(path.join(logDir, 'stdout.log'), 'utf8').trim()).toBe(literal)

    const failed = await execute(
      setupDirs,
      baseCommand({ args: ['-e', "process.stderr.write('runner-failed'); process.exit(7)"] })
    )
    expect(failed.status).toBe('exited')
    expect(failed.exitCode).toBe(7)
    const stderr = fs.readFileSync(
      path.join(setupDirs.dataDir, failed.outputLocation!, 'stderr.log'),
      'utf8'
    )
    expect(stderr).toBe('runner-failed')
  })

  it('超时、取消、输出上限都是非通过状态并记录真实标志', async () => {
    const setupDirs = setup()
    const timedOut = await execute(
      setupDirs,
      baseCommand({ args: ['-e', 'setTimeout(() => {}, 20000)'], timeoutMs: 1000 })
    )
    expect(timedOut.status).toBe('timed_out')
    expect(timedOut.timedOut).toBe(true)

    const controller = new AbortController()
    const running = execute(
      setupDirs,
      baseCommand({ args: ['-e', 'setTimeout(() => {}, 20000)'], timeoutMs: 20000 }),
      controller.signal
    )
    setTimeout(() => controller.abort(), 150)
    const cancelled = await running
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.cancelled).toBe(true)

    const limited = await execute(
      setupDirs,
      baseCommand({
        args: ['-e', "process.stdout.write('x'.repeat(9000))"],
        maxOutputBytes: 4096
      })
    )
    expect(limited.status).toBe('output_limit')
    expect(limited.stdoutTruncated).toBe(true)
    expect(limited.stdoutBytes).toBeGreaterThan(4096)
  })

  it('拒绝路径逃逸、相对/缺失可执行文件、点目录符号链接逃逸和非法参数', () => {
    const setupDirs = setup()
    expect(prepareRunnerCommand(baseCommand({ cwd: '../outside' }), setupDirs.workspace).ok).toBe(false)
    expect(prepareRunnerCommand(baseCommand({ executable: 'node.exe' }), setupDirs.workspace).ok).toBe(false)
    expect(
      prepareRunnerCommand(
        baseCommand({ executable: path.join(setupDirs.workspace, 'does-not-exist.exe') }),
        setupDirs.workspace
      ).ok
    ).toBe(false)
    expect(
      prepareRunnerCommand(baseCommand({ args: ['bad\0arg'] }), setupDirs.workspace).ok
    ).toBe(false)

    const outside = makeTempDir('flowtask-gate-runner-outside-')
    cleanups.push(outside.cleanup)
    const link = path.join(setupDirs.workspace, 'linked-outside')
    try {
      fs.symlinkSync(outside.path, link, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      // 平台不允许创建链接时不强行跳过其余断言；该场景由 realpath 单元覆盖。
    }
    if (fs.existsSync(link)) {
      expect(prepareRunnerCommand(baseCommand({ cwd: 'linked-outside' }), setupDirs.workspace).ok).toBe(false)
    }
  })

  it('子进程只拿到最小环境，不继承敏感变量或 NODE_OPTIONS', async () => {
    const setupDirs = setup()
    const previousSecret = process.env.FLOWTASK_TEST_SECRET
    const previousNodeOptions = process.env.NODE_OPTIONS
    process.env.FLOWTASK_TEST_SECRET = 'must-not-leak-to-runner'
    process.env.NODE_OPTIONS = '--no-warnings'
    try {
      const result = await execute(
        setupDirs,
        baseCommand({
          args: [
            '-e',
            "console.log(JSON.stringify({ secret: process.env.FLOWTASK_TEST_SECRET ?? null, nodeOptions: process.env.NODE_OPTIONS ?? null, path: Boolean(process.env.PATH) }))"
          ]
        })
      )
      expect(result.status).toBe('exited')
      const log = fs.readFileSync(
        path.join(setupDirs.dataDir, result.outputLocation!, 'stdout.log'),
        'utf8'
      )
      expect(JSON.parse(log.trim())).toEqual({ secret: null, nodeOptions: null, path: true })
    } finally {
      if (previousSecret === undefined) delete process.env.FLOWTASK_TEST_SECRET
      else process.env.FLOWTASK_TEST_SECRET = previousSecret
      if (previousNodeOptions === undefined) delete process.env.NODE_OPTIONS
      else process.env.NODE_OPTIONS = previousNodeOptions
    }
  })

  it('超时后终止脱离进程组且继承 stdio 的后代，并限时落成 timed_out', async () => {
    const setupDirs = setup()
    const parentPath = path.join(setupDirs.workspace, 'parent.cjs')
    const grandchildPath = path.join(setupDirs.workspace, 'grandchild.cjs')
    const pidFile = path.join(setupDirs.workspace, 'grandchild.pid')
    fs.writeFileSync(
      parentPath,
      [
        "const { spawn } = require('node:child_process')",
        "const child = spawn(process.execPath, [require('node:path').join(__dirname, 'grandchild.cjs')], { stdio: 'inherit', detached: true })",
        "child.on('spawn', () => setTimeout(() => process.exit(0), 200))"
      ].join('\n'),
      'utf8'
    )
    fs.writeFileSync(
      grandchildPath,
      [
        "const fs = require('node:fs')",
        "const path = require('node:path')",
        "fs.writeFileSync(path.join(__dirname, 'grandchild.pid'), String(process.pid))",
        'setInterval(() => {}, 60000)'
      ].join('\n'),
      'utf8'
    )
    let orphanPid: number | null = null
    cleanups.push(() => {
      if (!orphanPid) return
      try {
        process.kill(orphanPid, 'SIGKILL')
      } catch {
        // 已被 Runner 清理
      }
    })

    const started = Date.now()
    const outcome = await execute(
      setupDirs,
      baseCommand({ args: [parentPath], timeoutMs: 1000 })
    )
    if (fs.existsSync(pidFile)) orphanPid = Number(fs.readFileSync(pidFile, 'utf8'))
    expect(outcome.status).toBe('timed_out')
    expect(outcome.timedOut).toBe(true)
    expect(Date.now() - started).toBeLessThan(8000)
    if (orphanPid) {
      let alive = true
      for (let i = 0; i < 20 && alive; i += 1) {
        try {
          process.kill(orphanPid, 0)
          await new Promise((resolve) => setTimeout(resolve, 50))
        } catch {
          alive = false
        }
      }
      expect(alive).toBe(false)
    }
  })

  it('不同 run 的 Runner 命令共享全局并发 1，不交错执行', async () => {
    const setupDirs = setup()
    const runner = new DeliveryRunner(setupDirs.dataDir)
    cleanups.push(() => runner.shutdown())
    const orderLog = path.join(setupDirs.workspace, 'order.log')
    const script =
      "const fs=require('node:fs');const [label,log]=process.argv.slice(1);fs.appendFileSync(log,'start-'+label+'\\n');setTimeout(()=>{fs.appendFileSync(log,'end-'+label+'\\n')},250)"
    const jobFor = (label: string) =>
      runner.run({
        runId: randomUUID(),
        executionId: randomUUID(),
        workspaceRoot: setupDirs.workspace,
        command: baseCommand({ args: ['-e', script, label, orderLog] })
      })
    const [first, second] = await Promise.all([jobFor('A'), jobFor('B')])
    expect(first.status).toBe('exited')
    expect(second.status).toBe('exited')
    expect(fs.readFileSync(orderLog, 'utf8').trim().split(/\r?\n/)).toEqual([
      'start-A',
      'end-A',
      'start-B',
      'end-B'
    ])
  })
})
