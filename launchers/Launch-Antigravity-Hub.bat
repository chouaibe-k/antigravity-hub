@echo off
setlocal
set "APP_URL=https://chouaibe-k.github.io/antigravity-hub/"

:: Try Microsoft Edge (preinstalled on Windows 10/11)
for %%P in (
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
) do (
  if exist %%~P (
    start "" %%~P --app="%APP_URL%" --window-size=1280,820
    exit /b 0
  )
)

:: Try Google Chrome
for %%P in (
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  "%LocalAppData%\Google\Chrome\Application\chrome.exe"
) do (
  if exist %%~P (
    start "" %%~P --app="%APP_URL%" --window-size=1280,820
    exit /b 0
  )
)

:: Try Brave
for %%P in (
  "%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"
  "%LocalAppData%\BraveSoftware\Brave-Browser\Application\brave.exe"
) do (
  if exist %%~P (
    start "" %%~P --app="%APP_URL%" --window-size=1280,820
    exit /b 0
  )
)

:: Fallback to default browser
start "" "%APP_URL%"
exit /b 0
