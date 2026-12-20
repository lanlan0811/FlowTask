import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const INSTALLER_STOP_MARKER_NAME = 'flowtask-installer-stop.pid'
export const INSTALLER_STOP_POLL_MS = 250

export function installerStopMarkerPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  const localAppData = platform === 'win32' ? env.LOCALAPPDATA?.trim() : ''
  return localAppData
    ? path.join(localAppData, INSTALLER_STOP_MARKER_NAME)
    : path.join(os.tmpdir(), INSTALLER_STOP_MARKER_NAME)
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function installerStopRequested(
  markerPath = installerStopMarkerPath(),
  processAlive: (pid: number) => boolean = isProcessAlive
): boolean {
  let content: string
  try {
    content = fs.readFileSync(markerPath, 'utf8').trim()
  } catch {
    return false
  }
  if (!/^\d+$/.test(content)) return false
  const pid = Number(content)
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  if (processAlive(pid)) return true
  try {
    fs.unlinkSync(markerPath)
  } catch {
    // 标记可能已被其它桥实例或安装器清理；失效标记不应影响正常启动
  }
  return false
}

export interface InstallerStopWatchOptions {
  markerPath?: string
  intervalMs?: number
  processAlive?: (pid: number) => boolean
  onStop?: () => void
}

export function watchInstallerStop(options: InstallerStopWatchOptions = {}): () => void {
  const markerPath = options.markerPath ?? installerStopMarkerPath()
  const intervalMs = options.intervalMs ?? INSTALLER_STOP_POLL_MS
  const processAlive = options.processAlive ?? isProcessAlive
  const onStop = options.onStop ?? (() => process.exit(0))
  const check = (): boolean => installerStopRequested(markerPath, processAlive)

  if (check()) {
    onStop()
    return () => undefined
  }

  const timer = setInterval(() => {
    if (check()) {
      clearInterval(timer)
      onStop()
    }
  }, intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}
