import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DshDesktopContext, DshDesktopStatusService } from '../dsh-desktop-status'
import { DshDesktopCatalogService } from '../dsh-plugin-catalog'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(value, null, 2), 'utf8')
}

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'flowtask-dsh-catalog-'))
  directories.push(root)
  const profileDir = path.join(root, 'profile')
  const brainstormDirectory = path.join(root, 'brainstorm')
  const visualizerDirectory = path.join(root, 'visualizer')
  await writeJson(path.join(brainstormDirectory, 'package.json'), {
    name: 'flowtask-brainstorm-dsh',
    version: '2.7.13'
  })
  await writeJson(path.join(visualizerDirectory, 'package.json'), {
    name: 'flowtask-visualizer-dsh',
    version: '2.7.13',
    engines: { dsh: '^0.4.0-rc.1' }
  })
  await writeJson(path.join(profileDir, 'node_modules', 'flowtask-brainstorm-dsh', 'package.json'), {
    name: 'flowtask-brainstorm-dsh',
    version: '2.7.13'
  })
  await writeJson(path.join(profileDir, 'package.json'), {
    name: 'dsh-profile-desktop',
    private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'flowtask-brainstorm-dsh'] } },
    dependencies: {
      'flowtask-brainstorm-dsh': 'link:C:/flowtask-managed/brainstorm'
    }
  })
  const context: DshDesktopContext = {
    status: {
      state: 'ready',
      desktopVersion: '0.4.0-rc.1',
      installedVersion: '2.7.13',
      pluginState: 'current',
      canInstall: false,
      reason: '已安装并启用。'
    },
    target: {
      installDir: path.join(root, 'dsh'),
      executablePath: path.join(root, 'dsh', 'DeepSeek Harness.exe'),
      runtimeDir: path.join(root, 'dsh', 'runtime'),
      hostEntryPath: path.join(root, 'dsh', 'host.js'),
      cliPath: path.join(root, 'dsh', 'cli.js'),
      desktopVersion: '0.4.0-rc.1',
      profileDir,
      dshHome: root,
      source: 'installed'
    },
    dshRunning: false
  }
  const base = {
    inspect: async () => context,
    invalidate: () => undefined
  } as unknown as DshDesktopStatusService
  return { root, profileDir, brainstormDirectory, visualizerDirectory, context, base }
}

describe('DSH 多插件目录状态', () => {
  it('分别返回两个插件的状态，不把缺失插件当成头脑风暴状态', async () => {
    const value = await fixture()
    const service = new DshDesktopCatalogService({
      base: value.base,
      pluginDirectories: {
        brainstorm: value.brainstormDirectory,
        visualizer: value.visualizerDirectory
      }
    })
    const result = await service.inspect({ fresh: true })
    expect(result.status.plugins).toHaveLength(2)
    const brainstorm = result.status.plugins.find((plugin) => plugin.id === 'brainstorm')
    const visualizer = result.status.plugins.find((plugin) => plugin.id === 'visualizer')
    expect(brainstorm?.state).toBe('current')
    expect(visualizer?.state).toBe('missing')
    expect(visualizer?.canInstall).toBe(true)
    expect(visualizer?.compatible).toBe(true)
    expect(visualizer?.enginesDsh).toBe('^0.4.0-rc.1')
  })

  it('加入 Visualizer 的 DSH 记录后独立变为已安装', async () => {
    const value = await fixture()
    await writeJson(
      path.join(value.profileDir, 'node_modules', 'flowtask-visualizer-dsh', 'package.json'),
      { name: 'flowtask-visualizer-dsh', version: '2.7.13' }
    )
    await writeJson(path.join(value.profileDir, 'package.json'), {
      name: 'dsh-profile-desktop',
      private: true,
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            'flowtask-brainstorm-dsh',
            'flowtask-visualizer-dsh'
          ]
        }
      },
      dependencies: {
        'flowtask-brainstorm-dsh': 'link:C:/flowtask-managed/brainstorm',
        'flowtask-visualizer-dsh': 'link:C:/flowtask-managed/visualizer'
      }
    })
    const service = new DshDesktopCatalogService({
      base: value.base,
      pluginDirectories: {
        brainstorm: value.brainstormDirectory,
        visualizer: value.visualizerDirectory
      }
    })
    const result = await service.inspect({ fresh: true })
    const visualizer = result.status.plugins.find((plugin) => plugin.id === 'visualizer')
    expect(visualizer?.state).toBe('current')
    expect(visualizer?.installedVersion).toBe('2.7.13')
  })

  it('DSH 未就绪时两个插件都不提供安装', async () => {
    const value = await fixture()
    const blocked = {
      inspect: async () => ({
        status: {
          state: 'not-found' as const,
          desktopVersion: null,
          installedVersion: null,
          pluginState: null,
          canInstall: false,
          reason: '未检测到可用的 DSH Desktop 安装。'
        },
        target: null
      }),
      invalidate: () => undefined
    } as unknown as DshDesktopStatusService
    const service = new DshDesktopCatalogService({
      base: blocked,
      pluginDirectories: {
        brainstorm: value.brainstormDirectory,
        visualizer: value.visualizerDirectory
      }
    })
    const result = await service.inspect({ fresh: true })
    expect(result.status.state).toBe('not-found')
    expect(result.status.plugins.every((plugin) => plugin.state === null && !plugin.canInstall)).toBe(true)
  })
})
