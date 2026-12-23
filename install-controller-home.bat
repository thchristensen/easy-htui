@echo off
title Easy HTUI - Controller Home Setup
echo Close the kiosk first (Alt+F4), then:
echo.
echo   1. In the Chrome window that opens, go to  chrome://extensions
echo   2. Turn on "Developer mode" (top right)
echo   3. Click "Load unpacked" and choose this folder:
echo      %~dp0kiosk-extension
echo   4. Close Chrome and start the kiosk again
echo.
echo Then hold View + Menu on your controller to return to the dashboard.
echo.
pause
start "" chrome --user-data-dir="%LOCALAPPDATA%\EasyHTUI\ChromeProfile" --no-first-run --no-default-browser-check
