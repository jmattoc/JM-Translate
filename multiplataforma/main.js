// JM Copilot: ventana flotante con subtítulos en español y copiloto de respuestas. Windows y Mac.
const { app, BrowserWindow, ipcMain, session, desktopCapturer, globalShortcut } = require('electron');
const fs = require('fs');
const path = require('path');
const ai = require('./ai');

const DEFAULTS = {
  anthropicKey: '',
  deepgramKey: '',
  profile: '',
  model: 'claude-haiku-5-5',
  source: 'system',          // 'system' = audio del sistema; si no, deviceId de una entrada (BlackHole, CABLE Output…)
  hideFromCapture: true,
  alwaysOnTop: true,
  copilot: true,
  autoStart: true,
};

const configPath = () => path.join(app.getPath('userData'), 'config.json');
let cfg = { ...DEFAULTS };
let win;

function loadConfig() {
  try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) }; } catch { cfg = { ...DEFAULTS }; }
  // Si no pegaste un perfil en Ajustes, se usa perfil.txt junto a la app (fuera de Git).
  if (!cfg.profile || !cfg.profile.trim()) {
    try { cfg.profile = fs.readFileSync(path.join(__dirname, 'perfil.txt'), 'utf8'); } catch { /* sin perfil */ }
  }
}

function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
}

function applyWindowSettings() {
  if (!win) return;
  // Windows: WDA_EXCLUDEFROMCAPTURE. Mac: sharingType = none (en macOS 15+ algunas apps igual la capturan).
  win.setContentProtection(!!cfg.hideFromCapture);
  win.setAlwaysOnTop(!!cfg.alwaysOnTop, 'floating');
}

function createWindow() {
  win = new BrowserWindow({
    width: 560,
    height: 680,
    minWidth: 380,
    minHeight: 300,
    title: 'JM Copilot',
    backgroundColor: '#15171c',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  applyWindowSettings();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  loadConfig();

  // Audio del sistema: getDisplayMedia en la página + 'loopback' aquí (Windows; Mac 14.2+ con permiso de audio).
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] })
      .then(sources => callback({ video: sources[0], audio: 'loopback' }))
      .catch(() => callback(null));
  });

  ipcMain.handle('config:get', () => cfg);
  ipcMain.handle('config:set', (_e, patch) => {
    cfg = { ...cfg, ...patch };
    saveConfig();
    applyWindowSettings();
    return cfg;
  });
  ipcMain.handle('ai:translate', (_e, text) => ai.translate(cfg, text));
  ipcMain.handle('ai:copilot', (_e, question, context) => ai.copilot(cfg, question, context));

  createWindow();

  // Mostrar/ocultar la ventana desde cualquier app.
  globalShortcut.register('CommandOrControl+Alt+J', () => {
    if (!win) return;
    if (win.isVisible()) win.hide(); else win.showInactive();
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
