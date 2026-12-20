@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-pc.ps1" %*
exit /b %errorlevel%
