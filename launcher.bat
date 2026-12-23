@echo off
setlocal
title Easy HTUI
cd /d "%~dp0"

REM ================================================================
REM  EASY HTUI - KIOSK LAUNCHER
REM  Starts the local server and opens it fullscreen in Chrome.
REM ================================================================

echo.
echo  =============================================
echo  Easy HTUI - Launcher
echo  =============================================
echo.

REM Auto-setup: Create directories
if not exist "config\backups" mkdir "config\backups"
if not exist "user_assets" mkdir "user_assets"
if not exist "logs" mkdir "logs"

REM Copy default config if not present
if not exist "config\config.json" (
    copy /Y "default_config.json" "config\config.json" >nul
    echo Default config.json created
)

REM Check Node.js
node --version >nul 2>&1
if errorlevel 1 (
    echo Node.js not found! Please install from: https://nodejs.org/
    pause & exit /b 1
)

REM Auto-install dependencies
if not exist "node_modules" (
    echo First-time setup: Installing dependencies...
    npm install --silent
    if errorlevel 1 (
        echo Setup failed!
        pause & exit /b 1
    )
    echo Setup complete!
)

echo Starting Easy HTUI server...
start "Easy HTUI Server" /min cmd /c "node server.js"

timeout /t 2 /nobreak >nul
echo Server running at http://127.0.0.1:3000

REM Use a separate Chrome profile: --kiosk is ignored if Chrome is already open
REM with the same profile. Keep it outside this folder, which the server exposes.
set "KIOSK_PROFILE=%LOCALAPPDATA%\EasyHTUI\ChromeProfile"

echo Opening Chrome in kiosk mode...
start "" chrome --kiosk --app=http://127.0.0.1:3000 --user-data-dir="%KIOSK_PROFILE%" --no-first-run --no-default-browser-check

echo.
echo  Controls:  Enter Launch  -  Ctrl+A Admin  -  Type Search
echo  Exit:      Alt+F4 closes the kiosk, then press any key here to stop the server.
echo.

pause >nul

echo Shutting down Easy HTUI server...
taskkill /fi "WINDOWTITLE eq Easy HTUI Server*" /t /f >nul 2>&1
echo Clean shutdown complete.
timeout /t 1 /nobreak >nul
