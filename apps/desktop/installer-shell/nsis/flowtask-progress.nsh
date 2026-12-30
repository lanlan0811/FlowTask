; FlowTask session-isolated local progress channel.
;
; The WPF shell generates a random 32-hex session id, creates the matching
; events file and passes only the id to the inner engine.  Events contain no
; secrets and never leave the local machine.  If the file cannot be opened the
; engine keeps running: progress is diagnostic, the real exit code is the
; source of truth.

Var FlowTaskProgressSession
Var FlowTaskProgressPath
Var FlowTaskProgressEnabled
Var FlowTaskProgressStage
Var FlowTaskProgressAction
Var FlowTaskProgressDone
Var FlowTaskProgressTotal
Var FlowTaskStateDir

!macro FlowTaskSingleInstance MUTEX_GUID
  ; Single operation mutex shared by installer and uninstaller engine.  The
  ; stock macro only calls Abort (which can surface as success), so this
  ; template reports a real non-zero exit code instead.
  System::Call 'kernel32::CreateMutex(p 0, i 1, t "FlowTask-${MUTEX_GUID}") p .R0 ?e'
  Pop $R1
  ${If} $R1 == 183
    SetErrorLevel 13
    Quit
  ${EndIf}
!macroend

Function FlowTaskInitProgress
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  StrCpy $FlowTaskProgressEnabled "0"
  StrCpy $FlowTaskProgressSession ""
  StrCpy $FlowTaskProgressPath ""
  ReadEnvStr $R0 "LOCALAPPDATA"
  ${If} $R0 == ""
    StrCpy $R0 "$TEMP"
  ${EndIf}
  StrCpy $FlowTaskStateDir "$R0\FlowTaskInstaller\state"
  CreateDirectory "$R0\FlowTaskInstaller"
  CreateDirectory "$R0\FlowTaskInstaller\progress"
  CreateDirectory "$FlowTaskStateDir"
  ${GetParameters} $R1
  ${GetOptions} $R1 "/flowtaskprogress=" $R2
  ${IfNot} ${Errors}
    StrLen $R1 $R2
    ${If} $R1 == 32
      ; The session becomes a file name, so only 32 hexadecimal characters are
      ; accepted; anything else is treated as no progress channel.
      StrCpy $R3 "1"
      StrCpy $R4 0
      ${Do}
        ${If} $R4 >= 32
          ${Break}
        ${EndIf}
        StrCpy $R5 $R2 1 $R4
        ${If} $R5 == "0"
        ${OrIf} $R5 == "1"
        ${OrIf} $R5 == "2"
        ${OrIf} $R5 == "3"
        ${OrIf} $R5 == "4"
        ${OrIf} $R5 == "5"
        ${OrIf} $R5 == "6"
        ${OrIf} $R5 == "7"
        ${OrIf} $R5 == "8"
        ${OrIf} $R5 == "9"
        ${OrIf} $R5 == "a"
        ${OrIf} $R5 == "b"
        ${OrIf} $R5 == "c"
        ${OrIf} $R5 == "d"
        ${OrIf} $R5 == "e"
        ${OrIf} $R5 == "f"
        ${OrIf} $R5 == "A"
        ${OrIf} $R5 == "B"
        ${OrIf} $R5 == "C"
        ${OrIf} $R5 == "D"
        ${OrIf} $R5 == "E"
        ${OrIf} $R5 == "F"
        ${Else}
          StrCpy $R3 "0"
          ${Break}
        ${EndIf}
        IntOp $R4 $R4 + 1
      ${Loop}
      ${If} $R3 == "1"
        StrCpy $FlowTaskProgressSession $R2
        StrCpy $FlowTaskProgressPath "$R0\FlowTaskInstaller\progress\$R2.events"
        StrCpy $FlowTaskProgressEnabled "1"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function FlowTaskWriteProgress
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  ${If} $FlowTaskProgressEnabled == "1"
    FileOpen $R0 "$FlowTaskProgressPath" a
    ${If} $R0 != ""
      FileSeek $R0 0 END
      StrCpy $R1 "$FlowTaskProgressDone"
      StrCpy $R2 "$FlowTaskProgressTotal"
      FileWrite $R0 "FT1|$FlowTaskProgressSession|$FlowTaskProgressStage|$FlowTaskProgressAction|$R1|$R2|0$\r$\n"
      FileClose $R0
    ${EndIf}
  ${EndIf}
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

!macro FlowTaskProgress STAGE ACTION
  StrCpy $FlowTaskProgressStage "${STAGE}"
  StrCpy $FlowTaskProgressAction "${ACTION}"
  StrCpy $FlowTaskProgressDone ""
  StrCpy $FlowTaskProgressTotal ""
  Call FlowTaskWriteProgress
!macroend

!macro FlowTaskProgressCount STAGE ACTION DONE TOTAL
  StrCpy $FlowTaskProgressStage "${STAGE}"
  StrCpy $FlowTaskProgressAction "${ACTION}"
  StrCpy $FlowTaskProgressDone "${DONE}"
  StrCpy $FlowTaskProgressTotal "${TOTAL}"
  Call FlowTaskWriteProgress
!macroend
