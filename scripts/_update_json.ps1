param(
    [switch]$Android,
    [switch]$PC,
    [switch]$Bump,
    [switch]$Update
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path | Split-Path -Parent
$doAndroid = $Android.IsPresent
$doPC = $PC.IsPresent
$doBump = $Bump.IsPresent
$doUpdate = $Update.IsPresent

if (-not $Bump -and -not $Update) { $doBump = $true; $doUpdate = $true }

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# ============================================================
# Bump: 源版本号 +1（构建前调用）
# ============================================================

function Bump-Android {
  $gradlePath = Join-Path $root 'android-google\app\build.gradle.kts'
  Write-Host "  file: android-google\app\build.gradle.kts"

  $content = [System.IO.File]::ReadAllText($gradlePath)

  # versionCode +1
  if ($content -match '(val appVersionCode = )(\d+)') {
    $oldVc = [int]$matches[2]
    $newVc = $oldVc + 1
    $content = $content -replace "val appVersionCode = $oldVc", "val appVersionCode = $newVc"
    Write-Host "  versionCode: $oldVc -> $newVc"
  } else {
    Write-Host '  [SKIP] versionCode not found'
    return $false
  }

  # versionName patch +1 (x.y.z -> x.y.(z+1))
  if ($content -match '(val appVersionName = ")([\d.]+)(")') {
    $oldVn = $matches[2]
    $parts = $oldVn -split '\.'
    $parts[-1] = [int]$parts[-1] + 1
    $newVn = $parts -join '.'
    $content = $content -replace "val appVersionName = `"$oldVn`"", "val appVersionName = `"$newVn`""
    Write-Host "  versionName: $oldVn -> $newVn"
  } else {
    Write-Host '  [SKIP] versionName not found'
    return $false
  }

  [System.IO.File]::WriteAllText($gradlePath, $content, $utf8NoBom)
  Write-Host '  [OK] Android versions bumped'
  return $true
}

function Bump-PC {
  $pkgPath = Join-Path $root 'package.json'
  $cargoPath = Join-Path $root 'src-tauri\Cargo.toml'
  $tauriPath = Join-Path $root 'src-tauri\tauri.conf.json'
  Write-Host "  files: package.json, src-tauri/Cargo.toml, src-tauri/tauri.conf.json"

  $content = [System.IO.File]::ReadAllText($pkgPath)

  if ($content -match '"version"\s*:\s*"(\d+)\.(\d+)\.(\d+)"') {
    $major = [int]$matches[1]; $minor = [int]$matches[2]; $patch = [int]$matches[3]
    $oldVer = "$major.$minor.$patch"
    $newVer = "$major.$minor.$($patch + 1)"

    # package.json / tauri.conf.json 中 version 字段唯一，直接替换
    $jsonReplacement = '"version": "' + $newVer + '"'
    $content = [regex]::Replace($content, '"version"\s*:\s*"\d+\.\d+\.\d+"', $jsonReplacement)
    [System.IO.File]::WriteAllText($pkgPath, $content, $utf8NoBom)

    if (Test-Path $cargoPath) {
      $cargo = [System.IO.File]::ReadAllText($cargoPath)
      $cargoReplacement = 'version = "' + $newVer + '"'
      $cargo = [regex]::Replace($cargo, '(?m)^version\s*=\s*"\d+\.\d+\.\d+"', $cargoReplacement)
      [System.IO.File]::WriteAllText($cargoPath, $cargo, $utf8NoBom)
    }

    if (Test-Path $tauriPath) {
      $tauri = [System.IO.File]::ReadAllText($tauriPath)
      $tauri = [regex]::Replace($tauri, '"version"\s*:\s*"\d+\.\d+\.\d+"', $jsonReplacement)
      [System.IO.File]::WriteAllText($tauriPath, $tauri, $utf8NoBom)
    }

    Write-Host "  version: $oldVer -> $newVer"
    Write-Host '  [OK] PC version bumped'
    return $true
  } else {
    Write-Host '  [SKIP] version field not found'
    return $false
  }
}

# ============================================================
# Update: release JSON（构建后调用）
# ============================================================

function Update-AndroidRelease {
  param([string]$Dir, [string]$JsonPath)
  $apk = Get-ChildItem $Dir -Filter 'lan-transfer-*.apk' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $apk) { Write-Host '  [SKIP] No APK found'; return }
  Write-Host "  APK: $($apk.Name)"
  if ($apk.Name -match '^lan-transfer-([\d.]+)-(\d+)-debug\.apk$') {
    $vn = $matches[1]; $vc = [int]$matches[2]
  } else { Write-Host '  [SKIP] Cannot parse APK name'; return }
  $sha = (Get-FileHash $apk.FullName -Algorithm SHA256).Hash.ToLower()
  Write-Host "  versionName: $vn"
  Write-Host "  versionCode: $vc"
  Write-Host "  sha256: $sha"
  $j = Get-Content -Raw -Encoding UTF8 $JsonPath | ConvertFrom-Json
  $j.versionCode = $vc
  $j.versionName = $vn
  # 安卓端固定从 /api/share/android-latest.apk 下载，apkUrl 必须用该文件名
  $j.apkUrl = 'android-latest.apk'
  $j.sha256 = $sha
  $out = $j | ConvertTo-Json -Depth 5
  [System.IO.File]::WriteAllText($JsonPath, $out + "`r`n", $utf8NoBom)
  Write-Host '  [OK] android\update.json updated'

  # 同步到 release/android 与 PC 共享目录
  $latest = Join-Path $Dir 'android-latest.apk'
  Copy-Item $apk.FullName $latest -Force
  Write-Host "  android-latest.apk -> $Dir"

  $shareDir = Join-Path $env:APPDATA 'com.wuwenlong.lanlink\share'
  if (Test-Path $shareDir) {
    Copy-Item $apk.FullName (Join-Path $shareDir 'android-latest.apk') -Force
    Copy-Item $JsonPath (Join-Path $shareDir 'android-update.json') -Force
    Write-Host "  android-latest.apk + android-update.json -> $shareDir"
  } else {
    Write-Host "  [SKIP] share dir not found: $shareDir"
  }
}

function Update-PCRelease {
  param([string]$Dir, [string]$JsonPath)
  $exe = Get-ChildItem $Dir -Filter '*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $exe) { Write-Host '  [SKIP] No EXE found'; return }
  Write-Host "  EXE: $($exe.Name)"
  if ($exe.Name -match '^wenlong-file-transfer-([\d.]+)\.exe$') {
    $ver = $matches[1]
  } else { Write-Host '  [SKIP] Cannot parse EXE name'; return }
  $sha = (Get-FileHash $exe.FullName -Algorithm SHA256).Hash.ToLower()
  Write-Host "  version: $ver"
  Write-Host "  sha256: $sha"
  $j = Get-Content -Raw -Encoding UTF8 $JsonPath | ConvertFrom-Json
  $notes = @()
  if ($j.PSObject.Properties['releaseNotes']) { $notes = @($j.releaseNotes) }
  elseif ($j.PSObject.Properties['release_notes']) { $notes = @($j.release_notes) }
  # Rust 端字段为 camelCase，必须输出 exeUrl / releaseNotes
  $manifest = [ordered]@{
    version = $ver
    exeUrl = $exe.Name
    sha256 = $sha
    releaseNotes = $notes
  }
  $out = $manifest | ConvertTo-Json -Depth 5
  [System.IO.File]::WriteAllText($JsonPath, $out + "`r`n", $utf8NoBom)
  Write-Host '  [OK] pc\pc-update.json updated'
}

# ============================================================
# Main
# ============================================================

if ($doBump) {
  Write-Host ''
  Write-Host '========== Bump source versions =========='
  Write-Host '--- Android ---'
  if ($doAndroid) { Bump-Android } else { Write-Host '  (skipped)' }
  Write-Host ''
  Write-Host '--- PC ---'
  if ($doPC) { Bump-PC } else { Write-Host '  (skipped)' }
}

if ($doUpdate) {
  Write-Host ''
  Write-Host '========== Update release JSON =========='
  Write-Host '--- Android ---'
  if ($doAndroid) { Update-AndroidRelease -Dir (Join-Path $root 'release\android') -JsonPath (Join-Path $root 'release\android\update.json') } else { Write-Host '  (skipped)' }
  Write-Host ''
  Write-Host '--- PC ---'
  if ($doPC) { Update-PCRelease -Dir (Join-Path $root 'release\pc') -JsonPath (Join-Path $root 'release\pc\pc-update.json') } else { Write-Host '  (skipped)' }
}
