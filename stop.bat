@echo off
title Easy HTUI - Stop Server
echo Stopping the Easy HTUI server...
set "HTUI_SERVER=%~dp0server.js"
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:HTUI_SERVER) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Done. (Other Node.js and Chrome processes were left untouched.)
timeout /t 2 /nobreak >nul
