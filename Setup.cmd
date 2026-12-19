@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Manage.ps1" -Action Setup
if errorlevel 1 (
  pause
  exit /b 1
)
pause
