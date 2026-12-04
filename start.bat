@echo off
setlocal
cd /d "%~dp0"
set "APP_URL=http://127.0.0.1:18849"
set "PYTHON=.venv\Scripts\python.exe"
if not exist "%PYTHON%" (
    echo [ERROR] Python virtual environment not found: %PYTHON%
    echo Create it first, for example: python -m venv .venv
    echo Then install dependencies: "%PYTHON%" -m pip install -r backend\requirements.txt
    echo.
    pause
    exit /b 1
)
echo Starting inZOI Mod Manager at %APP_URL%
echo Close this window or press Ctrl+C to stop the server.
start "" cmd /c "timeout /t 2 /nobreak >nul & start "" "%APP_URL%""
"%PYTHON%" -m uvicorn backend.app:app --host 127.0.0.1 --port 18849
if errorlevel 1 (
    echo.
    echo [ERROR] The server exited unexpectedly. See the messages above.
    pause
    exit /b 1
)
exit /b 0
