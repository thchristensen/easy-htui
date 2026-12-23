@echo off
title Easy HTUI - Controller Support Setup
cd /d "%~dp0"
echo Close the kiosk first (Alt+F4), then press a key. A browser window opens.
echo.
echo   1. In that window, go to  edge://extensions  (Chrome: chrome://extensions)
echo   2. Turn on "Developer mode"
echo   3. Click "Load unpacked". The folder to choose is on your clipboard,
echo      so just paste it:  %~dp0kiosk-extension
echo   4. Close the browser and start the kiosk again
echo.
pause
<nul set /p "=%~dp0kiosk-extension" | clip
node kiosk.js --setup
pause
