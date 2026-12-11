@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0\.."

if not exist "node_modules\@tauri-apps\cli\tauri.js" (
    echo [ERROR] 未找到 Tauri CLI，请先执行 npm install
    pause
    exit /b 1
)

echo.
echo ========================================
echo   桌面端调试
echo ========================================
echo   前端：http://127.0.0.1:1420
echo   按 Ctrl+C 结束
echo.

call node "node_modules\@tauri-apps\cli\tauri.js" dev %*

if errorlevel 1 (
    echo.
    echo [ERROR] 桌面端调试异常退出。
    pause
)
