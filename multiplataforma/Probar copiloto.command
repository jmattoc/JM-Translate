#!/bin/zsh
# Hace 30 preguntas típicas de entrevista al copiloto y guarda el resultado en logs/eval-*.txt
export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && source "$NVM_DIR/nvm.sh"
export PATH="$HOME/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$HOME/Projects/jm-translate/multiplataforma" || exit 1
node test/copilot-eval.js
read -k1 "?Pulsa una tecla para cerrar…"
