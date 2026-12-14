// Prueba de humo: abre la app real, registra errores de consola y guarda capturas.
// Uso: xvfb-run -a npx electron test/smoke.js
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'jmc-')));
const errors = [];
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (e) => { const m = e.message ?? e; if ((e.level ?? 0) === 'error' || e.level >= 3) errors.push(String(m)); });
  win.webContents.on('did-finish-load', async () => {
    await new Promise(r => setTimeout(r, 800));
    const out = process.env.SMOKE_OUT || '/tmp';
    fs.writeFileSync(path.join(out, 'jmc-main.png'), (await win.webContents.capturePage()).toPNG());
    // Simula una respuesta del copiloto y subtítulos para ver el diseño lleno.
    await win.webContents.executeJavaScript(`
      document.getElementById('copilotBox').classList.remove('hidden');
      document.getElementById('copilotHint').textContent = 'Preguntaron: decisión de arquitectura · 1.3 s';
      document.getElementById('copilotEn').textContent = 'At Contasis I moved old PHP systems to React and microservices. Heavy jobs run in workers on a separate server. Now the services are reusable and easier to maintain.';
      document.getElementById('copilotKeys').textContent = '🔑 PHP legacy → React + microservices → workers on separate server → reusable, faster';
      document.getElementById('copilotPron').textContent = '🗣 at kon-TA-sis ai muvd old pi-eich-PI SIS-tems tu ri-AKT and MAI-kro-ser-vi-ses.';
      document.getElementById('copilotEs').textContent = 'En Contasis migré sistemas PHP antiguos a React y microservicios. Los procesos pesados corren en workers en otro servidor. Ahora los servicios son reutilizables y más fáciles de mantener.';
      const l = document.getElementById('lines');
      l.innerHTML = '<div class="line"><div class="orig">Tell me about a hard architecture decision you made.</div><div class="tr">Cuéntame sobre una decisión de arquitectura difícil que hayas tomado.</div></div>';
      document.getElementById('interim').textContent = 'And how did you measure';
      document.getElementById('status').textContent = 'Escuchando'; document.getElementById('status').className='status live';
      true`);
    await new Promise(r => setTimeout(r, 300));
    fs.writeFileSync(path.join(out, 'jmc-live.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript(`document.getElementById('viewBtn').click(); true`);
    await new Promise(r => setTimeout(r, 500));
    fs.writeFileSync(path.join(out, 'jmc-keys.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript(`document.getElementById('settingsBtn').click(); true`);
    await new Promise(r => setTimeout(r, 1200));
    fs.writeFileSync(path.join(out, 'jmc-settings.png'), (await win.webContents.capturePage()).toPNG());
    const api = await win.webContents.executeJavaScript(`typeof window.jmc.copilot + ' ' + typeof TranscriptState`);
    console.log('API:', api, '| errores:', errors.length ? errors : 'ninguno');
    app.quit();
  });
});
require('../main.js');
