# Otwiera program od razu; buduje tylko wtedy, gdy kod zmienil sie od ostatniego budowania.
# Tylko znaki ASCII: Windows PowerShell 5.1 czyta pliki bez BOM jako ANSI.
Set-Location $PSScriptRoot
# po aktualizacji: dzialajacego programu nie da sie podmienic, wiec czekamy, az sie zamknie
if ($args[0] -eq '-Wait') { Wait-Process -Id $args[1] -Timeout 30 -ErrorAction SilentlyContinue }
$exe = "src-tauri\target\release\koordo.exe"
$stamp = "src-tauri\target\release\koordo.built"

$sources = @(Get-ChildItem src, src-tauri\src, src-tauri\capabilities, src-tauri\icons -Recurse -File) +
    (Get-Item index.html, package-lock.json, vite.config.ts, src-tauri\Cargo.toml, src-tauri\tauri.conf.json)
$newest = ($sources | Measure-Object LastWriteTimeUtc -Maximum).Maximum

if (-not (Test-Path $exe) -or -not (Test-Path $stamp) -or (Get-Item $stamp).LastWriteTimeUtc -lt $newest) {
    Write-Host "Building (a few minutes the first time)..." -ForegroundColor Cyan
    $lock = (Get-Item package-lock.json).LastWriteTimeUtc
    if (-not (Test-Path node_modules) -or -not (Test-Path $stamp) -or (Get-Item $stamp).LastWriteTimeUtc -lt $lock) { npm.cmd ci } else { $global:LASTEXITCODE = 0 }
    # npm.cmd, bo przez npm.ps1 PowerShell gubi "--" i npm 12 odrzuca --no-bundle
    if ($LASTEXITCODE -eq 0) { npm.cmd run tauri build -- --no-bundle }
    if ($LASTEXITCODE -ne 0) {
        # przy aktualizacji otwieramy poprzednia wersje, zeby program nie zniknal; blad zostaje w tym oknie
        if ($args[0] -eq '-Wait' -and (Test-Path $exe)) { Start-Process $exe -WorkingDirectory $PSScriptRoot }
        exit 1
    }
    Set-Content $stamp ""
}
Start-Process $exe -WorkingDirectory $PSScriptRoot
