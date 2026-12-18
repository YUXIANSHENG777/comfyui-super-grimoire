@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Super Grimoire (Rust)

set "EXE="
if exist "super-grimoire.exe" set "EXE=super-grimoire.exe"
if not defined EXE if exist "target\release\super-grimoire.exe" set "EXE=target\release\super-grimoire.exe"
if not defined EXE (
  echo [ERROR] super-grimoire.exe not found.
  echo         Run "cargo build --release" first, or use the packaged release.
  pause
  exit /b 1
)

set "PORT=5802"
if not "%GRIMOIRE_PORT%"=="" set "PORT=%GRIMOIRE_PORT%"

set "LAN_IP="
for /f "tokens=2 delims=:" %%i in ('ipconfig ^| findstr /i "IPv4"') do if not defined LAN_IP set "LAN_IP=%%i"
if defined LAN_IP set "LAN_IP=%LAN_IP: =%"

echo ============================================
echo    Super Grimoire (Rust) - Prompt Composer
echo ============================================
echo   Local : http://127.0.0.1:%PORT%
if defined LAN_IP echo   Mobile: http://%LAN_IP%:%PORT%
echo   Diag  : http://127.0.0.1:%PORT%/diag.html
echo   Data  : %CD%\user_data
echo   Logs  : %CD%\user_data\logs\app.log
echo   Close this window or press Ctrl+C to stop.
echo.

if not defined GRIMOIRE_NO_BROWSER (
  start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 1500; Start-Process 'http://127.0.0.1:%PORT%'"
)

"%EXE%"
set "EXITCODE=%ERRORLEVEL%"
echo.
echo Server exited (code %EXITCODE%).
if not defined GRIMOIRE_NO_PAUSE pause
exit /b %EXITCODE%
