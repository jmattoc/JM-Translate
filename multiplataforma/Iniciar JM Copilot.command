#!/bin/zsh
# Descarga (o actualiza) JM Copilot, instala lo necesario, baja el motor de voz la primera vez y lo abre.
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && source "$NVM_DIR/nvm.sh"
export PATH="$HOME/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

cd "$HOME/Projects" || exit 1
echo "== JM Copilot =="
if ! command -v node >/dev/null; then
  echo "No encontré Node.js. Instálalo desde https://nodejs.org (versión LTS) y vuelve a abrir este archivo."
  read -k1 "?Pulsa una tecla para cerrar…"; exit 1
fi
echo "Node $(node -v)"

if [ -d jm-translate/.git ]; then
  echo "Actualizando…"
  git -C jm-translate checkout -- multiplataforma/package-lock.json 2>/dev/null  # npm lo reescribe; no es un cambio tuyo
  git -C jm-translate pull --ff-only || echo "(no se pudo actualizar; sigo con la versión que tienes)"
else
  echo "Descargando…"; git clone https://github.com/jmattoc/jm-translate.git
fi

cd jm-translate/multiplataforma || exit 1
# Solo instala si cambiaron las dependencias (antes corría npm install en cada arranque: lento y gasta procesador).
if [ -x node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ] && cmp -s package.json node_modules/.jm-package.json && [ "$(cat node_modules/.jm-node 2>/dev/null)" = "$(node -v)" ]; then
  echo "Dependencias al día."
else
  echo "Instalando dependencias…"
  npm install --no-audit --no-fund || { read -k1 "?Falló la instalación. Pulsa una tecla para cerrar…"; exit 1; }
  cp package.json node_modules/.jm-package.json; node -v > node_modules/.jm-node
fi

# Motor de voz local (gratis, sin internet durante la entrevista). Solo la primera vez: ~490 MB.
M=models
P=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
BASE=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models
mkdir -p "$M"
[ -f "$M/silero_vad.onnx" ] || curl -L --fail -o "$M/silero_vad.onnx" "$BASE/silero_vad.onnx"
if [ ! -f "$M/$P/encoder.int8.onnx" ]; then
  echo "Descargando el motor de voz (~490 MB, solo esta vez)…"
  curl -L --fail -C - --retry 20 --retry-delay 3 --speed-limit 20000 --speed-time 20 -o "$M/$P.tar.bz2" "$BASE/$P.tar.bz2" && tar xjf "$M/$P.tar.bz2" -C "$M" && rm -f "$M/$P.tar.bz2"
fi

# Huella de voz para «Solo traducir mi voz» (~26 MB, solo la primera vez)
SPK=wespeaker_en_voxceleb_resnet34_LM.onnx
[ -f "$M/$SPK" ] || { echo "Descargando el reconocedor de tu voz (~26 MB)…"; curl -L --fail --retry 5 -o "$M/$SPK" "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/$SPK"; }

# Cierra el JM Copilot que esté abierto (así siempre queda la versión nueva, una sola ventana)
pkill -f "multiplataforma/node_modules/electron/dist/Electron.app" 2>/dev/null && sleep 2
echo "Abriendo JM Copilot…"
# Se abre como app propia (no desde Terminal) para que macOS use el permiso de «Electron»
# en Grabación de pantalla y audio del sistema, y no se lo pida a Terminal.
osascript -e 'tell application "Electron" to quit' >/dev/null 2>&1
open -n node_modules/electron/dist/Electron.app --args "$PWD"
echo "Listo. Ya puedes cerrar esta ventana."
