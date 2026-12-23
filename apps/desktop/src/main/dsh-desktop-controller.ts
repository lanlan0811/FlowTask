import type { DshDesktopStatus } from '@flowtask/contracts'
import { DshDesktopInstaller } from './dsh-desktop-installer'
import { DshDesktopStatusService } from './dsh-desktop-status'

/** 供 IPC 使用的最小接口；真实实现只做只读检查和 DSH 官方安装。 */
export interface DshDesktopController {
  status(): Promise<DshDesktopStatus>
  install(): Promise<DshDesktopStatus>
}

export function createDshDesktopController(pluginDirectory: string): DshDesktopController {
  const statusService = new DshDesktopStatusService({ pluginDirectory })
  const installer = new DshDesktopInstaller({ status: statusService, pluginDirectory })
  return {
    status: async () => (await statusService.inspect({ fresh: true })).status,
    install: async () => (await installer.install()).status
  }
}
