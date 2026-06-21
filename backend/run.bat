@echo off
REM ============================================================
REM  Furiganify - start the local OCR backend (Windows)
REM  First run: creates a venv and installs dependencies.
REM  Later runs: just activates the venv and starts the server.
REM ============================================================
setlocal
cd /d "%~dp0"

REM --- Find a Python interpreter (prefer the py launcher) -------------------
set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY (
  where python >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo [ERROR] Python was not found on PATH.
  echo Install Python 3.10 or 3.11 from https://www.python.org/downloads/
  echo and tick "Add python.exe to PATH" during setup, then re-run this file.
  pause
  exit /b 1
)

REM --- Create the virtual environment on first run -------------------------
if not exist ".venv\Scripts\python.exe" (
  echo [setup] Creating virtual environment...
  %PY% -m venv .venv
  if errorlevel 1 ( echo [ERROR] Failed to create venv. & pause & exit /b 1 )
)

set "VENV_PY=.venv\Scripts\python.exe"

REM --- Install/update dependencies if mokuro isn't present -----------------
"%VENV_PY%" -c "import mokuro" >nul 2>nul
if errorlevel 1 (
  echo [setup] Installing dependencies ^(this can take a while^)...
  "%VENV_PY%" -m pip install --upgrade pip
  "%VENV_PY%" -m pip install -r requirements.txt
  if errorlevel 1 ( echo [ERROR] Dependency install failed. & pause & exit /b 1 )
)

REM --- Run the server -----------------------------------------------------
echo.
echo [run] Starting Furiganify OCR backend on http://localhost:8000
echo       First OCR request downloads ~400 MB of model weights (one time).
echo       Press Ctrl+C to stop.
echo.
"%VENV_PY%" -m uvicorn main:app --port 8000

pause
endlocal
