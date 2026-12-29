@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" -Dev %*
if errorlevel 1 (
    pause
    exit /b 1
)
