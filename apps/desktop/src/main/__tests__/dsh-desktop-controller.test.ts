import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DshDesktopContext } from '../dsh-desktop-status'
import { DshDesktopStatusService } from '../dsh-desktop-status'
import { DshDesktopInstaller } from '../dsh-desktop-installer'
import { createDshDesktopController } from '../dsh-desktop-controller'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DSH Desktop controller 环境接线', () => {
  it('将 FlowTask 进程的 DSH_HOME 交给发现与安装两端，避免选错运行实例', async () => {
    const environment = { DSH_HOME: 'C:\\isolated-dsh-home' }
    const context = {
      status: {
        state: 'ready',
        desktopVersion: '0.3.0-rc.4',
        installedVersion: null,
        pluginState: 'missing',
        canInstall: true,
        reason: '尚未安装到 DSH。'
      },
      target: null
    } satisfies DshDesktopContext
    let statusEnvironment: NodeJS.ProcessEnv | undefined
    let installEnvironment: NodeJS.ProcessEnv | undefined
    vi.spyOn(DshDesktopStatusService.prototype, 'inspect').mockImplementation(function (
      this: DshDesktopStatusService
    ) {
      statusEnvironment = (this as unknown as { options: { env?: NodeJS.ProcessEnv } }).options.env
      return Promise.resolve(context)
    })
    vi.spyOn(DshDesktopInstaller.prototype, 'install').mockImplementation(function (
      this: DshDesktopInstaller
    ) {
      installEnvironment = (this as unknown as { env: NodeJS.ProcessEnv }).env
      return Promise.resolve(context)
    })

    const controller = createDshDesktopController('C:\\plugin', { env: environment })
    await controller.status()
    await controller.install()

    expect(statusEnvironment).toBe(environment)
    expect(installEnvironment).toBe(environment)
    expect(statusEnvironment?.DSH_HOME).toBe('C:\\isolated-dsh-home')
  })
})
