@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0\.."

where node >nul 2>nul
if errorlevel 1 goto :no_node
if not exist "scripts\build-android-release.mjs" goto :no_script

echo.
echo ========================================
echo   安卓正式版打包（release）
echo ========================================
echo   需先设置环境变量 STORE_PASSWORD 与 KEY_PASSWORD
echo   密钥库：android-google\my-upload-key.jks（别名 upload）
echo   产物：release\android\
echo.

call node "scripts\build-android-release.mjs" %*
if errorlevel 1 goto :failed

echo.
echo [OK] 安卓正式版打包完成。
goto :end

:no_node
echo [ERROR] 未找到 Node.js，请先安装 Node.js 20+ 并加入 PATH。
goto :end

:no_script
echo [ERROR] 未找到 scripts\build-android-release.mjs
goto :end

:failed
echo.
echo [ERROR] 安卓正式版打包失败。
goto :end

:end
echo.
pause
