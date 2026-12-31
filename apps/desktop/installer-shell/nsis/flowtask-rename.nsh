; Same-volume rename helpers for the in-place update transaction.
; Kept in a standalone include so the collision/retry behavior can be compiled
; and exercised by an NSIS regression harness without running a real installer.

Var FlowTaskOriginalInstallDir
Var FlowTaskBackupDir
Var FlowTaskRenameSource
Var FlowTaskRenameTarget
Var FlowTaskRenameError
Var FlowTaskRenameFailed
Var FlowTaskBackupAttempts

Function FlowTaskRenameWithRetry
  ; Inputs: $FlowTaskRenameSource / $FlowTaskRenameTarget.
  ; Outputs: $FlowTaskRenameFailed = 0/1 and $FlowTaskRenameError (Win32).
  ; Same-volume directory renames normally complete instantly; transient
  ; antivirus/indexer handles can still hold a freshly written file for a short
  ; time, so retry a bounded number of times before declaring failure.
  Push $R0
  Push $R1
  StrCpy $FlowTaskRenameFailed "1"
  StrCpy $FlowTaskRenameError "0"
  StrCpy $R0 0
  ${Do}
    ClearErrors
    Rename "$FlowTaskRenameSource" "$FlowTaskRenameTarget"
    IfErrors 0 FlowTaskRenameRetrySuccess
    System::Call 'kernel32::GetLastError() i.R1'
    StrCpy $FlowTaskRenameError $R1
    IntOp $R0 $R0 + 1
    ${If} $R0 >= 12
      Goto FlowTaskRenameRetryDone
    ${EndIf}
    Sleep 250
  ${Loop}
  FlowTaskRenameRetrySuccess:
    StrCpy $FlowTaskRenameFailed "0"
  FlowTaskRenameRetryDone:
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskChooseBackupDir
  ; Choose a fresh same-volume backup path.  PID-only names can collide with a
  ; stale directory or a file left by a previous attempt; a tick-count suffix
  ; plus an existence check keeps the switch target unique.  The active marker
  ; is rewritten by the caller after this function updates the path.
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  System::Call 'kernel32::GetCurrentProcessId() i.R0'
  ${GetParent} "$FlowTaskOriginalInstallDir" $R1
  StrCpy $R3 0
  FlowTaskChooseBackupDirLoop:
    System::Call 'kernel32::GetTickCount() i.R2'
    StrCpy $FlowTaskBackupDir "$R1\FlowTaskUpdateBackup-$R0-$R2"
    IfFileExists "$FlowTaskBackupDir" 0 FlowTaskChooseBackupDirDone
    IntOp $R3 $R3 + 1
    ${If} $R3 >= 20
      Goto FlowTaskChooseBackupDirDone
    ${EndIf}
    Sleep 2
    Goto FlowTaskChooseBackupDirLoop
  FlowTaskChooseBackupDirDone:
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd
