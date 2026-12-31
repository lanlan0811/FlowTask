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
    expect(update).toContain('attempt=$FlowTaskBackupAttempts source=$FlowTaskRenameSource target=$FlowTaskRenameTarget')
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
})
