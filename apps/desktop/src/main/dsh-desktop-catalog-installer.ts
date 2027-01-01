import path from 'node:path'
import type { DshDesktopCatalogStatus, DshPluginId } from '@flowtask/contracts'
import {
  DshDesktopInstaller,
  defaultDshPluginStagingRoot,
  type DshCliRunner
} from './dsh-desktop-installer'
import type { DshInstallerStatusSource } from './dsh-desktop-installer'
import {
  dshPluginDefinition,
  type DshDesktopCatalogContext,
  type DshDesktopCatalogService
} from './dsh-plugin-catalog'
import type { DshDesktopContext } from './dsh-desktop-status'

export interface DshDesktopCatalogInstallerOptions {
  catalog: DshDesktopCatalogService
  pluginDirectories: Record<DshPluginId, string>
  env?: NodeJS.ProcessEnv
  runner?: DshCliRunner
  timeoutMs?: number
  stagingRoot?: string
  stagePlugin?: (
    sourceDirectory: string,
    stagingRoot: string,
    packageName?: string
  ) => Promise<string>
}

export class DshDesktopCatalogInstaller {
  private readonly catalog: DshDesktopCatalogService
  private readonly pluginDirectories: Record<DshPluginId, string>
  private readonly env: NodeJS.ProcessEnv
  private readonly runner?: DshCliRunner
  private readonly timeoutMs?: number
  private readonly stagingRoot: string
  private readonly stagePlugin?: DshDesktopCatalogInstallerOptions['stagePlugin']
  private readonly installers = new Map<DshPluginId, DshDesktopInstaller>()
  private active: Promise<DshDesktopCatalogStatus> | null = null
  private activeInstaller: DshDesktopInstaller | null = null

  constructor(options: DshDesktopCatalogInstallerOptions) {
    this.catalog = options.catalog
    this.pluginDirectories = options.pluginDirectories
    this.env = options.env ?? process.env
    this.runner = options.runner
    this.timeoutMs = options.timeoutMs
    this.stagingRoot = path.resolve(
      options.stagingRoot ?? defaultDshPluginStagingRoot(this.env)
    )
    this.stagePlugin = options.stagePlugin
  }

  install(pluginId: DshPluginId): Promise<DshDesktopCatalogStatus> {
    if (this.active) {
      return Promise.reject(new Error('另一个 DSH 插件正在安装，请等待当前操作完成。'))
    }
    const installer = this.installerFor(pluginId)
    this.activeInstaller = installer
    const operation = installer.install().then(async () => {
      return (await this.catalog.inspect({ fresh: true })).status
    })
    this.active = operation
    operation.then(
      () => {
        if (this.active === operation) {
          this.active = null
          this.activeInstaller = null
        }
      },
      () => {
        if (this.active === operation) {
          this.active = null
          this.activeInstaller = null
        }
      }
    )
    return operation
  }

  async cancel(): Promise<void> {
    await this.activeInstaller?.cancel()
  }

  private installerFor(pluginId: DshPluginId): DshDesktopInstaller {
    const existing = this.installers.get(pluginId)
    if (existing) return existing
    const plugin = dshPluginDefinition(pluginId)
    const installer = new DshDesktopInstaller({
      status: this.statusAdapter(pluginId),
      pluginDirectory: this.pluginDirectories[pluginId],
      packageName: plugin.packageName,
      env: this.env,
      stagingRoot: path.join(this.stagingRoot, plugin.packageName),
      ...(this.runner ? { runner: this.runner } : {}),
      ...(this.timeoutMs ? { timeoutMs: this.timeoutMs } : {}),
      ...(this.stagePlugin ? { stagePlugin: this.stagePlugin } : {})
    })
    this.installers.set(pluginId, installer)
    return installer
  }

  private statusAdapter(pluginId: DshPluginId): DshInstallerStatusSource {
    return {
      inspect: async (options) => {
        const context = await this.catalog.inspect(options)
        return this.contextFor(pluginId, context)
      },
      invalidate: () => this.catalog.invalidate()
    }
  }

  private contextFor(pluginId: DshPluginId, context: DshDesktopCatalogContext): DshDesktopContext {
    const plugin = context.status.plugins.find((item) => item.id === pluginId)
    return {
      status: {
        state: context.status.state,
        desktopVersion: context.status.desktopVersion,
        installedVersion: plugin?.installedVersion ?? null,
        pluginState: plugin?.state ?? null,
        canInstall: plugin?.canInstall ?? false,
        reason: plugin?.reason ?? context.status.reason
      },
      target: context.target,
      dshRunning: context.dshRunning
    }
  }
}
