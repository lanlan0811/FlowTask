import type { DshDesktopStatus } from '@flowtask/contracts'
import { DshDesktopInstaller, type DshCliRunner } from './dsh-desktop-installer'
import {
  DshDesktopStatusService,
  type DshDesktopProbe
} from './dsh-desktop-status'

/** 供 IPC 使用的最小接口；真实实现只做只读检查和 DSH 官方安装。 */
export interface DshDesktopController {
  status(): Promise<DshDesktopStatus>
  install(): Promise<DshDesktopStatus>
  cancel(): Promise<void>
}

export interface DshDesktopControllerOptions {
  env?: NodeJS.ProcessEnv
  homeDir?: string
  probe?: DshDesktopProbe
  runner?: DshCliRunner
  timeoutMs?: number
}

export function createDshDesktopController(
  pluginDirectory: string,
  options: DshDesktopControllerOptions = {}
): DshDesktopController {
  const environment = options.env ?? process.env
  const statusService = new DshDesktopStatusService({
    pluginDirectory,
    env: environment,
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
    ...(options.probe ? { probe: options.probe } : {})
  })
  const installer = new DshDesktopInstaller({
    status: statusService,
    pluginDirectory,
    env: environment,
    ...(options.runner ? { runner: options.runner } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {})
  })
  return {
    status: async () => (await statusService.inspect({ fresh: true })).status,
    install: async () => (await installer.install()).status,
    cancel: () => installer.cancel()
  }
}
