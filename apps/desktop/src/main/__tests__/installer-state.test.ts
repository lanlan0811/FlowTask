import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyInstallerStartupCleanup,
  buildUpdateInstallerArguments,
  buildUpdateInstallerSpawnOptions,
  cleanupHandoffDirectory,
  createInstallerHandoff,
  describeInstallerExitCode,
  inspectInstallerStartupState,
  isPrivateSiblingDirectory,
  isReadyFilePresent,
  parseUninstallActiveMarker,
  parseUpdateActiveMarker,
  parseUpdatePendingMarker,
  resolveInstallerHandoffDir,
  resolveInstallerStateDir,
  UPDATE_ACTIVE_MARKER,
  UPDATE_PENDING_MARKER,
  UNINSTALL_ACTIVE_MARKER
} from '../installer-state'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 })
  }
})

function createRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-installer-state-'))
  roots.push(root)
  return root
}

function setup() {
  const root = createRoot()
  const appsDir = path.join(root, 'Apps')
  const installDir = path.join(appsDir, 'FlowTask')
  const stateDir = path.join(root, 'FlowTaskInstaller', 'state')
  fs.mkdirSync(installDir, { recursive: true })
  fs.mkdirSync(stateDir, { recursive: true })
  return { root, appsDir, installDir, stateDir }
}

function writePending(
  stateDir: string,
  installDir: string,
  backupDir: string,
  version = '2.7.3'
): void {
  fs.writeFileSync(
    path.join(stateDir, UPDATE_PENDING_MARKER),
    `FTPENDING1\r\n${installDir}\r\n${backupDir}\r\n${version}\r\n`
  )
}

describe('安装标记解析', () => {
  it('解析 NSIS 写入的更新中、更新待清理与卸载中标记', () => {
    expect(
      parseUpdateActiveMarker(
        'FTUPDATE1\r\nC:\\Apps\\FlowTask\r\nC:\\Apps\\FlowTaskUpdateStaging-1\r\nC:\\Apps\\FlowTaskUpdateBackup-1\r\nC:\\State\\backup-1\r\n2.7.3\r\n'
      )
    ).toEqual({
      installDir: 'C:\\Apps\\FlowTask',
      stagingDir: 'C:\\Apps\\FlowTaskUpdateStaging-1',
      backupDir: 'C:\\Apps\\FlowTaskUpdateBackup-1',
      registryBackupDir: 'C:\\State\\backup-1',
      version: '2.7.3'
    })
    expect(parseUpdatePendingMarker('FTPENDING1\r\nC:\\Apps\\FlowTask\r\nC:\\Apps\\FlowTaskUpdateBackup-1\r\n2.7.3')).toEqual({
      installDir: 'C:\\Apps\\FlowTask',
      backupDir: 'C:\\Apps\\FlowTaskUpdateBackup-1',
      version: '2.7.3'
    })
    expect(parseUninstallActiveMarker('FTUNINSTALL1\r\nC:\\Apps\\FlowTask\r\n2.7.3\r\n')).toEqual({
      installDir: 'C:\\Apps\\FlowTask',
      version: '2.7.3'
    })
  })

  it('拒绝错误版本行、缺行与空字段', () => {
    expect(parseUpdateActiveMarker('FTUPDATE2\r\na\r\nb\r\nc\r\nd\r\ne')).toBeNull()
    expect(parseUpdateActiveMarker('FTUPDATE1\r\na\r\nb\r\nc\r\nd')).toBeNull()
    expect(parseUpdatePendingMarker('FTPENDING1\r\na\r\n\r\n2.7.3')).toBeNull()
    expect(parseUninstallActiveMarker('FTUNINSTALL1\r\na')).toBeNull()
  })
})

describe('启动保护与备份清理', () => {
  it('未完成的更新或卸载会阻止启动，且不做任何删除', () => {
    const { stateDir, installDir, appsDir } = setup()
    const backup = path.join(appsDir, 'FlowTaskUpdateBackup-1')
    fs.mkdirSync(backup, { recursive: true })
    fs.writeFileSync(
      path.join(stateDir, UPDATE_ACTIVE_MARKER),
      `FTUPDATE1\r\n${installDir}\r\n${path.join(appsDir, 'FlowTaskUpdateStaging-1')}\r\n${backup}\r\n${path.join(stateDir, 'backup-1')}\r\n2.7.3\r\n`
    )
    const inspection = inspectInstallerStartupState({
      stateDir,
      installDir,
      currentVersion: '2.7.3'
    })
    expect(inspection.blocked).toBe('update-active')
    expect(inspection.blockedMessage).toContain('重新运行 FlowTask 安装程序')
    expect(inspection.pendingBackupPath).toBeNull()
    expect(fs.existsSync(backup)).toBe(true)
  })

  it('卸载中标记同样阻止启动，并保留数据目录', () => {
    const { stateDir, installDir, root } = setup()
    const data = path.join(root, 'userData')
    fs.mkdirSync(data, { recursive: true })
    fs.writeFileSync(path.join(data, 'flowtask.db'), 'data')
    fs.writeFileSync(
      path.join(stateDir, UNINSTALL_ACTIVE_MARKER),
      `FTUNINSTALL1\r\n${installDir}\r\n2.7.3\r\n`
    )
    const inspection = inspectInstallerStartupState({
      stateDir,
      installDir,
      currentVersion: '2.7.3'
    })
    expect(inspection.blocked).toBe('uninstall-active')
    expect(fs.readFileSync(path.join(data, 'flowtask.db'), 'utf8')).toBe('data')
  })

  it('首次启动清理同版本更新的私有备份目录与待清理标记', () => {
    const { stateDir, installDir, appsDir } = setup()
    const backup = path.join(appsDir, 'FlowTaskUpdateBackup-99')
    fs.mkdirSync(path.join(backup, 'resources'), { recursive: true })
    fs.writeFileSync(path.join(backup, 'resources', 'old.txt'), 'old')
    writePending(stateDir, installDir, backup)
    const inspection = inspectInstallerStartupState({
      stateDir,
      installDir,
      currentVersion: '2.7.3'
    })
    expect(inspection.blocked).toBeNull()
    expect(inspection.pendingMarkerPath).toBe(path.join(stateDir, UPDATE_PENDING_MARKER))
    expect(inspection.pendingBackupPath).toBe(backup)
    const result = applyInstallerStartupCleanup(inspection)
    expect(result.removedBackup).toBe(backup)
    expect(result.removedMarker).toBe(true)
    expect(fs.existsSync(backup)).toBe(false)
    expect(fs.existsSync(path.join(stateDir, UPDATE_PENDING_MARKER))).toBe(false)
  })

  it('版本或安装位置不一致时不清理备份与标记', () => {
    const { stateDir, installDir, appsDir } = setup()
    const backup = path.join(appsDir, 'FlowTaskUpdateBackup-99')
    fs.mkdirSync(backup, { recursive: true })
    writePending(stateDir, installDir, backup, '2.7.4')
    const inspection = inspectInstallerStartupState({
      stateDir,
      installDir,
      currentVersion: '2.7.3'
    })
    expect(inspection.pendingMarkerPath).toBeNull()
    expect(inspection.pendingBackupPath).toBeNull()
    expect(fs.existsSync(backup)).toBe(true)
    expect(fs.existsSync(path.join(stateDir, UPDATE_PENDING_MARKER))).toBe(true)
  })

  it('拒绝删除非同级、错误前缀、包含 .. 或非目录的备份路径', () => {
    const { root, appsDir, installDir, stateDir } = setup()
    const unrelated = path.join(root, 'important')
    fs.mkdirSync(unrelated, { recursive: true })
    fs.writeFileSync(path.join(unrelated, 'keep.txt'), 'keep')
    expect(isPrivateSiblingDirectory(unrelated, installDir, 'FlowTaskUpdateBackup-')).toBe(false)
    const wrongPrefix = path.join(appsDir, 'OtherBackup-1')
    fs.mkdirSync(wrongPrefix)
    expect(isPrivateSiblingDirectory(wrongPrefix, installDir, 'FlowTaskUpdateBackup-')).toBe(false)
    const fileNotDir = path.join(appsDir, 'FlowTaskUpdateBackup-file')
    fs.writeFileSync(fileNotDir, 'x')
    expect(isPrivateSiblingDirectory(fileNotDir, installDir, 'FlowTaskUpdateBackup-')).toBe(false)
    const valid = path.join(appsDir, 'FlowTaskUpdateBackup-7')
    fs.mkdirSync(valid)
    expect(isPrivateSiblingDirectory(valid, installDir, 'FlowTaskUpdateBackup-')).toBe(true)
    const withTraversal =
      path.join(appsDir, 'FlowTaskUpdateBackup-7') +
      path.sep +
      '..' +
      path.sep +
      'FlowTaskUpdateBackup-8'
    fs.mkdirSync(path.join(appsDir, 'FlowTaskUpdateBackup-8'))
    expect(isPrivateSiblingDirectory(withTraversal, installDir, 'FlowTaskUpdateBackup-')).toBe(false)

    writePending(stateDir, installDir, unrelated)
    const inspection = inspectInstallerStartupState({
      stateDir,
      installDir,
      currentVersion: '2.7.3'
    })
    expect(inspection.pendingBackupPath).toBeNull()
    const result = applyInstallerStartupCleanup(inspection)
    expect(result.removedBackup).toBeNull()
    expect(result.removedMarker).toBe(true)
    expect(fs.existsSync(path.join(unrelated, 'keep.txt'))).toBe(true)
  })
})

describe('更新交接', () => {
  it('生成本地随机会话与就绪文件，并构造显式更新参数', () => {
    const dir = createRoot()
    const first = createInstallerHandoff({
      expectedVersion: '2.7.3',
      appProcessId: 1234,
      handoffDir: dir
    })
    const second = createInstallerHandoff({
      expectedVersion: '2.7.3',
      appProcessId: 1234,
      handoffDir: dir
    })
    expect(first.readyToken).toMatch(/^[0-9a-f]{32}$/)
    expect(second.readyToken).not.toBe(first.readyToken)
    expect(first.readyFilePath).toBe(path.join(dir, `${first.readyToken}.ready`))
    expect(buildUpdateInstallerArguments(first)).toEqual([
      '/update',
      '/expectedversion=2.7.3',
      `/flowtaskready=${first.readyToken}`,
      '/flowtaskpid=1234'
    ])
    expect(buildUpdateInstallerSpawnOptions('C:\\Users\\test\\AppData\\Updates\\FlowTask-2.7.9.exe')).toEqual({
      cwd: 'C:\\Users\\test\\AppData\\Updates',
      detached: true,
      stdio: 'ignore',
      shell: false
    })
    expect(isReadyFilePresent(first.readyFilePath)).toBe(false)
    fs.writeFileSync(first.readyFilePath, 'ready')
    expect(isReadyFilePresent(first.readyFilePath)).toBe(true)
  })

  it('清理过期就绪文件并保留本次会话文件', () => {
    const dir = createRoot()
    const old = path.join(dir, `${'a'.repeat(32)}.ready`)
    const fresh = path.join(dir, `${'b'.repeat(32)}.ready`)
    const keep = path.join(dir, `${'c'.repeat(32)}.ready`)
    for (const file of [old, fresh, keep]) fs.writeFileSync(file, 'ready')
    const now = Date.now()
    const oldTime = new Date(now - 48 * 60 * 60 * 1000)
    fs.utimesSync(old, oldTime, oldTime)
    cleanupHandoffDirectory(dir, { keep, now, maxAgeMs: 24 * 60 * 60 * 1000 })
    expect(fs.existsSync(old)).toBe(false)
    expect(fs.existsSync(fresh)).toBe(true)
    expect(fs.existsSync(keep)).toBe(true)
  })

  it('状态与交接目录按 LOCALAPPDATA 约定解析', () => {
    expect(resolveInstallerStateDir('C:\\Users\\dev\\AppData\\Local')).toBe(
      'C:\\Users\\dev\\AppData\\Local\\FlowTaskInstaller\\state'
    )
    expect(resolveInstallerHandoffDir('C:\\Users\\dev\\AppData\\Local')).toBe(
      'C:\\Users\\dev\\AppData\\Local\\FlowTaskInstaller\\handoff'
    )
  })

  it('退出码说明覆盖 UAC 取消、回滚与版本不符', () => {
    expect(describeInstallerExitCode(1223)).toContain('取消 Windows 管理员授权')
    expect(describeInstallerExitCode(6)).toContain('已自动恢复旧版本')
    expect(describeInstallerExitCode(6)).toContain('资源管理器')
    expect(describeInstallerExitCode(7)).toContain('重新运行安装程序')
    expect(describeInstallerExitCode(11)).toContain('预期版本不一致')
    expect(describeInstallerExitCode(null)).toContain('意外中断')
    expect(describeInstallerExitCode(99)).toContain('99')
  })
})
