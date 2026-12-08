# Tryb dev jak "npm run dev": zapisujesz plik, program buduje sie i otwiera od nowa.
# Stare okno zamyka sie dopiero po udanym budowaniu, wiec blad w kodzie go nie gasi.
# Tylko znaki ASCII: Windows PowerShell 5.1 czyta pliki bez BOM jako ANSI.
Set-Location $PSScriptRoot

# Uruchamiamy kopie, bo dzialajacego .exe cargo nie moze nadpisac.
$built = "target\debug\mysl.exe"
$copy = "target\dev\mysl-dev.exe"
$app = $null

function Get-Stamp {
    $files = @(Get-ChildItem src -Recurse -File) + (Get-Item Cargo.toml)
    ($files | ForEach-Object { "$($_.FullName)|$($_.LastWriteTimeUtc.Ticks)" }) -join ";"
}

function Stop-App {
    if ($script:app -and -not $script:app.HasExited) {
        $script:app.Kill()
        $script:app.WaitForExit()
    }
}

try {
    $last = ""
    while ($true) {
        $now = Get-Stamp
        if ($now -ne $last) {
            $last = $now
            Write-Host "`n[dev] buduje..." -ForegroundColor Cyan
            cargo build
            if ($LASTEXITCODE -eq 0) {
                Stop-App
                New-Item -ItemType Directory -Force target\dev | Out-Null
                Copy-Item $built $copy -Force
                $app = Start-Process $copy -WorkingDirectory $PSScriptRoot -PassThru
                Write-Host "[dev] dziala. Zapisz plik, zeby przeladowac. Ctrl+C konczy." -ForegroundColor Green
            } else {
                Write-Host "[dev] blad kompilacji, popraw i zapisz." -ForegroundColor Red
            }
        }
        Start-Sleep -Milliseconds 500
    }
} finally {
    Stop-App
}
