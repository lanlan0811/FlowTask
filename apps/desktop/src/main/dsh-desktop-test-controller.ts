import { readFileSync } from 'node:fs'
import path from 'node:path'
import { FlowTaskError } from '@flowtask/core'
import type {
  DshDesktopCatalogStatus,
  DshDesktopPluginState,
  DshDesktopStatus,
  DshDesktopState,
  DshPluginId,
  DshPluginStatus
} from '@flowtask/contracts'
import type { DshDesktopController } from './dsh-desktop-controller'

function ready(
  pluginState: DshDesktopPluginState,
  installedVersion: string | null,
  canInstall: boolean,
  reason: string
): DshDesktopStatus {
  return {
    state: 'ready',
    desktopVersion: '0.3.0-rc.4',
    installedVersion,
    pluginState,
    canInstall,
    reason
  }
}

function blocked(state: DshDesktopState, reason: string): DshDesktopStatus {
  return {
    state,
    desktopVersion: null,
    installedVersion: null,
    pluginState: null,
    canInstall: false,
    reason
  }
}

function pluginVersionFrom(pluginDirectory: string | undefined): string {
  if (!pluginDirectory) return '0.0.0'
  try {
    const manifest = JSON.parse(readFileSync(path.join(pluginDirectory, 'package.json'), 'utf8')) as {
      version?: unknown
    }
    return typeof manifest.version === 'string' ? manifest.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

function catalogFrom(status: DshDesktopStatus, version: string): DshDesktopCatalogStatus {
  const plugin = (id: DshPluginId, title: string): DshPluginStatus => ({
    id,
    packageName: id === 'brainstorm' ? 'flowtask-brainstorm-dsh' : 'flowtask-visualizer-dsh',
    title,
    description: id === 'brainstorm'
      ? '在 DSH 中打开完整头脑风暴工作台。'
      : '以 Session 为单位查看 DSH 的实时与历史 AI 执行过程。',
    capabilities: id === 'brainstorm' ? ['FlowTask 画布桥', '本地配对'] : ['实时执行监控', '历史回放', '只读'],
    version,
    installedVersion: status.installedVersion,
    state: status.pluginState,
    canInstall: status.canInstall,
    reason: status.reason,
    enginesDsh: '^0.4.0-rc.1',
    compatible: status.pluginState !== 'incompatible'
  })
  return {
    state: status.state,
    desktopVersion: status.desktopVersion,
    reason: status.reason,
    dshRunning: false,
    plugins: [
      plugin('brainstorm', 'FlowTask 头脑风暴'),
      plugin('visualizer', 'DSH Visualizer')
    ]
  }
}

/**
 * 仅未打包的开发/E2E 可通过 env 选择确定性状态；打包后的正式应用不会调用。
 * 只用于验证界面状态机，真实发现和安装由 main 服务另行测试与验收。
 */
export function createDshDesktopTestController(
  mode: string | undefined,
  pluginDirectory?: string
): DshDesktopController | null {
  if (!mode) return null
  const bundledVersion = pluginVersionFrom(pluginDirectory)
  const currentStatus = (): DshDesktopStatus =>
    ready('current', bundledVersion, false, '已安装并启用。')
  let current: DshDesktopStatus
  let installAttempts = 0
  let installing = false

  switch (mode) {
    case 'missing':
      current = ready('missing', null, true, '尚未安装到 DSH。')
      break
    case 'current':
      current = currentStatus()
      break
    case 'outdated':
      current = ready('outdated', '0.0.1', true, '已安装 0.0.1，可更新到当前 FlowTask 随附版本。')
      break
    case 'broken':
      current = ready('broken', null, true, 'DSH 中的插件安装不完整，可尝试修复安装。')
      break
    case 'disabled':
      current = ready('disabled', bundledVersion, false, '已安装，但未在 DSH 中启用；请在 DSH 的插件页启用。')
      break
    case 'incompatible':
      current = ready('incompatible', null, false, '当前 DSH 0.3.0-rc.4 不满足插件要求的 ^9.0.0。')
      break
    case 'ambiguous':
      current = blocked('ambiguous', '检测到多个 DSH Desktop 目标，请只保留一个正在使用的实例后重试。')
      break
    case 'not-found':
      current = blocked('not-found', '未检测到可用的 DSH Desktop 安装。')
      break
    case 'unsupported':
      current = blocked('unsupported', '当前 DSH Desktop 的安装结构不受支持。')
      break
    case 'uninitialized':
      current = blocked('uninitialized', '请先启动一次 DSH Desktop，初始化桌面配置后重试。')
      break
    case 'error':
      current = blocked('error', '暂时无法读取 DSH Desktop 状态，请重试。')
      break
    case 'failure-once':
      current = ready('missing', null, true, '尚未安装到 DSH。')
      break
    default:
      return null
  }

  const install = async (): Promise<DshDesktopStatus> => {
    if (installing) return current
    if (mode === 'failure-once' && installAttempts === 0) {
      installAttempts += 1
      throw new FlowTaskError('STATE_CONFLICT', 'DSH 正在处理其他插件操作，请稍后重试。')
    }
    if (current.canInstall) {
      installing = true
      await new Promise((resolve) => setTimeout(resolve, 650))
      installing = false
      current = currentStatus()
    }
    return current
  }

  return {
    status: async () => current,
    install,
    catalog: async () => catalogFrom(current, bundledVersion),
    installPlugin: async () => catalogFrom(await install(), bundledVersion),
    cancel: async () => undefined
  }
}
