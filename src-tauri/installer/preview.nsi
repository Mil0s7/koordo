Unicode true
RequestExecutionLevel user
!include LogicLib.nsh
!define TAURIDIR ".."
!include ui.nsh
OutFile "..\target\setup\Preview.exe"
Function .onInit
  StrCpy $INSTDIR "$EXEDIR\test folder\koordo"
  Call StartSetupUI
FunctionEnd
Section
  Sleep 700
  CreateDirectory "$PLUGINSDIR\copy"
  Sleep 1800
  CreateDirectory "$PLUGINSDIR\register"
  Sleep 600
SectionEnd
Function .onInstSuccess
  Call FinishSetupUI
FunctionEnd
Function CreateOrUpdateDesktopShortcut
  CreateDirectory "$INSTDIR\shortcut"
FunctionEnd
Function RunMainBinary
  CreateDirectory "$INSTDIR\launch"
FunctionEnd
