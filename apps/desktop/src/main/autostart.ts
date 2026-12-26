import fs from 'node:fs'
import path from 'node:path'
import { FlowTaskError } from '@flowtask/core'
import type { AutoStartState } from '@flowtask/contracts'

export const AUTOSTART_ARG = '--flowtask-autostart'

export interface AutoStartAdapter {
  isSupported: () => boolean
  isEnabled: () => boolean
  setEnabled: (enabled: boolean) => void
}

interface ElectronLoginItemApp {
  isPackaged: boolean
  getLoginItemSettings: (options: { path: string; args: string[] }) => { openAtLogin: boolean }
  setLoginItemSettings: (options: {
    openAtLogin: boolean
    path: string
    args: string[]
  }) => void
}

function readJsonBoolean(filePath: string): boolean {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { enabled?: unknown }
    return parsed.enabled === true
  } catch {
    return false
  }
}

function writeJsonBoolean(filePath: string, enabled: boolean): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temp = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify({ enabled })}\n`, 'utf8')
  fs.renameSync(temp, filePath)
}

/** Development/E2E adapter: never touches the real OS startup entry. */
export function createFileAutoStartAdapter(filePath: string): AutoStartAdapter {
  return {
    isSupported: () => true,
    isEnabled: () => readJsonBoolean(filePath),
    setEnabled: (enabled) => writeJsonBoolean(filePath, enabled)
  }
}

export function createElectronAutoStartAdapter(app: ElectronLoginItemApp): AutoStartAdapter {
  const options = () => ({ path: process.execPath, args: [AUTOSTART_ARG] })
  return {
    isSupported: () => process.platform === 'win32' && app.isPackaged,
    isEnabled: () => app.getLoginItemSettings(options()).openAtLogin,
    setEnabled: (enabled) => app.setLoginItemSettings({ openAtLogin: enabled, ...options() })
  }
}

export function isAutoStartLaunch(argv: readonly string[]): boolean {
  return argv.includes(AUTOSTART_ARG)
}

/**
 * Desktop-local startup preference. The OS login item is the effective state;
 * the JSON file is the desired state reapplied at startup so a moved install
 * path is repaired. A failed OS update never reports a fake success.
 */
export class AutoStartService {
  private preferredEnabled = false

  constructor(
    private readonly options: {
      filePath: string
      adapter: AutoStartAdapter
      onError?: (message: string, error: unknown) => void
    }
  ) {}

  initialize(): AutoStartState {
    this.preferredEnabled = readJsonBoolean(this.options.filePath)
    if (!this.options.adapter.isSupported()) return { supported: false, enabled: false }
    try {
      const actual = this.options.adapter.isEnabled()
      if (actual !== this.preferredEnabled) {
        this.options.adapter.setEnabled(this.preferredEnabled)
      }
      return { supported: true, enabled: this.options.adapter.isEnabled() }
    } catch (error) {
      this.options.onError?.('启动时校正开机自启动失败', error)
      // 启动时读取失败不能阻止主进程启动；后续 autostart.get 会返回明确错误供界面重试。
      return { supported: true, enabled: false }
    }
  }

  preferenceEnabled(): boolean {
    return this.preferredEnabled
  }

  getState(): AutoStartState {
    const supported = this.options.adapter.isSupported()
    if (!supported) return { supported: false, enabled: false }
    try {
      return { supported: true, enabled: this.options.adapter.isEnabled() }
    } catch (error) {
      this.options.onError?.('读取开机自启动状态失败', error)
      throw new FlowTaskError(
        'INTERNAL_ERROR',
        `读取开机自启动状态失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  setEnabled(enabled: boolean): AutoStartState {
    if (!this.options.adapter.isSupported()) {
      throw new FlowTaskError('STATE_CONFLICT', '仅已安装的 Windows 版本支持开机自启动')
    }
    let previous: boolean
    try {
      previous = this.options.adapter.isEnabled()
    } catch (error) {
      throw new FlowTaskError(
        'INTERNAL_ERROR',
        `读取开机自启动状态失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
    try {
      this.options.adapter.setEnabled(enabled)
      if (this.options.adapter.isEnabled() !== enabled) {
        throw new Error('系统未接受启动项变更')
      }
    } catch (error) {
      try {
        this.options.adapter.setEnabled(previous)
      } catch {
        // The requested change failed; best-effort restore the previous value.
      }
      throw new FlowTaskError(
        'INTERNAL_ERROR',
        `更新开机自启动失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
    try {
      writeJsonBoolean(this.options.filePath, enabled)
      this.preferredEnabled = enabled
    } catch (error) {
      try {
        this.options.adapter.setEnabled(previous)
      } catch {
        // Keep the original persistence error, with the OS change attempted back.
      }
      throw new FlowTaskError(
        'INTERNAL_ERROR',
        `保存开机自启动偏好失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
    return { supported: true, enabled }
  }
}
