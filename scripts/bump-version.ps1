# 将补丁版本号 +1，并同步到 package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml /
# android-google/app/build.gradle.kts（安卓 versionName 补丁号 +1，versionCode +1）
# 输出：仅新版本号（update-release.bat 用 for /f 捕获，不能输出其他文本，否则
# 含 ">" 的内容会被 cmd 当成重定向，在仓库根目录生成以版本号命名的垃圾文件）
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$pkgPath     = Join-Path $root 'package.json'
$tauriPath   = Join-Path $root 'src-tauri\tauri.conf.json'
$cargoPath   = Join-Path $root 'src-tauri\Cargo.toml'
$androidPath = Join-Path $root 'android-google\app\build.gradle.kts'

foreach ($f in @($pkgPath, $tauriPath, $cargoPath, $androidPath)) {
    if (-not (Test-Path $f)) { throw "File not found: $f" }
}

$version = (Get-Content $pkgPath -Raw | ConvertFrom-Json).version
if (-not $version) { throw '无法从 package.json 读取版本号' }

$parts = $version -split '\.'
if ($parts.Count -ne 3) { throw "版本号格式异常: $version" }
$parts[2] = [string]([int]$parts[2] + 1)
$newVersion = $parts -join '.'

# JSON：只替换第一个 "version" 字段（命名捕获组，避免 $1 紧邻数字被误解析）
$jsonPattern = '(?<pre>"version"\s*:\s*")[^"]+(?<post>")'
foreach ($f in @($pkgPath, $tauriPath)) {
    $text = [IO.File]::ReadAllText($f)
    $regex = [regex]::new($jsonPattern)
    $text = $regex.Replace($text, ('${pre}' + $newVersion + '${post}'), 1)
    [IO.File]::WriteAllText($f, $text)
}

# Cargo.toml：只替换行首的 package version（不带缩进）
$cargoText = [IO.File]::ReadAllText($cargoPath)
$cargoText = [regex]::Replace($cargoText, '(?m)^version\s*=\s*"[^"]+"', ('version = "' + $newVersion + '"'))
[IO.File]::WriteAllText($cargoPath, $cargoText)

# 安卓：versionName 补丁号 +1，versionCode 同步 +1
$androidText = [IO.File]::ReadAllText($androidPath)
$nameMatch = [regex]::Match($androidText, '(?m)^val\s+appVersionName\s*=\s*"([^"]+)"')
$codeMatch = [regex]::Match($androidText, '(?m)^val\s+appVersionCode\s*=\s*(\d+)')
if (-not $nameMatch.Success -or -not $codeMatch.Success) { throw '无法从 build.gradle.kts 读取安卓版本号' }
$androidParts = $nameMatch.Groups[1].Value -split '\.'
if ($androidParts.Count -ne 3) { throw "安卓版本号格式异常: $($nameMatch.Groups[1].Value)" }
$androidParts[2] = [string]([int]$androidParts[2] + 1)
$newAndroidName = $androidParts -join '.'
$newAndroidCode = [int]$codeMatch.Groups[1].Value + 1
$androidText = [regex]::Replace($androidText, '(?m)^val\s+appVersionName\s*=\s*"[^"]+"', ('val appVersionName = "' + $newAndroidName + '"'))
$androidText = [regex]::Replace($androidText, '(?m)^val\s+appVersionCode\s*=\s*\d+', ('val appVersionCode = ' + $newAndroidCode))
[IO.File]::WriteAllText($androidPath, $androidText)

Write-Output $newVersion
