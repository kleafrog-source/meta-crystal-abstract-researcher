@echo off
chcp 65001 >nul
pushd "%~dp0"
echo Starting Meta-Crystal development server (Turbopack by default; pass --webpack for fallback)...
python "%~dp0start.py" --dev %*
set "exitCode=%errorlevel%"
popd
pause
exit /b %exitCode%
