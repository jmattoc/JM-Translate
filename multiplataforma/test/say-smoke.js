// «Dilo en español» de punta a punta: micrófono simulado (audio en español) → motor local → IA simulada → inglés en pantalla.
const http = require('http');
const seen = [];
const mock = http.createServer((req, res) => {
  let body = ''; req.on('data', c => (body += c)); req.on('end', () => {
    const r = JSON.parse(body); seen.push(r.messages[0].content);
    const text = 'KEYS: example → test\nEN: This is the English version.\nPRON: dis is de IN-glish VER-shon.\nES: Esta es la versión.\nHINT: prueba';
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (let i = 0; i < text.length; i += 9) res.write(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(i, i + 9) } })}\n\n`);
    res.end();
  });
}).listen(5998);
process.env.JMC_ANTHROPIC_URL = 'http://127.0.0.1:5998';
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'jmc-')));
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', e => { if (e.level === 'error' || e.level >= 3) console.log('CONSOLE', e.message); });
  win.webContents.on('did-finish-load', async () => {
    const js = c => win.webContents.executeJavaScript(c, true);
    await js(`window.jmc.setConfig({ anthropicKey: 'k', autoStart: false }).then(c => { cfg = c; return true; })`);
    await js(`document.getElementById('sayBtn').click(); true`);
    await new Promise(r => setTimeout(r, 6000));
    await js(`document.getElementById('sayBtn').click(); true`);
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      const t = await js(`document.getElementById('copilotHint').innerText + ' || ' + document.getElementById('copilotEn').innerText + ' || ' + document.getElementById('copilotPron').innerText`);
      if (/Tu respuesta|No se pudo|No te escuché/.test(t)) { console.log('RESULT', t); break; }
    }
    console.log('AI RECIBIO', JSON.stringify(seen[0] || ''));
    await js(`document.getElementById('emergencyBtn').click(); document.querySelector('#emergency button').click(); true`);
    await new Promise(r => setTimeout(r, 300));
    console.log('FRASE', await js(`document.getElementById('copilotEn').innerText + ' || ' + document.getElementById('copilotPron').innerText`));
    fs.writeFileSync('/tmp/jmc-say.png', (await win.webContents.capturePage()).toPNG());
    mock.close(); app.quit();
  });
});
require('../main.js');
