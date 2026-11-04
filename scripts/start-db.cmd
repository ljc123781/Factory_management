@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-db.ps1" %*
exit /b %ERRORLEVEL%
