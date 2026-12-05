@echo off
chcp 65001 >nul
setlocal
title LanLink 桌面调试
cd /d "%~dp0"

echo ============================================
echo   LanLink 桌面端调试
echo ============================================
echo.

where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 npm，请先安装 Node.js。
  goto :fail
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 cargo，请先安装 Rust。
  goto :fail
)

echo 正在关闭旧的 LanLink 进程...
taskkill /IM lanlink.exe /F >nul 2>nul

echo 正在启动 Tauri 开发模式...
echo 前端地址：http://127.0.0.1:1420/
echo.
npm run tauri dev

if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
echo 启动失败，请检查上方日志。
pause
exit /b 1
