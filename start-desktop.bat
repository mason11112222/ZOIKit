@echo off
setlocal
cd /d "%~dp0"
set "PYTHON=.venv\Scripts\python.exe"

if not exist "%PYTHON%" (
    echo [ERROR] Python virtual environment not found: %PYTHON%
    echo Create it first, for example: python -m venv .venv
    echo Then install dependencies: "%PYTHON%" -m pip install -r backend\requirements.txt
    echo.
    pause
    exit /b 1
)

if not exist "frontend\dist\index.html" (
    echo [INFO] frontend\dist\index.html not found, building frontend...
    call pnpm --dir frontend run build
    if errorlevel 1 (
        echo.
        echo [ERROR] Frontend build failed. See the messages above.
        pause
        exit /b 1
    )
    if not exist "frontend\dist\index.html" (
        echo.
        echo [ERROR] Frontend build finished but frontend\dist\index.html is still missing.
        pause
        exit /b 1
    )
)

if not exist "electron\node_modules\electron" (
    echo [ERROR] Electron is not installed: electron\node_modules\electron
    echo Install desktop dependencies first: pnpm --dir electron install
    echo.
    pause
    exit /b 1
)

echo Starting ZOIKit desktop...
call pnpm --dir electron start
if errorlevel 1 (
    echo.
    echo [ERROR] ZOIKit desktop exited unexpectedly. See the messages above.
    pause
    exit /b 1
)
exit /b 0
