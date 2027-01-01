; FlowTask installer hooks.
;
; MCP stdio clients keep a FlowTask executable alive as their Node runtime.
; The installer's stock process check treats every executable below $INSTDIR
; as the running app.  Before that check, tell bridges to end themselves so
; the executable is unlocked even when an MCP client owns the bridge.
!include "getProcessInfo.nsh"
Var pid

!macro FlowTaskWriteInstallerStopMarker
  System::Call 'kernel32::GetCurrentProcessId() i.R0'
  StrCpy $pid $R0
  FileOpen $9 "$LOCALAPPDATA\flowtask-installer-stop.pid" w
  ${If} $9 != ""
    FileWrite $9 "$pid"
    FileClose $9
  ${Else}
    DetailPrint "FlowTask: failed to write MCP installer stop marker"
  ${EndIf}
!macroend

; Installers up to 2.3.1 do not poll the stop marker.  Their MCP clients may
; immediately respawn the bridge after it is killed, so temporarily turn the
; bridge entry into a tiny guard script: while the installer PID is alive it
; exits immediately; after cancellation or a failed install it requires the
; original script unchanged.  The new installer later replaces index.cjs and
; removes the backup in customInstall.
!macro FlowTaskArmBridgeUpdateStub
  ${If} ${FileExists} "$INSTDIR\resources\mcp-stdio\index.cjs"
    ${IfNot} ${FileExists} "$INSTDIR\resources\mcp-stdio\index.cjs.flowtask-old"
      Rename "$INSTDIR\resources\mcp-stdio\index.cjs" "$INSTDIR\resources\mcp-stdio\index.cjs.flowtask-old"
    ${EndIf}
    FileOpen $9 "$INSTDIR\resources\mcp-stdio\index.cjs" w
    ${If} $9 != ""
      FileWrite $9 "const fs=require('fs'),path=require('path'),os=require('os');$\r$\n"
      FileWrite $9 "const marker=path.join(process.env.LOCALAPPDATA||os.tmpdir(),'flowtask-installer-stop.pid');$\r$\n"
      FileWrite $9 "let stop=false;$\r$\n"
      FileWrite $9 "try{const pid=Number(fs.readFileSync(marker,'utf8').trim());if(pid>0){try{process.kill(pid,0);stop=true}catch(e){if(e&&e.code==='EPERM')stop=true}}}catch(e){}$\r$\n"
      FileWrite $9 "if(!stop)require('./index.cjs.flowtask-old');$\r$\n"
      FileClose $9
    ${EndIf}
  ${EndIf}
!macroend

!macro customCheckAppRunning
  ; A killed installer can leave only the held executable behind.  Restore it
  ; before validating/stopping the app so repair and the next update recover.
  StrCpy $FlowTaskRestoreExecutableDir "$INSTDIR"
  Call FlowTaskRestoreHeldAppExecutable
  ; FlowTask in-place update: validate the existing installation, check disk
  ; space/permissions, write the update marker and perform the 2.7.3+ ready
  ; handshake before stopping the app or touching program files.
  ${GetParameters} $R0
  ${GetOptions} $R0 "/update" $R1
  ${IfNot} ${Errors}
    Call FlowTaskUpdatePrepare
  ${EndIf}
  ${If} $FlowTaskUpdateMode == "1"
    !insertmacro FlowTaskProgress "stop" "stop-app-and-bridge"
  ${EndIf}
  !insertmacro FlowTaskWriteInstallerStopMarker
  ; The bridge polls every 250ms.  Give it two cycles before falling back
  ; to electron-builder's existing process kill / retry flow.
  Sleep 600
  !insertmacro FlowTaskArmBridgeUpdateStub
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${If} $FlowTaskUpdateMode == "1"
    ; DSH and other MCP clients reconnect by launching FlowTask.exe again.
    ; Make the executable unavailable before the stock process check so a
    ; respawn cannot keep the install directory locked during extraction.
    Call FlowTaskHoldAppExecutable
    ${If} $FlowTaskHoldExecutableResult != "1"
      Call FlowTaskRollbackPreSwitch
      Delete "$LOCALAPPDATA\flowtask-installer-stop.pid"
      SetErrorLevel 6
      Quit
    ${EndIf}
  ${EndIf}
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro customInstall
  ${If} $FlowTaskUpdateMode == "1"
    Call FlowTaskUpdateFinish
    ${If} $FlowTaskFailureCode != 0
      SetErrorLevel $FlowTaskFailureCode
      Quit
    ${EndIf}
  ${Else}
    !insertmacro FlowTaskRegisterUninstaller
    Delete "$FlowTaskStateDir\uninstall.active"
    Delete "$FlowTaskStateDir\update.active"
    Delete "$FlowTaskStateDir\update.pending"
    ; A successful normal install also sweeps leftovers from an earlier
    ; interrupted or completed-and-unlaunched update.
    StrCpy $FlowTaskValidateInstallDir "$INSTDIR"
    StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateStaging-"
    Call FlowTaskCleanupStaleSiblings
    StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateBackup-"
    Call FlowTaskCleanupStaleSiblings
    StrCpy $FlowTaskValidatePrefix "FlowTaskUpdateRegistry-"
    Call FlowTaskCleanupStaleSiblings
  ${EndIf}
  ; 2.7.3 and earlier installed the NSIS engine at the installation root.  The
  ; 2.7.4 layout is resources\FlowTaskUninstallEngine.exe only.
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  Delete "$LOCALAPPDATA\flowtask-installer-stop.pid"
  Delete "$INSTDIR\resources\mcp-stdio\index.cjs.flowtask-old"
!macroend

!macro customInit
  StrCpy $FlowTaskUpdateMode "0"
  Call FlowTaskInitProgress
!macroend

!macro customUnInstall
  Delete "$LOCALAPPDATA\flowtask-installer-stop.pid"
  Delete "$INSTDIR\resources\mcp-stdio\index.cjs.flowtask-old"
  ; electron-builder/Electron registers the login item under the app id.
  ; Remove only this app's own value; never touch other startup entries.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.flowtask.desktop"
!macroend
