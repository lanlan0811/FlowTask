import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DshDesktopCatalogStatus } from '@flowtask/contracts'
import { DshDesktopCatalogInstaller } from '../dsh-desktop-catalog-installer'
import type {
  DshDesktopCatalogContext,
  DshDesktopCatalogService
} from '../dsh-plugin-catalog'
import type { DshCliProcessRequest } from '../dsh-desktop-installer'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

function status(current: boolean): DshDesktopCatalogStatus {
  return {
    state: 'ready',
    desktopVersion: '0.4.0-rc.1',
    reason: '已识别 DSH Desktop。',
    dshRunning: false,
    plugins: [
      {
        id: 'brainstorm',
        packageName: 'flowtask-brainstorm-dsh',
        title: 'FlowTask 头脑风暴',
        description: '头脑风暴',
        capabilities: ['FlowTask 画布桥'],
        version: '2.7.14',
        installedVersion: '2.7.14',
        state: 'current',
        canInstall: false,
        reason: '已安装并启用。',
        enginesDsh: null,
        compatible: true
      },
      {
        id: 'visualizer',
        packageName: 'flowtask-visualizer-dsh',
        title: 'DSH Visualizer',
        description: '执行过程可视化',
        capabilities: ['只读'],
        version: '2.7.14',
        installedVersion: current ? '2.7.14' : null,
        state: current ? 'current' : 'missing',
        canInstall: !current,
        reason: current ? '已安装并启用。' : '尚未安装到 DSH。',
        enginesDsh: '^0.4.0-rc.1',
        compatible: true
      }
    ]
  }
}

describe('DSH 多插件安装编排', () => {
  it('按插件 ID 选择目录和包名，安装后重新读取目录状态', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-dsh-catalog-install-'))
    directories.push(root)
    const brainstorm = path.join(root, 'brainstorm')
    const visualizer = path.join(root, 'visualizer')
    fs.mkdirSync(brainstorm, { recursive: true })
    fs.mkdirSync(visualizer, { recursive: true })
    fs.writeFileSync(path.join(visualizer, 'package.json'), JSON.stringify({
      name: 'flowtask-visualizer-dsh',
      version: '2.7.14'
    }))
    let current = false
    const context = (): DshDesktopCatalogContext => ({
      status: status(current),
      target: {
        installDir: path.join(root, 'dsh'),
        executablePath: path.join(root, 'dsh', 'DeepSeek Harness.exe'),
        runtimeDir: path.join(root, 'dsh', 'runtime'),
        hostEntryPath: path.join(root, 'dsh', 'host.js'),
        cliPath: path.join(root, 'dsh', 'cli.js'),
        desktopVersion: '0.4.0-rc.1',
        profileDir: path.join(root, 'profile'),
        dshHome: root,
        source: 'installed'
      },
      dshRunning: false
    })
    const catalog = {
      inspect: vi.fn(async () => context()),
      invalidate: vi.fn()
    } as unknown as DshDesktopCatalogService
    let captured: DshCliProcessRequest | undefined
    const runner = vi.fn(async (request: DshCliProcessRequest) => {
      captured = request
      current = true
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, spawnFailed: false }
    })
    const stagePlugin = vi.fn(async () => path.join(root, 'staged-visualizer'))
    const installer = new DshDesktopCatalogInstaller({
      catalog,
      pluginDirectories: { brainstorm, visualizer },
      stagingRoot: path.join(root, 'staging'),
      runner,
      stagePlugin
    })
    const result = await installer.install('visualizer')
    expect(stagePlugin).toHaveBeenCalledWith(
      visualizer,
      path.join(root, 'staging', 'flowtask-visualizer-dsh'),
      'flowtask-visualizer-dsh'
    )
    expect(captured?.args.at(-1)).toBe(path.join(root, 'staged-visualizer'))
    expect(captured?.args).not.toContain(brainstorm)
    expect(result.plugins.find((plugin) => plugin.id === 'visualizer')?.state).toBe('current')
  })
})
