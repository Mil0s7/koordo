; Tauri's x86-unicode NSIS host starts the .NET UI from its private plugin directory.
; Keep a process handle so closing the window can never leave setup polling forever.
Var SetupHandle

Function StartSetupUI
  InitPluginsDir
  File "/oname=$PLUGINSDIR\SetupUI.exe" "${TAURIDIR}\target\setup\SetupUI.exe"
  System::Call 'kernel32::GetCurrentProcessId() i .r0'
  System::Alloc 68
  Pop $1
  System::Call '*$1(i 68)'
  System::Alloc 16
  Pop $2
  System::Call 'kernel32::CreateProcessW(w "$PLUGINSDIR\SetupUI.exe", w `"$PLUGINSDIR\SetupUI.exe" $0 "$INSTDIR"`, p 0, p 0, i 0, i 0, p 0, w "$PLUGINSDIR", p r1, p r2) i .r3'
  System::Call '*$2(p .r4, p .r5)'
  System::Free $1
  System::Free $2
  StrCmp $3 0 fallback
  System::Call 'kernel32::CloseHandle(p r5)'
  StrCpy $SetupHandle $4
  waitForChoice:
    System::Call 'kernel32::WaitForSingleObject(p r4, i 100) i .r0'
    StrCmp $0 258 checkSelection
    System::Call 'kernel32::CloseHandle(p r4)'
    SetErrorLevel 1
    Quit
  checkSelection:
    IfFileExists "$PLUGINSDIR\ready.ini" 0 waitForChoice
    ReadINIStr $0 "$PLUGINSDIR\ready.ini" "setup" "folder"
    StrCmp $0 "" 0 install
    Abort
  install:
    StrCpy $INSTDIR $0
    SetSilent silent
  fallback:
FunctionEnd

Function FinishSetupUI
  CreateDirectory "$PLUGINSDIR\done"
  System::Call 'kernel32::WaitForSingleObject(p $SetupHandle, i -1)'
  System::Call 'kernel32::GetExitCodeProcess(p $SetupHandle, *i .r0)'
  System::Call 'kernel32::CloseHandle(p $SetupHandle)'
  ; Exit flags from Setup.cs: 2 launches Koordo, 4 creates the shortcut.
  StrCpy $R9 $0
  ${If} $R9 == 4
  ${OrIf} $R9 == 6
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}
  ${If} $R9 == 2
  ${OrIf} $R9 == 6
    Call RunMainBinary
  ${EndIf}
FunctionEnd

