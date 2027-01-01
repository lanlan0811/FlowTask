import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const nsisDir = path.join(root, 'apps', 'desktop', 'installer-shell', 'nsis')
const read = (name: string): string => fs.readFileSync(path.join(nsisDir, name), 'utf8')

describe('NSIS 自定义安装目录升级回归', () => {
  it('在 initMultiUser 解析登记位置后再刷新旧目录存在性，避免误判并触发 error 80', () => {
    const installer = read('installer.nsi')
    const onInit = installer.slice(
      installer.indexOf('Function .onInit'),
      installer.indexOf('FunctionEnd', installer.indexOf('Function .onInit'))
    )
    const record = onInit.indexOf('Call FlowTaskRecordInitialInstallDirPresence')
    const createDefault = onInit.indexOf('SetOutPath $INSTDIR')
    const resolveRegistered = onInit.indexOf('!insertmacro initMultiUser')
    const refresh = onInit.indexOf('Call FlowTaskRefreshInitialInstallDirPresence')

    expect(record).toBeGreaterThanOrEqual(0)
    expect(record).toBeLessThan(createDefault)
    expect(resolveRegistered).toBeGreaterThan(createDefault)
    expect(refresh).toBeGreaterThan(resolveRegistered)
    expect(onInit).not.toContain('StrCpy $FlowTaskInitialInstallDirPresent $FlowTaskValidateResult')
  })

  it('只有解析后的目录与初始默认目录不同才重新判断，保留缺失默认目录的修复路径', () => {
    const presence = read('flowtask-dir-presence.nsh')
    expect(presence).toContain('Function FlowTaskRecordInitialInstallDirPresence')
    expect(presence).toContain('StrCpy $FlowTaskInitialInstallDirCandidate $INSTDIR')
    expect(presence).toContain('Function FlowTaskRefreshInitialInstallDirPresence')
    expect(presence).toContain('${If} $INSTDIR == $FlowTaskInitialInstallDirCandidate')
    expect(presence).toContain('Return')
    expect(presence).toContain('StrCpy $FlowTaskInitialInstallDirPresent $FlowTaskValidateResult')
  })

  it('更新收尾仍先备份旧目录，再把 staging 重命名到原登记目录', () => {
    const update = read('flowtask-update.nsh')
    expect(update).toContain(
      '!include "${FLOWTASK_NSIS_DIR}\\flowtask-dir-presence.nsh"'
    )
    const finish = update.slice(update.indexOf('Function FlowTaskUpdateFinish'))
    const oldPresent = finish.indexOf(
      'StrCpy $FlowTaskOldDirectoryPresent $FlowTaskInitialInstallDirPresent'
    )
    const backup = finish.indexOf('StrCpy $FlowTaskRenameTarget "$FlowTaskBackupDir"')
    const switchIn = finish.indexOf('StrCpy $FlowTaskRenameTarget "$FlowTaskOriginalInstallDir"')
    expect(oldPresent).toBeGreaterThanOrEqual(0)
    expect(backup).toBeGreaterThan(oldPresent)
    expect(switchIn).toBeGreaterThan(backup)
  })

  it('备份目录使用唯一路径并允许换名重试，失败诊断记录真实源和目标', () => {
    const rename = read('flowtask-rename.nsh')
    const update = read('flowtask-update.nsh')
    expect(rename).toContain('Function FlowTaskChooseBackupDir')
    expect(rename).toContain("System::Call 'kernel32::GetTickCount() i.R2'")
    expect(rename).toContain('IfFileExists "$FlowTaskBackupDir" 0 FlowTaskChooseBackupDirDone')
    expect(update).toContain('!include "${FLOWTASK_NSIS_DIR}\\flowtask-rename.nsh"')
    expect(update).toContain('FlowTaskBackupRetry:')
    expect(update).toContain('${If} $FlowTaskBackupAttempts < "3"')
    expect(update).toContain('Call FlowTaskWriteActiveMarker')
    expect(update).toContain(
      'rename-old-to-backup-failed reason=$FlowTaskRenameFailureReason attempt=$FlowTaskBackupAttempts explorerClosed=$FlowTaskExplorerClosed source=$FlowTaskRenameSource target=$FlowTaskRenameTarget'
    )
    expect(update).not.toContain('error=$FlowTaskRenameError')
  })

  it('切换前关闭位于安装目录内的资源管理器窗口，并按文件系统状态给出失败原因', () => {
    const rename = read('flowtask-rename.nsh')
    const update = read('flowtask-update.nsh')
    expect(rename).toContain('Function FlowTaskCloseInstallDirExplorerWindows')
    expect(rename).toContain('New-Object -ComObject Shell.Application')
    expect(rename).toContain('Document.Folder.Self.Path')
    expect(rename).toContain('Quit()')
    expect(rename).toContain('FLOWTASK_UPDATE_ROOT')
    expect(rename).toContain('WindowsPowerShell\\v1.0\\powershell.exe')
    expect(rename).toContain('Function FlowTaskClassifyRenameFailure')
    expect(rename).toContain('in-use-or-access-denied')

    const finish = update.slice(update.indexOf('Function FlowTaskUpdateFinish'))
    const closeBeforeBackup = finish.indexOf('Call FlowTaskCloseInstallDirExplorerWindows')
    const backupRename = finish.indexOf('StrCpy $FlowTaskRenameTarget "$FlowTaskBackupDir"')
    expect(closeBeforeBackup).toBeGreaterThanOrEqual(0)
    expect(backupRename).toBeGreaterThan(closeBeforeBackup)
    const retry = finish.indexOf('FlowTaskBackupRetry:')
    expect(retry).toBeGreaterThanOrEqual(0)
    expect(retry).toBeLessThan(closeBeforeBackup)
    const rollback = update.slice(
      update.indexOf('Function FlowTaskRollbackPostSwitch'),
      update.indexOf('Function FlowTaskRollbackPostSwitchNoBackup')
    )
    const rollbackClose = rollback.indexOf('Call FlowTaskCloseInstallDirExplorerWindows')
    const rollbackRename = rollback.indexOf('StrCpy $FlowTaskRenameSource "$FlowTaskOriginalInstallDir"')
    expect(rollbackClose).toBeGreaterThanOrEqual(0)
    expect(rollbackRename).toBeGreaterThan(rollbackClose)
    expect(update).toContain('Function FlowTaskRecoverPreviousUpdate')
    expect(update).toContain('recovery-rename-live-failed reason=$FlowTaskRenameFailureReason')
    expect(update).toContain('recovery-restore-backup-failed reason=$FlowTaskRenameFailureReason')
  })

  it('自动更新和外层安装器都不继承安装目录作为当前工作目录', () => {
    const desktopMain = fs.readFileSync(
      path.join(root, 'apps', 'desktop', 'src', 'main', 'index.ts'),
      'utf8'
    )
    const installerProgram = fs.readFileSync(
      path.join(root, 'apps', 'desktop', 'installer-shell', 'Program.cs'),
      'utf8'
    )
    expect(desktopMain).toContain('buildUpdateInstallerSpawnOptions(installerPath)')
    expect(installerProgram).toContain('Environment.CurrentDirectory = Path.GetTempPath();')
  })

  it('更新停止应用后先占住可执行文件，阻止 DSH 等 MCP 客户端重连继续锁定安装目录', () => {
    const installerHooks = fs.readFileSync(
      path.join(root, 'apps', 'desktop', 'resources', 'installer.nsh'),
      'utf8'
    )
    const update = read('flowtask-update.nsh')
    const customCheck = installerHooks.slice(
      installerHooks.indexOf('!macro customCheckAppRunning'),
      installerHooks.indexOf('!macro customInstall')
    )
    const hold = customCheck.indexOf('Call FlowTaskHoldAppExecutable')
    const checkRunning = customCheck.indexOf('!insertmacro _CHECK_APP_RUNNING')
    expect(hold).toBeGreaterThanOrEqual(0)
    expect(checkRunning).toBeGreaterThan(hold)
    expect(customCheck).toContain('${If} $FlowTaskHoldExecutableResult != "1"')
    expect(customCheck).toContain('Call FlowTaskRollbackPreSwitch')

    const holdFunction = update.slice(
      update.indexOf('Function FlowTaskHoldAppExecutable'),
      update.indexOf('!macro FlowTaskRegisterUninstaller')
    )
    expect(holdFunction).toContain('FLOWTASK_HOLD_ROOT')
    expect(holdFunction).toContain('Stop-Process -Id $$_.ProcessId -Force')
    expect(holdFunction).toContain('StartsWith($$r, \'CurrentCultureIgnoreCase\')')
    expect(holdFunction).toContain('${APP_EXECUTABLE_FILENAME}.flowtask-installer-hold')
    expect(holdFunction).toContain('hold-app-executable-failed attempts=5')

    const restoreFunction = update.slice(
      update.indexOf('Function FlowTaskRestoreHeldAppExecutable'),
      update.indexOf('Function FlowTaskHoldAppExecutable')
    )
    expect(restoreFunction).toContain('Rename "$R0" "$FlowTaskRestoreExecutableDir\\${APP_EXECUTABLE_FILENAME}"')
    expect(restoreFunction).toContain('restore-held-app-executable-failed')
  })

  it('取消、失败、回滚、中断恢复和下一次安装都会还原被占住的旧可执行文件', () => {
    const update = read('flowtask-update.nsh')
    const installerHooks = fs.readFileSync(
      path.join(root, 'apps', 'desktop', 'resources', 'installer.nsh'),
      'utf8'
    )
    const installer = read('installer.nsi')
    for (const functionName of [
      'FlowTaskRollbackPreSwitch',
      'FlowTaskRollbackPostSwitch',
      'FlowTaskRecoverPreviousUpdate'
    ]) {
      const start = update.indexOf(`Function ${functionName}`)
      const end = update.indexOf('FunctionEnd', start)
      const body = update.slice(start, end)
      expect(body, functionName).toContain('Call FlowTaskRestoreHeldAppExecutable')
    }
    expect(update).toContain('restored-held-app-executable path=$FlowTaskRestoreExecutableDir')
    expect(installerHooks).toContain('Call FlowTaskRestoreHeldAppExecutable')
    expect(installer).toContain('Function .onInstFailed')
    expect(installer).toContain('!define MUI_CUSTOMFUNCTION_ABORT "FlowTaskOnUserAbort"')
    expect(installer).toContain('Function FlowTaskOnUserAbort')
    expect(installer).toContain('Call FlowTaskRestoreHeldAppExecutable')
  })
})
