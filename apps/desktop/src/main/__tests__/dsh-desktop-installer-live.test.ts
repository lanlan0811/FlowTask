import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { DshDesktopInstaller } from '../dsh-desktop-installer'
import { DshDesktopStatusService, type DshDesktopSystemSnapshot } from '../dsh-desktop-status'

const live = process.env.FLOWTASK_DSH_INSTALLER_LIVE === '1' ? describe : describe.skip
const executablePath = process.env.DSH_NODE_EXECUTABLE
const temporaryDirectories: string[] = []

afterAll(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  )
})

live('真实 DSH Desktop 官方 CLI 的一键安装', () => {
  it('在隔离 DSH_HOME 安装并启用随包插件，回读为 current 且不触碰真实 profile', async () => {
    if (!executablePath) throw new Error('DSH_NODE_EXECUTABLE 缺失')
    const installDir = path.dirname(executablePath)
    const home = await mkdtemp(path.join(os.tmpdir(), 'flowtask-v253-installer-live-'))
    temporaryDirectories.push(home)
    const profile = path.join(home, 'profiles', 'desktop')
    await mkdir(profile, { recursive: true })
    await writeFile(
      path.join(profile, 'package.json'),
      JSON.stringify(
        {
          name: 'dsh-profile-desktop',
          private: true,
          dsh: {
            profile: {
              bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host']
            }
          },
          dependencies: {}
        },
        null,
        2
      ) + '\n'
    )
    await writeFile(path.join(profile, 'cordis.patch.yml'), '# isolated v2.5.3 live test\n')
    const snapshot: DshDesktopSystemSnapshot = { processes: [], installations: [installDir] }
    const pluginDirectory = path.join(process.cwd(), 'packages', 'dsh-brainstorm-plugin')
    const pluginVersion = (
      JSON.parse(await readFile(path.join(pluginDirectory, 'package.json'), 'utf8')) as {
        version: string
      }
    ).version
    const status = new DshDesktopStatusService({
      pluginDirectory,
      env: { DSH_HOME: home },
      probe: { snapshot: async () => snapshot }
    })
    const before = await status.inspect({ fresh: true })
    expect(before.status).toMatchObject({ state: 'ready', pluginState: 'missing', canInstall: true })

    const installer = new DshDesktopInstaller({
      status,
      pluginDirectory,
      stagingRoot: path.join(home, 'flowtask-dsh-plugin'),
      env: { ...process.env, DSH_HOME: 'C:\\must-not-be-used' }
    })
    const after = await installer.install()
    expect(after.status).toMatchObject({
      state: 'ready',
      pluginState: 'current',
      canInstall: false
    })
    expect(after.status.installedVersion).toBe(pluginVersion)
    const manifest = JSON.parse(await readFile(path.join(profile, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dependencies['flowtask-brainstorm-dsh']).toContain('flowtask-dsh-plugin')
    expect(manifest.dependencies['flowtask-brainstorm-dsh']).not.toContain(pluginDirectory)
    expect(manifest.dsh.profile.bundles).toContain('flowtask-brainstorm-dsh')
    expect(
      (
        JSON.parse(
          await readFile(
            path.join(profile, 'node_modules', 'flowtask-brainstorm-dsh', 'package.json'),
            'utf8'
          )
        ) as { version: string }
      ).version
    ).toBe(pluginVersion)

    const again = await installer.install()
    expect(again.status).toMatchObject({ pluginState: 'current', canInstall: false })
  })
})
