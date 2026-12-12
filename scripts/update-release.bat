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
echo.
echo  1) Android only        (APK)
echo  2) PC portable only    (exe, no installer)
echo  3) PC installer only   (MSI)
echo  4) Android + PC portable
echo  5) Android + PC installer
echo  0) Exit
echo.
echo  每次打包会自动将补丁版本号 +1，并同步到
echo        package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml
echo.
echo  未签名的 exe/msi 会被 SmartScreen 拦截，也可能被杀毒软件误报。
echo  配置证书后本流程会自动签名：
echo        set SIGN_PFX=证书路径.pfx
echo        set SIGN_PFX_PASSWORD=证书密码
echo  或使用已安装证书的指纹：
echo        set SIGN_THUMBPRINT=证书指纹
echo.

set /p "CHOICE=Select target: "

set "DO_ANDROID=0"
set "DO_PC=0"
set "PC_MODE="

if "%CHOICE%"=="0" goto :eof
if "%CHOICE%"=="1" goto :pick_android
if "%CHOICE%"=="2" goto :pick_exe
if "%CHOICE%"=="3" goto :pick_msi
if "%CHOICE%"=="4" goto :pick_android_exe
if "%CHOICE%"=="5" goto :pick_android_msi

echo Invalid choice.
pause
goto :eof

:pick_android
set "DO_ANDROID=1"
goto :build

:pick_exe
set "DO_PC=1"
set "PC_MODE=exe"
goto :build

:pick_msi
set "DO_PC=1"
set "PC_MODE=msi"
goto :build

:pick_android_exe
set "DO_ANDROID=1"
set "DO_PC=1"
set "PC_MODE=exe"
goto :build

:pick_android_msi
set "DO_ANDROID=1"
set "DO_PC=1"
set "PC_MODE=msi"
goto :build

:build
set "FAIL=0"

echo.
echo [Version] Bumping patch version...
set "NEW_VER="
for /f "usebackq delims=" %%V in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%\bump-version.ps1"`) do set "NEW_VER=%%V"
if not defined NEW_VER (
    echo [FAIL] Failed to bump version, aborting.
    pause
    goto :eof
)
rem 校验版本号格式：含 ">" 等字符会被 cmd 当成重定向，在根目录生成垃圾文件
echo !NEW_VER!| findstr /r "^[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*$" >nul
if errorlevel 1 (
    echo [FAIL] Unexpected version output: !NEW_VER!, aborting.
    pause
    goto :eof
)
echo [Version] !NEW_VER!

if "%DO_ANDROID%"=="1" (
    echo.
    echo [Build] Android APK...
    call npm.cmd run build:apk
    if errorlevel 1 set "FAIL=1"
)

if "%DO_PC%"=="1" (
    if "%PC_MODE%"=="exe" (
        echo.
        echo [Build] PC portable exe...
        call npm.cmd run build:exe
    ) else (
        echo.
        echo [Build] PC installer MSI...
        call npm.cmd run build:msi
    )
    if errorlevel 1 set "FAIL=1"
)

if "%FAIL%"=="1" (
    echo.
    echo [FAIL] Build failed.
    pause
    goto :eof
)

if "%DO_PC%"=="1" (
    echo.
    echo [Sign] Signing release\pc artifacts...
    powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS%\sign-release.ps1"
    if errorlevel 1 (
        echo [WARN] Signing failed, unsigned files stay in release\pc.
    )
)

echo.
echo ========================================
echo   All done.
echo ========================================
if exist "%ROOT%\release\pc" (
    echo Output: "%ROOT%\release\pc"
    dir /b "%ROOT%\release\pc"
)
pause
goto :eof
