; FlowTask NSIS uninstaller engine.
;
; The installed Windows uninstall entry points at the WPF front end
; (resources\FlowTaskUninstall.exe).  The WPF front end copies this engine to
; a temporary directory and runs it silently, so the engine can delete the
; original install directory (including itself) without leaving a locked file.
; This engine remains usable directly as the recovery entry.

Unicode true
RequestExecutionLevel user
SilentInstall silent
ShowInstDetails nevershow

!include "${__FILEDIR__}\generated\flowtask-build.nsh"
!addincludedir "${FLOWTASK_NSIS_TEMPLATES}"
!addincludedir "${FLOWTASK_NSIS_INCLUDE}"
!addplugindir /x86-unicode "${FLOWTASK_NSIS_PLUGINS}"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"
!include "StrFunc.nsh"
!include "x64.nsh"
!include "UAC.nsh"
!insertmacro FUNCTION_STRING_StrRep
!include "${__FILEDIR__}\flowtask-progress.nsh"
!include "${__FILEDIR__}\flowtask-safety.nsh"

Name "${FLOWTASK_UNINSTALL_PRODUCT_NAME} 卸载"
OutFile "${FLOWTASK_UNINSTALLER_ENGINE_OUT}"

Var installMode
Var installDir
Var shortcutName
Var oldDesktopLink
Var oldStartMenuLink
Var escapedDir

Function .onInit
  SetRegView 64
  Call FlowTaskInitProgress
  StrCpy $installMode ""
  StrCpy $installDir ""
  ${GetParameters} $R0
  ${GetOptions} $R0 "/allusers" $R1
  ${IfNot} ${Errors}
    StrCpy $installMode "all"
  ${Else}
    ${GetOptions} $R0 "/currentuser" $R1
    ${IfNot} ${Errors}
      StrCpy $installMode "CurrentUser"
    ${EndIf}
  ${EndIf}
  ${If} $installMode == ""
    ReadRegStr $R0 HKLM "Software\${FLOWTASK_UNINSTALL_APP_GUID}" InstallLocation
    ${If} $R0 != ""
      StrCpy $installMode "all"
    ${Else}
      ReadRegStr $R0 HKCU "Software\${FLOWTASK_UNINSTALL_APP_GUID}" InstallLocation
      ${If} $R0 != ""
        StrCpy $installMode "CurrentUser"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $installMode == "all"
    SetShellVarContext all
    ReadRegStr $installDir HKLM "Software\${FLOWTASK_UNINSTALL_APP_GUID}" InstallLocation
  ${Else}
    StrCpy $installMode "CurrentUser"
    SetShellVarContext current
    ReadRegStr $installDir HKCU "Software\${FLOWTASK_UNINSTALL_APP_GUID}" InstallLocation
  ${EndIf}
  ${If} $installDir == ""
    SetErrorLevel 5
    Quit
  ${EndIf}
  StrCpy $FlowTaskValidateCandidate "$installDir"
  Call FlowTaskIsSafeInstallDir
  ${If} $FlowTaskValidateResult != "1"
    SetErrorLevel 5
    Quit
  ${EndIf}
  Call FlowTaskHasOwnedInstallEvidence
  ${If} $FlowTaskValidateResult != "1"
    SetErrorLevel 5
    Quit
  ${EndIf}
  ${GetParameters} $R0
  ${GetOptions} $R0 "/fromtemp" $R1
  ${If} ${Errors}
    ${GetParameters} $R0
    ${GetOptions} $R0 "/S" $R1
    ${If} ${Errors}
      ; The WPF front end is the only public interactive uninstall surface.
      ; Delegating immediately also avoids holding a handle in the install
      ; directory while the front end cleans it.
      StrCpy $R2 "$installDir\resources\FlowTaskUninstall.exe"
      IfFileExists "$R2" 0 FlowTaskUninstallerFrontendMissing
      ${If} $installMode == "all"
        Exec '"$R2" /allusers'
      ${Else}
        Exec '"$R2" /currentuser'
      ${EndIf}
      SetErrorLevel 0
      Quit
      FlowTaskUninstallerFrontendMissing:
        MessageBox MB_OK|MB_ICONSTOP "未找到 FlowTask 卸载界面。请重新安装 FlowTask 以修复卸载入口。"
        SetErrorLevel 5
        Quit
    ${EndIf}
  ${EndIf}
  ${If} $installMode == "all"
    ${IfNot} ${UAC_IsAdmin}
      !insertmacro UAC_RunElevated
      ${If} $0 == 0
        ${If} $1 == 1
          SetErrorLevel $2
          Quit
        ${EndIf}
      ${ElseIf} $0 == 1223
        SetErrorLevel 1223
        Quit
      ${Else}
        SetErrorLevel 5
        Quit
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${GetParameters} $R0
  ${GetOptions} $R0 "/fromtemp" $R1
  ${If} ${Errors}
    ; The installed resources\FlowTaskUninstallEngine.exe is the .NET recovery
    ; launcher that migrates its running image.  A raw NSIS engine cannot rename
    ; its own locked image, so fail before mutating program files.
    SetErrorLevel 14
    Quit
  ${EndIf}
  ; Acquire the shared operation mutex only in the temp copy that performs the
  ; actual cleanup; the launcher parent stays alive while waiting for it.
  !insertmacro FlowTaskSingleInstance ${FLOWTASK_UNINSTALL_APP_GUID}
FunctionEnd

Function FlowTaskCleanupStalePrefix
  ; Input (pushed): leaf prefix.  Removes only direct siblings of the install
  ; directory whose names start with that private prefix.
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  ${GetParent} "$installDir" $R1
  FindFirst $R2 $R3 "$R1\$R0*"
  ${Do}
    ${If} $R3 == ""
      ${Break}
    ${EndIf}
    StrCpy $R4 "$R1\$R3"
    ${If} ${FileExists} "$R4\*.*"
      RMDir /r "$R4"
    ${EndIf}
    FindNext $R2 $R3
  ${Loop}
  FindClose $R2
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Section "FlowTaskUninstall"
  ; Capture shortcut names before the registry is removed.
  ReadRegStr $shortcutName SHELL_CONTEXT "Software\${FLOWTASK_UNINSTALL_APP_GUID}" ShortcutName
  ${If} $shortcutName == ""
    StrCpy $shortcutName "${FLOWTASK_UNINSTALL_PRODUCT_FILENAME}"
  ${EndIf}
  StrCpy $oldDesktopLink "$DESKTOP\$shortcutName.lnk"
  StrCpy $oldStartMenuLink "$SMPROGRAMS\$shortcutName.lnk"

  ; Shared operation marker: the app refuses to open the database/backend
  ; while this file exists.  It is removed only after verified cleanup.
  FileOpen $R0 "$FlowTaskStateDir\uninstall.active" w
  ${If} $R0 != ""
    FileWrite $R0 "FTUNINSTALL1$\r$\n"
    FileWrite $R0 "$installDir$\r$\n"
    FileWrite $R0 "${FLOWTASK_UNINSTALL_VERSION}$\r$\n"
    FileClose $R0
  ${EndIf}
  !insertmacro FlowTaskProgress "prepare" "uninstall-validated"

  !insertmacro FlowTaskProgress "stop" "stop-app-and-bridge"
  ; Ask MCP stdio bridges (which run the app executable with
  ; ELECTRON_RUN_AS_NODE) to exit before force-stopping leftovers.
  System::Call 'kernel32::GetCurrentProcessId() i.R0'
  FileOpen $R4 "$LOCALAPPDATA\flowtask-installer-stop.pid" w
  ${If} $R4 != ""
    FileWrite $R4 "$R0"
    FileClose $R4
  ${EndIf}
  Sleep 700
  ; Stop the app and every MCP stdio bridge rooted in the install directory.
  ; The path is single-quote escaped for the PowerShell literal.
  ${StrRep} $escapedDir "$installDir" "'" "''"
  StrCpy $R1 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith('"$escapedDir"', [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
  nsExec::Exec '$R1'
  Pop $R2
  Sleep 800

  !insertmacro FlowTaskProgress "remove" "remove-program-files"
  SetOutPath $TEMP
  ClearErrors
  RMDir /r "$installDir"
  IfFileExists "$installDir\*.*" 0 FlowTaskUninstallFilesGone
    SetErrorLevel 6
    Goto FlowTaskUninstallSectionDone
  FlowTaskUninstallFilesGone:
    Push "FlowTaskUpdateStaging-"
    Call FlowTaskCleanupStalePrefix
    Push "FlowTaskUpdateBackup-"
    Call FlowTaskCleanupStalePrefix
    Push "FlowTaskUpdateRegistry-"
    Call FlowTaskCleanupStalePrefix

  !insertmacro FlowTaskProgress "cleanup" "cleanup-shortcuts-and-registry"
  Delete "$oldDesktopLink"
  Delete "$oldStartMenuLink"
  RMDir "$SMPROGRAMS\${FLOWTASK_UNINSTALL_PRODUCT_FILENAME}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.flowtask.desktop"
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "com.flowtask.desktop"
  DeleteRegKey SHELL_CONTEXT "Software\Microsoft\Windows\CurrentVersion\Uninstall\${FLOWTASK_UNINSTALL_APP_KEY}"
  DeleteRegKey SHELL_CONTEXT "Software\${FLOWTASK_UNINSTALL_APP_GUID}"
  Delete "$FlowTaskStateDir\uninstall.active"
  !insertmacro FlowTaskProgress "finish" "complete"
  FlowTaskUninstallSectionDone:
    Delete "$LOCALAPPDATA\flowtask-installer-stop.pid"
SectionEnd
