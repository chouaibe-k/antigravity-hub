@echo off
setlocal
echo ============================================================
echo   Antigravity Hub — Standalone Desktop App Shortcut Setup
echo ============================================================
echo.

set "APP_URL=https://chouaibe-k.github.io/antigravity-hub/"
set "BROWSER_EXE="

for %%P in (
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  "%LocalAppData%\Google\Chrome\Application\chrome.exe"
) do (
  if not defined BROWSER_EXE if exist %%~P set "BROWSER_EXE=%%~P"
)

if not defined BROWSER_EXE (
  echo [!] Could not find Edge or Chrome automatically. Opening in default browser...
  start "" "%APP_URL%"
  pause
  exit /b 0
)

echo [+] Detected browser engine: %BROWSER_EXE%
echo [+] Creating Desktop shortcut "Antigravity Hub.lnk"...

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$desktop = [Environment]::GetFolderPath('Desktop'); " ^
  "$lnk = $ws.CreateShortcut((Join-Path $desktop 'Antigravity Hub.lnk')); " ^
  "$lnk.TargetPath = '%BROWSER_EXE%'; " ^
  "$lnk.Arguments = '--app=%APP_URL% --window-size=1280,820'; " ^
  "$lnk.Description = 'Antigravity Hub — Standalone Project Command Center'; " ^
  "$lnk.Save(); " ^
  "$startMenu = [Environment]::GetFolderPath('Programs'); " ^
  "$lnk2 = $ws.CreateShortcut((Join-Path $startMenu 'Antigravity Hub.lnk')); " ^
  "$lnk2.TargetPath = '%BROWSER_EXE%'; " ^
  "$lnk2.Arguments = '--app=%APP_URL% --window-size=1280,820'; " ^
  "$lnk2.Description = 'Antigravity Hub — Standalone Project Command Center'; " ^
  "$lnk2.Save();"

echo.
echo [OK] Desktop and Start Menu shortcuts created!
echo [+] Launching Antigravity Hub in its own standalone window...
start "" "%BROWSER_EXE%" --app="%APP_URL%" --window-size=1280,820
timeout /t 2 >nul
exit /b 0
