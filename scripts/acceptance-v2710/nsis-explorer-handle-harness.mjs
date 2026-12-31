#!/usr/bin/env node
// Regression harness for the v2.7.10 Explorer-handle fix.
// 1. Creates a temporary install directory with a subdirectory.
// 2. Opens Explorer on the subdirectory (this blocks renaming the parent).
// 3. Runs a compiled NSIS probe that tries to rename first (must fail with
//    reason=in-use-or-access-denied), then calls
//    FlowTaskCloseInstallDirExplorerWindows and retries (must succeed).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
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

function explorerWindowPaths() {
  const script =
    "$s=New-Object -ComObject Shell.Application;" +
    "foreach($w in @($s.Windows())){try{$p=$w.Document.Folder.Self.Path;if($p){$p}}catch{}}"
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 30_000 }
  )
  return (result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

const makensis = findMakensis()
if (!makensis) {
  console.error('找不到 makensis.exe，请设置 MAKENSIS_PATH')
  process.exit(2)
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-nsis-explorer-'))
const installDir = path.join(tempRoot, 'FlowTask')
const subDir = path.join(installDir, 'resources')
const unrelatedDir = path.join(tempRoot, 'unrelated')
const outputFile = path.join(tempRoot, 'result.txt')
const scriptPath = path.join(tempRoot, 'explorer-test.nsi')
const exePath = path.join(tempRoot, 'explorer-test.exe')

fs.mkdirSync(subDir, { recursive: true })
fs.mkdirSync(unrelatedDir, { recursive: true })
fs.writeFileSync(path.join(installDir, 'owned.txt'), 'FlowTask')
fs.writeFileSync(path.join(subDir, 'app.asar'), 'FlowTask')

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
  `  StrCpy $FlowTaskOriginalInstallDir "${installDir}"`,
  '  StrCpy $FlowTaskRenameSource "$FlowTaskOriginalInstallDir"',
  '  StrCpy $FlowTaskRenameTarget "$FlowTaskOriginalInstallDir.moved"',
  '  ; Explorer is still showing the subdirectory: the parent rename must fail.',
  '  Call FlowTaskRenameWithRetry',
  '  StrCpy $R1 $FlowTaskRenameFailed',
  '  ${If} $R1 != "0"',
  '    Call FlowTaskClassifyRenameFailure',
  '  ${EndIf}',
  '  StrCpy $R2 $FlowTaskRenameFailureReason',
  '  ; Closing Explorer windows inside the install directory releases the handle.',
  '  Call FlowTaskCloseInstallDirExplorerWindows',
  '  StrCpy $R0 $FlowTaskExplorerClosed',
  '  Call FlowTaskRenameWithRetry',
  '  StrCpy $R3 $FlowTaskRenameFailed',
  '  FileOpen $0 "${TEST_OUT}" w',
  '  FileWrite $0 "beforeFailed=$R1$\\r$\\n"',
  '  FileWrite $0 "beforeReason=$R2$\\r$\\n"',
  '  FileWrite $0 "closed=$R0$\\r$\\n"',
  '  FileWrite $0 "afterFailed=$R3$\\r$\\n"',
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

let explorerOpened = false
let unrelatedOpened = false
try {
  const opener = spawn('explorer.exe', [subDir], { stdio: 'ignore', windowsHide: true })
  opener.unref()
  const unrelatedOpener = spawn('explorer.exe', [unrelatedDir], { stdio: 'ignore', windowsHide: true })
  unrelatedOpener.unref()
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const windows = explorerWindowPaths()
    if (windows.some((value) => path.resolve(value).toLowerCase() === path.resolve(subDir).toLowerCase())) {
      explorerOpened = true
    }
    if (
      windows.some(
        (value) => path.resolve(value).toLowerCase() === path.resolve(unrelatedDir).toLowerCase()
      )
    ) {
      unrelatedOpened = true
    }
    if (explorerOpened && unrelatedOpened) {
      break
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
  }
  if (!explorerOpened) {
    throw new Error('无法打开或确认资源管理器测试窗口')
  }
  if (!unrelatedOpened) {
    throw new Error('无法打开或确认无关的资源管理器测试窗口')
  }
  // Give Explorer a moment to settle on the directory handle.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800)

  const run = spawnSync(exePath, [], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  if (run.status !== 0) {
    throw new Error(`NSIS 测试程序退出码 ${run.status}`)
  }
  const raw = fs.existsSync(outputFile) ? fs.readFileSync(outputFile, 'utf8') : ''
  const values = Object.fromEntries(
    raw
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.split('='))
  )
  const windowsAfter = explorerWindowPaths().map((value) => path.resolve(value).toLowerCase())
  const unrelatedRemains = windowsAfter.includes(path.resolve(unrelatedDir).toLowerCase())
  const testWindowClosed = !windowsAfter.includes(path.resolve(subDir).toLowerCase())
  values.unrelatedRemains = String(unrelatedRemains)
  values.testWindowClosed = String(testWindowClosed)
  const report = {
    capturedAt: new Date().toISOString(),
    makensis,
    values,
    expected: {
      beforeFailed: '1',
      beforeReason: 'in-use-or-access-denied',
      closed: '>=1',
      afterFailed: '0',
      unrelatedRemains: 'true',
      testWindowClosed: 'true'
    },
    passed:
      values.beforeFailed === '1' &&
      values.beforeReason === 'in-use-or-access-denied' &&
      Number(values.closed) >= 1 &&
      values.afterFailed === '0' &&
      unrelatedRemains &&
      testWindowClosed
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.passed) throw new Error('资源管理器占用回归断言失败')
} finally {
  // Clean up any Explorer window that is still showing the test directory.
  const cleanup =
    "$s=New-Object -ComObject Shell.Application;" +
    "foreach($w in @($s.Windows())){try{$p=$w.Document.Folder.Self.Path;if($p -and $p.StartsWith($env:FLOWTASK_TEST_ROOT,[StringComparison]::OrdinalIgnoreCase)){$w.Quit()}}catch{}}"
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cleanup], {
    env: { ...process.env, FLOWTASK_TEST_ROOT: tempRoot },
    windowsHide: true,
    timeout: 30_000
  })
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
