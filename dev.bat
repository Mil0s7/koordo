@echo off
cd /d "%~dp0"
if not exist node_modules\.package-lock.json call npm install
rem telefon dostaje pliki z dist, wiec budujemy je przed startem
call npm run build || pause
npm run tauri dev || pause
