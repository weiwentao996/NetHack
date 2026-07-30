$ErrorActionPreference = "Stop"

$clientDirectory = Split-Path -Parent $PSScriptRoot
$sourceDirectory = (Resolve-Path (Join-Path $clientDirectory "..\..")).Path
$make = Get-Command mingw32-make -ErrorAction SilentlyContinue
if (-not $make) {
    throw "mingw32-make was not found. Install the MSYS2 UCRT64 GCC and make packages."
}

$compilerBin = Split-Path -Parent $make.Source
$msysRoot = Split-Path -Parent (Split-Path -Parent $compilerBin)
$bash = Join-Path $msysRoot "usr\bin\bash.exe"
if (-not (Test-Path -LiteralPath $bash)) {
    throw "MSYS2 bash was not found at $bash."
}

$targetParent = Join-Path $clientDirectory "game\windows-amd64"
$target = Join-Path $targetParent "nethackdir"
$expectedParent = [System.IO.Path]::GetFullPath((Join-Path $clientDirectory "game\windows-amd64"))
if ([System.IO.Path]::GetFullPath($targetParent) -ne $expectedParent) {
    throw "Unexpected managed game directory: $targetParent"
}

function Assert-ManagedChild([string]$path) {
    $fullPath = [System.IO.Path]::GetFullPath($path)
    $prefix = $expectedParent.TrimEnd('\') + '\'
    if (-not $fullPath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to modify a path outside the managed game directory: $fullPath"
    }
}

$env:NETHACK_SOURCE_DIRECTORY = $sourceDirectory
$command = @'
set -eu
export PATH=/ucrt64/bin:/usr/bin:$PATH
SOURCE_DIR=$(cygpath -u "$NETHACK_SOURCE_DIRECTORY")
NHLUA_HEADER="$SOURCE_DIR/include/nhlua.h"
if [ -f "$NHLUA_HEADER" ] && ! grep -q 'lauxlib.h' "$NHLUA_HEADER"; then
  rm -f "$NHLUA_HEADER"
fi
cd "$SOURCE_DIR/src"
mingw32-make -f ../sys/windows/GNUmakefile \
  GIT=1 DEBUGINFO=N USE_LUADLL=N SKIP_NETHACKW=Y OBJ=o/client-game \
  binary
'@
& $bash -lc $command
if ($LASTEXITCODE -ne 0) {
    throw "Windows NetHack runtime build failed with exit code $LASTEXITCODE."
}

$builtRuntime = Join-Path $sourceDirectory "binary"
foreach ($required in @("NetHack.exe", "sysconf.template", "nethackrc.template", "symbols.template")) {
    if (-not (Test-Path -LiteralPath (Join-Path $builtRuntime $required) -PathType Leaf)) {
        throw "Windows runtime is incomplete: missing $required."
    }
}
$dataFiles = @(Get-ChildItem -LiteralPath $builtRuntime -File | Where-Object { $_.Name -match '^nhdat\d*$' })
if ($dataFiles.Count -ne 1) {
    throw "Windows runtime is incomplete: expected exactly one nhdat data file, found $($dataFiles.Count)."
}

New-Item -ItemType Directory -Path $targetParent -Force | Out-Null
$staging = Join-Path $targetParent (".nethackdir-build-" + [guid]::NewGuid().ToString("N"))
$backup = Join-Path $targetParent (".nethackdir-backup-" + [guid]::NewGuid().ToString("N"))
Assert-ManagedChild $target
Assert-ManagedChild $staging
Assert-ManagedChild $backup
New-Item -ItemType Directory -Path $staging | Out-Null
$installed = $false
try {
    Copy-Item -Path (Join-Path $builtRuntime "*") -Destination $staging -Recurse -Force
    foreach ($name in @("save", "bones", "perm", "record", "logfile", "xlogfile", "livelog")) {
        $existing = Join-Path $target $name
        if (Test-Path -LiteralPath $existing) {
            Copy-Item -LiteralPath $existing -Destination $staging -Recurse -Force
        }
    }
    if (Test-Path -LiteralPath $target) {
        Move-Item -LiteralPath $target -Destination $backup
    }
    Move-Item -LiteralPath $staging -Destination $target
    $installed = $true
    if (Test-Path -LiteralPath $backup) {
        Remove-Item -LiteralPath $backup -Recurse -Force
    }
} finally {
    if (-not $installed -and (Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $target)) {
        Move-Item -LiteralPath $backup -Destination $target
    }
    if (Test-Path -LiteralPath $staging) {
        Remove-Item -LiteralPath $staging -Recurse -Force
    }
}

Write-Output "NetHack runtime is ready: $target"
