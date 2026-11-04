@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-db.ps1" %*
exit /b %ERRORLEVEL%
