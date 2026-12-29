# Otwiera program od razu; buduje tylko wtedy, gdy kod zmienil sie od ostatniego budowania.
# Tylko znaki ASCII: Windows PowerShell 5.1 czyta pliki bez BOM jako ANSI.
Set-Location $PSScriptRoot
# po aktualizacji: dzialajacego programu nie da sie podmienic, wiec czekamy, az sie zamknie
if ($args[0] -eq '-Wait') { Wait-Process -Id $args[1] -Timeout 30 -ErrorAction SilentlyContinue }
$exe = "src-tauri\target\release\koordo.exe"
$stamp = "src-tauri\target\release\koordo.built"
# nvm 2 daje npm.exe zamiast npm.cmd; samo "npm" trafiloby na npm.ps1, ktory gubi "--"
$npm = (Get-Command npm.cmd, npm.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source

$frontend = @(Get-ChildItem src -Recurse -File) +
    (Get-Item index.html, package.json, package-lock.json, tsconfig.json, vite.config.ts)
$uiTime = ($frontend | Measure-Object LastWriteTimeUtc -Maximum).Maximum

function Build-KoordoFrontend {
    if (-not $npm) {
        Write-Host "npm not found. Install Node.js: https://nodejs.org" -ForegroundColor Red
        $global:LASTEXITCODE = 1
        return
    }
    $lock = (Get-Item package-lock.json).LastWriteTimeUtc
    if (-not (Test-Path node_modules\.package-lock.json) -or (Get-Item node_modules\.package-lock.json).LastWriteTimeUtc -lt $lock) {
        & $npm ci
        if ($LASTEXITCODE -ne 0) { return }
    }
    # Telefon korzysta z dist takze w trybie dev.
    if (-not (Test-Path dist\index.html) -or (Get-Item dist\index.html).LastWriteTimeUtc -lt $uiTime) {
        & $npm run build
    } else {
        $global:LASTEXITCODE = 0
        Write-Host "Frontend up to date (dist)." -ForegroundColor Green
    }
}

if ($args[0] -eq '-Dev') {
    Build-KoordoFrontend
    if ($LASTEXITCODE -ne 0 -or $args[1] -eq '-BuildOnly') { exit $LASTEXITCODE }
    & $npm run tauri dev
    exit $LASTEXITCODE
}

$sources = $frontend + @(Get-ChildItem src-tauri\src, src-tauri\capabilities, src-tauri\icons -Recurse -File) +
    (Get-Item start.ps1, src-tauri\Cargo.toml, src-tauri\Cargo.lock, src-tauri\build.rs, src-tauri\tauri.conf.json, src-tauri\local-build.json)
$newest = ($sources | Measure-Object LastWriteTimeUtc -Maximum).Maximum

if (-not (Test-Path $exe) -or -not (Test-Path $stamp) -or (Get-Item $stamp).LastWriteTimeUtc -lt $newest) {
    Write-Host "Building (a few minutes the first time)..." -ForegroundColor Cyan
    $started = [DateTime]::UtcNow
    Build-KoordoFrontend
    if ($LASTEXITCODE -eq 0) {
        $env:CARGO_PROFILE_RELEASE_INCREMENTAL = "true"
        & $npm run tauri build -- --no-bundle --config src-tauri/local-build.json
    }
    if ($LASTEXITCODE -ne 0) {
        # przy aktualizacji otwieramy poprzednia wersje, zeby program nie zniknal; blad zostaje w tym oknie
        if ($args[0] -eq '-Wait' -and (Test-Path $exe)) { Start-Process $exe -WorkingDirectory $PSScriptRoot }
        exit 1
    }
    Set-Content $stamp ""
    (Get-Item $stamp).LastWriteTimeUtc = $started
}
if ($args[0] -ne '-BuildOnly') { Start-Process $exe -WorkingDirectory $PSScriptRoot }
