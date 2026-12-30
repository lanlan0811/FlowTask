InitPluginsDir

${IfNot} ${Silent}
  SetDetailsPrint none
${endif}

StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"

# must be called before uninstallOldVersion
!insertmacro setLinkVars

; Updates validate and prepare first (`customCheckAppRunning` emits the stop
; phase after that), so report the stop phase here only for normal installs and
; migrations.
; The update mode flag is only set later, inside FlowTaskUpdatePrepare, so use
; the explicit /update switch (present for both the 2.7.3 handshake and the
; installer-detected legacy-client upgrade) to decide whether the stop phase
; is reported here or after validation in customCheckAppRunning.
${GetParameters} $R7
${GetOptions} $R7 "/update" $R8
${If} ${Errors}
  !insertmacro FlowTaskProgress "stop" "stop-app-and-bridge"
${EndIf}
!ifdef ONE_CLICK
  !ifdef HEADER_ICO
    File /oname=$PLUGINSDIR\installerHeaderico.ico "${HEADER_ICO}"
  !endif
  ${IfNot} ${Silent}
    !ifdef HEADER_ICO
      SpiderBanner::Show /MODERN /ICON "$PLUGINSDIR\installerHeaderico.ico"
    !else
      SpiderBanner::Show /MODERN
    !endif

    FindWindow $0 "#32770" "" $hwndparent
    FindWindow $0 "#32770" "" $hwndparent $0
    GetDlgItem $0 $0 1000
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(installing)"

    StrCpy $1 $hwndparent
		System::Call 'user32::ShutdownBlockReasonCreate(${SYSTYPE_PTR}r1, w "$(installing)")'
  ${endif}
  !insertmacro CHECK_APP_RUNNING
!else
  ${ifNot} ${UAC_IsInnerInstance}
    !insertmacro CHECK_APP_RUNNING
  ${endif}
!endif

; FlowTask in-place update: CHECK_APP_RUNNING above deliberately used the
; original $INSTDIR to find and stop the old app/MCP bridge.  Only after that
; point is $INSTDIR redirected to the same-volume staging directory.  The
; cleared UninstallString makes the stock uninstallOldVersion branch below a
; no-op, so the old uninstaller is never launched.
${If} $FlowTaskUpdateMode == "1"
  StrCpy $INSTDIR "$FlowTaskStagingDir"
${EndIf}

StrCpy $keepShortcuts "false"
!insertMacro setIsTryToKeepShortcuts
${if} $isTryToKeepShortcuts == "true"
  ReadRegStr $R1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts

  ${if} $R1 == "true"
  ${andIf} ${FileExists} "$appExe"
    StrCpy $keepShortcuts "true"
  ${endIf}
${endif}

!insertmacro uninstallOldVersion SHELL_CONTEXT
!insertmacro handleUninstallResult SHELL_CONTEXT

${if} $installMode == "all"
  ; In-place updates only replace the installation they validated.  Never let
  ; the stock per-machine upgrade path remove a different per-user install.
  ${If} $FlowTaskUpdateMode != "1"
    !insertmacro uninstallOldVersion HKEY_CURRENT_USER
    !insertmacro handleUninstallResult HKEY_CURRENT_USER
  ${EndIf}
${endIf}

SetOutPath $INSTDIR

${If} $FlowTaskUpdateMode == "1"
  !insertmacro FlowTaskProgress "stage" "extract-to-staging"
${Else}
  !insertmacro FlowTaskProgress "extract" "extract-payload"
${EndIf}

!ifdef UNINSTALLER_ICON
  File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
!endif

!insertmacro installApplicationFiles
${If} $FlowTaskUpdateMode == "1"
  !insertmacro FlowTaskProgress "stage" "extract-finished"
${Else}
  !insertmacro FlowTaskProgress "extract" "extract-finished"
${EndIf}
; During an in-place update this registration is temporary (the staging path)
; and is replaced after the directory switch; do not report the register phase
; before staging has been validated.
${If} $FlowTaskUpdateMode != "1"
  !insertmacro FlowTaskProgress "register" "register-and-shortcuts"
${EndIf}
!insertmacro registryAddInstallInfo
!insertmacro addStartMenuLink $keepShortcuts
!insertmacro addDesktopLink $keepShortcuts

${if} ${FileExists} "$newStartMenuLink"
  StrCpy $launchLink "$newStartMenuLink"
${else}
  StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
${endIf}

!ifmacrodef registerFileAssociations
  !insertmacro registerFileAssociations
!endif

!ifmacrodef customInstall
  !insertmacro customInstall
!endif

${If} $FlowTaskUpdateMode != "1"
  !insertmacro FlowTaskProgress "finish" "complete"
${EndIf}

!macro doStartApp
  # otherwise app window will be in background
  HideWindow
  !insertmacro StartApp
!macroend

!ifdef ONE_CLICK
  # https://github.com/electron-userland/electron-builder/pull/3093#issuecomment-403734568
  !ifdef RUN_AFTER_FINISH
    ${ifNot} ${Silent}
    ${orIf} ${isForceRun}
      !insertmacro doStartApp
    ${endIf}
  !else
    ${if} ${isForceRun}
      !insertmacro doStartApp
    ${endIf}
  !endif
  !insertmacro quitSuccess
!else
  # for assisted installer run only if silent, because assisted installer has run after finish option
  ${if} ${isForceRun}
  ${andIf} ${Silent}
    !insertmacro doStartApp
  ${endIf}
!endif
