import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UpdaterState, UpdateSourcePreference } from '@flowtask/contracts'
import { UpdaterManager } from '../updater'
import type { InstallerHandoff } from '../installer-state'
import { installerFileName, type UpdaterFetch } from '../updater-core'

const GITHUB_API = 'https://api.github.com/repos/lanlan0811/FlowTask/releases?per_page=100'
const GITCODE_API =
  'https://api.gitcode.com/api/v5/repos/lan0811/flowtask/releases?per_page=100&direction=desc'

const tempDirs: string[] = []

afterEach(async () => {
  vi.useRealTimers()
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }).catch(() => undefined)
  }
})

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function withUrl(response: Response, url: string): Response {
  Object.defineProperty(response, 'url', { value: url, configurable: true })
  return response
}

function jsonResponse(body: unknown, url: string, status = 200): Response {
  return withUrl(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    }),
    url
  )
}

function bytesResponse(body: Buffer | string, url: string, status = 200): Response {
  return withUrl(new Response(body, { status }), url)
}

interface Scenario {
  version: string
  bytes: Buffer
  hash: string
  notes: string
  checksumContent: string
  githubInstallerUrl: string
  githubChecksumUrl: string
  gitcodeInstallerUrl: string
  gitcodeChecksumUrl: string
  calls: string[]
  failDownload: { value: boolean }
  fetchImpl: UpdaterFetch
}

function createScenario(version = '2.3.0'): Scenario {
  const bytes = Buffer.from(`MZ-update-${version}-`.repeat(48))
  const hash = sha256(bytes)
  const notes = `# 简程 FlowTask v${version}\n\n## 本次更新\n\n- 完整 Release 内容`
  const checksumContent = `${hash}  FlowTask-${version}-x64.exe\n`
  const githubInstallerUrl = `https://github.com/lanlan0811/FlowTask/releases/download/v${version}/FlowTask-${version}-x64.exe`
  const githubChecksumUrl = `${githubInstallerUrl}.sha256`
  const gitcodeInstallerUrl = `https://gitcode.com/lan0811/flowtask/releases/download/v${version}/FlowTask-${version}-x64.exe`
  const gitcodeChecksumUrl = `${gitcodeInstallerUrl}.sha256`
  const calls: string[] = []
  const failDownload = { value: false }
  const githubPayload = [
    {
      tag_name: `v${version}`,
      name: `简程 FlowTask v${version}`,
      body: notes,
      draft: false,
      prerelease: false,
      published_at: '2026-12-20T00:00:00Z',
      assets: [
        {
          name: installerFileName(version),
          browser_download_url: githubInstallerUrl,
          size: bytes.length,
          digest: `sha256:${hash}`
        },
        {
          name: `${installerFileName(version)}.sha256`,
          browser_download_url: githubChecksumUrl,
          size: Buffer.byteLength(checksumContent),
          digest: null
        }
      ]
    }
  ]
  const gitcodePayload = [
    {
      tag_name: `v${version}`,
      name: `简程 FlowTask v${version}`,
      body: notes,
      prerelease: false,
      release_status: 'latest',
      created_at: '2026-12-20T00:00:00Z',
      assets: [
        {
          name: installerFileName(version),
          browser_download_url: gitcodeInstallerUrl,
          type: 'attach',
          size: bytes.length,
          digest: `sha256:${hash}`
        },
        {
          name: `${installerFileName(version)}.sha256`,
          browser_download_url: gitcodeChecksumUrl,
          type: 'attach',
          size: Buffer.byteLength(checksumContent)
        }
      ]
    }
  ]
  const fetchImpl: UpdaterFetch = async (url) => {
    calls.push(url)
    if (url === GITHUB_API) return jsonResponse(githubPayload, url)
    if (url === GITCODE_API) return jsonResponse(gitcodePayload, url)
    if (url === githubChecksumUrl || url === gitcodeChecksumUrl) return bytesResponse(checksumContent, url)
    if (url === githubInstallerUrl || url === gitcodeInstallerUrl) {
      if (failDownload.value) return bytesResponse('broken', url, 500)
      return bytesResponse(bytes, url)
    }
    throw new TypeError(`unexpected fetch: ${url}`)
  }
  return {
    version,
    bytes,
    hash,
    notes,
    checksumContent,
    githubInstallerUrl,
    githubChecksumUrl,
    gitcodeInstallerUrl,
    gitcodeChecksumUrl,
    calls,
    failDownload,
    fetchImpl
  }
}

interface HarnessOptions {
  scenario?: Scenario
  isPackaged?: boolean
  autoCheckUpdates?: boolean
  updateSource?: UpdateSourcePreference
  autoReady?: boolean
  appProcessId?: number
  spawnInstaller?: (
    installerPath: string,
    handoff: InstallerHandoff
  ) => { exit?: Promise<number | null> } | void
}

async function createHarness(options: HarnessOptions = {}) {
  const scenario = options.scenario ?? createScenario()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-updater-manager-'))
  tempDirs.push(dir)
  const preferences = {
    autoCheckUpdates: options.autoCheckUpdates ?? true,
    updateSource: options.updateSource ?? ('auto' as UpdateSourcePreference)
  }
  const states: UpdaterState[] = []
  const spawnCalls: string[] = []
  const handoffs: InstallerHandoff[] = []
  const quitCalls = { count: 0 }
  const handoffDir = path.join(dir, 'handoff')
  const manager = new UpdaterManager({
    currentVersion: '2.2.2',
    getPreferences: () => ({ ...preferences }),
    fetchImpl: scenario.fetchImpl,
    updatesDir: dir,
    isPackaged: options.isPackaged ?? true,
    onStateChange: (state) => states.push(state),
    handoffDir,
    appProcessId: options.appProcessId ?? 4242,
    handoffPollIntervalMs: 15,
    spawnInstaller:
      options.spawnInstaller ??
      ((installerPath, handoff) => {
        spawnCalls.push(installerPath)
        handoffs.push(handoff)
        if (options.autoReady !== false) {
          fsSync.mkdirSync(path.dirname(handoff.readyFilePath), { recursive: true })
          fsSync.writeFileSync(handoff.readyFilePath, 'ready')
        }
        return { exit: new Promise<number | null>(() => undefined) }
      }),
    quitApp: () => {
      quitCalls.count += 1
    },
    now: () => new Date('2026-12-20T00:00:00.000Z'),
    startupDelayMs: 1_000,
    checkIntervalMs: 5_000,
    probeTimeoutMs: 500
  })
  return { scenario, dir, preferences, states, spawnCalls, handoffs, quitCalls, manager, handoffDir }
}

describe('UpdaterManager 调度', () => {
  it('打包态启动后延迟自动检查，并按 24 小时周期重复检查', async () => {
    vi.useFakeTimers()
    const harness = await createHarness()
    const { manager, scenario, states } = harness
    manager.start()
    expect(manager.getState().phase).toBe('idle')
    await vi.advanceTimersByTimeAsync(999)
    expect(scenario.calls).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(manager.getState().phase).toBe('available')
    expect(manager.getState().update?.version).toBe('2.3.0')
    expect(manager.getState().update?.notes).toBe(scenario.notes)
    expect(manager.getState().checkedAt).toBe('2026-12-20T00:00:00.000Z')
    expect(states.map((state) => state.phase)).toContain('checking')
    const apiCallsAfterStartup = scenario.calls.filter((url) => url === GITHUB_API).length
    expect(apiCallsAfterStartup).toBe(1)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(scenario.calls.filter((url) => url === GITHUB_API).length).toBe(2)

    manager.stop()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(scenario.calls.filter((url) => url === GITHUB_API).length).toBe(2)
  })

  it('未打包态不自动检查；关闭自动检查后不调度；手动检查始终可用', async () => {
    vi.useFakeTimers()
    const devHarness = await createHarness({ isPackaged: false })
    devHarness.manager.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(devHarness.scenario.calls).toHaveLength(0)
    const manual = await devHarness.manager.check('manual')
    expect(manual.phase).toBe('available')
    devHarness.manager.stop()

    const disabledHarness = await createHarness({ autoCheckUpdates: false })
    disabledHarness.manager.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(disabledHarness.scenario.calls).toHaveLength(0)

    disabledHarness.preferences.autoCheckUpdates = true
    disabledHarness.manager.refreshPreferences()
    await vi.advanceTimersByTimeAsync(1_000)
    const callsAfterEnable = disabledHarness.scenario.calls.filter((url) => url === GITHUB_API).length
    expect(callsAfterEnable).toBe(1)

    disabledHarness.preferences.autoCheckUpdates = false
    disabledHarness.manager.refreshPreferences()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(
      disabledHarness.scenario.calls.filter((url) => url === GITHUB_API).length
    ).toBe(callsAfterEnable)
    disabledHarness.manager.stop()
  })

  it('并发手动检查复用同一次探测，不重复请求', async () => {
    const scenario = createScenario()
    let releaseGate: (() => void) | null = null
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve
    })
    const originalFetch = scenario.fetchImpl
    const harness = await createHarness({ scenario })
    const manager = new UpdaterManager({
      currentVersion: '2.2.2',
      getPreferences: () => ({ autoCheckUpdates: false, updateSource: 'auto' }),
      fetchImpl: async (url, init) => {
        if (url === GITHUB_API) await gate
        return originalFetch(url, init)
      },
      updatesDir: harness.dir,
      isPackaged: false,
      onStateChange: () => undefined,
      spawnInstaller: () => undefined,
      quitApp: () => undefined,
      startupDelayMs: 10,
      checkIntervalMs: 100,
      probeTimeoutMs: 500
    })
    const first = manager.check('manual')
    await Promise.resolve()
    const second = manager.check('manual')
    releaseGate!()
    const [firstState, secondState] = await Promise.all([first, second])
    expect(firstState.phase).toBe('available')
    expect(secondState.phase).toBe('available')
    expect(scenario.calls.filter((url) => url === GITHUB_API).length).toBe(1)
  })

  it('切换更新源会清除旧检测结果，避免用旧源结果继续下载', async () => {
    const harness = await createHarness({ isPackaged: false })
    const { manager, preferences } = harness
    manager.start()
    await manager.check('manual')
    expect(manager.getState().phase).toBe('available')
    preferences.updateSource = 'github'
    manager.refreshPreferences()
    expect(manager.getState().phase).toBe('idle')
    expect(manager.getState().preference).toBe('github')
    expect(manager.getState().update).toBeNull()
    await expect(manager.download()).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    manager.stop()
  })
})

describe('UpdaterManager 下载与安装', () => {
  it('下载完成后状态为 downloaded，安装前再次校验并启动安装向导后退出应用', async () => {
    const harness = await createHarness({ isPackaged: false })
    const { manager, dir, scenario, spawnCalls, quitCalls, states } = harness
    manager.start()
    await manager.check('manual')
    expect(manager.getState().phase).toBe('available')
    expect(manager.getState().update?.source).toBeDefined()

    await manager.download()
    expect(manager.getState().phase).toBe('downloaded')
    expect(manager.getState().download?.percent).toBe(100)
    expect(states.some((state) => state.phase === 'downloading')).toBe(true)
    const fileName = installerFileName('2.3.0')
    expect(await fs.readFile(path.join(dir, fileName))).toEqual(scenario.bytes)

    await manager.install()
    expect(spawnCalls).toEqual([path.join(dir, fileName)])
    expect(manager.getState().phase).toBe('installing')
    await new Promise((resolve) => setImmediate(resolve))
    expect(quitCalls.count).toBe(1)
    manager.stop()
  })

  it('安装时传递显式更新意图所需的就绪令牌、预期版本与应用进程号', async () => {
    const harness = await createHarness({ isPackaged: false, appProcessId: 31337 })
    const { manager, handoffs } = harness
    manager.start()
    await manager.check('manual')
    await manager.download()
    await manager.install()
    expect(handoffs).toHaveLength(1)
    const handoff = handoffs[0]!
    expect(handoff.expectedVersion).toBe('2.3.0')
    expect(handoff.appProcessId).toBe(31337)
    expect(handoff.readyToken).toMatch(/^[0-9a-f]{32}$/)
    expect(handoff.readyFilePath).toBe(path.join(harness.handoffDir, `${handoff.readyToken}.ready`))
    expect(await fs.readdir(harness.handoffDir)).toEqual([])
    manager.stop()
  })

  it('下载失败保留可重试状态，重试成功后可以下载', async () => {
    const harness = await createHarness({ isPackaged: false })
    const { manager, scenario } = harness
    manager.start()
    await manager.check('manual')
    scenario.failDownload.value = true
    await manager.download()
    expect(manager.getState().phase).toBe('error')
    expect(manager.getState().error?.code).toBe('DOWNLOAD_FAILED')
    expect(manager.getState().update?.version).toBe('2.3.0')
    await expect(manager.install()).rejects.toMatchObject({ code: 'STATE_CONFLICT' })

    scenario.failDownload.value = false
    await manager.download()
    expect(manager.getState().phase).toBe('downloaded')
    expect(manager.getState().update?.source).toBeDefined()
  })

  it('安装前安装包被篡改时拒绝启动并删除文件', async () => {
    const harness = await createHarness({ isPackaged: false })
    const { manager, dir, spawnCalls, quitCalls } = harness
    manager.start()
    await manager.check('manual')
    await manager.download()
    const fileName = installerFileName('2.3.0')
    const target = path.join(dir, fileName)
    await fs.writeFile(target, Buffer.from('tampered installer'))
    await expect(manager.install()).rejects.toMatchObject({ code: 'CHECKSUM_MISMATCH' })
    expect(spawnCalls).toEqual([])
    expect(quitCalls.count).toBe(0)
    expect(manager.getState().phase).toBe('error')
    const remaining = await fs.readdir(dir)
    expect(remaining).not.toContain(fileName)
  })

  it('未下载完成时调用 install 会被拒绝', async () => {
    const harness = await createHarness({ isPackaged: false })
    harness.manager.start()
    await expect(harness.manager.install()).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    await harness.manager.check('manual')
    await expect(harness.manager.install()).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    harness.manager.stop()
  })

  it('UAC 取消时安装器提前退出：保持运行、回到可重试状态且不退出应用', async () => {
    let attempts = 0
    const harness = await createHarness({
      isPackaged: false,
      spawnInstaller: (_installerPath, handoff) => {
        attempts += 1
        if (attempts === 1) return { exit: Promise.resolve(1223) }
        fsSync.mkdirSync(path.dirname(handoff.readyFilePath), { recursive: true })
        fsSync.writeFileSync(handoff.readyFilePath, 'ready')
        return { exit: new Promise<number | null>(() => undefined) }
      }
    })
    const { manager, quitCalls } = harness
    manager.start()
    await manager.check('manual')
    await manager.download()
    const failed = await manager.install()
    expect(failed.phase).toBe('downloaded')
    expect(failed.error?.code).toBe('INSTALL_ABORTED')
    expect(failed.error?.message).toContain('取消 Windows 管理员授权')
    expect(quitCalls.count).toBe(0)
    expect(await fs.readdir(harness.handoffDir)).toEqual([])

    await manager.install()
    expect(manager.getState().phase).toBe('installing')
    expect(manager.getState().error).toBeNull()
    await new Promise((resolve) => setImmediate(resolve))
    expect(quitCalls.count).toBe(1)
    expect(attempts).toBe(2)
    manager.stop()
  })

  it('安装器在就绪前以非零退出码结束时显示真实原因且不退出应用', async () => {
    const harness = await createHarness({
      isPackaged: false,
      spawnInstaller: () => ({ exit: Promise.resolve(6) })
    })
    const { manager, quitCalls } = harness
    manager.start()
    await manager.check('manual')
    await manager.download()
    const result = await manager.install()
    expect(result.phase).toBe('downloaded')
    expect(result.error?.code).toBe('INSTALL_ABORTED')
    expect(result.error?.message).toContain('已自动恢复旧版本')
    expect(quitCalls.count).toBe(0)
    manager.stop()
  })

  it('应用等待安装器写入就绪文件后才退出', async () => {
    const harness = await createHarness({
      isPackaged: false,
      spawnInstaller: (_installerPath, handoff) => {
        setTimeout(() => {
          fsSync.mkdirSync(path.dirname(handoff.readyFilePath), { recursive: true })
          fsSync.writeFileSync(handoff.readyFilePath, 'ready')
        }, 40)
        return { exit: new Promise<number | null>(() => undefined) }
      }
    })
    const { manager, quitCalls } = harness
    manager.start()
    await manager.check('manual')
    await manager.download()
    const pending = manager.install()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(manager.getState().phase).toBe('installing')
    expect(quitCalls.count).toBe(0)
    await pending
    await new Promise((resolve) => setImmediate(resolve))
    expect(quitCalls.count).toBe(1)
    manager.stop()
  })

  it('无法启动安装器时保留已校验安装包并可重试安装', async () => {
    const harness = await createHarness({
      isPackaged: false,
      spawnInstaller: () => {
        throw new Error('spawn failed')
      }
    })
    const { manager, quitCalls } = harness
    manager.start()
    await manager.check('manual')
    await manager.download()
    await expect(manager.install()).rejects.toMatchObject({ code: 'INSTALL_FAILED' })
    expect(manager.getState().phase).toBe('downloaded')
    expect(manager.getState().error?.code).toBe('INSTALL_FAILED')
    expect(quitCalls.count).toBe(0)
    manager.stop()
  })

  it('旧式 void spawn 返回值保持立即交接行为', async () => {
    let called = 0
    const harness = await createHarness({
      isPackaged: false,
      spawnInstaller: () => {
        called += 1
      }
    })
    const { manager, quitCalls } = harness
    manager.start()
    await manager.check('manual')
    await manager.download()
    await manager.install()
    expect(called).toBe(1)
    expect(manager.getState().phase).toBe('installing')
    await new Promise((resolve) => setImmediate(resolve))
    expect(quitCalls.count).toBe(1)
    manager.stop()
  })
})
