; Shared path-safety helpers for the FlowTask NSIS installer/update/uninstaller.
;
; Registry values are user-writable.  Before recursively deleting or renaming an
; installation directory, both the WPF front ends and the NSIS engine reject
; drive roots, traversal text, protected system folders, and directories that
; contain unrelated files without any FlowTask ownership evidence.

Var FlowTaskValidateCandidate
Var FlowTaskValidateResult

Function FlowTaskDirectoryExists
  ; Input: $FlowTaskValidateCandidate. Output: $FlowTaskValidateResult = 1/0.
  Push $R0
  Push $R1
  StrCpy $FlowTaskValidateResult "0"
  System::Call 'kernel32::GetFileAttributes(t "$FlowTaskValidateCandidate") i.R0'
  IntOp $R1 $R0 & 0x10
  ${If} $R0 != -1
  ${AndIf} $R1 != 0
    StrCpy $FlowTaskValidateResult "1"
  ${EndIf}
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskIsSafeInstallDir
  ; Input: $FlowTaskValidateCandidate. Output: $FlowTaskValidateResult = 1/0.
  ; Requires a local drive path (X:\...), no traversal segments, not a drive
  ; root, and not a protected Windows top-level folder.
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  StrCpy $FlowTaskValidateResult "0"
  StrCpy $R5 $FlowTaskValidateCandidate
  StrLen $R0 $R5
  ${If} $R0 < 4
    Goto FlowTaskSafeInstallDone
  ${EndIf}
  StrCpy $R1 $R5 1 1
  StrCpy $R2 $R5 1 2
  ${If} $R1 != ":"
  ${OrIf} $R2 != "\"
    Goto FlowTaskSafeInstallDone
  ${EndIf}
  StrCpy $R3 0
  ${Do}
    ${If} $R3 >= $R0
      ${Break}
    ${EndIf}
    StrCpy $R4 $R5 2 $R3
    ${If} $R4 == ".."
      Goto FlowTaskSafeInstallDone
    ${EndIf}
    IntOp $R3 $R3 + 1
  ${Loop}
  IntOp $R3 $R0 - 1
  StrCpy $R4 $R5 1 $R3
  ${If} $R4 == "\"
    IntOp $R0 $R0 - 1
    StrCpy $R5 $R5 $R0
  ${EndIf}
  ${If} $R0 < 4
    Goto FlowTaskSafeInstallDone
  ${EndIf}
  ${GetFileName} "$R5" $R1
  ${If} $R1 == ""
    Goto FlowTaskSafeInstallDone
  ${EndIf}
  StrCmp $R1 "Windows" FlowTaskSafeInstallDone
  StrCmp $R1 "Program Files" FlowTaskSafeInstallDone
  StrCmp $R1 "Program Files (x86)" FlowTaskSafeInstallDone
  StrCmp $R1 "ProgramData" FlowTaskSafeInstallDone
  StrCmp $R1 "Users" FlowTaskSafeInstallDone
  StrCmp $R1 "System Volume Information" FlowTaskSafeInstallDone
  StrCmp $R1 "$$Recycle.Bin" FlowTaskSafeInstallDone
  StrCmp $R1 "Recovery" FlowTaskSafeInstallDone
  StrCmp $R1 "Boot" FlowTaskSafeInstallDone
  StrCmp $R1 "EFI" FlowTaskSafeInstallDone
  StrCpy $FlowTaskValidateResult "1"
  FlowTaskSafeInstallDone:
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskHasOwnedInstallEvidence
  ; Input: $FlowTaskValidateCandidate. Output: $FlowTaskValidateResult = 1 when
  ; the directory is missing/empty, contains a known FlowTask artifact, or the
  ; active uninstall marker proves this installation is ours.  This prevents a
  ; tampered registry value from deleting an unrelated user directory.
  Push $R0
  Push $R1
  Push $R2
  StrCpy $FlowTaskValidateResult "0"
  StrCpy $R1 $FlowTaskValidateCandidate
  Call FlowTaskDirectoryExists
  ${If} $FlowTaskValidateResult != "1"
    StrCpy $FlowTaskValidateResult "1"
    Goto FlowTaskOwnedEvidenceDone
  ${EndIf}
  IfFileExists "$R1\${FLOWTASK_UNINSTALL_EXECUTABLE_FILENAME}" FlowTaskOwnedEvidenceYes
  IfFileExists "$R1\resources\FlowTaskUninstall.exe" FlowTaskOwnedEvidenceYes
  IfFileExists "$R1\resources\FlowTaskUninstallEngine.exe" FlowTaskOwnedEvidenceYes
  IfFileExists "$R1\Uninstall ${FLOWTASK_UNINSTALL_PRODUCT_FILENAME}.exe" FlowTaskOwnedEvidenceYes
  IfFileExists "$R1\resources\app.asar" FlowTaskOwnedEvidenceYes
  IfFileExists "$R1\resources\update-manifest.txt" FlowTaskOwnedEvidenceYes
  IfFileExists "$FlowTaskStateDir\uninstall.active" FlowTaskOwnedEvidenceYes
  ; Empty directories are safe to treat as a broken installation shell.
  FindFirst $R0 $R2 "$R1\*.*"
  ${Do}
    ${If} $R2 == ""
      FindClose $R0
      StrCpy $FlowTaskValidateResult "1"
      Goto FlowTaskOwnedEvidenceDone
    ${EndIf}
    ${If} $R2 != "."
    ${AndIf} $R2 != ".."
      FindClose $R0
      Goto FlowTaskOwnedEvidenceDone
    ${EndIf}
    FindNext $R0 $R2
  ${Loop}
  FlowTaskOwnedEvidenceYes:
    StrCpy $FlowTaskValidateResult "1"
  FlowTaskOwnedEvidenceDone:
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd
