import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DshDesktopStatusService,
  parseDshDesktopProbeOutput,
  parseWmicProcessList,
  parseWindowsCommandLine,
  type DshDesktopProbe,
  type DshDesktopSystemSnapshot
} from '../dsh-desktop-status'

// Electron-as-node treats any existing directory named *.asar as an archive.
// This fixture builds a plain directory tree to stand in for the installed app.
if (process.versions.electron) {
  ;(process as NodeJS.Process & { noAsar?: boolean }).noAsar = true
}

const packageName = 'flowtask-brainstorm-dsh'
const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function writeText(filePath: string, text: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, text, 'utf8')
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await writeText(filePath, JSON.stringify(value, null, 2) + '\n')
}

interface Fixture {
  root: string
  installDir: string
  executablePath: string
  runtimeDir: string
  hostEntryPath: string
  cliPath: string
  pluginDirectory: string
  stagedPluginDirectory: string
  dshHome: string
  profileDir: string
}

async function createFixture(options: {
  desktopVersion?: string
  pluginVersion?: string
  enginesDsh?: string | null
} = {}): Promise<Fixture> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'flowtask-dsh-status-'))
  temporaryDirectories.push(root)
  const installDir = path.join(root, 'DSH 安装 目录')
  const executablePath = path.join(installDir, 'DeepSeek Harness.exe')
  const runtimeDir = path.join(installDir, 'resources', 'app.asar', 'dsh')
  const hostEntryPath = path.join(
    runtimeDir,
    'node_modules',
    '@deepseek-ai',
    'dsh-desktop-host',
    'lib',
    'index.js'
  )
  const cliPath = path.join(
    runtimeDir,
    'node_modules',
    '@deepseek-ai',
    'dsh-desktop-host',
    'lib',
    'cli.js'
  )
  const dshManifest = path.join(
    runtimeDir,
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'package.json'
  )
  const pluginDirectory = path.join(root, '随包 插件')
  const stagedRoot = await mkdtemp(path.join(os.tmpdir(), 'flowtask-dsh-status-staged-'))
  temporaryDirectories.push(stagedRoot)
  const stagedPluginDirectory = path.join(stagedRoot, 'FlowTask', 'dsh-plugin', 'installed')
  const dshHome = path.join(root, '.dsh')
  const profileDir = path.join(dshHome, 'profiles', 'desktop')
  await writeText(executablePath, '')
  await writeText(hostEntryPath, '')
  await writeText(cliPath, '')
  await writeJson(dshManifest, {
    name: '@deepseek-ai/dsh',
    version: options.desktopVersion ?? '0.3.0-rc.4'
  })
  const pluginManifest: Record<string, unknown> = {
    name: packageName,
    version: options.pluginVersion ?? '2.5.3'
  }
  if (options.enginesDsh !== null) {
    pluginManifest.engines = { dsh: options.enginesDsh ?? '^0.3.0-rc.4' }
  }
  await writeJson(path.join(pluginDirectory, 'package.json'), pluginManifest)
  return {
    root,
    installDir,
    executablePath,
    runtimeDir,
    hostEntryPath,
    cliPath,
    pluginDirectory,
    stagedPluginDirectory,
    dshHome,
    profileDir
  }
}

function quote(argument: string): string {
  return `"${argument}"`
}

function runningProcess(fixture: Fixture, profileDir = fixture.profileDir): DshDesktopSystemSnapshot['processes'][number] {
  return {
    pid: 4321,
    executablePath: fixture.executablePath,
    commandLine: [
      quote(fixture.executablePath),
      '--expose-internals',
      quote(fixture.hostEntryPath),
      quote(fixture.runtimeDir),
      quote(profileDir),
      'D:\\dsh\\resources\\runtime\\primary-runtime'
    ].join(' ')
  }
}

async function createProfile(
  fixture: Fixture,
  options: {
    installed?: boolean
    installedVersion?: string
    enabled?: boolean
    dependency?: boolean
    dependencySpec?: string
  } = {}
): Promise<void> {
  const enabled = options.enabled ?? options.installed ?? false
  const installed = options.installed ?? false
  const dependency = options.dependency ?? installed
  await writeJson(path.join(fixture.profileDir, 'package.json'), {
    name: 'dsh-profile-desktop',
    private: true,
    dsh: {
      profile: {
        bundles: ['@deepseek-ai/dsh-base', ...(enabled ? [packageName] : [])]
      }
    },
    dependencies: dependency
      ? { [packageName]: options.dependencySpec ?? `link:${fixture.stagedPluginDirectory}` }
      : {}
  })
  if (installed) {
    await writeJson(
      path.join(fixture.profileDir, 'node_modules', packageName, 'package.json'),
      { name: packageName, version: options.installedVersion ?? '2.5.3' }
    )
  }
}

function probeOf(snapshot: DshDesktopSystemSnapshot): DshDesktopProbe {
  return { snapshot: async () => snapshot }
}

function serviceOf(
  fixture: Fixture,
  snapshot: DshDesktopSystemSnapshot,
  options: { now?: () => number; cacheTtlMs?: number } = {}
): DshDesktopStatusService {
  return new DshDesktopStatusService({
    pluginDirectory: fixture.pluginDirectory,
    probe: probeOf(snapshot),
    homeDir: fixture.root,
    env: { DSH_HOME: fixture.dshHome },
    ...options
  })
}

describe('DSH Desktop 命令行与探针解析', () => {
  it('拆分带空格、中文、引号和反斜杠的 Windows 命令行', () => {
    expect(
      parseWindowsCommandLine(
        '"D:\\Program Files\\DeepSeek Harness.exe" --expose-internals "D:\\数据 目录\\a b\\entry.js" plain'
      )
    ).toEqual([
      'D:\\Program Files\\DeepSeek Harness.exe',
      '--expose-internals',
      'D:\\数据 目录\\a b\\entry.js',
      'plain'
    ])
    expect(parseWindowsCommandLine('--x="a b" "D:\\\\数据 目录\\\\entry.js" tail')).toEqual([
      '--x=a b',
      'D:\\\\数据 目录\\\\entry.js',
      'tail'
    ])
  })

  it('规范化 PowerShell JSON 的单双元素与 BOM', () => {
    expect(
      parseDshDesktopProbeOutput(
        '\uFEFF{"processes":{"ProcessId":7,"ExecutablePath":"C:/DSH/a.exe","CommandLine":"x"},"installations":"C:/DSH"}'
      )
    ).toEqual({
      processes: [{ pid: 7, executablePath: 'C:/DSH/a.exe', commandLine: 'x' }],
      installations: ['C:/DSH']
    })
  })

  it('解析 WMIC 列表，保留命令行中的引号、等号和分块', () => {
    expect(
      parseWmicProcessList(
        [
          'CommandLine="D:\\\\DSH\\\\DeepSeek Harness.exe" --type=renderer --user-data-dir="C:\\\\用户 目录"',
          'ExecutablePath=D:\\\\DSH\\\\DeepSeek Harness.exe',
          'ProcessId=4321',
          '',
          'CommandLine=',
          'ExecutablePath=D:\\\\DSH\\\\DeepSeek Harness.exe',
          'ProcessId=4322',
          ''
        ].join('\r\n')
      )
    ).toEqual([
      {
        pid: 4321,
        commandLine:
          '"D:\\\\DSH\\\\DeepSeek Harness.exe" --type=renderer --user-data-dir="C:\\\\用户 目录"',
        executablePath: 'D:\\\\DSH\\\\DeepSeek Harness.exe'
      },
      { pid: 4322, commandLine: null, executablePath: 'D:\\\\DSH\\\\DeepSeek Harness.exe' }
    ])
  })
})

describe('DSH Desktop 目标发现与只读状态', () => {
  it('无候选时返回 not-found，且不允许安装', async () => {
    const fixture = await createFixture()
    const status = (await serviceOf(fixture, { processes: [], installations: [] }).inspect()).status
    expect(status).toMatchObject({ state: 'not-found', canInstall: false, pluginState: null })
    expect(status.reason).toContain('未检测到')
  })

  it('优先使用运行中 Host 的安装与 profile，但运行期间不启动插件安装进程', async () => {
    const fixture = await createFixture()
    await createProfile(fixture)
    const context = await serviceOf(fixture, {
      processes: [runningProcess(fixture)],
      installations: ['Z:\\另一套不存在']
    }).inspect()
    expect(context.status).toMatchObject({
      state: 'ready',
      desktopVersion: '0.3.0-rc.4',
      pluginState: 'missing',
      canInstall: false
    })
    expect(context.status.reason).toContain('完全退出 DSH')
    expect(context.dshRunning).toBe(true)
    expect(context.target?.source).toBe('running')
    expect(context.target?.profileDir).toBe(fixture.profileDir)
  })

  it('无运行实例时仅使用唯一的安装，并以 DSH_HOME 的 desktop profile 判断是否初始化', async () => {
    const fixture = await createFixture()
    const uninitialized = await serviceOf(fixture, {
      processes: [],
      installations: [fixture.installDir]
    }).inspect()
    expect(uninitialized.status).toMatchObject({ state: 'uninitialized', canInstall: false })
    await createProfile(fixture)
    const initialized = await serviceOf(fixture, {
      processes: [],
      installations: [fixture.installDir]
    }).inspect()
    expect(initialized.status).toMatchObject({ state: 'ready', pluginState: 'missing', canInstall: true })
    expect(initialized.target?.source).toBe('installed')
  })

  it('多个运行 Profile 或多个安装且无 DSH_HOME 可匹配时不猜测目标', async () => {
    const fixture = await createFixture()
    const secondProfile = path.join(fixture.root, 'other-home', 'profiles', 'desktop')
    const twoProfiles = await new DshDesktopStatusService({
      pluginDirectory: fixture.pluginDirectory,
      homeDir: fixture.root,
      env: { DSH_HOME: path.join(fixture.root, 'mismatched-home') },
      probe: probeOf({
        processes: [
          runningProcess(fixture),
          {
            ...runningProcess(fixture),
            pid: 4322,
            commandLine: runningProcess(fixture, secondProfile).commandLine
          }
        ],
        installations: []
      })
    }).inspect()
    expect(twoProfiles.status).toMatchObject({ state: 'ambiguous', canInstall: false })

    const secondRoot = await createFixture()
    const twoInstalls = await serviceOf(fixture, {
      processes: [],
      installations: [fixture.installDir, secondRoot.installDir]
    }).inspect()
    expect(twoInstalls.status).toMatchObject({ state: 'ambiguous', canInstall: false })
  })

  it('多个运行 Profile 时只在 FlowTask 的 DSH_HOME 精确匹配唯一目标时选择它', async () => {
    const fixture = await createFixture()
    const otherHome = path.join(fixture.root, 'other-home')
    const otherProfile = path.join(otherHome, 'profiles', 'desktop')
    await writeJson(path.join(otherProfile, 'package.json'), {
      name: 'dsh-profile-desktop',
      private: true,
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
      dependencies: {}
    })
    const context = await new DshDesktopStatusService({
      pluginDirectory: fixture.pluginDirectory,
      homeDir: fixture.root,
      env: { DSH_HOME: otherHome },
      probe: probeOf({
        processes: [
          runningProcess(fixture),
          {
            ...runningProcess(fixture),
            pid: 4322,
            commandLine: runningProcess(fixture, otherProfile).commandLine
          }
        ],
        installations: []
      })
    }).inspect()
    expect(context.status).toMatchObject({ state: 'ready', pluginState: 'missing' })
    expect(context.target?.profileDir).toBe(otherProfile)
  })

  it('同一 profile 的重复 Host 记录去重，安装器 cli.js 子进程不被误认为 Host', async () => {
    const fixture = await createFixture()
    await createProfile(fixture)
    const host = runningProcess(fixture)
    const cliChild = {
      pid: 9999,
      executablePath: fixture.executablePath,
      commandLine: `"${fixture.executablePath}" --expose-internals "${fixture.cliPath}" plugin --profile desktop add x`
    }
    const context = await serviceOf(fixture, { processes: [host, { ...host, pid: 4322 }, cliChild], installations: [] }).inspect()
    expect(context.status.state).toBe('ready')
  })

  it('不可识别的 Host 结构或探针失败返回明确失败状态，不降级猜测', async () => {
    const fixture = await createFixture()
    const badHost = await serviceOf(fixture, {
      processes: [
        {
          pid: 1,
          executablePath: fixture.executablePath,
          commandLine: `"${fixture.executablePath}" "${fixture.hostEntryPath}" C:\\wrong`
        }
      ],
      installations: []
    }).inspect()
    expect(badHost.status.state).toBe('unsupported')
    const failed = await new DshDesktopStatusService({
      pluginDirectory: fixture.pluginDirectory,
      homeDir: fixture.root,
      probe: { snapshot: async () => { throw new Error('probe failed') } }
    }).inspect()
    expect(failed.status).toMatchObject({ state: 'error', canInstall: false })
  })

  it('按安装依赖、启用列表和实际版本正确分类 missing/current/outdated/disabled/broken', async () => {
    const fixture = await createFixture()
    const snapshot = { processes: [], installations: [fixture.installDir] }
    const inspect = () => serviceOf(fixture, snapshot).inspect({ fresh: true })

    await createProfile(fixture)
    expect((await inspect()).status).toMatchObject({ pluginState: 'missing', canInstall: true })

    await createProfile(fixture, { installed: true, installedVersion: '2.5.3' })
    expect((await inspect()).status).toMatchObject({ pluginState: 'current', canInstall: false })

    await createProfile(fixture, { installed: true, installedVersion: '2.5.1' })
    expect((await inspect()).status).toMatchObject({ pluginState: 'outdated', canInstall: true })

    await createProfile(fixture, { installed: true, enabled: false })
    expect((await inspect()).status).toMatchObject({ pluginState: 'disabled', canInstall: false })

    await writeJson(path.join(fixture.profileDir, 'package.json'), {
      dependencies: { [packageName]: 'link:old' },
      dsh: { profile: { bundles: [packageName] } }
    })
    await rm(path.join(fixture.profileDir, 'node_modules', packageName), {
      recursive: true,
      force: true
    })
    expect((await inspect()).status).toMatchObject({ pluginState: 'broken', canInstall: true })
  })

  it('仍链接到 FlowTask 安装目录的当前版本标记为可迁移，独立副本保持 current', async () => {
    const fixture = await createFixture()
    const snapshot = { processes: [], installations: [fixture.installDir] }
    const inspect = () => serviceOf(fixture, snapshot).inspect({ fresh: true })

    await createProfile(fixture, {
      installed: true,
      installedVersion: '2.5.3',
      dependencySpec: `link:${fixture.pluginDirectory}`
    })
    const coupled = await inspect()
    expect(coupled.status).toMatchObject({ pluginState: 'outdated', canInstall: true })
    expect(coupled.status.reason).toContain('独立副本')

    await createProfile(fixture, {
      installed: true,
      installedVersion: '2.5.3'
    })
    expect((await inspect()).status).toMatchObject({ pluginState: 'current', canInstall: false })
  })

  it('DSH 版本不满足插件引擎范围时不提供安装，随包插件缺失也不冒充可安装', async () => {
    const incompatibleFixture = await createFixture({ desktopVersion: '0.4.0' })
    await createProfile(incompatibleFixture)
    const incompatible = await serviceOf(incompatibleFixture, {
      processes: [runningProcess(incompatibleFixture)],
      installations: []
    }).inspect()
    expect(incompatible.status).toMatchObject({ state: 'ready', pluginState: 'incompatible', canInstall: false })

    const missingSourceFixture = await createFixture()
    await createProfile(missingSourceFixture)
    await rm(path.join(missingSourceFixture.pluginDirectory, 'package.json'))
    const missingSource = await serviceOf(missingSourceFixture, {
      processes: [runningProcess(missingSourceFixture)],
      installations: []
    }).inspect()
    expect(missingSource.status).toMatchObject({
      state: 'ready',
      pluginState: 'source-missing',
      canInstall: false
    })
  })

  it('随包插件不声明 engines 时不受 DSH 版本门槛限制，可安装并回读 current', async () => {
    const missingFixture = await createFixture({
      desktopVersion: '9.9.9',
      enginesDsh: null
    })
    await createProfile(missingFixture)
    const missing = await serviceOf(missingFixture, {
      processes: [],
      installations: [missingFixture.installDir]
    }).inspect()
    expect(missing.status).toMatchObject({
      state: 'ready',
      desktopVersion: '9.9.9',
      pluginState: 'missing',
      canInstall: true
    })

    const currentFixture = await createFixture({
      desktopVersion: '9.9.9',
      pluginVersion: '2.6.3',
      enginesDsh: null
    })
    await createProfile(currentFixture, {
      installed: true,
      installedVersion: '2.6.3',
      enabled: true
    })
    const current = await serviceOf(currentFixture, {
      processes: [runningProcess(currentFixture)],
      installations: []
    }).inspect()
    expect(current.status).toMatchObject({
      state: 'ready',
      pluginState: 'current',
      canInstall: false
    })
  })

  it('在缓存期内复用同一快照，fresh 强制重新检测', async () => {
    const fixture = await createFixture()
    await createProfile(fixture)
    let calls = 0
    let currentTime = 1000
    const snapshot = { processes: [runningProcess(fixture)], installations: [] }
    const service = new DshDesktopStatusService({
      pluginDirectory: fixture.pluginDirectory,
      homeDir: fixture.root,
      env: { DSH_HOME: fixture.dshHome },
      now: () => currentTime,
      cacheTtlMs: 5000,
      probe: { snapshot: async () => { calls += 1; return snapshot } }
    })
    await service.inspect()
    await service.inspect()
    currentTime += 5000
    await service.inspect()
    await service.inspect({ fresh: true })
    expect(calls).toBe(3)
  })
})
