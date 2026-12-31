import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Shared state between the NSIS/WPF installer transaction and the desktop app.
 * The installer writes these files under %LOCALAPPDATA%\FlowTaskInstaller\state.
 * Because the directory is user-writable, every path read from a marker is
 * treated as untrusted and validated before any recursive delete or rename.
 */
export const UPDATE_ACTIVE_MARKER = 'update.active'
export const UPDATE_PENDING_MARKER = 'update.pending'
export const UNINSTALL_ACTIVE_MARKER = 'uninstall.active'
export const UPDATE_BACKUP_PREFIX = 'FlowTaskUpdateBackup-'
export const UPDATE_STAGING_PREFIX = 'FlowTaskUpdateStaging-'

export interface UpdateActiveMarker {
  installDir: string
  stagingDir: string
  backupDir: string
  registryBackupDir: string
  version: string
}

export interface UpdatePendingMarker {
  installDir: string
  backupDir: string
  version: string
}

export interface UninstallActiveMarker {
  installDir: string
  version: string
}

export interface InstallerHandoff {
  expectedVersion: string
  readyToken: string
  readyFilePath: string
  appProcessId: number
}

export type StartupBlockKind = 'update-active' | 'uninstall-active'

export interface InstallerStartupInspection {
  blocked: StartupBlockKind | null
  blockedMessage: string | null
  pendingMarkerPath: string | null
  pendingBackupPath: string | null
}

function normalizeLines(content: string): string[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

export function parseUpdateActiveMarker(content: string): UpdateActiveMarker | null {
  const lines = normalizeLines(content)
  if (lines.length !== 6 || lines[0] !== 'FTUPDATE1') return null
  if (!lines[1] || !lines[2] || !lines[3] || !lines[4] || !lines[5]) return null
  return {
    installDir: lines[1],
    stagingDir: lines[2],
    backupDir: lines[3],
    registryBackupDir: lines[4],
    version: lines[5]
  }
}

export function parseUpdatePendingMarker(content: string): UpdatePendingMarker | null {
  const lines = normalizeLines(content)
  if (lines.length !== 4 || lines[0] !== 'FTPENDING1') return null
  if (!lines[1] || !lines[2] || !lines[3]) return null
  return { installDir: lines[1], backupDir: lines[2], version: lines[3] }
}

export function parseUninstallActiveMarker(content: string): UninstallActiveMarker | null {
  const lines = normalizeLines(content)
  if (lines.length !== 3 || lines[0] !== 'FTUNINSTALL1') return null
  if (!lines[1] || !lines[2]) return null
  return { installDir: lines[1], version: lines[2] }
}

function samePath(left: string, right: string): boolean {
  return (
    path.resolve(left).replace(/[\\/]+$/, '').toLowerCase() ===
    path.resolve(right).replace(/[\\/]+$/, '').toLowerCase()
  )
}

/**
 * A backup/staging directory is only safe to delete when it is a direct child
 * of the install directory's parent, carries the installer's private prefix
 * plus a non-empty suffix, contains no parent traversal segments, and is a
 * real directory rather than a symlink/junction.
 */
export function isPrivateSiblingDirectory(
  candidate: string,
  installDir: string,
  prefix: string
): boolean {
  if (!candidate || !installDir) return false
  try {
    if (!path.isAbsolute(candidate) || !path.isAbsolute(installDir)) return false
    if (candidate.split(/[\\/]/).includes('..')) return false
    const resolvedInstall = path.resolve(installDir)
    const resolvedCandidate = path.resolve(candidate)
    if (resolvedCandidate === resolvedInstall) return false
    if (
      path.dirname(resolvedCandidate).toLowerCase() !==
      path.dirname(resolvedInstall).toLowerCase()
    ) {
      return false
    }
    const leaf = path.basename(resolvedCandidate)
    if (!leaf.startsWith(prefix) || leaf.length <= prefix.length) return false
    const stat = fs.lstatSync(resolvedCandidate)
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false
    return true
  } catch {
    return false
  }
}

function readMarker(stateDir: string, name: string): string | null {
  try {
    return fs.readFileSync(path.join(stateDir, name), 'utf8')
  } catch {
    return null
  }
}

export function resolveInstallerStateDir(localAppData?: string, tempDir?: string): string {
  const base = localAppData?.trim() || tempDir?.trim() || path.join(process.cwd(), 'temp')
  return path.join(base, 'FlowTaskInstaller', 'state')
}

export function resolveInstallerHandoffDir(localAppData?: string, tempDir?: string): string {
  const base = localAppData?.trim() || tempDir?.trim() || path.join(process.cwd(), 'temp')
  return path.join(base, 'FlowTaskInstaller', 'handoff')
}

export interface InspectOptions {
  stateDir: string
  installDir: string
  currentVersion: string
}

/**
 * Read-only startup inspection.  An active update/uninstall marker always
 * blocks startup; a pending update marker is only eligible for cleanup when it
 * belongs to the current version/location and its backup path validates.
 */
export function inspectInstallerStartupState(options: InspectOptions): InstallerStartupInspection {
  const activeUpdate = readMarker(options.stateDir, UPDATE_ACTIVE_MARKER)
  if (activeUpdate !== null) {
    return {
      blocked: 'update-active',
      blockedMessage:
        '检测到尚未完成的更新。为避免数据库和后台服务在程序文件未就绪时启动，本次不会加载任务数据。\n\n' +
        '请重新运行 FlowTask 安装程序完成恢复；程序文件未完成切换时会自动恢复旧版本，本机任务与设置不会被删除。',
      pendingMarkerPath: null,
      pendingBackupPath: null
    }
  }
  const activeUninstall = readMarker(options.stateDir, UNINSTALL_ACTIVE_MARKER)
  if (activeUninstall !== null) {
    return {
      blocked: 'uninstall-active',
      blockedMessage:
        '检测到尚未完成的卸载。本次不会加载任务数据或启动后台服务。\n\n' +
        '请重新运行卸载程序完成清理，或重新安装 FlowTask。本机任务、设置与数据目录不会被删除。',
      pendingMarkerPath: null,
      pendingBackupPath: null
    }
  }

  const pendingContent = readMarker(options.stateDir, UPDATE_PENDING_MARKER)
  if (pendingContent === null) {
    return {
      blocked: null,
      blockedMessage: null,
      pendingMarkerPath: null,
      pendingBackupPath: null
    }
  }
  const pending = parseUpdatePendingMarker(pendingContent)
  const markerPath = path.join(options.stateDir, UPDATE_PENDING_MARKER)
  if (
    !pending ||
    !samePath(pending.installDir, options.installDir) ||
    pending.version !== options.currentVersion
  ) {
    // Do not delete a backup for a different version/location: the user may
    // have launched another copy of the app.  Leave the marker for the
    // installer to reconcile.
    return {
      blocked: null,
      blockedMessage: null,
      pendingMarkerPath: null,
      pendingBackupPath: null
    }
  }
  const backup = isPrivateSiblingDirectory(
    pending.backupDir,
    pending.installDir,
    UPDATE_BACKUP_PREFIX
  )
    ? path.resolve(pending.backupDir)
    : null
  return {
    blocked: null,
    blockedMessage: null,
    pendingMarkerPath: markerPath,
    pendingBackupPath: backup
  }
}

export interface StartupCleanupResult {
  removedBackup: string | null
  removedMarker: boolean
  error: string | null
}

/**
 * Clears the first-launch backup and the pending marker.  Never throws: a
 * cleanup failure must not prevent a successfully updated app from starting.
 */
export function applyInstallerStartupCleanup(
  inspection: InstallerStartupInspection
): StartupCleanupResult {
  const result: StartupCleanupResult = { removedBackup: null, removedMarker: false, error: null }
  if (!inspection.pendingMarkerPath) return result
  try {
    if (inspection.pendingBackupPath) {
      fs.rmSync(inspection.pendingBackupPath, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 100
      })
      result.removedBackup = inspection.pendingBackupPath
    }
    fs.rmSync(inspection.pendingMarkerPath, { force: true })
    result.removedMarker = true
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  }
  return result
}

export function createInstallerHandoff(options: {
  expectedVersion: string
  appProcessId: number
  handoffDir: string
}): InstallerHandoff {
  const readyToken = crypto.randomBytes(16).toString('hex')
  return {
    expectedVersion: options.expectedVersion,
    readyToken,
    readyFilePath: path.join(options.handoffDir, `${readyToken}.ready`),
    appProcessId: options.appProcessId
  }
}

export function buildUpdateInstallerArguments(handoff: InstallerHandoff): string[] {
  return [
    '/update',
    `/expectedversion=${handoff.expectedVersion}`,
    `/flowtaskready=${handoff.readyToken}`,
    `/flowtaskpid=${handoff.appProcessId}`
  ]
}

/**
 * The updater must not inherit the running app's working directory: a process
 * whose CWD is the install directory prevents Windows from renaming that
 * directory to the update backup (observed as NSIS Rename error 80).
 */
export function buildUpdateInstallerSpawnOptions(installerPath: string): {
  cwd: string
  detached: true
  stdio: 'ignore'
  shell: false
} {
  return {
    cwd: path.dirname(installerPath),
    detached: true,
    stdio: 'ignore',
    shell: false
  }
}

export function isReadyFilePresent(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

/** Remove a consumed/failed handoff file and stale files from earlier runs. */
export function cleanupHandoffDirectory(
  handoffDir: string,
  options: { keep?: string; maxAgeMs?: number; now?: number } = {}
): void {
  const maxAgeMs = options.maxAgeMs ?? 24 * 60 * 60 * 1000
  const now = options.now ?? Date.now()
  try {
    for (const entry of fs.readdirSync(handoffDir)) {
      if (!entry.endsWith('.ready')) continue
      const full = path.join(handoffDir, entry)
      if (options.keep && path.resolve(full) === path.resolve(options.keep)) continue
      try {
        const stat = fs.statSync(full)
        if (now - stat.mtimeMs > maxAgeMs) fs.rmSync(full, { force: true })
      } catch {
        // Best effort: another installer may be consuming the file.
      }
    }
  } catch {
    // Missing directory is normal before the first update.
  }
}

export function removeReadyFile(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true })
  } catch {
    // Best effort; the file is a tiny marker under LOCALAPPDATA.
  }
}

export function describeInstallerExitCode(code: number | null): string {
  if (code === null) {
    return '安装程序在确认更新就绪之前意外中断，更新未开始，FlowTask 保持运行。请重新下载或重试安装。'
  }
  switch (code) {
    case 1223:
      return '已取消 Windows 管理员授权，更新未开始，FlowTask 保持运行。'
    case 5:
      return '现有安装目录、安装类型或卸载登记校验失败，程序文件未修改，FlowTask 保持运行。'
    case 6:
      return '更新校验或目录切换失败，已自动恢复旧版本与登记，FlowTask 保持运行。若重试仍失败，请关闭正在浏览安装目录的资源管理器窗口。'
    case 7:
      return '更新回滚未能恢复旧版本，请重新运行安装程序进行恢复。'
    case 8:
      return '新版本解压失败，旧版本保持不变，FlowTask 保持运行。'
    case 9:
      return '已阻止静默降级：安装包版本低于当前已安装版本，FlowTask 保持运行。'
    case 10:
      return '磁盘空间不足，未停止应用或修改程序文件，FlowTask 保持运行。'
    case 11:
      return '更新安装包版本与预期版本不一致，已阻止运行，FlowTask 保持运行。'
    case 12:
      return '安装目录权限不足或目录不可写，未停止应用或修改程序文件，FlowTask 保持运行。'
    case 13:
      return '检测到另一个安装、更新或卸载正在进行中，已阻止本次操作，FlowTask 保持运行。'
    default:
      return `安装程序未能完成更新（退出码 ${code}），FlowTask 保持运行。可查看安装日志后重试。`
  }
}
