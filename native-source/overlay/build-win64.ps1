#Requires -Version 7.0
<#
    From a fresh checkout: pwsh -File .\build-win64.ps1 -Bootstrap -GgmlDir <dir>
    Rebuild offline:      pwsh -File .\build-win64.ps1

    GgmlDir must contain the Win64 CPU/Vulkan modules matching ggml.sha256.
    This script never imports the vendor transcribe.dll. Build products,
    compiler, downloads and scratch files stay under build-local/.
#>
[CmdletBinding()]
param(
    [string]$GgmlDir,
    [switch]$Bootstrap,
    [ValidateRange(1,64)][int]$Jobs = [Math]::Min([Environment]::ProcessorCount, 16)
)
$ErrorActionPreference = 'Stop'
$build = Join-Path $PSScriptRoot 'build-local'
$tools = Join-Path $build 'tools'
$bin = Join-Path $build 'bin'
$config = Join-Path $PSScriptRoot 'cmake\qvoice-win64'
$llvm = Join-Path $tools 'llvm-mingw-20261215-ucrt-x86_64\bin'
$cmake = Join-Path $tools 'cmake\data\bin\cmake.exe'
$ninja = Join-Path $tools 'ninja-1.13.0.data\scripts\ninja.exe'

function Get-LocalTool($exe, $url, $sha256) {
    if (Test-Path -LiteralPath $exe -PathType Leaf) { return }
    if (-not $Bootstrap) { throw "Missing $exe. Run with -Bootstrap to download pinned build tools." }
    $archive = Join-Path $tools (Split-Path -Leaf $url)
    if (-not (Test-Path -LiteralPath $archive -PathType Leaf) -or
        (Get-FileHash -LiteralPath $archive).Hash -ne $sha256) {
        curl.exe --fail --location --proto '=https' --proto-redir '=https' --retry 2 --max-time 600 -o $archive $url
        if ($LASTEXITCODE) { throw "Download failed: $url" }
    }
    if ((Get-FileHash -LiteralPath $archive).Hash -ne $sha256) { throw "Bad SHA256: $archive" }
    tar.exe -xf $archive -C $tools
    if ($LASTEXITCODE -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Extraction failed: $archive" }
}

New-Item -Type Directory -Path $tools,$bin,"$build\tmp" -Force | Out-Null
foreach ($entry in (Get-Content -LiteralPath "$config\ggml.sha256")) {
    if ($entry -notmatch '^([0-9a-f]{64})  (ggml[a-z0-9-]*\.dll)$') { throw "Bad entry: $entry" }
    $digest, $file = $Matches[1], $Matches[2]
    $dest = Join-Path $bin $file
    if (Test-Path -LiteralPath $dest -PathType Leaf) {
        if ((Get-FileHash -LiteralPath $dest).Hash -ne $digest) { throw "Bad SHA256: $dest" }
        continue
    }
    if (-not $GgmlDir) { throw 'Pass -GgmlDir pointing at the VoiceBridge native directory.' }
    $source = Join-Path $GgmlDir $file
    if ((Get-FileHash -LiteralPath $source).Hash -ne $digest) { throw "Wrong GGML provider: $source" }
    Copy-Item -LiteralPath $source -Destination $dest
}

Get-LocalTool "$llvm\clang++.exe" `
    'https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-x86_64.zip' `
    '3a8a99a53ba23f48e8f9c41214e3170a97aeb1b0b7d9dd2eb4e2c514669a2797'
Get-LocalTool $cmake `
    'https://files.pythonhosted.org/packages/84/4b/e433ab430c580ec8e3d54cb2ec5c7ea76ae0b1e6ef2c2998c854f21d7780/cmake-3.31.10-py3-none-win_amd64.whl' `
    'f1ea1fe826355560e8976c3d5794d9357444209bc0e0d56676c71e6a571fd474'
Get-LocalTool $ninja `
    'https://files.pythonhosted.org/packages/29/45/c0adfbfb0b5895aa18cec400c535b4f7ff3e52536e0403602fc1a23f7de9/ninja-1.13.0-py3-none-win_amd64.whl' `
    'fb8ee8719f8af47fed145cced4a85f0755dd55d45b2bddaf7431fa89803c5f3e'

$savedPath,$savedTmp,$savedTemp = $env:Path,$env:TMP,$env:TEMP
try {
    $env:Path = "$llvm;$env:Path"
    $env:TEMP = $env:TMP = "$build\tmp"
    & $cmake -S $config -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release `
        "-DCMAKE_MAKE_PROGRAM=$ninja" "-DCMAKE_C_COMPILER=$llvm\clang.exe" "-DCMAKE_CXX_COMPILER=$llvm\clang++.exe"
    if ($LASTEXITCODE) { throw 'CMake configure failed' }
    & $cmake --build $build --target transcribe-cli --parallel $Jobs
    if ($LASTEXITCODE) { throw 'Native build failed' }
} finally {
    $env:Path,$env:TMP,$env:TEMP = $savedPath,$savedTmp,$savedTemp
}
& "$bin\transcribe-cli.exe" --list-devices
if ($LASTEXITCODE) { throw 'Device discovery failed' }
Get-FileHash -LiteralPath "$bin\transcribe.dll"
