@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Simply Sites - Safe Image Updater

set "INSTALLER_NAME=Simply Sites Safe Image Updater"
set "LOCAL_ROOT=%TEMP%\simply-sites-installer"
set "LOCAL_PAYLOAD=%LOCAL_ROOT%\payload"
set "REMOTE_ROOT=.simply-sites-installer"
set "REMOTE_DIR=.simply-sites-installer/update"
set "PACKAGE="

echo.
echo ============================================================
echo   %INSTALLER_NAME%
echo ============================================================
echo   Updates the existing Simply Sites image only.
echo   Nginx, URLs, ports, ENV, secrets, assets and data stay as-is.
echo.

where ssh.exe >nul 2>&1 || goto :missing_ssh
where scp.exe >nul 2>&1 || goto :missing_scp
where tar.exe >nul 2>&1 || goto :missing_tar

for /f "delims=" %%F in ('dir /s /b /a:-d /o:-d "%~dp0Simply-Sites-RED-Image-*.zip" 2^>nul') do if not defined PACKAGE set "PACKAGE=%%F"
if not defined PACKAGE if exist "%USERPROFILE%\Downloads" (
  for /f "delims=" %%F in ('dir /s /b /a:-d /o:-d "%USERPROFILE%\Downloads\Simply-Sites-RED-Image-*.zip" 2^>nul') do if not defined PACKAGE set "PACKAGE=%%F"
)
if not defined PACKAGE (
  echo No Simply-Sites-RED-Image-*.zip package was found in Downloads.
  set /p "PACKAGE=Paste the full ZIP path: "
)
if not exist "%PACKAGE%" goto :package_missing

echo Package: %PACKAGE%
set "CONFIRM="
set /p "CONFIRM=Continue with this package? [Y/n]: "
if /i "%CONFIRM%"=="n" goto :cancelled
if /i "%CONFIRM%"=="no" goto :cancelled

if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
mkdir "%LOCAL_PAYLOAD%" || goto :local_error
tar.exe -xf "%PACKAGE%" -C "%LOCAL_PAYLOAD%" || goto :extract_error

for %%F in (VERSION IMAGE_REF SHA256SUMS simply-sites-image-amd64.tar.gz) do (
  if not exist "%LOCAL_PAYLOAD%\%%F" goto :invalid_package
)

set "UPDATER_SH=%~dp0update-image.sh"
if not exist "%UPDATER_SH%" set "UPDATER_SH=%LOCAL_PAYLOAD%\update-image.sh"
if not exist "%UPDATER_SH%" goto :updater_missing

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
echo Preparing the dedicated Simply Sites update folder...
ssh.exe -p "%SSH_PORT%" "%SSH_USER%@%SERVER%" "rm -rf -- '%REMOTE_DIR%' && mkdir -p -- '%REMOTE_DIR%' && chmod 700 -- '%REMOTE_ROOT%' '%REMOTE_DIR%'" || goto :remote_prepare_error

echo Uploading the verified image package...
scp.exe -P "%SSH_PORT%" ^
  "%LOCAL_PAYLOAD%\VERSION" ^
  "%LOCAL_PAYLOAD%\IMAGE_REF" ^
  "%LOCAL_PAYLOAD%\SHA256SUMS" ^
  "%LOCAL_PAYLOAD%\simply-sites-image-amd64.tar.gz" ^
  "%UPDATER_SH%" ^
  "%SSH_USER%@%SERVER%:%REMOTE_DIR%/" || goto :upload_error

echo.
echo Starting the safe server update.
echo If sudo is required, enter the Linux user's sudo password.
ssh.exe -tt -p "%SSH_PORT%" "%SSH_USER%@%SERVER%" "chmod 700 '%REMOTE_DIR%/update-image.sh'; rc=0; if ! command -v bash >/dev/null 2>&1; then echo 'ERROR: bash is required' >&2; rc=1; elif [ \"$(id -u)\" -eq 0 ]; then bash '%REMOTE_DIR%/update-image.sh' '%REMOTE_DIR%' || rc=$?; elif command -v sudo >/dev/null 2>&1; then sudo bash '%REMOTE_DIR%/update-image.sh' '%REMOTE_DIR%' || rc=$?; else echo 'ERROR: root or sudo is required' >&2; rc=1; fi; rm -rf -- '%REMOTE_DIR%'; exit $rc"
set "UPDATE_RC=%ERRORLEVEL%"

if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
if not "%UPDATE_RC%"=="0" goto :update_error

echo.
echo ============================================================
echo   UPDATE COMPLETED SUCCESSFULLY
echo ============================================================
echo Existing Nginx, URLs, ENV, secrets, assets and data were kept.
echo Cleanup was limited to Simply Sites installer files and old
echo images carrying the com.simplyapp.product=binuy561 label.
echo.
pause
exit /b 0

:upload_error
echo Upload failed. Cleaning only the dedicated Simply Sites update folder.
ssh.exe -p "%SSH_PORT%" "%SSH_USER%@%SERVER%" "rm -rf -- '%REMOTE_DIR%'" >nul 2>&1
goto :failed

:update_error
echo.
echo ERROR: The server update failed. See the message above.
echo Check the explicit ROLLBACK OK, WARNING, FAILED or NOT REQUIRED line above.
goto :failed

:remote_prepare_error
echo ERROR: Could not prepare the dedicated server update folder.
goto :failed

:extract_error
echo ERROR: Could not extract the selected ZIP package.
goto :failed

:invalid_package
echo ERROR: The selected ZIP is not a complete Simply Sites image package.
goto :failed

:updater_missing
echo ERROR: update-image.sh is missing beside this CMD and inside the ZIP.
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
echo Update cancelled. Nothing was changed.
if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
exit /b 0

:failed
if exist "%LOCAL_ROOT%" rmdir /s /q "%LOCAL_ROOT%"
echo.
echo UPDATE NOT COMPLETED
pause
exit /b 1
