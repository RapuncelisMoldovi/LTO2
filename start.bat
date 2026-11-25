@echo off
cd /d "%~dp0"
if not exist "desktop\out\main\index.js" (
    echo Сборка окна не найдена. В каталоге desktop выполните npm run build.
    pause
    exit /b 1
)
start "" "desktop\node_modules\electron\dist\electron.exe" "desktop\out\main\index.js"
