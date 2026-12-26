import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AUTOSTART_ARG,
  AutoStartService,
  createElectronAutoStartAdapter,
  isAutoStartLaunch,
  type AutoStartAdapter
} from '../autostart'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-autostart-test-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function memoryAdapter(initial = false) {
  let actual = initial
  const calls: boolean[] = []
  const adapter: AutoStartAdapter = {
    isSupported: () => true,
    isEnabled: () => actual,
    setEnabled: (enabled) => {
      calls.push(enabled)
      actual = enabled
    }
  }
  return { adapter, calls, get: () => actual }
}

describe('AutoStartService', () => {
  it('defaults to off and never touches the adapter before opt-in', () => {
    const filePath = path.join(tempDir(), 'autostart.json')
    const adapter = memoryAdapter()
    const service = new AutoStartService({ filePath, adapter: adapter.adapter })
    expect(service.initialize()).toEqual({ supported: true, enabled: false })
    expect(service.preferenceEnabled()).toBe(false)
    expect(adapter.calls).toEqual([])
    expect(fs.existsSync(filePath)).toBe(false)
  })

  it('persists opt-in, survives a new service instance, and opts out', () => {
    const filePath = path.join(tempDir(), 'autostart.json')
    const adapter = memoryAdapter()
    const service = new AutoStartService({ filePath, adapter: adapter.adapter })
    service.initialize()
    expect(service.setEnabled(true)).toEqual({ supported: true, enabled: true })
    expect(adapter.get()).toBe(true)
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({ enabled: true })

    const restarted = new AutoStartService({ filePath, adapter: adapter.adapter })
    expect(restarted.initialize()).toEqual({ supported: true, enabled: true })
    expect(restarted.preferenceEnabled()).toBe(true)
    expect(restarted.setEnabled(false)).toEqual({ supported: true, enabled: false })
    expect(adapter.get()).toBe(false)
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({ enabled: false })
  })

  it('reconciles the OS login item to the stored preference at startup', () => {
    const filePath = path.join(tempDir(), 'autostart.json')
    fs.writeFileSync(filePath, '{"enabled":true}')
    const missing = memoryAdapter(false)
    const enabled = new AutoStartService({ filePath, adapter: missing.adapter })
    expect(enabled.initialize()).toEqual({ supported: true, enabled: true })
    expect(missing.calls).toEqual([true])

    fs.writeFileSync(filePath, '{"enabled":false}')
    const stale = memoryAdapter(true)
    const disabled = new AutoStartService({ filePath, adapter: stale.adapter })
    expect(disabled.initialize()).toEqual({ supported: true, enabled: false })
    expect(stale.calls).toEqual([false])
  })

  it('rolls the OS change back when persisting the preference fails', () => {
    const badFile = tempDir()
    const adapter = memoryAdapter()
    const service = new AutoStartService({ filePath: badFile, adapter: adapter.adapter })
    expect(() => service.setEnabled(true)).toThrow(/保存开机自启动偏好失败/)
    expect(adapter.get()).toBe(false)
    expect(service.preferenceEnabled()).toBe(false)
  })

  it('reports supported false without calling the adapter in unsupported builds', () => {
    let called = false
    const service = new AutoStartService({
      filePath: path.join(tempDir(), 'autostart.json'),
      adapter: {
        isSupported: () => false,
        isEnabled: () => {
          called = true
          return false
        },
        setEnabled: () => {
          called = true
        }
      }
    })
    expect(service.initialize()).toEqual({ supported: false, enabled: false })
    expect(service.getState()).toEqual({ supported: false, enabled: false })
    expect(() => service.setEnabled(true)).toThrow(/仅已安装的 Windows 版本/)
    expect(called).toBe(false)
  })

  it('uses only the current exe and the fixed autostart flag for the real adapter', () => {
    let actual = false
    const calls: Array<{ openAtLogin: boolean; path: string; args: string[] }> = []
    const adapter = createElectronAutoStartAdapter({
      isPackaged: true,
      getLoginItemSettings: () => ({ openAtLogin: actual }),
      setLoginItemSettings: (options) => {
        calls.push(options)
        actual = options.openAtLogin
      }
    })
    if (process.platform === 'win32') {
      expect(adapter.isSupported()).toBe(true)
      adapter.setEnabled(true)
      expect(calls).toEqual([
        { openAtLogin: true, path: process.execPath, args: [AUTOSTART_ARG] }
      ])
      expect(adapter.isEnabled()).toBe(true)
    }
    expect(isAutoStartLaunch(['flowtask.exe', AUTOSTART_ARG])).toBe(true)
    expect(isAutoStartLaunch(['flowtask.exe'])).toBe(false)
  })

  it('returns a real error for an unreadable login item instead of a fake disabled state', () => {
    const filePath = path.join(tempDir(), 'autostart.json')
    let unreadable = true
    const calls: boolean[] = []
    const adapter: AutoStartAdapter = {
      isSupported: () => true,
      isEnabled: () => {
        if (unreadable) throw new Error('registry busy')
        return false
      },
      setEnabled: (enabled) => {
        calls.push(enabled)
      }
    }
    const service = new AutoStartService({ filePath, adapter })
    // 启动流程不能因为一次读取失败而崩溃。
    expect(service.initialize()).toEqual({ supported: true, enabled: false })
    expect(() => service.getState()).toThrow(/读取开机自启动状态失败：registry busy/)
    expect(calls).toEqual([])
    unreadable = false
    expect(service.getState()).toEqual({ supported: true, enabled: false })
  })
})
