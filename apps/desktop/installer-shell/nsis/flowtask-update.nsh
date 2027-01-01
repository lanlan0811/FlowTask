; FlowTask in-place update transaction.
;
; This branch is only entered when the outer shell has verified that the
; existing installation has the same location and install type as the target.
; It never invokes the old NSIS uninstaller.  The new payload is extracted
; directly into a same-volume staging directory, validated, and switched by
; two directory renames.  The old directory and registry keys are kept until
; the new version has been verified; failures restore them before exiting.

!include "${FLOWTASK_NSIS_DIR}\flowtask-safety.nsh"
!include "${FLOWTASK_NSIS_DIR}\flowtask-dir-presence.nsh"
!include "${FLOWTASK_NSIS_DIR}\flowtask-rename.nsh"

Var FlowTaskUpdateMode
Var FlowTaskStagingDir
Var FlowTaskRegistryBackupDir
Var FlowTaskFileCount
Var FlowTaskExpectedFileCount
Var FlowTaskManifestVersion
Var FlowTaskManifestExeHash
Var FlowTaskManifestAsarHash
Var FlowTaskManifestFrontendHash
Var FlowTaskManifestBridgeHash
Var FlowTaskExistingVersion
Var FlowTaskParseRest
Var FlowTaskParseField
Var FlowTaskRegRoot
Var FlowTaskUpdateStage
Var FlowTaskFailureCode
Var FlowTaskValidateInstallDir
Var FlowTaskValidatePrefix
Var FlowTaskValidateDir
Var FlowTaskRecoverInstallDir
Var FlowTaskRecoverStagingDir
Var FlowTaskRecoverBackupDir
Var FlowTaskRecoverRegistryDir
Var FlowTaskReadyToken
Var FlowTaskAppPid
Var FlowTaskLogMessage
Var FlowTaskValidateReason
Var FlowTaskOldDirectoryPresent
Var FlowTaskBackupCreated
Var FlowTaskRegistrySnapshotTaken
Var FlowTaskUpdateMarkerWritten
Var FlowTaskRestoreExecutableDir
Var FlowTaskHoldExecutableResult

Function FlowTaskAppendDiagnostic
  ; Input: $FlowTaskLogMessage. Writes a single local diagnostic line; failures
  ; here never affect the transaction or its exit code.
  Push $R0
  FileOpen $R0 "$FlowTaskStateDir\update-diagnostic.log" a
  ${If} $R0 != ""
    FileSeek $R0 0 END
    FileWrite $R0 "$FlowTaskLogMessage$\r$\n"
    FileClose $R0
  ${EndIf}
  Pop $R0
FunctionEnd

Function FlowTaskRestoreHeldAppExecutable
  ; Input: $FlowTaskRestoreExecutableDir.  An update temporarily renames the
  ; installed executable so MCP clients cannot keep respawning it while the
  ; installer owns the directory.  Restore the real name after rollback,
  ; recovery, or a stale crash left only the hold file behind.
  Push $R0
  StrCpy $R0 "$FlowTaskRestoreExecutableDir\${APP_EXECUTABLE_FILENAME}.flowtask-installer-hold"
  IfFileExists "$FlowTaskRestoreExecutableDir\${APP_EXECUTABLE_FILENAME}" 0 FlowTaskRestoreExecutableTry
    ; A normal executable already exists.  Any same-directory hold file is a
    ; stale leftover and must not make the next update fail its rename.
    IfFileExists "$R0" 0 FlowTaskRestoreExecutableDone
    Delete "$R0"
    Goto FlowTaskRestoreExecutableDone
  FlowTaskRestoreExecutableTry:
    IfFileExists "$R0" 0 FlowTaskRestoreExecutableDone
    ClearErrors
    Rename "$R0" "$FlowTaskRestoreExecutableDir\${APP_EXECUTABLE_FILENAME}"
    ${If} ${FileExists} "$FlowTaskRestoreExecutableDir\${APP_EXECUTABLE_FILENAME}"
      StrCpy $FlowTaskLogMessage "restored-held-app-executable path=$FlowTaskRestoreExecutableDir\${APP_EXECUTABLE_FILENAME}"
      Call FlowTaskAppendDiagnostic
    ${Else}
      StrCpy $FlowTaskLogMessage "restore-held-app-executable-failed path=$FlowTaskRestoreExecutableDir"
      Call FlowTaskAppendDiagnostic
    ${EndIf}
  FlowTaskRestoreExecutableDone:
  Pop $R0
FunctionEnd

Function FlowTaskHoldAppExecutable
  ; Called only after the main app has exited and the installer has asked MCP
  ; bridges to stop.  MCP clients such as DSH automatically reconnect by
  ; spawning the executable again.  Renaming the executable out of the way
  ; makes those retries fail with "file not found" instead of repeatedly
  ; locking the installation directory while extraction and switching run.
  Push $R0
  Push $R1
  Push $R2
  StrCpy $FlowTaskHoldExecutableResult "0"
  StrCpy $R0 "0"
  StrCpy $R1 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  System::Call 'kernel32::SetEnvironmentVariable(t "FLOWTASK_HOLD_ROOT", t "$FlowTaskOriginalInstallDir")'
  FlowTaskHoldExecutableLoop:
    IfFileExists "$FlowTaskOriginalInstallDir\${APP_EXECUTABLE_FILENAME}" 0 FlowTaskHoldExecutableAbsent
    ; Kill only processes whose executable lives below this installation.
    ; The caller has already armed the MCP stop marker and bridge guard.
    nsExec::Exec `"$R1" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='SilentlyContinue';$$r=$$env:FLOWTASK_HOLD_ROOT.TrimEnd('\');Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.Path.StartsWith($$r, 'CurrentCultureIgnoreCase')} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $R2
    Sleep 150
    ClearErrors
    Rename "$FlowTaskOriginalInstallDir\${APP_EXECUTABLE_FILENAME}" "$FlowTaskOriginalInstallDir\${APP_EXECUTABLE_FILENAME}.flowtask-installer-hold"
    IfFileExists "$FlowTaskOriginalInstallDir\${APP_EXECUTABLE_FILENAME}.flowtask-installer-hold" 0 FlowTaskHoldExecutableRetry
    StrCpy $FlowTaskHoldExecutableResult "1"
    StrCpy $FlowTaskLogMessage "held-app-executable path=$FlowTaskOriginalInstallDir\${APP_EXECUTABLE_FILENAME}"
    Call FlowTaskAppendDiagnostic
    Goto FlowTaskHoldExecutableDone
  FlowTaskHoldExecutableAbsent:
    ; A half-uninstalled installation can legitimately have no executable to
    ; hold.  If only the hold file remains, keep it as the held state.
    StrCpy $FlowTaskHoldExecutableResult "1"
    Goto FlowTaskHoldExecutableDone
  FlowTaskHoldExecutableRetry:
    IntOp $R0 $R0 + 1
    ${If} $R0 < "5"
      Goto FlowTaskHoldExecutableLoop
    ${EndIf}
    StrCpy $FlowTaskLogMessage "hold-app-executable-failed attempts=5 path=$FlowTaskOriginalInstallDir"
    Call FlowTaskAppendDiagnostic
  FlowTaskHoldExecutableDone:
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

!macro FlowTaskRegisterUninstaller
  StrCpy $R0 "$INSTDIR\resources\FlowTaskUninstall.exe"
  ${If} $installMode == "all"
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$R0" /allusers'
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString '"$R0" /allusers /S'
  ${Else}
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$R0" /currentuser'
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString '"$R0" /currentuser /S'
  ${EndIf}
!macroend

Function FlowTaskTakeField
  Push $R0
  Push $R1
  Push $R2
  StrCpy $R0 0
  StrLen $R2 $FlowTaskParseRest
  StrCpy $FlowTaskParseField ""
  ${Do}
    ${If} $R0 >= $R2
      StrCpy $FlowTaskParseField $FlowTaskParseRest
      StrCpy $FlowTaskParseRest ""
      Goto FlowTaskTakeFieldDone
    ${EndIf}
    StrCpy $R1 $FlowTaskParseRest 1 $R0
    ${If} $R1 == "|"
      StrCpy $FlowTaskParseField $FlowTaskParseRest $R0
      IntOp $R0 $R0 + 1
      StrCpy $FlowTaskParseRest $FlowTaskParseRest "" $R0
      Goto FlowTaskTakeFieldDone
    ${EndIf}
    IntOp $R0 $R0 + 1
  ${Loop}
  FlowTaskTakeFieldDone:
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskCountFiles
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  FindFirst $R1 $R2 "$R0\*.*"
  ${Do}
    ${If} $R2 == ""
      ${Break}
    ${EndIf}
    ${If} $R2 == "."
      Goto FlowTaskCountNext
    ${EndIf}
    ${If} $R2 == ".."
      Goto FlowTaskCountNext
    ${EndIf}
    IfFileExists "$R0\$R2\*.*" 0 FlowTaskCountFile
      Push "$R0\$R2"
      Call FlowTaskCountFiles
      Pop $R3
      Goto FlowTaskCountNext
    FlowTaskCountFile:
      IntOp $FlowTaskFileCount $FlowTaskFileCount + 1
    FlowTaskCountNext:
    FindNext $R1 $R2
  ${Loop}
  FindClose $R1
  Pop $R3
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd

Function FlowTaskIsHex32
  ; Input: $FlowTaskValidateCandidate. Output: $FlowTaskValidateResult = 1 only
  ; for exactly 32 hexadecimal characters.  Handoff tokens are used as file
  ; names, so anything else must be rejected before touching the filesystem.
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $FlowTaskValidateResult "0"
  StrLen $R0 $FlowTaskValidateCandidate
  ${If} $R0 == 32
    StrCpy $R0 "1"
    StrCpy $R2 0
    ${Do}
      ${If} $R2 >= 32
        ${Break}
      ${EndIf}
      StrCpy $R4 $FlowTaskValidateCandidate 1 $R2
      ${If} $R4 == "0"
      ${OrIf} $R4 == "1"
      ${OrIf} $R4 == "2"
      ${OrIf} $R4 == "3"
      ${OrIf} $R4 == "4"
      ${OrIf} $R4 == "5"
      ${OrIf} $R4 == "6"
      ${OrIf} $R4 == "7"
      ${OrIf} $R4 == "8"
      ${OrIf} $R4 == "9"
      ${OrIf} $R4 == "a"
      ${OrIf} $R4 == "b"
      ${OrIf} $R4 == "c"
      ${OrIf} $R4 == "d"
      ${OrIf} $R4 == "e"
      ${OrIf} $R4 == "f"
      ${OrIf} $R4 == "A"
      ${OrIf} $R4 == "B"
      ${OrIf} $R4 == "C"
      ${OrIf} $R4 == "D"
      ${OrIf} $R4 == "E"
      ${OrIf} $R4 == "F"
      ${Else}
        StrCpy $R0 "0"
        ${Break}
      ${EndIf}
      IntOp $R2 $R2 + 1
    ${Loop}
    ${If} $R0 == "1"
      StrCpy $FlowTaskValidateResult "1"
    ${EndIf}
  ${EndIf}
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskIsDecimal
  ; Input: $FlowTaskValidateCandidate. Output: $FlowTaskValidateResult = 1 only
  ; for 1-9 decimal digits.
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $FlowTaskValidateResult "0"
  StrLen $R0 $FlowTaskValidateCandidate
  ${If} $R0 > 0
  ${AndIf} $R0 <= 9
    StrCpy $R1 "1"
    StrCpy $R2 0
    ${Do}
      ${If} $R2 >= $R0
        ${Break}
      ${EndIf}
      StrCpy $R3 $FlowTaskValidateCandidate 1 $R2
      ${If} $R3 == "0"
      ${OrIf} $R3 == "1"
      ${OrIf} $R3 == "2"
      ${OrIf} $R3 == "3"
      ${OrIf} $R3 == "4"
      ${OrIf} $R3 == "5"
      ${OrIf} $R3 == "6"
      ${OrIf} $R3 == "7"
      ${OrIf} $R3 == "8"
      ${OrIf} $R3 == "9"
      ${Else}
        StrCpy $R1 "0"
        ${Break}
      ${EndIf}
      IntOp $R2 $R2 + 1
    ${Loop}
    ${If} $R1 == "1"
      StrCpy $FlowTaskValidateResult "1"
    ${EndIf}
  ${EndIf}
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskValidateSiblingPath
  ; Inputs: $FlowTaskValidateCandidate, $FlowTaskValidateInstallDir,
  ;         $FlowTaskValidatePrefix.
  ; Output: $FlowTaskValidateResult = 1 only when candidate is a direct sibling
  ; of the install directory with the required private leaf prefix and no "..".
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $FlowTaskValidateResult "0"
  StrLen $R1 $FlowTaskValidateCandidate
  StrCpy $R0 0
  ${Do}
    ${If} $R0 >= $R1
      ${Break}
    ${EndIf}
    StrCpy $R2 $FlowTaskValidateCandidate 2 $R0
    ${If} $R2 == ".."
      Goto FlowTaskValidateSiblingDone
    ${EndIf}
    IntOp $R0 $R0 + 1
  ${Loop}
  ${GetParent} "$FlowTaskValidateInstallDir" $R0
  ${GetParent} "$FlowTaskValidateCandidate" $R1
  ${If} $R0 != $R1
    Goto FlowTaskValidateSiblingDone
  ${EndIf}
  StrLen $R2 $R0
  IntOp $R2 $R2 + 1
  StrLen $R3 $FlowTaskValidatePrefix
  StrCpy $R1 $FlowTaskValidateCandidate $R3 $R2
  ${If} $R1 == $FlowTaskValidatePrefix
    StrCpy $FlowTaskValidateResult "1"
  ${EndIf}
  FlowTaskValidateSiblingDone:
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskRemoveUpdateMarker
  Delete "$FlowTaskStateDir\update.active"
FunctionEnd

Function FlowTaskWriteActiveMarker
  FileOpen $R0 "$FlowTaskStateDir\update.active" w
  ${If} $R0 != ""
    FileWrite $R0 "FTUPDATE1$\r$\n"
    FileWrite $R0 "$FlowTaskOriginalInstallDir$\r$\n"
    FileWrite $R0 "$FlowTaskStagingDir$\r$\n"
    FileWrite $R0 "$FlowTaskBackupDir$\r$\n"
    FileWrite $R0 "$FlowTaskRegistryBackupDir$\r$\n"
    FileWrite $R0 "${VERSION}$\r$\n"
    FileClose $R0
  ${EndIf}
FunctionEnd

Function FlowTaskWritePendingMarker
  FileOpen $R0 "$FlowTaskStateDir\update.pending" w
  ${If} $R0 != ""
    FileWrite $R0 "FTPENDING1$\r$\n"
    FileWrite $R0 "$FlowTaskOriginalInstallDir$\r$\n"
    FileWrite $R0 "$FlowTaskBackupDir$\r$\n"
    FileWrite $R0 "${VERSION}$\r$\n"
    FileClose $R0
  ${EndIf}
FunctionEnd

Function FlowTaskRestoreRegistry
  ; $FlowTaskRegistryBackupDir and $FlowTaskRegRoot must be set.
  ; Registry snapshots are conditional: a damaged installation may have no
  ; uninstall registration at all, and rollback must keep that key absent.
  Push $R0
  nsExec::Exec 'reg.exe delete "$FlowTaskRegRoot\Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" /f /reg:64'
  Pop $R0
  IfFileExists "$FlowTaskRegistryBackupDir\uninstall.reg" 0 +3
    nsExec::Exec 'reg.exe import "$FlowTaskRegistryBackupDir\uninstall.reg" /reg:64'
    Pop $R0
  nsExec::Exec 'reg.exe delete "$FlowTaskRegRoot\Software\${APP_GUID}" /f /reg:64'
  Pop $R0
  IfFileExists "$FlowTaskRegistryBackupDir\install.reg" 0 +3
    nsExec::Exec 'reg.exe import "$FlowTaskRegistryBackupDir\install.reg" /reg:64'
    Pop $R0
  Pop $R0
FunctionEnd

Function FlowTaskRollbackPreSwitch
  ; The old installation directory is still in place.  Remove staging, restore
  ; the original registration and clear the in-progress marker.
  SetOutPath $TEMP
  RMDir /r "$FlowTaskStagingDir"
  ${If} $FlowTaskRegistrySnapshotTaken == "1"
    Call FlowTaskRestoreRegistry
  ${EndIf}
  RMDir /r "$FlowTaskRegistryBackupDir"
  Call FlowTaskRemoveUpdateMarker
  StrCpy $FlowTaskRestoreExecutableDir "$FlowTaskOriginalInstallDir"
  Call FlowTaskRestoreHeldAppExecutable
  StrCpy $FlowTaskFailureCode "6"
FunctionEnd

Function FlowTaskRollbackPostSwitch
  ; The new directory is live.  Move it aside, restore the backup, then restore
  ; the original registration.  If restoring the backup fails the active
  ; marker is intentionally retained for a later recovery attempt.
  Push $R0
  StrCpy $FlowTaskFailureCode "7"
  SetOutPath $TEMP
  RMDir /r "$FlowTaskStagingDir"
  Call FlowTaskCloseInstallDirExplorerWindows
  StrCpy $FlowTaskRenameSource "$FlowTaskOriginalInstallDir"
  StrCpy $FlowTaskRenameTarget "$FlowTaskStagingDir"
  Call FlowTaskRenameWithRetry
  ${If} $FlowTaskRenameFailed != "0"
    Goto FlowTaskRollbackPostSwitchTryDelete
  ${EndIf}
  Goto FlowTaskRollbackPostSwitchRestore
  FlowTaskRollbackPostSwitchTryDelete:
    RMDir /r "$FlowTaskOriginalInstallDir"
  FlowTaskRollbackPostSwitchRestore:
  StrCpy $FlowTaskRenameSource "$FlowTaskBackupDir"
  StrCpy $FlowTaskRenameTarget "$FlowTaskOriginalInstallDir"
  Call FlowTaskRenameWithRetry
  ${If} $FlowTaskRenameFailed != "0"
    Goto FlowTaskRollbackPostSwitchFailed
  ${EndIf}
  StrCpy $INSTDIR "$FlowTaskOriginalInstallDir"
  StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  StrCpy $FlowTaskRestoreExecutableDir "$INSTDIR"
  Call FlowTaskRestoreHeldAppExecutable
  ${If} $FlowTaskRegistrySnapshotTaken == "1"
    Call FlowTaskRestoreRegistry
  ${EndIf}
  RMDir /r "$FlowTaskStagingDir"
  RMDir /r "$FlowTaskRegistryBackupDir"
  Call FlowTaskRemoveUpdateMarker
  StrCpy $FlowTaskFailureCode "6"
  Goto FlowTaskRollbackPostSwitchDone
  FlowTaskRollbackPostSwitchFailed:
    Call FlowTaskClassifyRenameFailure
    StrCpy $FlowTaskLogMessage "post-switch-rollback-failed reason=$FlowTaskRenameFailureReason"
    Call FlowTaskAppendDiagnostic
    DetailPrint "FlowTask: update rollback could not restore the backup directory."
    StrCpy $FlowTaskFailureCode "7"
  FlowTaskRollbackPostSwitchDone:
  Pop $R0
FunctionEnd

Function FlowTaskRollbackPostSwitchNoBackup
  ; The previous installation directory did not exist (half-uninstalled or
  ; manually removed), so there is no backup to restore.  Remove the freshly
  ; installed directory, restore the conditional registry snapshot, and keep
  ; update.active only when deleting the new directory itself fails.
  StrCpy $FlowTaskFailureCode "7"
  SetOutPath $TEMP
  RMDir /r "$FlowTaskOriginalInstallDir"
  StrCpy $FlowTaskValidateCandidate "$FlowTaskOriginalInstallDir"
  Call FlowTaskDirectoryExists
  ${If} $FlowTaskValidateResult == "1"
    StrCpy $FlowTaskLogMessage "post-switch-rollback-failed error=no-backup-directory-remains"
    Call FlowTaskAppendDiagnostic
    Goto FlowTaskRollbackNoBackupDone
  ${EndIf}
  RMDir /r "$FlowTaskStagingDir"
  ${If} $FlowTaskRegistrySnapshotTaken == "1"
    Call FlowTaskRestoreRegistry
  ${EndIf}
  RMDir /r "$FlowTaskRegistryBackupDir"
  Call FlowTaskRemoveUpdateMarker
  StrCpy $FlowTaskFailureCode "6"
  FlowTaskRollbackNoBackupDone:
FunctionEnd

Function FlowTaskRecoverPreviousUpdate
  ; Recover from a process kill/power loss before a new operation.  All paths
  ; read from markers are validated as direct siblings with private prefixes
  ; before any delete/rename.  Invalid markers are removed without touching
  ; arbitrary directories.
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  SetOutPath $TEMP

  IfFileExists "$FlowTaskStateDir\update.pending" 0 FlowTaskRecoverNoPending
    FileOpen $R0 "$FlowTaskStateDir\update.pending" r
    ${If} $R0 != ""
      FileRead $R0 $R5
      FileRead $R0 $R1
      FileRead $R0 $R2
      FileRead $R0 $R3
      FileClose $R0
      ; Only clean a pending backup that belongs to the installation currently
      ; being updated.  Marker files live in a user-writable directory and must
      ; never be able to delete an unrelated private-prefixed directory.
      ${If} $R1 == $FlowTaskOriginalInstallDir
        StrCpy $FlowTaskValidateCandidate $R2
        StrCpy $FlowTaskValidateInstallDir $R1
        StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateBackup-"
        Call FlowTaskValidateSiblingPath
        ${If} $FlowTaskValidateResult == "1"
          RMDir /r "$FlowTaskValidateCandidate"
        ${EndIf}
      ${EndIf}
    ${EndIf}
    Delete "$FlowTaskStateDir\update.pending"
  FlowTaskRecoverNoPending:

  IfFileExists "$FlowTaskStateDir\update.active" 0 FlowTaskRecoverDone
    StrCpy $FlowTaskRecoverInstallDir ""
    StrCpy $FlowTaskRecoverStagingDir ""
    StrCpy $FlowTaskRecoverBackupDir ""
    StrCpy $FlowTaskRecoverRegistryDir ""
    FileOpen $R0 "$FlowTaskStateDir\update.active" r
    ${If} $R0 != ""
      FileRead $R0 $R5
      FileRead $R0 $FlowTaskRecoverInstallDir
      FileRead $R0 $FlowTaskRecoverStagingDir
      FileRead $R0 $FlowTaskRecoverBackupDir
      FileRead $R0 $FlowTaskRecoverRegistryDir
      FileRead $R0 $R5
      FileClose $R0
    ${EndIf}
    ${If} $FlowTaskRecoverInstallDir != $FlowTaskOriginalInstallDir
      Goto FlowTaskRecoverInvalid
    ${EndIf}
    StrCpy $FlowTaskValidateCandidate $FlowTaskRecoverStagingDir
    StrCpy $FlowTaskValidateInstallDir $FlowTaskRecoverInstallDir
    StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateStaging-"
    Call FlowTaskValidateSiblingPath
    ${If} $FlowTaskValidateResult != "1"
      Goto FlowTaskRecoverInvalid
    ${EndIf}
    StrCpy $FlowTaskValidateCandidate $FlowTaskRecoverBackupDir
    StrCpy $FlowTaskValidateInstallDir $FlowTaskRecoverInstallDir
    StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateBackup-"
    Call FlowTaskValidateSiblingPath
    ${If} $FlowTaskValidateResult != "1"
      Goto FlowTaskRecoverInvalid
    ${EndIf}

    ; Restore the registry snapshot only when it is a private sibling directory
    ; of the installation being recovered.
    StrCpy $FlowTaskValidateCandidate $FlowTaskRecoverRegistryDir
    StrCpy $FlowTaskValidateInstallDir $FlowTaskRecoverInstallDir
    StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateRegistry-"
    Call FlowTaskValidateSiblingPath
    ${If} $FlowTaskValidateResult != "1"
      Goto FlowTaskRecoverInvalid
    ${EndIf}
    StrCpy $FlowTaskRegistryBackupDir $FlowTaskRecoverRegistryDir
    ${If} $installMode == "all"
      StrCpy $FlowTaskRegRoot "HKLM"
    ${Else}
      StrCpy $FlowTaskRegRoot "HKCU"
    ${EndIf}
    StrCpy $FlowTaskValidateCandidate $FlowTaskRecoverRegistryDir
    Call FlowTaskDirectoryExists
    ${If} $FlowTaskValidateResult == "1"
      Call FlowTaskRestoreRegistry
    ${EndIf}

    StrCpy $FlowTaskValidateCandidate $FlowTaskRecoverBackupDir
    Call FlowTaskDirectoryExists
    ${If} $FlowTaskValidateResult == "1"
      ; A backup exists: either the old directory was moved aside, or the new
      ; directory is already live.  Move any live directory aside, then restore.
      Call FlowTaskCloseInstallDirExplorerWindows
      RMDir /r "$FlowTaskRecoverStagingDir"
      StrCpy $FlowTaskValidateCandidate "$FlowTaskRecoverInstallDir"
      Call FlowTaskDirectoryExists
      ${If} $FlowTaskValidateResult == "1"
        StrCpy $FlowTaskRenameSource "$FlowTaskRecoverInstallDir"
        StrCpy $FlowTaskRenameTarget "$FlowTaskRecoverStagingDir"
        Call FlowTaskRenameWithRetry
        ${If} $FlowTaskRenameFailed != "0"
          Call FlowTaskClassifyRenameFailure
          StrCpy $FlowTaskLogMessage "recovery-rename-live-failed reason=$FlowTaskRenameFailureReason"
          Call FlowTaskAppendDiagnostic
          StrCpy $FlowTaskFailureCode "7"
          Goto FlowTaskRecoverRollbackFailed
        ${EndIf}
      ${EndIf}
      StrCpy $FlowTaskRenameSource "$FlowTaskRecoverBackupDir"
      StrCpy $FlowTaskRenameTarget "$FlowTaskRecoverInstallDir"
      Call FlowTaskRenameWithRetry
      ${If} $FlowTaskRenameFailed != "0"
        Call FlowTaskClassifyRenameFailure
        StrCpy $FlowTaskLogMessage "recovery-restore-backup-failed reason=$FlowTaskRenameFailureReason"
        Call FlowTaskAppendDiagnostic
        StrCpy $FlowTaskFailureCode "7"
        Goto FlowTaskRecoverRollbackFailed
      ${EndIf}
      RMDir /r "$FlowTaskRecoverStagingDir"
    ${Else}
      ; No backup exists.  If staging still exists, the old directory was never
      ; moved aside (keep any live old installation and just discard staging).
      ; If staging is gone, the switched-in new directory has no predecessor
      ; and must be removed to return to the pre-update state.
      StrCpy $FlowTaskValidateCandidate $FlowTaskRecoverStagingDir
      Call FlowTaskDirectoryExists
      ${If} $FlowTaskValidateResult == "1"
        RMDir /r "$FlowTaskRecoverStagingDir"
      ${Else}
        RMDir /r "$FlowTaskRecoverInstallDir"
        StrCpy $FlowTaskValidateCandidate "$FlowTaskRecoverInstallDir"
        Call FlowTaskDirectoryExists
        ${If} $FlowTaskValidateResult == "1"
          StrCpy $FlowTaskLogMessage "recovery-remove-new-failed error=no-backup-directory-remains"
          Call FlowTaskAppendDiagnostic
          StrCpy $FlowTaskFailureCode "7"
          Goto FlowTaskRecoverRollbackFailed
        ${EndIf}
      ${EndIf}
    ${EndIf}
    RMDir /r "$FlowTaskRecoverRegistryDir"
    Delete "$FlowTaskStateDir\update.active"
    Goto FlowTaskRecoverDone
    FlowTaskRecoverInvalid:
      ; Never delete an unvalidated path from a corrupt marker.
      Delete "$FlowTaskStateDir\update.active"
      Goto FlowTaskRecoverDone
    FlowTaskRecoverRollbackFailed:
      ; Keep update.active so the app stays blocked and the next installer run
      ; can try the recovery again.
  FlowTaskRecoverDone:
  StrCpy $FlowTaskRestoreExecutableDir "$FlowTaskOriginalInstallDir"
  Call FlowTaskRestoreHeldAppExecutable
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskCleanupStaleSiblings
  ; Inputs: $FlowTaskValidateInstallDir and $FlowTaskValidatePrefix.  Remove
  ; only direct siblings of the installation directory whose leaf starts with
  ; the installer's private prefix.  Never touches arbitrary directories.
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  ${GetParent} "$FlowTaskValidateInstallDir" $R0
  FindFirst $R1 $R2 "$R0\$FlowTaskValidatePrefix*"
  ${Do}
    ${If} $R2 == ""
      ${Break}
    ${EndIf}
    StrCpy $R3 "$R0\$R2"
    ${If} ${FileExists} "$R3\*.*"
      StrCpy $FlowTaskValidateCandidate $R3
      Call FlowTaskValidateSiblingPath
      ${If} $FlowTaskValidateResult == "1"
        RMDir /r "$FlowTaskValidateCandidate"
      ${EndIf}
    ${EndIf}
    FindNext $R1 $R2
  ${Loop}
  FindClose $R1
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskUpdatePrepare
  ; Called from customCheckAppRunning after the stock silent per-machine
  ; elevation block.  At this point $INSTDIR and $installMode are authoritative.
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  SetOutPath $TEMP
  StrCpy $FlowTaskUpdateMode "1"
  StrCpy $FlowTaskFailureCode "5"
  StrCpy $FlowTaskOriginalInstallDir "$INSTDIR"
  StrCpy $FlowTaskRegistrySnapshotTaken "0"
  StrCpy $FlowTaskUpdateMarkerWritten "0"
  StrCpy $FlowTaskStagingDir ""
  StrCpy $FlowTaskBackupDir ""
  StrCpy $FlowTaskRegistryBackupDir ""
  StrCpy $FlowTaskRegRoot ""
  StrCpy $FlowTaskValidateCandidate "$FlowTaskOriginalInstallDir"
  Call FlowTaskIsSafeInstallDir
  ${If} $FlowTaskValidateResult != "1"
    Goto FlowTaskUpdatePrepareFail
  ${EndIf}

  ; --- explicit update intent, expected version and handoff token validation ---
  ; These checks happen before any recovery, registry snapshot, marker or
  ; program-file mutation, so a malformed request cannot write arbitrary files
  ; or claim readiness for the wrong package.
  StrCpy $FlowTaskReadyToken ""
  StrCpy $FlowTaskAppPid "0"
  ${GetParameters} $R0
  ${GetOptions} $R0 "/expectedversion=" $R1
  ${IfNot} ${Errors}
    ${If} $R1 != "${VERSION}"
      StrCpy $FlowTaskFailureCode "11"
      Goto FlowTaskUpdatePrepareFail
    ${EndIf}
  ${EndIf}
  ${GetOptions} $R0 "/flowtaskready=" $R1
  ${IfNot} ${Errors}
    StrCpy $FlowTaskValidateCandidate $R1
    Call FlowTaskIsHex32
    ${If} $FlowTaskValidateResult != "1"
      StrCpy $FlowTaskFailureCode "5"
      Goto FlowTaskUpdatePrepareFail
    ${EndIf}
    StrCpy $FlowTaskReadyToken $R1
  ${EndIf}
  ${GetOptions} $R0 "/flowtaskpid=" $R1
  ${IfNot} ${Errors}
    StrCpy $FlowTaskValidateCandidate $R1
    Call FlowTaskIsDecimal
    ${If} $FlowTaskValidateResult == "1"
      IntOp $FlowTaskAppPid 0 + $R1
    ${EndIf}
  ${EndIf}
  Call FlowTaskRecoverPreviousUpdate
  ${If} $FlowTaskFailureCode == "7"
    ; Recovery could not restore the previous version; keep the active marker
    ; and stop before cleaning or modifying anything else.
    SetErrorLevel 7
    Quit
  ${EndIf}
  StrCpy $INSTDIR "$FlowTaskOriginalInstallDir"
  StrCpy $FlowTaskRestoreExecutableDir "$INSTDIR"
  Call FlowTaskRestoreHeldAppExecutable
  ; Remove stale staging/backup/registry siblings left by a killed operation.
  ; Recovery above already restored (or cleared) markers referencing them.
  StrCpy $FlowTaskValidateInstallDir "$INSTDIR"
  StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateStaging-"
  Call FlowTaskCleanupStaleSiblings
  StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateBackup-"
  Call FlowTaskCleanupStaleSiblings
  StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateRegistry-"
  Call FlowTaskCleanupStaleSiblings

  ; The registered location is the only mandatory anchor for repair.  A
  ; half-uninstalled copy may have lost its executable, uninstall entry, and
  ; version value; those are exactly the states this transaction must recover.
  ReadRegStr $R0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $R0 == ""
    StrCpy $FlowTaskFailureCode "5"
    Goto FlowTaskUpdatePrepareFail
  ${EndIf}
  ${If} $R0 != $INSTDIR
    StrCpy $FlowTaskFailureCode "5"
    Goto FlowTaskUpdatePrepareFail
  ${EndIf}
  StrCpy $FlowTaskValidateCandidate "$INSTDIR"
  Call FlowTaskHasOwnedInstallEvidence
  ${If} $FlowTaskValidateResult != "1"
    StrCpy $FlowTaskFailureCode "5"
    Goto FlowTaskUpdatePrepareFail
  ${EndIf}
  ReadRegStr $FlowTaskExistingVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ${If} $FlowTaskExistingVersion != ""
    ${VersionCompare} "$FlowTaskExistingVersion" "${VERSION}" $R0
    ${If} $R0 == 1
      ; Existing version is newer: silent downgrade is never allowed.
      StrCpy $FlowTaskFailureCode "9"
      Goto FlowTaskUpdatePrepareFail
    ${EndIf}
  ${EndIf}

  ; Disk space is checked before stopping the app or writing any file.
  ${DriveSpace} "$INSTDIR" "/D=F /S=M" $R0
  IfErrors FlowTaskUpdatePrepareFail
  IntOp $R1 ${APP_64_UNPACKED_SIZE} / 1024
  IntOp $R1 $R1 + 64
  ${If} $R0 < $R1
    StrCpy $FlowTaskFailureCode "10"
    Goto FlowTaskUpdatePrepareFail
  ${EndIf}

  ; Parent directory must accept a rename/delete before we stop the app.
  System::Call 'kernel32::GetCurrentProcessId() i.R0'
  ${GetParent} "$INSTDIR" $R1
  StrCpy $R2 "$R1\FlowTaskUpdateProbe-$R0"
  ClearErrors
  CreateDirectory "$R2"
  IfErrors FlowTaskUpdatePermissionFail
  RMDir "$R2"
  StrCpy $FlowTaskStagingDir "$R1\FlowTaskUpdateStaging-$R0"
  Call FlowTaskChooseBackupDir
  StrCpy $FlowTaskRegistryBackupDir "$R1\FlowTaskUpdateRegistry-$R0"
  RMDir /r "$FlowTaskStagingDir"
  RMDir /r "$FlowTaskRegistryBackupDir"
  CreateDirectory "$FlowTaskRegistryBackupDir"
  IfErrors FlowTaskUpdatePrepareFail
  ${If} $installMode == "all"
    StrCpy $FlowTaskRegRoot "HKLM"
  ${Else}
    StrCpy $FlowTaskRegRoot "HKCU"
  ${EndIf}
  nsExec::Exec 'reg.exe export "$FlowTaskRegRoot\Software\${APP_GUID}" "$FlowTaskRegistryBackupDir\install.reg" /y /reg:64'
  Pop $R0
  ${If} $R0 != 0
    Goto FlowTaskUpdatePrepareFail
  ${EndIf}
  StrCpy $FlowTaskRegistrySnapshotTaken "1"
  ; The uninstall key is optional for repair.  Snapshot it only when present so
  ; rollback keeps a missing key missing instead of failing the whole repair.
  nsExec::Exec 'reg.exe query "$FlowTaskRegRoot\Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" /reg:64'
  Pop $R0
  ${If} $R0 == 0
    nsExec::Exec 'reg.exe export "$FlowTaskRegRoot\Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "$FlowTaskRegistryBackupDir\uninstall.reg" /y /reg:64'
    Pop $R0
    ${If} $R0 != 0
      Goto FlowTaskUpdatePrepareFail
    ${EndIf}
  ${EndIf}

  Call FlowTaskWriteActiveMarker
  StrCpy $FlowTaskUpdateMarkerWritten "1"
  ; Prevent the stock uninstallOldVersion branch from invoking the old
  ; uninstaller.  The new registration is written after the switch.
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString ""
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString ""
  StrCpy $FlowTaskUpdateStage "prepared"
  !insertmacro FlowTaskProgress "verify" "update-validated"

  ; New 2.7.3+ updater handshake: the outer shell has generated this token and
  ; passed the app PID.  Writing the ready file only after validation and
  ; elevation lets the app quit without a UAC-cancel gap.
  ${If} $FlowTaskReadyToken != ""
    ReadEnvStr $R2 "LOCALAPPDATA"
    ${If} $R2 == ""
      StrCpy $R2 "$TEMP"
    ${EndIf}
    CreateDirectory "$R2\FlowTaskInstaller"
    CreateDirectory "$R2\FlowTaskInstaller\handoff"
    ClearErrors
    FileOpen $R3 "$R2\FlowTaskInstaller\handoff\$FlowTaskReadyToken.ready" w
    ${If} $R3 != ""
      FileWrite $R3 "ready"
      FileClose $R3
    ${EndIf}
  ${EndIf}
  ${If} $FlowTaskAppPid > 0
    !insertmacro FlowTaskProgress "wait_exit" "wait-for-app-exit"
    ; Wait for the app whose process id the outer shell validated.  A missing
    ; handle means the app already exited (or cannot be opened), in which case
    ; the stock process-stop path below remains the safety net.
    System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i $FlowTaskAppPid) p.R3'
    ${If} $R3 != 0
      System::Call 'kernel32::WaitForSingleObject(p $R3, i 60000) i.R4'
      System::Call 'kernel32::CloseHandle(p $R3)'
    ${EndIf}
  ${EndIf}
  Goto FlowTaskUpdatePrepareDone

  FlowTaskUpdatePrepareFail:
    ; Failure before any app-file mutation.  Remove only our own fresh staging
    ; and registry backup directories, restore the registry snapshot when one
    ; exists, and leave the old installation untouched.
    ${If} $FlowTaskStagingDir != ""
      RMDir /r "$FlowTaskStagingDir"
    ${EndIf}
    ${If} $FlowTaskRegistryBackupDir != ""
      ${If} $FlowTaskRegRoot == ""
        ${If} $installMode == "all"
          StrCpy $FlowTaskRegRoot "HKLM"
        ${Else}
          StrCpy $FlowTaskRegRoot "HKCU"
        ${EndIf}
      ${EndIf}
      ${If} $FlowTaskRegistrySnapshotTaken == "1"
        Call FlowTaskRestoreRegistry
      ${EndIf}
      RMDir /r "$FlowTaskRegistryBackupDir"
    ${EndIf}
    ${If} $FlowTaskUpdateMarkerWritten == "1"
      Call FlowTaskRemoveUpdateMarker
    ${EndIf}
    SetErrorLevel $FlowTaskFailureCode
    Quit
  FlowTaskUpdatePermissionFail:
    StrCpy $FlowTaskFailureCode "12"
    Goto FlowTaskUpdatePrepareFail
  FlowTaskUpdatePrepareDone:
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskValidateStaging
  ; $R0 = 0 on success, 1 on validation failure.
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  StrCpy $R0 "1"
  StrCpy $FlowTaskValidateReason "unknown"
  StrCpy $FlowTaskParseRest ""
  FileOpen $R1 "$FlowTaskValidateDir\resources\update-manifest.txt" r
  ${If} $R1 == ""
    StrCpy $FlowTaskValidateReason "manifest-missing"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  FileRead $R1 $FlowTaskParseRest
  FileClose $R1
  Call FlowTaskTakeField
  StrCpy $FlowTaskManifestVersion $FlowTaskParseField
  Call FlowTaskTakeField
  StrCpy $FlowTaskExpectedFileCount $FlowTaskParseField
  Call FlowTaskTakeField
  ; bytes field is intentionally read but not trusted as a substitute for the
  ; file-count and key-file digest checks below.
  StrCpy $R2 $FlowTaskParseField
  Call FlowTaskTakeField
  StrCpy $FlowTaskManifestExeHash $FlowTaskParseField
  Call FlowTaskTakeField
  StrCpy $FlowTaskManifestAsarHash $FlowTaskParseField
  Call FlowTaskTakeField
  StrCpy $FlowTaskManifestFrontendHash $FlowTaskParseField
  Call FlowTaskTakeField
  StrCpy $FlowTaskManifestBridgeHash $FlowTaskParseField
  ${If} $FlowTaskManifestVersion != "${VERSION}"
    StrCpy $FlowTaskValidateReason "manifest-version"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  ${If} $FlowTaskExpectedFileCount == ""
    StrCpy $FlowTaskValidateReason "manifest-file-count-empty"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  ; The manifest counts the packed application payload, including itself.  The
  ; payload additionally receives the uninstaller engine, the optional uninstall
  ; icon written by NSIS, and electron-builder's elevate.exe injected into the
  ; app archive (present only in per-machine/elevation-enabled packaging).
  IntOp $FlowTaskExpectedFileCount $FlowTaskExpectedFileCount + 1
  !ifdef UNINSTALLER_ICON
    IntOp $FlowTaskExpectedFileCount $FlowTaskExpectedFileCount + 1
  !endif
  ${If} ${FileExists} "$FlowTaskValidateDir\resources\elevate.exe"
    IntOp $FlowTaskExpectedFileCount $FlowTaskExpectedFileCount + 1
  ${EndIf}
  IfFileExists "$FlowTaskValidateDir\${APP_EXECUTABLE_FILENAME}" 0 FlowTaskValidateStagingDone
  IfFileExists "$FlowTaskValidateDir\resources\app.asar" 0 FlowTaskValidateStagingDone
  IfFileExists "$FlowTaskValidateDir\resources\FlowTaskUninstall.exe" 0 FlowTaskValidateStagingDone
  IfFileExists "$FlowTaskValidateDir\resources\mcp-stdio\index.cjs" 0 FlowTaskValidateStagingDone
  IfFileExists "$FlowTaskValidateDir\resources\FlowTaskUninstallEngine.exe" 0 FlowTaskValidateStagingDone
  ${GetFileVersion} "$FlowTaskValidateDir\${APP_EXECUTABLE_FILENAME}" $R2
  ${If} $R2 != "${FLOWTASK_FILE_VERSION}"
    StrCpy $FlowTaskValidateReason "exe-version"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  StrCpy $FlowTaskFileCount "0"
  Push "$FlowTaskValidateDir"
  Call FlowTaskCountFiles
  Pop $R2
  ${If} $FlowTaskFileCount != $FlowTaskExpectedFileCount
    StrCpy $FlowTaskValidateReason "file-count actual=$FlowTaskFileCount expected=$FlowTaskExpectedFileCount"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  ${StdUtils.HashFile} $R2 "SHA2-256" "$FlowTaskValidateDir\${APP_EXECUTABLE_FILENAME}"
  ${If} $R2 != $FlowTaskManifestExeHash
    StrCpy $FlowTaskValidateReason "exe-hash"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  ${StdUtils.HashFile} $R2 "SHA2-256" "$FlowTaskValidateDir\resources\app.asar"
  ${If} $R2 != $FlowTaskManifestAsarHash
    StrCpy $FlowTaskValidateReason "asar-hash"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  ${StdUtils.HashFile} $R2 "SHA2-256" "$FlowTaskValidateDir\resources\FlowTaskUninstall.exe"
  ${If} $R2 != $FlowTaskManifestFrontendHash
    StrCpy $FlowTaskValidateReason "uninstaller-hash"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  ${StdUtils.HashFile} $R2 "SHA2-256" "$FlowTaskValidateDir\resources\mcp-stdio\index.cjs"
  ${If} $R2 != $FlowTaskManifestBridgeHash
    StrCpy $FlowTaskValidateReason "bridge-hash"
    Goto FlowTaskValidateStagingDone
  ${EndIf}
  StrCpy $R0 "0"
  StrCpy $FlowTaskValidateReason "ok"
  FlowTaskValidateStagingDone:
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
FunctionEnd

Function FlowTaskUpdateFinish
  ; Called from customInstall after the stock extractor has populated
  ; $INSTDIR (the staging directory) and stock registration/shortcuts ran.
  Push $R0
  Push $R1
  Push $R2
  SetOutPath $TEMP
  StrCpy $FlowTaskFailureCode "6"
  StrCpy $FlowTaskOldDirectoryPresent "0"
  StrCpy $FlowTaskBackupCreated "0"
  !insertmacro FlowTaskProgress "stage" "extract-complete"
  StrCpy $FlowTaskValidateDir "$FlowTaskStagingDir"
  Call FlowTaskValidateStaging
  ${If} $R0 != 0
    StrCpy $FlowTaskLogMessage "staging-validation-failed reason=$FlowTaskValidateReason"
    Call FlowTaskAppendDiagnostic
    DetailPrint "FlowTask: staged payload validation failed."
    ; FlowTaskUpdateFinishFail performs the pre-switch rollback exactly once.
    ; Calling it twice would restore registry keys after the snapshot was
    ; already deleted and leave the install without an uninstall registration.
    Goto FlowTaskUpdateFinishFail
  ${EndIf}

  StrCpy $FlowTaskOldDirectoryPresent $FlowTaskInitialInstallDirPresent

  !insertmacro FlowTaskProgress "switch" "rename-install-directory"
  ; A half-uninstalled copy can have no installation directory at all.  Skip
  ; the old-directory rename in that case and remember that no backup exists.
  ${If} $FlowTaskOldDirectoryPresent == "1"
    StrCpy $FlowTaskBackupAttempts "0"
    FlowTaskBackupRetry:
      Call FlowTaskChooseBackupDir
      Call FlowTaskWriteActiveMarker
      Call FlowTaskCloseInstallDirExplorerWindows
      ${If} $FlowTaskExplorerClosed != "0"
        StrCpy $FlowTaskLogMessage "closed-explorer-windows count=$FlowTaskExplorerClosed root=$FlowTaskOriginalInstallDir"
        Call FlowTaskAppendDiagnostic
      ${EndIf}
      StrCpy $FlowTaskRenameSource "$FlowTaskOriginalInstallDir"
      StrCpy $FlowTaskRenameTarget "$FlowTaskBackupDir"
      Call FlowTaskRenameWithRetry
      ${If} $FlowTaskRenameFailed == "0"
        Goto FlowTaskBackupRenameSuccess
      ${EndIf}
      Call FlowTaskClassifyRenameFailure
      StrCpy $FlowTaskLogMessage "rename-old-to-backup-failed reason=$FlowTaskRenameFailureReason attempt=$FlowTaskBackupAttempts explorerClosed=$FlowTaskExplorerClosed source=$FlowTaskRenameSource target=$FlowTaskRenameTarget"
      Call FlowTaskAppendDiagnostic
      IntOp $FlowTaskBackupAttempts $FlowTaskBackupAttempts + 1
      ${If} $FlowTaskBackupAttempts < "3"
        Goto FlowTaskBackupRetry
      ${EndIf}
      Goto FlowTaskUpdateFinishFail
    FlowTaskBackupRenameSuccess:
    StrCpy $FlowTaskBackupCreated "1"
  ${Else}
    ; The stock installer .onInit creates $INSTDIR before update preparation.
    ; Remove that empty placeholder (non-recursive) so the staged directory
    ; can be renamed into place without creating a fake backup.
    RMDir "$FlowTaskOriginalInstallDir"
  ${EndIf}
  StrCpy $FlowTaskRenameSource "$FlowTaskStagingDir"
  StrCpy $FlowTaskRenameTarget "$FlowTaskOriginalInstallDir"
  Call FlowTaskRenameWithRetry
  ${If} $FlowTaskRenameFailed != "0"
    Call FlowTaskClassifyRenameFailure
    StrCpy $FlowTaskLogMessage "rename-staging-to-install-failed reason=$FlowTaskRenameFailureReason source=$FlowTaskRenameSource target=$FlowTaskRenameTarget"
    Call FlowTaskAppendDiagnostic
    Goto FlowTaskUpdateFinishRestoreRename
  ${EndIf}
  StrCpy $FlowTaskUpdateStage "switched"
  StrCpy $INSTDIR "$FlowTaskOriginalInstallDir"
  StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"

  !insertmacro registryAddInstallInfo
  !insertmacro addStartMenuLink $keepShortcuts
  !insertmacro addDesktopLink $keepShortcuts
  !insertmacro FlowTaskRegisterUninstaller
  !insertmacro FlowTaskProgress "register" "registry-and-shortcuts"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"

  ; Post-switch verification: the live directory must still have the expected
  ; version, key files and manifest before the backup is retained for cleanup.
  StrCpy $FlowTaskValidateDir "$FlowTaskOriginalInstallDir"
  Call FlowTaskValidateStaging
  ${If} $R0 != 0
    StrCpy $FlowTaskLogMessage "post-switch-validation-failed reason=$FlowTaskValidateReason"
    Call FlowTaskAppendDiagnostic
    ${If} $FlowTaskBackupCreated == "1"
      Call FlowTaskRollbackPostSwitch
    ${Else}
      Call FlowTaskRollbackPostSwitchNoBackup
    ${EndIf}
    Goto FlowTaskUpdateFinishFail
  ${EndIf}
  ${If} $FlowTaskBackupCreated == "1"
    Call FlowTaskWritePendingMarker
  ${Else}
    Delete "$FlowTaskStateDir\update.pending"
  ${EndIf}
  Call FlowTaskRemoveUpdateMarker
  Delete "$FlowTaskStateDir\uninstall.active"
  RMDir /r "$FlowTaskRegistryBackupDir"
  !insertmacro FlowTaskProgress "finish" "complete"
  StrCpy $FlowTaskFailureCode "0"
  Goto FlowTaskUpdateFinishDone

  FlowTaskUpdateFinishRestoreRename:
    ${If} $FlowTaskBackupCreated == "1"
      StrCpy $FlowTaskRenameSource "$FlowTaskBackupDir"
      StrCpy $FlowTaskRenameTarget "$FlowTaskOriginalInstallDir"
      Call FlowTaskRenameWithRetry
      ${If} $FlowTaskRenameFailed != "0"
        Call FlowTaskClassifyRenameFailure
        StrCpy $FlowTaskLogMessage "restore-old-after-failed-switch-failed reason=$FlowTaskRenameFailureReason"
        Call FlowTaskAppendDiagnostic
        Goto FlowTaskUpdateFinishRestoreFailed
      ${EndIf}
      StrCpy $INSTDIR "$FlowTaskOriginalInstallDir"
      StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${EndIf}
  Goto FlowTaskUpdateFinishFail
  FlowTaskUpdateFinishRestoreFailed:
    StrCpy $FlowTaskFailureCode "7"
    Goto FlowTaskUpdateFinishFail

  FlowTaskUpdateFinishFail:
    ; If the switch had already completed, FlowTaskRollbackPostSwitch has set
    ; the restored directory.  Otherwise the old directory was never moved.
    ; Failure code 7 means rollback itself failed: keep update.active so the
    ; app refuses to start and the next installer run can recover the backup.
    ${If} $FlowTaskFailureCode != "7"
      ${If} $FlowTaskUpdateStage != "switched"
        Call FlowTaskRollbackPreSwitch
      ${EndIf}
    ${EndIf}
  FlowTaskUpdateFinishDone:
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd
