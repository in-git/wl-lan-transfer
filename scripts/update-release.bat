@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0\.."
set "ROOT=%cd%"
set "SCRIPTS=%ROOT%\scripts"

echo.
echo ========================================
echo    Lan Transfer - Release Update Tool
echo ========================================
echo.
echo  1) Android only
echo  2) PC only
echo  3) Both
echo  0) Exit
echo.

set /p "CHOICE=Select target: "

if "%CHOICE%"=="0" goto :eof
if "%CHOICE%"=="1" (
    set "DO_ANDROID=1" & set "DO_PC=0"
) else if "%CHOICE%"=="2" (
    set "DO_ANDROID=0" & set "DO_PC=1"
) else if "%CHOICE%"=="3" (
    set "DO_ANDROID=1" & set "DO_PC=1"
) else (
    echo Invalid choice.
    pause
    goto :eof
)

:: ---- Step 1: Bump source versions ----
echo.
echo [Step 1/4] Bumping source versions...
set "PS_BUMP=-Bump"
if "%DO_ANDROID%"=="1" set "PS_BUMP=%PS_BUMP% -Android"
if "%DO_PC%"=="1" set "PS_BUMP=%PS_BUMP% -PC"
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%\_update_json.ps1" %PS_BUMP%
if errorlevel 1 (
    echo.
    echo [FAIL] Bump failed. Aborting.
    pause
    goto :eof
)

:: ---- Step 2: Build ----
set "FAIL=0"
if "%DO_ANDROID%"=="1" (
    echo.
    echo [Step 2/4 - Android] Building APK...
    call npm.cmd run build:apk
    if errorlevel 1 (
        echo [FAIL] Android build failed.
        set "FAIL=1"
    )
)
if "%DO_PC%"=="1" (
    echo.
    echo [Step 2/4 - PC] Building EXE...
    call npm.cmd run build:exe
    if errorlevel 1 (
        echo [FAIL] PC build failed.
        set "FAIL=1"
    )
)
if "%FAIL%"=="1" (
    echo.
    echo Build failed, aborting JSON update.
    pause
    goto :eof
)

:: ---- Step 3: Update release JSON ----
echo.
echo [Step 3/4] Updating release JSON...
set "PS_UPDATE=-Update"
if "%DO_ANDROID%"=="1" set "PS_UPDATE=%PS_UPDATE% -Android"
if "%DO_PC%"=="1" set "PS_UPDATE=%PS_UPDATE% -PC"
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%\_update_json.ps1" %PS_UPDATE%

:: ---- Step 4: PC - ???????? exe ?? ----
if "%DO_PC%"=="1" call :publish_pc

echo.
echo ========================================
echo   All done.
echo ========================================
pause
goto :eof

:publish_pc
echo.
echo [Step 4/4] Publishing update files next to exe...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = '%ROOT%';" ^
  "$release = Join-Path $root 'release\pc';" ^
  "$base = $env:CARGO_TARGET_DIR; $baseRoot = $root;" ^
  "if (-not $base) {" ^
  "  foreach ($cfg in @((Join-Path $root '.cargo\config.toml'), (Join-Path $(if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' }) 'config.toml'))) {" ^
  "    if (Test-Path $cfg) {" ^
  "      foreach ($line in (Get-Content $cfg)) {" ^
  "        if ($line -like '*target-dir*') { $base = ($line -split '=',2)[1].Trim().Trim([char]34,[char]39); $baseRoot = Split-Path (Split-Path $cfg -Parent) -Parent; break }" ^
  "      }" ^
  "    }" ^
  "    if ($base) { break }" ^
  "  }" ^
  "}" ^
  "if ($base) { if (-not [System.IO.Path]::IsPathRooted($base)) { $base = Join-Path $baseRoot $base } } else { $base = Join-Path $root 'src-tauri\target' };" ^
  "$targets = @((Join-Path $base 'release'), (Join-Path $base 'debug'));" ^
  "$json = Join-Path $release 'pc-update.json';" ^
  "$exe = Get-ChildItem $release -Filter '*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1;" ^
  "foreach ($t in $targets) {" ^
  "  $exeMarker = Join-Path $t 'lanlink.exe';" ^
  "  if (-not (Test-Path $exeMarker)) { continue }" ^
  "  Copy-Item $json (Join-Path $t 'pc-update.json') -Force -ErrorAction SilentlyContinue;" ^
  "  Write-Host \"  pc-update.json -> $t\";" ^
  "  if ($exe) {" ^
  "    Copy-Item $exe.FullName (Join-Path $t $exe.Name) -Force;" ^
  "    Write-Host \"  $($exe.Name) -> $t\";" ^
  "  }" ^
  "}"
exit /b 0
