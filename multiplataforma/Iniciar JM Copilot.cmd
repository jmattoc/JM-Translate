@echo off
setlocal
rem Descarga (o actualiza) JM Copilot, instala lo necesario, baja el motor de voz la primera vez y lo abre.
rem Requiere Node.js (nodejs.org) y Git (git-scm.com). Windows 10 1803 o posterior (trae curl y tar).
title JM Copilot
echo == JM Copilot ==
where node >nul 2>nul || (echo No encontre Node.js. Instalalo desde https://nodejs.org y vuelve a abrir este archivo. & pause & exit /b 1)
where git >nul 2>nul || (echo No encontre Git. Instalalo desde https://git-scm.com y vuelve a abrir este archivo. & pause & exit /b 1)

if not exist "%USERPROFILE%\Projects" mkdir "%USERPROFILE%\Projects"
cd /d "%USERPROFILE%\Projects"
if exist jm-translate\.git (
  echo Actualizando...
  git -C jm-translate checkout -- multiplataforma/package-lock.json 2>nul
  git -C jm-translate pull --ff-only || echo (no se pudo actualizar; sigo con la version que tienes)
) else (
  echo Descargando...
  git clone https://github.com/jmattoc/jm-translate.git || (pause & exit /b 1)
)

cd jm-translate\multiplataforma
rem Solo instala si cambiaron las dependencias (antes corria npm install en cada arranque).
set NEED=1
if exist node_modules\electron\dist\electron.exe if exist node_modules\.jm-package.json (
  fc /b package.json node_modules\.jm-package.json >nul 2>nul && set NEED=0
)
for /f "delims=" %%v in ('node -v') do set NODEV=%%v
if exist node_modules\.jm-node (
  set /p OLDV=<node_modules\.jm-node
) else (
  set OLDV=
)
if not "%OLDV%"=="%NODEV%" set NEED=1
if "%NEED%"=="1" (
  echo Instalando dependencias...
  call npm install --no-audit --no-fund || (echo Fallo la instalacion. & pause & exit /b 1)
  copy /y package.json node_modules\.jm-package.json >nul
  echo %NODEV%>node_modules\.jm-node
) else (
  echo Dependencias al dia.
)

set M=models
set P=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
set BASE=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models
if not exist %M% mkdir %M%
if not exist %M%\silero_vad.onnx curl -L --fail -o %M%\silero_vad.onnx %BASE%/silero_vad.onnx
if not exist %M%\%P%\encoder.int8.onnx (
  echo Descargando el motor de voz ^(~490 MB, solo esta vez^)...
  curl -L --fail -C - --retry 20 --retry-delay 3 -o %M%\%P%.tar.bz2 %BASE%/%P%.tar.bz2 && tar xjf %M%\%P%.tar.bz2 -C %M% && del %M%\%P%.tar.bz2
)

echo Abriendo JM Copilot...
start "" "node_modules\electron\dist\electron.exe" "%CD%"
echo Listo. Ya puedes cerrar esta ventana.
timeout /t 5 >nul
