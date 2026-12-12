@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Simply Sites - Safe Code Patch

set "LOCAL_ROOT=%TEMP%\simply-sites-code-patcher"
set "LOCAL_PAYLOAD=%LOCAL_ROOT%\payload"
set "REMOTE_ROOT=.simply-sites-code-patcher"
set "REMOTE_DIR=.simply-sites-code-patcher/update"
set "PACKAGE="

echo.
echo ============================================================
echo   Simply Sites Safe Code Patch
echo ============================================================
echo   Uploads only changed source files and builds a local layer.
echo   Nginx, URLs, ports, ENV, secrets, assets and data stay as-is.
echo.

where ssh.exe >nul 2>&1 || goto :missing_ssh
where scp.exe >nul 2>&1 || goto :missing_scp
where tar.exe >nul 2>&1 || goto :missing_tar

for /f "delims=" %%F in ('dir /s /b /a:-d /o:-d "%~dp0Simply-Sites-RED-Code-Patch-*.zip" 2^>nul') do if not defined PACKAGE set "PACKAGE=%%F"
if not defined PACKAGE if exist "%USERPROFILE%\Downloads" (
  for /f "delims=" %%F in ('dir /s /b /a:-d /o:-d "%USERPROFILE%\Downloads\Simply-Sites-RED-Code-Patch-*.zip" 2^>nul') do if not defined PACKAGE set "PACKAGE=%%F"
)
if not defined PACKAGE (
  echo No Simply-Sites-RED-Code-Patch-*.zip package was found in Downloads.
  set /p "PACKAGE=Paste the full ZIP path: "
)
if not exist "%PACKAGE%" goto :package_missing

echo Package: %PACKAGE%
set "CONFIRM="
set /p "CONFIRM=Continue with this code patch? [Y/n]: "
if /i "%CONFIRM%"=="n" goto :cancelled
if /i "%CONFIRM%"=="no" goto :cancelled

if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
mkdir "%LOCAL_PAYLOAD%" || goto :local_error
tar.exe -xf "%PACKAGE%" -C "%LOCAL_PAYLOAD%" || goto :extract_error

for %%F in (BASE_VERSION TARGET_VERSION PATCH-FILES.txt PATCH-SHA256SUMS) do (
  if not exist "%LOCAL_PAYLOAD%\%%F" goto :invalid_package
)
if not exist "%LOCAL_PAYLOAD%\files" goto :invalid_package

set "PATCHER_SH=%~dp0apply-code-patch.sh"
if not exist "%PATCHER_SH%" set "PATCHER_SH=%LOCAL_PAYLOAD%\apply-code-patch.sh"
if not exist "%PATCHER_SH%" goto :patcher_missing

echo.
set "SERVER="
set /p "SERVER=Linux server IP or hostname: "
if not defined SERVER goto :input_error
echo(%SERVER%| findstr.exe /r /x "[A-Za-z0-9][A-Za-z0-9.:-]*" >nul || goto :server_error

set "SSH_USER=root"
set /p "SSH_USER=SSH user [root]: "
if not defined SSH_USER set "SSH_USER=root"
echo(%SSH_USER%| findstr.exe /r /x "[A-Za-z0-9._-][A-Za-z0-9._-]*" >nul || goto :user_error

set "SSH_PORT=22"
set /p "SSH_PORT=SSH port [22]: "
if not defined SSH_PORT set "SSH_PORT=22"
echo(%SSH_PORT%| findstr.exe /r /x "[0-9][0-9]*" >nul || goto :port_error

echo.
echo OpenSSH may now request the SSH password or key confirmation.
echo Preparing the dedicated Simply Sites patch folder...
ssh.exe -p "%SSH_PORT%" "%SSH_USER%@%SERVER%" "rm -rf -- '%REMOTE_DIR%' && mkdir -p -- '%REMOTE_DIR%' && chmod 700 -- '%REMOTE_ROOT%' '%REMOTE_DIR%'" || goto :remote_prepare_error

echo Uploading the verified code patch...
scp.exe -P "%SSH_PORT%" ^
  "%LOCAL_PAYLOAD%\BASE_VERSION" ^
  "%LOCAL_PAYLOAD%\TARGET_VERSION" ^
  "%LOCAL_PAYLOAD%\PATCH-FILES.txt" ^
  "%LOCAL_PAYLOAD%\PATCH-SHA256SUMS" ^
  "%PATCHER_SH%" ^
  "%SSH_USER%@%SERVER%:%REMOTE_DIR%/" || goto :upload_error
scp.exe -P "%SSH_PORT%" -r "%LOCAL_PAYLOAD%\files" "%SSH_USER%@%SERVER%:%REMOTE_DIR%/" || goto :upload_error

echo.
echo Applying the code patch on the server.
echo If sudo is required, enter the Linux user's sudo password.
ssh.exe -tt -p "%SSH_PORT%" "%SSH_USER%@%SERVER%" "chmod 700 '%REMOTE_DIR%/apply-code-patch.sh'; rc=0; if ! command -v bash >/dev/null 2>&1; then echo 'ERROR: bash is required' >&2; rc=1; elif [ \"$(id -u)\" -eq 0 ]; then bash '%REMOTE_DIR%/apply-code-patch.sh' '%REMOTE_DIR%' || rc=$?; elif command -v sudo >/dev/null 2>&1; then sudo bash '%REMOTE_DIR%/apply-code-patch.sh' '%REMOTE_DIR%' || rc=$?; else echo 'ERROR: root or sudo is required' >&2; rc=1; fi; rm -rf -- '%REMOTE_DIR%'; exit $rc"
set "PATCH_RC=%ERRORLEVEL%"

if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
if not "%PATCH_RC%"=="0" goto :patch_error

echo.
echo ============================================================
echo   CODE PATCH COMPLETED SUCCESSFULLY
echo ============================================================
echo Existing Nginx, URLs, ENV, secrets, assets and data were kept.
echo.
pause
exit /b 0

:upload_error
echo Upload failed. Cleaning only the dedicated Simply Sites patch folder.
ssh.exe -p "%SSH_PORT%" "%SSH_USER%@%SERVER%" "rm -rf -- '%REMOTE_DIR%'" >nul 2>&1
goto :failed

:patch_error
echo.
echo ERROR: The server code patch failed. See the exact ERROR line above.
echo Check the explicit ROLLBACK OK, WARNING, FAILED or NOT REQUIRED line above.
goto :failed

:remote_prepare_error
echo ERROR: Could not prepare the dedicated server patch folder.
goto :failed

:extract_error
echo ERROR: Could not extract the selected ZIP package.
goto :failed

:invalid_package
echo ERROR: The selected ZIP is not a complete Simply Sites code patch.
goto :failed

:patcher_missing
echo ERROR: apply-code-patch.sh is missing beside this CMD and inside the ZIP.
goto :failed

:package_missing
echo ERROR: The selected ZIP file does not exist.
goto :failed

:server_error
echo ERROR: Server must contain only hostname or IP characters.
goto :failed

:user_error
echo ERROR: SSH user contains unsupported characters.
goto :failed

:port_error
echo ERROR: SSH port must be numeric.
goto :failed

:input_error
echo ERROR: A Linux server is required.
goto :failed

:local_error
echo ERROR: Could not create %LOCAL_ROOT%.
goto :failed

:missing_ssh
echo ERROR: Windows OpenSSH ssh.exe is not installed.
goto :failed

:missing_scp
echo ERROR: Windows OpenSSH scp.exe is not installed.
goto :failed

:missing_tar
echo ERROR: Windows tar.exe is not installed.
goto :failed

:cancelled
echo Code patch cancelled. Nothing was changed.
if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
exit /b 0

:failed
if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
echo.
echo CODE PATCH NOT COMPLETED
pause
exit /b 1
