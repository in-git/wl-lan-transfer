@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0\.."
set "ROOT=%cd%"
set "SCRIPTS=%ROOT%\scripts"

echo.
echo ========================================
echo    Lan Transfer - Release Builder
echo ========================================
echo   Android APK + PC exe + PC msi
echo.

set "FAIL=0"

echo [Version] Bumping patch version...
set "NEW_VER="
for /f "usebackq delims=" %%V in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%\bump-version.ps1"`) do set "NEW_VER=%%V"
if not defined NEW_VER (
    echo [FAIL] Failed to bump version, aborting.
    pause
    goto :eof
)
rem Validate version format: ">" in output would be treated as redirection by cmd
echo !NEW_VER!| findstr /r "^[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*$" >nul
if errorlevel 1 (
    echo [FAIL] Unexpected version output: !NEW_VER!, aborting.
    pause
    goto :eof
)
echo [Version] PC !NEW_VER!
set "AND_VER="
for /f "tokens=4 delims= " %%A in ('findstr /b /c:"val appVersionName" "%ROOT%\android-google\app\build.gradle.kts"') do set "AND_VER=%%~A"
if defined AND_VER echo [Version] Android !AND_VER!

echo.
echo [Build] Android APK...
call npm.cmd run build:apk
if errorlevel 1 set "FAIL=1"

echo.
echo [Build] PC portable exe...
call npm.cmd run build:exe
if errorlevel 1 set "FAIL=1"

echo.
echo [Build] PC installer MSI...
call npm.cmd run build:msi
if errorlevel 1 set "FAIL=1"

echo.
echo [Sign] Signing release\pc artifacts...
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%\sign-release.ps1"
if errorlevel 1 (
    echo [WARN] Signing failed, unsigned files stay in release\pc.
)

echo.
echo ========================================
if "%FAIL%"=="1" (
    echo   Finished with errors.
) else (
    echo   All done.
)
echo ========================================
if exist "%ROOT%\release\pc" (
    echo Output: "%ROOT%\release\pc"
    dir /b "%ROOT%\release\pc"
)
pause
goto :eof
