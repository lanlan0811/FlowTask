; Installation-directory presence for the in-place update transaction.
;
; The stock NSIS template creates $INSTDIR before initMultiUser resolves a
; registered custom location.  Record the real initial state for that default
; path, then refresh it only when initMultiUser selected a different directory.
; This preserves the "missing default directory" repair path while correctly
; recognizing custom installations that must be renamed to a backup first.

Var FlowTaskInitialInstallDirCandidate
Var FlowTaskInitialInstallDirPresent

Function FlowTaskRecordInitialInstallDirPresence
  StrCpy $FlowTaskInitialInstallDirCandidate $INSTDIR
  StrCpy $FlowTaskValidateCandidate $INSTDIR
  Call FlowTaskDirectoryExists
  StrCpy $FlowTaskInitialInstallDirPresent $FlowTaskValidateResult
FunctionEnd

Function FlowTaskRefreshInitialInstallDirPresence
  ${If} $INSTDIR == $FlowTaskInitialInstallDirCandidate
    Return
  ${EndIf}
  StrCpy $FlowTaskInitialInstallDirCandidate $INSTDIR
  StrCpy $FlowTaskValidateCandidate $INSTDIR
  Call FlowTaskDirectoryExists
  StrCpy $FlowTaskInitialInstallDirPresent $FlowTaskValidateResult
FunctionEnd
