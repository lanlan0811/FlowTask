#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const nsisDir = path.join(root, 'apps', 'desktop', 'installer-shell', 'nsis')

function findMakensis() {
  const explicit = process.env.MAKENSIS_PATH?.trim()
  if (explicit && fs.existsSync(explicit)) return explicit
  const cache = path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache')
  if (!fs.existsSync(cache)) return null
  for (const entry of fs.readdirSync(cache)) {
    if (!entry.startsWith('nsis-')) continue
    const base = path.join(cache, entry)
    for (const child of fs.readdirSync(base)) {
      const candidate = path.join(base, child, 'makensis.exe')
      if (fs.existsSync(candidate)) return candidate
    }
  }
  return null
}

const makensis = findMakensis()
if (!makensis) {
  console.error('找不到 makensis.exe，请设置 MAKENSIS_PATH')
  process.exit(2)
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-nsis-presence-'))
const outputFile = path.join(tempRoot, 'result.txt')
const scriptPath = path.join(tempRoot, 'presence-test.nsi')
const exePath = path.join(tempRoot, 'presence-test.exe')
const caseRoot = path.join(tempRoot, 'dirs')
const existing = path.join(caseRoot, 'custom-existing')
const missingDefault = path.join(caseRoot, 'missing-default')
const missingCustom = path.join(caseRoot, 'missing-custom')

fs.mkdirSync(existing, { recursive: true })
fs.writeFileSync(path.join(existing, 'owned.txt'), 'FlowTask')

const script = [
  'Unicode true',
  '!include LogicLib.nsh',
  '!include FileFunc.nsh',
  '!define FLOWTASK_UNINSTALL_EXECUTABLE_FILENAME "FlowTaskUninstall.exe"',
  '!define FLOWTASK_UNINSTALL_PRODUCT_FILENAME "简程 FlowTask"',
  'Var FlowTaskStateDir',
  '!include "${FLOWTASK_NSIS_DIR}\\flowtask-safety.nsh"',
  '!include "${FLOWTASK_NSIS_DIR}\\flowtask-dir-presence.nsh"',
  '!include "${FLOWTASK_NSIS_DIR}\\flowtask-rename.nsh"',
  'OutFile "${TEST_EXE}"',
  'RequestExecutionLevel user',
  'SilentInstall silent',
  'Section',
  '  ; custom location resolved after the default path was created',
  `  StrCpy $INSTDIR "${missingDefault}"`,
  '  Call FlowTaskRecordInitialInstallDirPresence',
  '  SetOutPath "$INSTDIR"',
  `  StrCpy $INSTDIR "${existing}"`,
  '  Call FlowTaskRefreshInitialInstallDirPresence',
  '  StrCpy $R0 $FlowTaskInitialInstallDirPresent',
  `  StrCpy $INSTDIR "${existing}"`,
  '  Call FlowTaskRecordInitialInstallDirPresence',
  '  SetOutPath "$INSTDIR"',
  `  StrCpy $INSTDIR "${missingCustom}"`,
  '  Call FlowTaskRefreshInitialInstallDirPresence',
  '  StrCpy $R1 $FlowTaskInitialInstallDirPresent',
  `  RMDir /r "${missingDefault}"`,
  `  StrCpy $INSTDIR "${missingDefault}"`,
  '  Call FlowTaskRecordInitialInstallDirPresence',
  '  SetOutPath "$INSTDIR"',
  '  Call FlowTaskRefreshInitialInstallDirPresence',
  '  StrCpy $R2 $FlowTaskInitialInstallDirPresent',
  `  StrCpy $FlowTaskOriginalInstallDir "${path.join(caseRoot, 'source-install')}"`,
  '  CreateDirectory "$FlowTaskOriginalInstallDir"',
  '  FileOpen $0 "$FlowTaskOriginalInstallDir\\owned.txt" w',
  '  FileWrite $0 "FlowTask"',
  '  FileClose $0',
  '  Call FlowTaskChooseBackupDir',
  '  StrCpy $R4 $FlowTaskBackupDir',
  '  CreateDirectory "$R4"',
  '  Call FlowTaskChooseBackupDir',
  '  StrCpy $R5 $FlowTaskBackupDir',
  '  StrCpy $R6 "0"',
  '  StrCmp $R4 $R5 backup_same backup_different',
  '  backup_different:',
  '    IfFileExists "$R5" backup_collision backup_free',
  '  backup_collision:',
  '    Goto backup_checked',
  '  backup_free:',
  '    StrCpy $R6 "1"',
  '  backup_same:',
  '  backup_checked:',
  '  StrCpy $FlowTaskRenameSource "$FlowTaskOriginalInstallDir"',
  '  StrCpy $FlowTaskRenameTarget "$R5"',
  '  Call FlowTaskRenameWithRetry',
  '  StrCpy $R7 "0"',
  '  ${If} $FlowTaskRenameFailed == "0"',
  '    IfFileExists "$R5\\owned.txt" 0 backup_rename_checked',
  '    StrCpy $R7 "1"',
  '  ${EndIf}',
  '  backup_rename_checked:',
  '  FileOpen $0 "${TEST_OUT}" w',
  '  FileWrite $0 "custom=$R0$\\r$\\n"',
  '  FileWrite $0 "resolved-missing=$R1$\\r$\\n"',
  '  FileWrite $0 "same-missing=$R2$\\r$\\n"',
  '  FileWrite $0 "backup-different=$R6$\\r$\\n"',
  '  FileWrite $0 "backup-renamed=$R7$\\r$\\n"',
  '  FileClose $0',
  'SectionEnd'
].join('\r\n')
fs.writeFileSync(scriptPath, `${script}\r\n`, 'utf8')

const compile = spawnSync(
  makensis,
  [
    '/INPUTCHARSET',
    'UTF8',
    '/V2',
    `/DFLOWTASK_NSIS_DIR=${nsisDir}`,
    `/DTEST_OUT=${outputFile}`,
    `/DTEST_EXE=${exePath}`,
    scriptPath
  ],
  { encoding: 'utf8', windowsHide: true, timeout: 120_000 }
)
if (compile.status !== 0) {
  console.error(compile.stdout)
  console.error(compile.stderr)
  fs.rmSync(tempRoot, { recursive: true, force: true })
  process.exit(1)
}

const run = spawnSync(exePath, [], {
  encoding: 'utf8',
  windowsHide: true,
  timeout: 60_000
})
const raw = fs.existsSync(outputFile) ? fs.readFileSync(outputFile, 'utf8') : ''
fs.rmSync(tempRoot, { recursive: true, force: true })
if (run.status !== 0) {
  console.error(`NSIS 测试程序退出码 ${run.status}`)
  process.exit(1)
}
const values = Object.fromEntries(
  raw
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split('='))
)
const report = {
  capturedAt: new Date().toISOString(),
  makensis,
  values,
  expected: {
    custom: '1',
    'resolved-missing': '0',
    'same-missing': '0',
    'backup-different': '1',
    'backup-renamed': '1'
  },
  passed:
    values.custom === '1' &&
    values['resolved-missing'] === '0' &&
    values['same-missing'] === '0' &&
    values['backup-different'] === '1' &&
    values['backup-renamed'] === '1'
}
console.log(JSON.stringify(report, null, 2))
if (!report.passed) process.exit(1)
