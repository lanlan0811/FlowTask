import path from 'node:path'
import type {
  DshDesktopCatalogStatus,
  DshDesktopStatus,
  DshPluginId
} from '@flowtask/contracts'
import { DshDesktopInstaller, type DshCliRunner } from './dsh-desktop-installer'
import {
  DshDesktopStatusService,
  type DshDesktopProbe
} from './dsh-desktop-status'
import {
  DshDesktopCatalogService
} from './dsh-plugin-catalog'
import { DshDesktopCatalogInstaller } from './dsh-desktop-catalog-installer'

/** 供 IPC 使用的最小接口；真实实现只做只读检查和 DSH 官方安装。 */
export interface DshDesktopController {
  status(): Promise<DshDesktopStatus>
  install(): Promise<DshDesktopStatus>
  catalog(): Promise<DshDesktopCatalogStatus>
  installPlugin(pluginId: DshPluginId): Promise<DshDesktopCatalogStatus>
  cancel(): Promise<void>
}

export interface DshDesktopControllerOptions {
  env?: NodeJS.ProcessEnv
  homeDir?: string
  probe?: DshDesktopProbe
  runner?: DshCliRunner
  timeoutMs?: number
  pluginDirectories?: Partial<Record<DshPluginId, string>>
}

export function createDshDesktopController(
  pluginDirectory: string,
  options: DshDesktopControllerOptions = {}
): DshDesktopController {
  const environment = options.env ?? process.env
  const pluginDirectories: Record<DshPluginId, string> = {
    brainstorm: path.resolve(options.pluginDirectories?.brainstorm ?? pluginDirectory),
    visualizer: path.resolve(
      options.pluginDirectories?.visualizer ??
        path.join(path.dirname(pluginDirectory), 'dsh-visualizer-plugin')
    )
  }
  const statusService = new DshDesktopStatusService({
    pluginDirectory: pluginDirectories.brainstorm,
    env: environment,
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
    ...(options.probe ? { probe: options.probe } : {})
  })
  const installer = new DshDesktopInstaller({
    status: statusService,
    pluginDirectory: pluginDirectories.brainstorm,
    env: environment,
    ...(options.runner ? { runner: options.runner } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {})
  })
  const catalogService = new DshDesktopCatalogService({
    base: statusService,
    pluginDirectories
  })
  const catalogInstaller = new DshDesktopCatalogInstaller({
    catalog: catalogService,
    pluginDirectories,
    env: environment,
    ...(options.runner ? { runner: options.runner } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {})
  })
  return {
    status: async () => (await statusService.inspect({ fresh: true })).status,
    install: async () => (await installer.install()).status,
    catalog: async () => (await catalogService.inspect({ fresh: true })).status,
    installPlugin: (pluginId) => catalogInstaller.install(pluginId),
    cancel: async () => {
      await installer.cancel()
      await catalogInstaller.cancel()
    }
  }
}
