@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-db.ps1" %*
exit /b %ERRORLEVEL%
