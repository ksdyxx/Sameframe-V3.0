@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22.13 or newer from https://nodejs.org/ & pause & exit /b 1)
set PORT=8800
set HOST=127.0.0.1
echo Sameframe V3.0 - Open http://localhost:8800
node standalone/server.mjs
pause
