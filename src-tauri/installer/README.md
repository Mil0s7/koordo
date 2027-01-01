# Koordo installer for Windows

Run in PowerShell from the project root after installing dependencies.

```powershell
.\src-tauri\installer\build.ps1
.\node_modules\.bin\tauri.cmd build --config src-tauri/installer/windows.json
```

The script uses the .NET Framework compiler and WPF that ship with Windows x64. Tauri adds SetupUI.exe to the NSIS package. Run both commands again after changing the XAML, the C# code or the icon.

## Preview without installing the app

Run these commands once Tauri has downloaded NSIS. If the NSIS version changes, adjust the path to makensis.exe.

```powershell
.\src-tauri\installer\build.ps1
& "$env:LOCALAPPDATA\tauri\NSIS-3.13\makensis.exe" src-tauri/installer/preview.nsi
.\src-tauri\target\setup\Preview.exe
```

The preview uses the same interface and simulates the installation steps. In the chosen test folder it creates the launch and shortcut directories, depending on what the user picked. Choose an empty folder for each new attempt to tell the results apart.

## Check before release

- The window texts are in Polish only. Add English and Spanish before this reaches `main`.
- Check Tab, Enter, Escape, minimizing, and choosing a folder with spaces and Polish characters. Check scaling at 100%, 150% and 200%.
- On a clean Windows system, install the package, then check the shortcuts, launching, reinstalling while the app is running, and uninstalling.
- Check an update with /P /UPDATE /R and an installation with /S. Calls with parameters keep the standard NSIS behavior.
- The percentages mark installation stages. NSIS signals copying, registration and success through a private temporary directory. Only success unlocks the shortcut option and launching.
