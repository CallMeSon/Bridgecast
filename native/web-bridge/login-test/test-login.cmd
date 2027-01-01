@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0test-login.ps1" %*
pause
