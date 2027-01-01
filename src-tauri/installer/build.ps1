$ErrorActionPreference = 'Stop'
$runtime = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$out = New-Item -ItemType Directory -Force "$PSScriptRoot\..\target\setup"
Push-Location $PSScriptRoot
try {
    & "$runtime\csc.exe" /nologo /target:winexe /optimize+ /codepage:65001 `
        "/lib:$runtime\WPF" /reference:WindowsBase.dll,PresentationCore.dll,PresentationFramework.dll,System.Xaml.dll,System.Windows.Forms.dll `
        /win32icon:..\icons\icon.ico /resource:..\icons\icon.png,logo /resource:Setup.xaml,view `
        "/out:$out\SetupUI.exe" Setup.cs
    if ($LASTEXITCODE) { throw 'SetupUI compilation failed' }
} finally {
    Pop-Location
}
