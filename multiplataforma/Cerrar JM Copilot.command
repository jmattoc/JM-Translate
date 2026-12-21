#!/bin/bash
# Cierra JM Copilot (y cualquier ventana de Electron abierta desde la carpeta del proyecto)
osascript -e 'tell application "Electron" to quit' >/dev/null 2>&1
sleep 2
pkill -f "multiplataforma/node_modules/electron/dist/Electron.app" 2>/dev/null
echo "JM Copilot cerrado. Ya puedes cerrar esta ventana."
