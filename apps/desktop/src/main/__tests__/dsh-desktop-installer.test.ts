import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { FlowTaskError } from '@flowtask/core'
import type { DshDesktopPluginState, DshDesktopStatus } from '@flowtask/contracts'
import {
  buildDshCliEnvironment,
  buildDshPluginInstallArgs,
  DshDesktopInstaller,
  runDshCliProcess,
  stageDshPluginDirectory,
  type DshCliProcessResult,
  type DshCliRunner
} from '../dsh-desktop-installer'
import type {
  DshDesktopContext,
  DshDesktopStatusService,
  DshDesktopTarget
} from '../dsh-desktop-status'

const pluginDirectory = 'C:\\Program Files\\FlowTask\\resources\\dsh-plugin'
const target: DshDesktopTarget = {
  installDir: 'D:\\应用 程序\\DSH',
  executablePath: 'D:\\应用 程序\\DSH\\DeepSeek Harness.exe',
  runtimeDir: 'D:\\应用 程序\\DSH\\resources\\app.asar\\dsh',
  hostEntryPath: 'D:\\应用 程序\\DSH\\resources\\app.asar\\dsh\\host\\index.js',
  cliPath: 'D:\\应用 程序\\DSH\\resources\\app.asar\\dsh\\host\\cli.js',
  desktopVersion: '0.3.0-rc.4',
  profileDir: 'C:\\用户 目录\\.dsh\\profiles\\desktop',
  dshHome: 'C:\\用户 目录\\.dsh',
  source: 'running'
}

function readyContext(pluginState: DshDesktopPluginState, installedVersion: string | null = null): DshDesktopContext {
  return {
    status: {
      state: 'ready',
      desktopVersion: '0.3.0-rc.4',
      installedVersion,
      pluginState,
      canInstall: pluginState === 'missing' || pluginState === 'outdated' || pluginState === 'broken',
      reason:
        pluginState === 'missing'
          ? '尚未安装到 DSH。'
          : pluginState === 'current'
            ? '已安装并启用。'
            : pluginState === 'outdated'
              ? '可更新。'
              : pluginState === 'disabled'
                ? '已安装但未启用。'
                : pluginState === 'broken'
                  ? '安装不完整。'
                  : pluginState === 'incompatible'
                    ? '不兼容。'
                    : '随包插件缺失。'
    },
    target
  }
}

function unavailableContext(state: DshDesktopStatus['state'], reason: string): DshDesktopContext {
  return {
    status: {
      state,
      desktopVersion: null,
      installedVersion: null,
      pluginState: null,
      canInstall: false,
      reason
    },
    target: null
  }
}

function statusOf(...contexts: DshDesktopContext[]): DshDesktopStatusService & {
  inspect: ReturnType<typeof vi.fn>
  invalidate: ReturnType<typeof vi.fn>
} {
  const inspect = vi.fn(async () => contexts[Math.min(inspect.mock.calls.length - 1, contexts.length - 1)]!)
  return {
    inspect,
    invalidate: vi.fn()
  } as unknown as DshDesktopStatusService & {
    inspect: ReturnType<typeof vi.fn>
    invalidate: ReturnType<typeof vi.fn>
  }
}

const success: DshCliProcessResult = {
  exitCode: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  spawnFailed: false
}

function installerWith(
  status: DshDesktopStatusService,
  runner: DshCliRunner,
  env: NodeJS.ProcessEnv = {}
): DshDesktopInstaller {
  return new DshDesktopInstaller({
    status,
    pluginDirectory,
    runner,
    env,
    timeoutMs: 1234,
    stagePlugin: async () => pluginDirectory
  })
}

async function errorOf(promise: Promise<unknown>): Promise<FlowTaskError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(FlowTaskError)
    return error as FlowTaskError
  }
  throw new Error('expected install to reject')
}

function reasonOf(error: FlowTaskError): string | undefined {
  return (error.details as { reason?: string } | undefined)?.reason
}

describe('DSH 官方 CLI 参数与环境', () => {
  it('构造固定参数数组，插件路径只来自主进程配置', () => {
    expect(buildDshPluginInstallArgs(target, pluginDirectory)).toEqual([
      '--expose-internals',
      target.cliPath,
      'plugin',
      '--profile',
      'desktop',
      'add',
      pluginDirectory
    ])
  })

  it('环境只含允许的系统和代理变量，显式设置目标 DSH_HOME 并清除机密', () => {
    const environment = buildDshCliEnvironment(
      {
        Path: 'C:\\Windows\\System32',
        SystemRoot: 'C:\\Windows',
        HTTPS_PROXY: 'http://127.0.0.1:7890',
        USERPROFILE: 'C:\\Users\\测试',
        DSH_HOME: 'C:\\错误的目标',
        DSH_PROFILE: 'web',
        FLOWTASK_TOKEN: 'secret-flowtask',
        OPENAI_API_KEY: 'secret-model',
        NODE_OPTIONS: '--require evil.js'
      },
      target
    )
    expect(environment).toEqual({
      Path: 'C:\\Windows\\System32',
      SystemRoot: 'C:\\Windows',
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      USERPROFILE: 'C:\\Users\\测试',
      DSH_HOME: target.dshHome,
      ELECTRON_RUN_AS_NODE: '1'
    })
    expect(environment.FLOWTASK_TOKEN).toBeUndefined()
    expect(environment.DSH_PROFILE).toBeUndefined()
  })
})

describe('DSH 一键安装编排', () => {
  it('目标未就绪、未初始化或无法唯一确定时不启动 CLI', async () => {
    const runner = vi.fn<DshCliRunner>()
    for (const context of [
      unavailableContext('not-found', '未检测到可用的 DSH Desktop 安装。'),
      unavailableContext('ambiguous', '检测到多个 DSH Desktop 目标。'),
      unavailableContext('uninitialized', '请先启动一次 DSH Desktop。')
    ]) {
      const error = await errorOf(installerWith(statusOf(context), runner).install())
      expect(reasonOf(error)).toBe('DSH_NOT_READY')
      expect(error.message).toBe(context.status.reason)
    }
    expect(runner).not.toHaveBeenCalled()
  })

  it('当前已安装返回原状态，已禁用、不兼容与随包缺失不自动改配置', async () => {
    const runner = vi.fn<DshCliRunner>()
    const current = readyContext('current', '2.5.3')
    expect(await installerWith(statusOf(current), runner).install()).toBe(current)
    for (const [state, reason] of [
      ['disabled', 'DSH_ALREADY_DISABLED'],
      ['incompatible', 'DSH_INCOMPATIBLE'],
      ['source-missing', 'DSH_SOURCE_MISSING']
    ] as const) {
      const error = await errorOf(installerWith(statusOf(readyContext(state)), runner).install())
      expect(reasonOf(error)).toBe(reason)
    }
    expect(runner).not.toHaveBeenCalled()
  })

  it('DSH 仍在运行时不启动同名的第二个 DSH 安装进程', async () => {
    const running = readyContext('missing')
    running.dshRunning = true
    running.status.canInstall = false
    running.status.reason = '请先完全退出 DSH，再安装或更新插件。'
    const runner = vi.fn<DshCliRunner>()
    const error = await errorOf(installerWith(statusOf(running), runner).install())
    expect(reasonOf(error)).toBe('DSH_RUNNING')
    expect(error.message).toContain('完全退出 DSH')
    expect(runner).not.toHaveBeenCalled()
  })

  it('缺失或旧版通过 DSH Desktop 官方 CLI 安装，按已核对的目标和环境调用', async () => {
    for (const state of ['missing', 'outdated', 'broken'] as const) {
      const status = statusOf(readyContext(state, state === 'missing' ? null : '2.5.1'), readyContext('current', '2.5.3'))
      const captured: { request?: Parameters<DshCliRunner>[0] } = {}
      const runner: DshCliRunner = async (input) => {
        captured.request = input
        return success
      }
      const context = await installerWith(status, runner, { PATH: 'C:\\Windows', FLOWTASK_TOKEN: 'secret' }).install()
      expect(context.status.pluginState).toBe('current')
      expect(captured.request).toMatchObject({
        executablePath: target.executablePath,
        args: buildDshPluginInstallArgs(target, pluginDirectory),
        cwd: target.installDir,
        env: buildDshCliEnvironment({ PATH: 'C:\\Windows', FLOWTASK_TOKEN: 'secret' }, target),
        timeoutMs: 1234
      })
      expect(captured.request?.env.FLOWTASK_TOKEN).toBeUndefined()
      expect(captured.request?.env.DSH_HOME).toBe(target.dshHome)
      expect(status.inspect).toHaveBeenNthCalledWith(1, { fresh: true })
      expect(status.inspect).toHaveBeenNthCalledWith(2, { fresh: true })
      expect(status.invalidate).toHaveBeenCalledTimes(1)
    }
  })

  it('官方 CLI 接收 FlowTask 管理的独立副本，而不是安装目录内的随包路径', async () => {
    const staged = 'C:\\Users\\测试\\AppData\\Local\\FlowTask\\dsh-plugin\\2.5.3-0123456789abcdef'
    const stagePlugin = vi.fn(async () => staged)
    const status = statusOf(readyContext('outdated', '2.5.1'), readyContext('current', '2.5.3'))
    const captured: { request?: Parameters<DshCliRunner>[0] } = {}
    const installer = new DshDesktopInstaller({
      status,
      pluginDirectory,
      env: {},
      timeoutMs: 1234,
      stagePlugin,
      runner: async (input) => {
        captured.request = input
        return success
      }
    })
    await installer.install()
    expect(stagePlugin).toHaveBeenCalledTimes(1)
    expect(stagePlugin).toHaveBeenCalledWith(pluginDirectory, expect.any(String))
    expect(captured.request?.args.at(-1)).toBe(staged)
    expect(captured.request?.args).not.toContain(pluginDirectory)
  })

  it('独立副本准备失败时不启动 DSH CLI，并保留真实失败状态', async () => {
    const runner = vi.fn<DshCliRunner>()
    const status = statusOf(readyContext('missing'))
    const installer = new DshDesktopInstaller({
      status,
      pluginDirectory,
      env: {},
      timeoutMs: 1234,
      runner,
      stagePlugin: async () => {
        throw new Error('staging denied')
      }
    })
    const error = await errorOf(installer.install())
    expect(reasonOf(error)).toBe('DSH_INSTALL_FAILED')
    expect(error.message).toContain('独立')
    expect(runner).not.toHaveBeenCalled()
    expect(status.invalidate).toHaveBeenCalledTimes(1)
  })

  it('重复调用共享同一个单飞安装进程和结果', async () => {
    const pending: { resolveRun?: (result: DshCliProcessResult) => void } = {}
    const runner = vi.fn<DshCliRunner>(
      () =>
        new Promise((resolve) => {
          pending.resolveRun = resolve
        })
    )
    const status = statusOf(readyContext('missing'), readyContext('current', '2.5.3'))
    const installer = installerWith(status, runner)
    const first = installer.install()
    const second = installer.install()
    expect(second).toBe(first)
    await Promise.resolve()
    await Promise.resolve()
    expect(runner).toHaveBeenCalledTimes(1)
    expect(status.inspect).toHaveBeenCalledTimes(1)
    pending.resolveRun?.(success)
    const [left, right] = await Promise.all([first, second])
    expect(left).toBe(right)
    expect(status.inspect).toHaveBeenCalledTimes(2)
  })

  it('超时、启动失败、锁冲突、不兼容和零退出但回读不符都失败且不误报成功', async () => {
    const cases: Array<{
      result?: DshCliProcessResult
      throwRunner?: boolean
      reason: string
    }> = [
      {
        result: { ...success, exitCode: null, timedOut: true },
        reason: 'DSH_INSTALL_TIMEOUT'
      },
      {
        result: { ...success, exitCode: null, spawnFailed: true },
        reason: 'DSH_SPAWN_FAILED'
      },
      {
        result: { ...success, exitCode: 1, stderr: 'FILE_LOCK_TIMEOUT while waiting for writer lock' },
        reason: 'DSH_BUSY'
      },
      {
        result: { ...success, exitCode: 1, stderr: 'installation rejected: incompatible with dsh' },
        reason: 'DSH_INCOMPATIBLE_INSTALL'
      },
      {
        result: { ...success, exitCode: 1, stderr: 'ERR_PNPM_FAKE' },
        reason: 'DSH_INSTALL_FAILED'
      },
      { throwRunner: true, reason: 'DSH_INSTALL_FAILED' }
    ]
    for (const item of cases) {
      const runner: DshCliRunner = async () => {
        if (item.throwRunner) throw new Error('unexpected runner exception')
        return item.result!
      }
      const status = statusOf(readyContext('missing'))
      const error = await errorOf(installerWith(status, runner).install())
      expect(reasonOf(error)).toBe(item.reason)
      expect(status.invalidate).toHaveBeenCalledTimes(1)
    }

    const zeroExitStatus = statusOf(readyContext('missing'), readyContext('outdated', '2.5.1'))
    const zeroExit = await errorOf(
      installerWith(zeroExitStatus, async () => success).install()
    )
    expect(reasonOf(zeroExit)).toBe('DSH_VERIFY_FAILED')
    expect((zeroExit.details as { status: DshDesktopStatus }).status.pluginState).toBe('outdated')
  })

  it('真实子进程超时会终止自己启动的进程树', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'flowtask-dsh-tree-'))
    try {
      const pidsFile = path.join(dir, 'pids.json')
      const grandchild = path.join(dir, 'grandchild.cjs')
      const parent = path.join(dir, 'parent.cjs')
      await writeFile(grandchild, 'setInterval(() => {}, 1000)\n')
      await writeFile(
        parent,
        [
          "const { spawn } = require('node:child_process')",
          "const fs = require('node:fs')",
          `const child = spawn(process.execPath, [${JSON.stringify(grandchild)}], { stdio: 'ignore' })`,
          `fs.writeFileSync(${JSON.stringify(pidsFile)}, JSON.stringify({ parent: process.pid, child: child.pid }))`,
          'setInterval(() => {}, 1000)'
        ].join('\n')
      )
      const running = runDshCliProcess({
        executablePath: process.execPath,
        args: [parent],
        cwd: dir,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        timeoutMs: 2000
      })
      let pids: { parent: number; child: number } | null = null
      for (let attempt = 0; attempt < 60; attempt += 1) {
        try {
          pids = JSON.parse(await readFile(pidsFile, 'utf8')) as { parent: number; child: number }
          break
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
      }
      expect(pids).not.toBeNull()
      const result = await running
      expect(result.timedOut).toBe(true)
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const alive = [pids!.parent, pids!.child].some((pid) => {
          try {
            process.kill(pid, 0)
            return true
          } catch {
            return false
          }
        })
        if (!alive) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      for (const pid of [pids!.parent, pids!.child]) {
        expect(() => process.kill(pid, 0)).toThrow()
      }
    } finally {
      // Windows can hold a short-lived handle after the killed process exits;
      // retry cleanup so the test does not fail on a transient EBUSY.
      await rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200
      })
    }
  })
})

describe('DSH 随包插件独立副本', () => {
  it('复制到安装目录之外并按内容复用，源目录变化会生成新副本', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'flowtask-dsh-stage-'))
    try {
      const source = path.join(root, 'install', 'resources', 'resources', 'dsh-plugin')
      const stagingRoot = path.join(root, 'localappdata', 'FlowTask', 'dsh-plugin')
      await mkdir(path.join(source, 'dist'), { recursive: true })
      await writeFile(
        path.join(source, 'package.json'),
        JSON.stringify({ name: 'flowtask-brainstorm-dsh', version: '2.7.11' })
      )
      await writeFile(path.join(source, 'dist', 'host.js'), 'export default 1\n')

      const first = await stageDshPluginDirectory(source, stagingRoot)
      expect(first.startsWith(stagingRoot + path.sep)).toBe(true)
      expect(first).not.toBe(source)
      expect(await readFile(path.join(first, 'dist', 'host.js'), 'utf8')).toBe('export default 1\n')
      expect(await readFile(path.join(first, '.flowtask-source-hash'), 'utf8')).toMatch(
        /^[a-f0-9]{64}\r?\n$/
      )

      const second = await stageDshPluginDirectory(source, stagingRoot)
      expect(second).toBe(first)

      await writeFile(path.join(source, 'dist', 'host.js'), 'export default 2\n')
      const third = await stageDshPluginDirectory(source, stagingRoot)
      expect(third).not.toBe(first)
      expect(await readFile(path.join(third, 'dist', 'host.js'), 'utf8')).toBe('export default 2\n')
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
  })

  it('清单缺失或不是 FlowTask DSH 插件时拒绝准备副本', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'flowtask-dsh-stage-invalid-'))
    try {
      const source = path.join(root, 'source')
      await mkdir(source, { recursive: true })
      await writeFile(path.join(source, 'package.json'), JSON.stringify({ name: 'other', version: '1.0.0' }))
      await expect(stageDshPluginDirectory(source, path.join(root, 'staging'))).rejects.toThrow(
        '随包 DSH 插件清单无效'
      )
      await expect(stageDshPluginDirectory(path.join(root, 'missing'), path.join(root, 'staging'))).rejects.toThrow()
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
  })
})
