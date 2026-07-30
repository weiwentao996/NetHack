$ErrorActionPreference = "Stop"

$clientDirectory = Split-Path -Parent $PSScriptRoot
$sourceDirectory = (Resolve-Path (Join-Path $clientDirectory "..\..")).Path
$make = Get-Command mingw32-make -ErrorAction SilentlyContinue
if (-not $make) {
    throw "mingw32-make was not found. Install the MSYS2 UCRT64 GCC and make packages."
}

$compilerBin = Split-Path -Parent $make.Source
$msysRoot = Split-Path -Parent (Split-Path -Parent $compilerBin)
$usrBin = Join-Path $msysRoot "usr\bin"
$target = Join-Path $clientDirectory "engine\bin\windows-amd64\nhengine.exe"
$bash = Join-Path $usrBin "bash.exe"
if (-not (Test-Path -LiteralPath $bash)) {
    throw "MSYS2 bash was not found at $bash."
}

$env:NETHACK_SOURCE_DIRECTORY = $sourceDirectory
$env:NETHACK_CLIENT_DIRECTORY = $clientDirectory
$command = @'
set -eu
export PATH=/ucrt64/bin:/usr/bin:$PATH
SOURCE_DIR=$(cygpath -u "$NETHACK_SOURCE_DIRECTORY")
CLIENT_DIR=$(cygpath -u "$NETHACK_CLIENT_DIRECTORY")
cd "$SOURCE_DIR/src"
mingw32-make -f "$CLIENT_DIR/engine/windows/GNUmakefile" \
  GIT=1 DEBUGINFO=N USE_LUADLL=N SOUND_LIBRARIES= \
  ENGINE_TARGET="$CLIENT_DIR/engine/bin/windows-amd64/nhengine.exe" \
  companion-engine
'@
& $bash -lc $command
if ($LASTEXITCODE -ne 0) {
    throw "Windows structured engine build failed with exit code $LASTEXITCODE."
}

Write-Output "Structured NetHack engine built: $target"
