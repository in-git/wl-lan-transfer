# Sign release artifacts with an Authenticode certificate.
#
# Environment:
#   SIGN_PFX             path to a .pfx file (preferred for CI)
#   SIGN_PFX_PASSWORD    password of the .pfx
#   SIGN_THUMBPRINT      SHA1 thumbprint of a certificate installed in the user store
#   SIGN_TIMESTAMP_URL   timestamp server, default http://timestamp.digicert.com
#
# Without a certificate this script only prints guidance and exits 0, so the
# build flow keeps working for local development.

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$releaseDir = Join-Path $root 'release\pc'

if (-not (Test-Path $releaseDir)) {
    Write-Host '[sign] release\pc not found, nothing to sign.'
    exit 0
}

$pfx = $env:SIGN_PFX
$pfxPassword = $env:SIGN_PFX_PASSWORD
$thumbprint = $env:SIGN_THUMBPRINT
$timestampUrl = if ($env:SIGN_TIMESTAMP_URL) { $env:SIGN_TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }

if (-not $pfx -and -not $thumbprint) {
    Write-Host '[sign] No signing certificate configured, skipped.'
    Write-Host '[sign] Unsigned installers will trigger SmartScreen and may be flagged by AV.'
    Write-Host '[sign] Set SIGN_PFX + SIGN_PFX_PASSWORD, or SIGN_THUMBPRINT, then rerun.'
    exit 0
}

function Find-SignTool {
    $command = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }

    $kitRoot = 'C:\Program Files (x86)\Windows Kits\10\bin'
    if (-not (Test-Path $kitRoot)) { return $null }
    $versions = Get-ChildItem $kitRoot -Directory |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending
    foreach ($version in $versions) {
        foreach ($arch in @('x64', 'x86')) {
            $candidate = Join-Path $version.FullName "$arch\signtool.exe"
            if (Test-Path $candidate) { return $candidate }
        }
    }
    return $null
}

$signTool = Find-SignTool
if (-not $signTool) {
    Write-Host '[sign] signtool.exe not found. Install the Windows SDK signing tools.'
    exit 1
}

$targets = Get-ChildItem $releaseDir -File | Where-Object { $_.Extension -in '.exe', '.msi' }
if (-not $targets) {
    Write-Host '[sign] No .exe or .msi found in release\pc.'
    exit 0
}

foreach ($file in $targets) {
    if ($pfx) {
        & $signTool sign /fd SHA256 /td SHA256 /tr $timestampUrl /f $pfx /p $pfxPassword $file.FullName
    } else {
        & $signTool sign /fd SHA256 /td SHA256 /tr $timestampUrl /sha1 $thumbprint $file.FullName
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[sign] Failed: $($file.Name)"
        exit $LASTEXITCODE
    }
    & $signTool verify /pa $file.FullName | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[sign] Verify failed: $($file.Name)"
        exit $LASTEXITCODE
    }
    Write-Host "[sign] Signed: $($file.Name)"
}

Write-Host '[sign] Done.'
