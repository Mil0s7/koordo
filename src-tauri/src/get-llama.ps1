# Aktualizuje llama.cpp rozpakowane z oficjalnej paczki. Podmienia tylko pliki programu; modele i reszta folderu zostają.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$dir = $env:KOORDO_LLAMA_DIR
$tag = $env:KOORDO_LLAMA_TAG
$running = Get-Process | Where-Object { $_.Path -and (Split-Path $_.Path) -eq $dir }
if ($running) { throw ('Stop ' + $running[0].Name + ' first, then update.') }
# ten sam wariant co teraz: karta graficzna albo sam procesor
$kind = 'cpu'
foreach ($k in 'cuda', 'vulkan', 'sycl', 'hip', 'openvino') { if (Test-Path (Join-Path $dir "ggml-$k.dll")) { $kind = $k; break } }
$name = if ($kind -eq 'hip') { '(?:hip|rocm)' } else { $kind }
$assets = (Invoke-RestMethod "https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/$tag" -Headers @{ 'User-Agent' = 'Koordo' }).assets
$found = @($assets | Where-Object { $_.name -match "^llama-$tag-bin-win-$name(-radeon|-[0-9.]+)?-x64\.zip$" })
$cuda = ''
if ($kind -eq 'cuda') {
  $version = { [version]($_.name -replace '^.*-cuda-([0-9.]+)-x64\.zip$', '$1') }
  $found = @($found | Sort-Object $version)
  # sterownik karty obsługuje już tę CUDĘ, której biblioteki tu leżą; bez nich najstarsza działa na największej liczbie kart
  $same = @($found | Where-Object { Test-Path (Join-Path $dir ('cublas64_' + (& $version).Major + '.dll')) })
  if ($same) { $found = @($same[-1]) } elseif ($found) { $found = @($found[0]); $cuda = $found[0].name -replace '^llama-b\d+', 'cudart-llama' }
}
if (-not $found) { throw "llama.cpp $tag has no Windows package for $kind." }
$wanted = @($found[0]) + @($assets | Where-Object { $cuda -and $_.name -eq $cuda })
$work = Join-Path $env:TEMP ('koordo-llama-' + [guid]::NewGuid())
$new = Join-Path $work 'new'
$old = Join-Path $work 'old'
New-Item -ItemType Directory -Force $new, $old | Out-Null
$keep = $false
try {
  foreach ($asset in $wanted) {
    $zip = Join-Path $work $asset.name
    & (Join-Path $env:SystemRoot 'System32\curl.exe') -sSL --fail -o $zip $asset.browser_download_url
    if ($LASTEXITCODE -ne 0) { throw 'Could not download llama.cpp.' }
    if ('sha256:' + (Get-FileHash $zip -Algorithm SHA256).Hash -ne $asset.digest) { throw 'The downloaded llama.cpp package is damaged. Try again.' }
    & (Join-Path $env:SystemRoot 'System32\tar.exe') -xf $zip -C $new
    if ($LASTEXITCODE -ne 0) { throw 'Could not unpack llama.cpp.' }
  }
  $server = Get-ChildItem $new -Recurse -Filter 'llama-server.exe' | Select-Object -First 1
  if (-not $server) { throw 'The llama.cpp package has no llama-server.' }
  # nowy program musi się uruchomić, zanim ruszymy stary; wersję wypisuje na stderr, który przy Stop byłby błędem
  $ErrorActionPreference = 'Continue'
  & $server.FullName --version 2>$null | Out-Null
  $ErrorActionPreference = 'Stop'
  if ($LASTEXITCODE -ne 0) { throw 'The new llama-server does not start here.' }
  $files = @(Get-ChildItem $new -Recurse -File | Where-Object { $_.Extension -in '.exe', '.dll' })
  foreach ($file in $files) { $was = Join-Path $dir $file.Name; if (Test-Path $was) { Copy-Item $was $old } }
  try {
    foreach ($file in $files) { Copy-Item $file.FullName $dir -Force }
  } catch {
    $why = $_
    # poprzednia wersja wraca na miejsce; gdyby i to się nie udało, zostaje jej kopia
    $keep = $true
    Get-ChildItem $old -File | Copy-Item -Destination $dir -Force
    $keep = $false
    throw $why
  }
} finally {
  if (-not $keep) { Remove-Item -Recurse -Force $work }
}
