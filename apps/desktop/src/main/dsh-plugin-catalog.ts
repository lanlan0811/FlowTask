import type {
  DshDesktopCatalogStatus,
  DshPluginDescriptor,
  DshPluginId,
  DshPluginStatus
} from '@flowtask/contracts'
import {
  DshDesktopStatusService,
  inspectPluginAtTarget,
  pluginManifestFromDirectory,
  type DshDesktopContext
} from './dsh-desktop-status'

export interface FlowTaskDshPluginDefinition extends DshPluginDescriptor {
  devDirectory: string
}

export const FLOWTASK_DSH_PLUGINS: readonly FlowTaskDshPluginDefinition[] = [
  {
    id: 'brainstorm',
    packageName: 'flowtask-brainstorm-dsh',
    title: 'FlowTask 头脑风暴',
    description: '在 DSH 中打开完整头脑风暴工作台，并与本机 FlowTask 同步画布。',
    resourceDirectory: 'dsh-plugin',
    devDirectory: 'packages/dsh-brainstorm-plugin',
    capabilities: ['FlowTask 画布桥', '本地配对']
  },
  {
    id: 'visualizer',
    packageName: 'flowtask-visualizer-dsh',
    title: 'DSH Visualizer',
    description: '以 Session 为单位查看 DSH 的实时与历史 AI 执行过程。',
    resourceDirectory: 'dsh-visualizer-plugin',
    devDirectory: 'packages/dsh-visualizer-plugin',
    capabilities: ['实时执行监控', '历史回放', '只读']
  }
]

export function dshPluginDefinition(id: DshPluginId): FlowTaskDshPluginDefinition {
  const plugin = FLOWTASK_DSH_PLUGINS.find((item) => item.id === id)
  if (!plugin) throw new Error(`未知的 DSH 插件：${id}`)
  return plugin
}

export interface DshDesktopCatalogContext {
  status: DshDesktopCatalogStatus
  target: DshDesktopContext['target']
  dshRunning?: boolean
}

export interface DshDesktopCatalogServiceOptions {
  base: DshDesktopStatusService
  pluginDirectories: Record<DshPluginId, string>
}

export class DshDesktopCatalogService {
  private readonly base: DshDesktopStatusService
  private readonly pluginDirectories: Record<DshPluginId, string>

  constructor(options: DshDesktopCatalogServiceOptions) {
    this.base = options.base
    this.pluginDirectories = options.pluginDirectories
  }

  invalidate(): void {
    this.base.invalidate()
  }

  async inspect(options: { fresh?: boolean } = {}): Promise<DshDesktopCatalogContext> {
    const context = await this.base.inspect(options)
    const baseStatus = context.status
    const dshRunning = context.dshRunning === true
    if (baseStatus.state !== 'ready' || !context.target) {
      const plugins = await Promise.all(
        FLOWTASK_DSH_PLUGINS.map(async (plugin) => {
          const manifest = await pluginManifestFromDirectory(
            this.pluginDirectories[plugin.id],
            plugin.packageName
          )
          return {
            ...plugin,
            version: manifest?.version ?? null,
            installedVersion: null,
            state: null,
            canInstall: false,
            reason: baseStatus.reason,
            enginesDsh: manifest?.enginesDsh ?? null,
            compatible: false
          }
        })
      )
      return {
        status: {
          state: baseStatus.state,
          desktopVersion: baseStatus.desktopVersion,
          reason: baseStatus.reason,
          dshRunning,
          plugins
        },
        target: null,
        dshRunning
      }
    }

    const target = context.target
    const plugins = await Promise.all(
      FLOWTASK_DSH_PLUGINS.map(async (plugin): Promise<DshPluginStatus> => {
        const manifest = await pluginManifestFromDirectory(
          this.pluginDirectories[plugin.id],
          plugin.packageName
        )
        if (plugin.id === 'brainstorm') {
          return {
            ...plugin,
            version: manifest?.version ?? null,
            installedVersion: baseStatus.installedVersion,
            state: baseStatus.pluginState,
            canInstall: baseStatus.canInstall,
            reason: baseStatus.reason,
            enginesDsh: manifest?.enginesDsh ?? null,
            compatible: baseStatus.pluginState !== 'incompatible' &&
              baseStatus.pluginState !== 'source-missing'
          }
        }
        const inspected = await inspectPluginAtTarget({
          target,
          pluginDirectory: this.pluginDirectories[plugin.id],
          packageName: plugin.packageName,
          dshRunning
        })
        return {
          ...plugin,
          version: inspected.version,
          installedVersion: inspected.installedVersion,
          state: inspected.pluginState,
          canInstall: inspected.canInstall,
          reason: inspected.reason,
          enginesDsh: inspected.enginesDsh,
          compatible: inspected.compatible
        }
      })
    )
    return {
      status: {
        state: baseStatus.state,
        desktopVersion: baseStatus.desktopVersion,
        reason: baseStatus.reason,
        dshRunning,
        plugins
      },
      target,
      dshRunning
    }
  }
}
