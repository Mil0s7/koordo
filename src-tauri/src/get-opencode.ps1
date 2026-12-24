$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$arch = if ($env:PROCESSOR_IDENTIFIER -like 'ARM*') { 'arm64' } else { 'x64-baseline' }
$dist = (Invoke-RestMethod ('https://registry.npmjs.org/@opencode/cli-windows-' + $arch + '/latest')).dist
$work = Join-Path $env:TEMP ('koordo-opencode-' + [guid]::NewGuid())
$bin = Join-Path $env:USERPROFILE '.opencode\bin'
New-Item -ItemType Directory -Force $work, $bin | Out-Null
try {
  $file = Join-Path $work 'opencode.tgz'
  Invoke-WebRequest -UseBasicParsing $dist.tarball -OutFile $file
  $stream = [IO.File]::OpenRead($file)
  try { $sum = 'sha512-' + [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash($stream)) } finally { $stream.Close() }
  if ($sum -cne $dist.integrity) { throw 'The downloaded OpenCode package is damaged. Try again.' }
  & (Join-Path $env:SystemRoot 'System32\tar.exe') -xzf $file -C $work
  if ($LASTEXITCODE -ne 0) { throw 'Could not unpack OpenCode.' }
  Copy-Item (Join-Path $work 'package\bin\opencode.exe') $bin -Force
} finally {
  Remove-Item -Recurse -Force $work
}
