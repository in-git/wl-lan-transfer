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

set "FAIL=0"

if "%DO_ANDROID%"=="1" (
    echo.
    echo [Android] Building APK...
    call npm.cmd run build:apk
    if errorlevel 1 (
        echo [FAIL] Android build failed.
        set "FAIL=1"
    )
)

if "%DO_PC%"=="1" (
    echo.
    echo [PC] Building EXE...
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

echo.
echo ===== Updating JSON files =====

set "PS_ARGS="
if "%DO_ANDROID%"=="1" set "PS_ARGS=%PS_ARGS% -Android"
if "%DO_PC%"=="1" set "PS_ARGS=%PS_ARGS% -PC"

powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%\_update_json.ps1" %PS_ARGS%

echo.
echo ========================================
echo   Done.
echo ========================================
pause
