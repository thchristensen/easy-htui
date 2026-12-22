@echo off
title Easy HTUI - Stop Server
echo Stopping Easy HTUI server window...
taskkill /fi "WINDOWTITLE eq Easy HTUI Server*" /t /f >nul 2>&1
echo Done. (Other Node.js and Chrome processes were left untouched.)
timeout /t 2 /nobreak >nul
