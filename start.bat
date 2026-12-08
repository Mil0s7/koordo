@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
call npm run tauri build || (pause & exit /b)
start "" /d "%~dp0" "src-tauri\target\release\mysl.exe"
