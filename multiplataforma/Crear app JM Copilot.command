#!/bin/zsh
# Crea «JM Copilot.app» en tu carpeta Aplicaciones (de tu usuario): un doble clic lo actualiza y lo abre sin Terminal.
APP="$HOME/Applications/JM Copilot.app"
mkdir -p "$HOME/Applications"
rm -rf "$APP"
osacompile -o "$APP" -e 'do shell script "/bin/zsh \"$HOME/Projects/Iniciar JM Copilot.command\" > /tmp/jm-copilot-inicio.log 2>&1 &"'
ICNS="$HOME/Projects/jm-translate/multiplataforma/node_modules/electron/dist/Electron.app/Contents/Resources/electron.icns"
[ -f "$ICNS" ] && cp "$ICNS" "$APP/Contents/Resources/applet.icns" && touch "$APP"
echo "Listo: «JM Copilot» está en tu carpeta Aplicaciones. Puedes arrastrarlo al Dock."
open -R "$APP"
