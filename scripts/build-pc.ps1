[CmdletBinding()]
param(
    [switch]$Exe,
    [switch]$Msi,
    [switch]$Both,
    [switch]$NoSign,
    [switch]$Open,
    [switch]$NoPause,
    [switch]$Check
)

$ErrorActionPreference = 'Stop'

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$scripts = Join-Path $root 'scripts'
$outDir = Join-Path $root 'release\pc'

$buildExe = $true
$buildMsi = $true
if ($Exe) { $buildMsi = $false }
if ($Msi) { $buildExe = $false }
if ($Both) { $buildExe = $true; $buildMsi = $true }

Set-Location $root

Write-Host ''
Write-Host '========================================'
Write-Host '   Lan Transfer - PC Builder'
Write-Host '========================================'
Write-Host "   便携版 exe：$buildExe"
Write-Host "   安装包 msi：$buildMsi"
Write-Host "   签名：$(-not $NoSign)"
Write-Host ''

function Fail([string]$message) {
    Write-Host ''
    Write-Host "[ERROR] $message"
    if (-not $NoPause) { Read-Host '按回车键退出' | Out-Null }
    exit 1
}

if (-not (Test-Path (Join-Path $root 'node_modules\@tauri-apps\cli\tauri.js'))) {
    Fail '未找到 Tauri CLI，请先执行 npm install'
}
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    Fail '未找到 npm，请先安装 Node.js'
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Fail '未找到 cargo，请先安装 Rust 工具链'
}

$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
Write-Host "[Version] PC $version"

if ($Check) {
    Write-Host '[Check] 打包环境检查通过，未执行实际构建。'
    exit 0
}

$failed = $false

if ($buildExe) {
    Write-Host ''
    Write-Host '[Build] 便携版 exe...'
    & npm.cmd run build:exe
    if ($LASTEXITCODE -ne 0) { $failed = $true }
}

if ($buildMsi) {
    Write-Host ''
    Write-Host '[Build] 安装包 msi（需要 WiX 工具链）...'
    & npm.cmd run build:msi
    if ($LASTEXITCODE -ne 0) { $failed = $true }
}

if (-not $NoSign) {
    Write-Host ''
    Write-Host '[Sign] 签名 release\pc 产物...'
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $scripts 'sign-release.ps1')
    if ($LASTEXITCODE -ne 0) {
        Write-Host '[WARN] 签名失败，release\pc 中保留未签名文件。'
    }
}

Write-Host ''
Write-Host '========================================'
if ($failed) {
    Write-Host '   打包过程中出现错误。'
} else {
    Write-Host '   打包完成。'
}
Write-Host '========================================'

if (Test-Path $outDir) {
    Get-ChildItem $outDir -File | Where-Object { $_.Extension -in '.exe', '.msi' } | ForEach-Object {
        Write-Host ("   {0}  {1:N0} 字节" -f $_.Name, $_.Length)
    }
}

if ($Open -and (Test-Path $outDir)) {
    Start-Process explorer.exe -ArgumentList $outDir
}

if (-not $NoPause) { Read-Host '按回车键退出' | Out-Null }
if ($failed) { exit 1 }
exit 0
