# Otwiera program od razu; buduje tylko wtedy, gdy kod zmienil sie od ostatniego budowania.
# Tylko znaki ASCII: Windows PowerShell 5.1 czyta pliki bez BOM jako ANSI.
Set-Location $PSScriptRoot
$exe = "src-tauri\target\release\mysl.exe"
$stamp = "src-tauri\target\release\mysl.built"

$sources = @(Get-ChildItem src, src-tauri\src, src-tauri\capabilities, src-tauri\icons -Recurse -File) +
    (Get-Item index.html, package-lock.json, vite.config.ts, src-tauri\Cargo.toml, src-tauri\tauri.conf.json)
$newest = ($sources | Measure-Object LastWriteTimeUtc -Maximum).Maximum

if (-not (Test-Path $exe) -or -not (Test-Path $stamp) -or (Get-Item $stamp).LastWriteTimeUtc -lt $newest) {
    Write-Host "Kod sie zmienil, buduje (okolo minuty)..." -ForegroundColor Cyan
    if (-not (Test-Path node_modules)) { npm install }
    npm run tauri build
    if ($LASTEXITCODE -ne 0) { exit 1 }
    Set-Content $stamp ""
}
Start-Process $exe -WorkingDirectory $PSScriptRoot
