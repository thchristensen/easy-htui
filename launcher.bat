@echo off
setlocal
title Easy HTUI
cd /d "%~dp0"

REM ================================================================
REM  EASY HTUI - STANDALONE BROWSER LAUNCHER
REM  For the desktop app, run `npm run electron` or the packaged build.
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

echo Opening browser...
start "" http://127.0.0.1:3000

echo.
echo  Controls:  Enter Launch  -  Ctrl+A Admin  -  Type Search
echo  Press any key here to stop the Easy HTUI server window.
echo.

pause >nul

echo Shutting down Easy HTUI server...
taskkill /fi "WINDOWTITLE eq Easy HTUI Server*" /t /f >nul 2>&1
echo Clean shutdown complete.
timeout /t 1 /nobreak >nul
