@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title Simply Sites - Offline Installer

echo.
echo ==================================================
echo  Simply Sites - Offline Podman Installer
echo ==================================================
echo.

if not exist "%~dp0payload.tar" (
  echo ERROR: payload.tar was not found next to INSTALL.cmd
  pause
  exit /b 1
)

where ssh.exe >nul 2>&1 || (
  echo ERROR: Windows OpenSSH client ^(ssh.exe^) is not installed.
  pause
  exit /b 1
)
where scp.exe >nul 2>&1 || (
  echo ERROR: Windows OpenSSH client ^(scp.exe^) is not installed.
  pause
  exit /b 1
)

set "SERVER="
set /p "SERVER=Linux server IP or DNS name: "
if not defined SERVER (
  echo ERROR: Server is required.
  pause
  exit /b 1
)

set "SSH_USER=root"
set /p "SSH_USER_INPUT=SSH user [root]: "
if defined SSH_USER_INPUT set "SSH_USER=%SSH_USER_INPUT%"

set "SSH_PORT=22"
set /p "SSH_PORT_INPUT=SSH port [22]: "
if defined SSH_PORT_INPUT set "SSH_PORT=%SSH_PORT_INPUT%"

set "REMOTE_ARCHIVE=/tmp/simply-sites-payload-%RANDOM%-%RANDOM%.tar"
set "REMOTE_DIR=/tmp/simply-sites-install-%RANDOM%-%RANDOM%"
set "TARGET=%SSH_USER%@%SERVER%"

echo.
echo Uploading the signed package to %TARGET% ...
scp.exe -P "%SSH_PORT%" "%~dp0payload.tar" "%TARGET%:%REMOTE_ARCHIVE%"
if errorlevel 1 (
  echo ERROR: Upload failed. Check the address, SSH port, and login.
  pause
  exit /b 1
)

echo.
echo Starting the Linux installer. Origami secrets are requested inside the SSH session and are not stored on Windows.
ssh.exe -p "%SSH_PORT%" -t "%TARGET%" "mkdir -p '%REMOTE_DIR%' && tar -xf '%REMOTE_ARCHIVE%' -C '%REMOTE_DIR%' && rc=0; if [ \"$(id -u)\" -eq 0 ]; then bash '%REMOTE_DIR%/install.sh' '%REMOTE_DIR%' || rc=$?; else sudo bash '%REMOTE_DIR%/install.sh' '%REMOTE_DIR%' || rc=$?; fi; rm -rf '%REMOTE_DIR%' '%REMOTE_ARCHIVE%'; exit $rc"
set "RC=%ERRORLEVEL%"

echo.
if "%RC%"=="0" (
  echo Installation completed successfully.
) else (
  echo Installation failed with exit code %RC%.
)
pause
exit /b %RC%
