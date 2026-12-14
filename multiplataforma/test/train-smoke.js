// Entrenador de punta a punta: micrófono simulado con un audio → motor local → palabras marcadas.
// Uso: xvfb-run -a npx electron --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=audio.wav test/train-smoke.js
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'jmc-')));
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', e => { if (e.level === 'error' || e.level >= 3) console.log('CONSOLE', e.message); });
  win.webContents.on('did-finish-load', async () => {
    const js = c => win.webContents.executeJavaScript(c, true);
    await js(`setCurrent({ q: 'Quote', en: 'Ask not what your country can do for you. Ask what you can do for your country.' }); document.getElementById('copilotBox').classList.remove('hidden'); true`);
    await js(`document.getElementById('trainBtn').click(); true`);
    await new Promise(r => setTimeout(r, 7000));
    await js(`document.getElementById('trainBtn').click(); true`);
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      const t = await js(`document.getElementById('trainResult').innerText`);
      if (/Se entendió|No se pudo/.test(t)) { console.log('RESULT', t.replace(/\n/g, ' | ')); break; }
    }
    fs.writeFileSync('/tmp/jmc-train.png', (await win.webContents.capturePage()).toPNG());
    await js(`document.getElementById('historyOpenBtn').click(); true`);
    await new Promise(r => setTimeout(r, 400));
    fs.writeFileSync('/tmp/jmc-history.png', (await win.webContents.capturePage()).toPNG());
    app.quit();
  });
});
require('../main.js');
