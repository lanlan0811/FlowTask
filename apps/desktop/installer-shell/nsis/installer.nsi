; FlowTask locked NSIS template, based on electron-builder 26.18.0
; templates/nsis/installer.nsi.  The vendored copy is deliberately kept in
; this repository so an electron-builder upgrade cannot silently change the
; in-place update transaction.  node_modules is never modified.
!include "${PROJECT_DIR}\installer-shell\nsis\generated\flowtask-build.nsh"
!addincludedir "${FLOWTASK_NSIS_TEMPLATES}"
!addincludedir "${FLOWTASK_NSIS_INCLUDE}"
!addincludedir "${FLOWTASK_NSIS_DIR}\include"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"
!include "${FLOWTASK_NSIS_TEMPLATES}\common.nsh"
Var appExe
Var newStartMenuLink
Var oldStartMenuLink
Var newDesktopLink
Var oldDesktopLink
Var oldShortcutName
Var oldMenuDirectory
!define MUI_CUSTOMFUNCTION_ABORT "FlowTaskOnUserAbort"
!include "MUI2.nsh"
!include "${FLOWTASK_NSIS_TEMPLATES}\multiUser.nsh"
!include "${FLOWTASK_NSIS_TEMPLATES}\include\allowOnlyOneInstallerInstance.nsh"
!include "${FLOWTASK_NSIS_DIR}\flowtask-progress.nsh"
!include "${FLOWTASK_NSIS_DIR}\include\installer.nsh"
Var /GLOBAL keepShortcuts
!include "${FLOWTASK_NSIS_DIR}\flowtask-update.nsh"

!ifdef BUILD_UNINSTALLER
  !ifmacrodef customUnInstallSection
    !define MUI_COMPONENTSPAGE_NODESC
    !insertmacro MUI_UNPAGE_COMPONENTS
  !endif
!endif

!ifdef INSTALL_MODE_PER_ALL_USERS
  !ifdef BUILD_UNINSTALLER
    RequestExecutionLevel user
  !else
    RequestExecutionLevel admin
  !endif
!else
  RequestExecutionLevel user
!endif

!ifdef BUILD_UNINSTALLER
  SilentInstall silent
!else
  Var launchLink
!endif

!ifdef ONE_CLICK
  !include "oneClick.nsh"
!else
  !include "${FLOWTASK_NSIS_TEMPLATES}\assistedInstaller.nsh"
!endif

!insertmacro addLangs

!ifmacrodef customHeader
  !insertmacro customHeader
!endif

Function .onInit
  Call setInstallSectionSpaceRequired

  ; Record whether the default target directory existed before the stock
  ; template creates $INSTDIR.  initMultiUser can later resolve a registered
  ; custom location; that different path is refreshed below before use.
  Call FlowTaskRecordInitialInstallDirPresence
  SetOutPath $INSTDIR
  ${LogSet} on

  !ifmacrodef preInit
    !insertmacro preInit
  !endif

  !ifdef DISPLAY_LANG_SELECTOR
    !insertmacro MUI_LANGDLL_DISPLAY
  !endif

  !ifdef BUILD_UNINSTALLER
    WriteUninstaller "${UNINSTALLER_OUT_FILE}"
    !insertmacro quitSuccess
  !else
    !insertmacro check64BitAndSetRegView

    !ifdef ONE_CLICK
      !insertmacro FlowTaskSingleInstance ${APP_GUID}
    !else
      ${IfNot} ${UAC_IsInnerInstance}
        !insertmacro FlowTaskSingleInstance ${APP_GUID}
      ${EndIf}
    !endif

    !insertmacro initMultiUser
    Call FlowTaskRefreshInitialInstallDirPresence

    !ifmacrodef customInit
      !insertmacro customInit
    !endif

    !ifmacrodef addLicenseFiles
      InitPluginsDir
      !insertmacro addLicenseFiles
    !endif
  !endif
FunctionEnd

!ifndef BUILD_UNINSTALLER
  !include "${FLOWTASK_NSIS_TEMPLATES}\include\installUtil.nsh"
!endif

Section "install" INSTALL_SECTION_ID
  !ifndef BUILD_UNINSTALLER
    # If we're running a silent upgrade of a per-machine installation, elevate so extracting the new app will succeed.
    # For a non-silent install, the elevation will be triggered when the install mode is selected in the UI,
    # but that won't be executed when silent.
    !ifndef INSTALL_MODE_PER_ALL_USERS
      !ifndef ONE_CLICK
          ${if} $hasPerMachineInstallation == "1" # set in onInit by initMultiUser
          ${andIf} ${Silent}
            ${ifNot} ${UAC_IsAdmin}
              ShowWindow $HWNDPARENT ${SW_HIDE}
              !insertmacro UAC_RunElevated
              ${Switch} $0
                ${Case} 0
                  ${Break}
                ${Case} 1223 ;user aborted
                  ${Break}
                ${Default}
                  MessageBox mb_IconStop|mb_TopMost|mb_SetForeground "Unable to elevate, error $0"
                  SetErrorLevel 5
                  Quit
              ${EndSwitch}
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
            ${else}
              !insertmacro setInstallModePerAllUsers
            ${endIf}
          ${endIf}
      !endif
    !endif
    !include "${FLOWTASK_NSIS_DIR}\installSection.nsh"
  !endif
SectionEnd

Function setInstallSectionSpaceRequired
  !insertmacro setSpaceRequired ${INSTALL_SECTION_ID}
FunctionEnd

Function .onInstFailed
  ; Best-effort cleanup for aborts during extraction.  A hard process kill is
  ; recovered by FlowTaskRestoreHeldAppExecutable at the next installer start.
  ${If} $FlowTaskUpdateMode == "1"
    StrCpy $FlowTaskRestoreExecutableDir "$FlowTaskOriginalInstallDir"
    Call FlowTaskRestoreHeldAppExecutable
  ${EndIf}
FunctionEnd

Function FlowTaskOnUserAbort
  ${If} $FlowTaskUpdateMode == "1"
    StrCpy $FlowTaskRestoreExecutableDir "$FlowTaskOriginalInstallDir"
    Call FlowTaskRestoreHeldAppExecutable
  ${EndIf}
FunctionEnd

!ifdef BUILD_UNINSTALLER
  !include "uninstaller.nsh"
!endif
