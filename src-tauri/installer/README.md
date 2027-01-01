# Koordo installer for Windows

Install the dependencies, then run in PowerShell from the project root:

```powershell
.\src-tauri\installer\build.ps1
.\node_modules\.bin\tauri.cmd build --config src-tauri/installer/windows.json
```

The script uses the .NET Framework compiler and WPF that ship with Windows x64. Tauri packs SetupUI.exe into the NSIS installer. Run both commands again after changing the XAML, the C# code or the icon.

The window follows the Windows display language: English, Polish or Spanish, with English for every other language. The texts are in Setup.cs.

## Preview without installing the app

Run these commands after Tauri has downloaded NSIS. If the NSIS version changes, adjust the path to makensis.exe.

```powershell
.\src-tauri\installer\build.ps1
& "$env:LOCALAPPDATA\tauri\NSIS-3.13\makensis.exe" src-tauri/installer/preview.nsi
.\src-tauri\target\setup\Preview.exe
```

The preview uses the same interface and simulates the installation steps. In the chosen test folder it creates the directories launch and shortcut, depending on what the user picked. Choose an empty folder for each new try, so the results do not mix.

## Checks before a release

- Check Tab, Enter, Escape, minimizing, and a folder with spaces and non-English characters. Check scaling at 100%, 150% and 200%, and all three languages.
- On a clean Windows system, install the package and check the shortcuts, launching, reinstalling while the app is running, and uninstalling.
- Check an update with /P /UPDATE /R and an installation with /S. Runs with parameters keep the standard NSIS behaviour.
- The percentages mark installation steps. NSIS signals copying, registration and success in a private temporary directory. Only success unlocks the shortcut and launch choices.
