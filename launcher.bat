@echo off
setlocal
title Easy HTUI
cd /d "%~dp0"

REM ================================================================
REM  EASY HTUI - KIOSK LAUNCHER
REM  Does first-time setup, then hands over to kiosk.js, which runs
REM  hidden so that only the kiosk itself shows in the taskbar.
REM ================================================================

REM Check Node.js
node --version >nul 2>&1
if errorlevel 1 (
    echo Node.js not found! Please install from: https://nodejs.org/
    pause & exit /b 1
)

REM Auto-install dependencies
if not exist "node_modules" (
    echo First-time setup: Installing dependencies...
    call npm install --silent
    if errorlevel 1 (
        echo Setup failed!
        pause & exit /b 1
    )
    echo Setup complete!
)

echo Starting Easy HTUI...
powershell -NoProfile -Command "Start-Process node -ArgumentList 'kiosk.js' -WindowStyle Hidden"
if errorlevel 1 pause
