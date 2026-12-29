@echo off
cd /d "%~dp0"
"%~dp0.venv\Scripts\python.exe" "%~dp0studio\install_loras.py" %*
pause
