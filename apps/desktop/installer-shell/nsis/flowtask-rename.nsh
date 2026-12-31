; Same-volume rename helpers for the in-place update transaction.
; Kept in a standalone include so the collision/retry behavior can be compiled
; and exercised by an NSIS regression harness without running a real installer.

Var FlowTaskOriginalInstallDir
Var FlowTaskBackupDir
Var FlowTaskRenameSource
Var FlowTaskRenameTarget
Var FlowTaskRenameFailed
Var FlowTaskBackupAttempts
Var FlowTaskExplorerClosed
Var FlowTaskRenameFailureReason

Function FlowTaskRenameWithRetry
  ; Inputs: $FlowTaskRenameSource / $FlowTaskRenameTarget.
  ; Outputs: $FlowTaskRenameFailed = 0/1.
  ; Same-volume directory renames normally complete instantly; transient
  ; antivirus/indexer handles can still hold a freshly written file for a short
  ; time, so retry a bounded number of times before declaring failure.
  ; NSIS Rename's GetLastError() is not reliable here (observed as a stale 80
  ; while the real error is access denied); callers classify the failure from
  ; the filesystem with FlowTaskClassifyRenameFailure instead.
  Push $R0
  StrCpy $FlowTaskRenameFailed "1"
  StrCpy $R0 0
  ${Do}
    ClearErrors
    Rename "$FlowTaskRenameSource" "$FlowTaskRenameTarget"
    IfErrors 0 FlowTaskRenameRetrySuccess
    IntOp $R0 $R0 + 1
    ${If} $R0 >= 12
      Goto FlowTaskRenameRetryDone
    ${EndIf}
    Sleep 250
  ${Loop}
  FlowTaskRenameRetrySuccess:
    StrCpy $FlowTaskRenameFailed "0"
  FlowTaskRenameRetryDone:
  Pop $R0
FunctionEnd

Function FlowTaskClassifyRenameFailure
  ; Inputs: $FlowTaskRenameSource / $FlowTaskRenameTarget.
  ; Output: $FlowTaskRenameFailureReason.
  StrCpy $FlowTaskRenameFailureReason "in-use-or-access-denied"
  ${If} ${FileExists} "$FlowTaskRenameTarget"
    StrCpy $FlowTaskRenameFailureReason "target-file-exists"
    Return
  ${EndIf}
  ${If} ${FileExists} "$FlowTaskRenameTarget\*.*"
    StrCpy $FlowTaskRenameFailureReason "target-directory-exists"
    Return
  ${EndIf}
  ${IfNot} ${FileExists} "$FlowTaskRenameSource"
    ${IfNot} ${FileExists} "$FlowTaskRenameSource\*.*"
      StrCpy $FlowTaskRenameFailureReason "source-missing"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function FlowTaskCloseInstallDirExplorerWindows
  ; Explorer holds a handle to every directory it displays.  A window opened on
  ; a subdirectory of the installation (for example D:\FlowTask\resources)
  ; makes Windows refuse to rename the parent with ERROR_ACCESS_DENIED (5);
  ; NSIS Rename then leaves a stale GetLastError (80).  Close only windows
  ; located at or below the installation directory, never unrelated Explorer
  ; windows.  Output: $FlowTaskExplorerClosed = number of closed windows.
  Push $R0
  Push $R1
  StrCpy $FlowTaskExplorerClosed "0"
  StrCpy $R0 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ${IfNot} ${FileExists} "$R0"
    Pop $R1
    Pop $R0
    Return
  ${EndIf}
  ; Pass the path through the environment so spaces, quotes and non-ASCII
  ; characters cannot break the PowerShell command line.
  System::Call 'kernel32::SetEnvironmentVariable(t "FLOWTASK_UPDATE_ROOT", t "$FlowTaskOriginalInstallDir")'
  nsExec::Exec `"$R0" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='SilentlyContinue';$$r=$$env:FLOWTASK_UPDATE_ROOT.TrimEnd('\');$$n=0;try{$$s=New-Object -ComObject Shell.Application}catch{exit 0};foreach($$w in @($$s.Windows())){try{$$p=$$w.Document.Folder.Self.Path;if($$p){$$p=$$p.TrimEnd('\');if($$p -ieq $$r -or $$p.StartsWith($$r+'\',[StringComparison]::OrdinalIgnoreCase)){$$w.Quit();$$n++}}}catch{}};exit $$n"`
  Pop $R1
  ${If} $R1 != "0"
    StrCpy $FlowTaskExplorerClosed $R1
    ; Give Explorer a moment to release the directory handles before renaming.
    Sleep 500
  ${EndIf}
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
