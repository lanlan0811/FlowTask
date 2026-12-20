import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  INSTALLER_STOP_MARKER_NAME,
  installerStopMarkerPath,
  installerStopRequested,
  isProcessAlive,
  watchInstallerStop
} from '../installer-guard'

const tempDirs: string[] = []

function tempMarker(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-installer-guard-'))
  tempDirs.push(dir)
  return path.join(dir, INSTALLER_STOP_MARKER_NAME)
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('等待条件超时')
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('mcp-stdio 安装停止握手', () => {
  it('Windows 使用 LOCALAPPDATA，缺省时回退到临时目录', () => {
    expect(
      installerStopMarkerPath(
        { LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' },
        'win32'
      )
    ).toBe(path.join('C:\\Users\\tester\\AppData\\Local', INSTALLER_STOP_MARKER_NAME))
    expect(installerStopMarkerPath({}, 'win32')).toBe(
      path.join(os.tmpdir(), INSTALLER_STOP_MARKER_NAME)
    )
  })

  it('标记缺失、内容非法或 PID 已退出时不阻止启动', () => {
    const markerPath = tempMarker()
    expect(installerStopRequested(markerPath, () => true)).toBe(false)
    fs.writeFileSync(markerPath, 'not-a-pid')
    expect(installerStopRequested(markerPath, () => true)).toBe(false)
    fs.writeFileSync(markerPath, '999999')
    expect(installerStopRequested(markerPath, () => false)).toBe(false)
    expect(fs.existsSync(markerPath)).toBe(false)
  })

  it('标记内安装器 PID 存活时请求退出', () => {
    const markerPath = tempMarker()
    fs.writeFileSync(markerPath, `${process.pid}\n`)
    expect(installerStopRequested(markerPath)).toBe(true)
    expect(isProcessAlive(process.pid)).toBe(true)
    expect(isProcessAlive(0)).toBe(false)
  })

  it('启动时命中标记立即停止，轮询命中只停止一次', async () => {
    const immediate = tempMarker()
    fs.writeFileSync(immediate, '1234')
    const onImmediateStop = vi.fn()
    watchInstallerStop({
      markerPath: immediate,
      processAlive: (pid) => pid === 1234,
      onStop: onImmediateStop
    })
    expect(onImmediateStop).toHaveBeenCalledTimes(1)

    const polled = tempMarker()
    const onPolledStop = vi.fn()
    const dispose = watchInstallerStop({
      markerPath: polled,
      intervalMs: 10,
      processAlive: (pid) => pid === 5678,
      onStop: onPolledStop
    })
    fs.writeFileSync(polled, '5678')
    await waitFor(() => onPolledStop.mock.calls.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(onPolledStop).toHaveBeenCalledTimes(1)
    dispose()
    expect(onPolledStop).toHaveBeenCalledTimes(1)
  })

  it('销毁监听后不再响应新写入的标记', async () => {
    const markerPath = tempMarker()
    const onStop = vi.fn()
    const dispose = watchInstallerStop({
      markerPath,
      intervalMs: 10,
      processAlive: () => true,
      onStop
    })
    dispose()
    fs.writeFileSync(markerPath, '1234')
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(onStop).not.toHaveBeenCalled()
  })
})
