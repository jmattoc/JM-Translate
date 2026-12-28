// JM Copilot: ventana flotante con subtítulos en español y copiloto de respuestas. Windows y Mac.
const { app, BrowserWindow, ipcMain, session, desktopCapturer, globalShortcut, utilityProcess, systemPreferences, shell, dialog } = require('electron');
const { KbStore, ctxIdOf } = require('./kbstore');
const fs = require('fs');
const path = require('path');
const ai = require('./ai');
const { modelsReady } = require('./local-stt');
const { PhoneServer } = require('./phone');
const tts = require('./tts');
const sysmic = require('./sysmic');
const net = require('./net');
const { EngineHost } = require('./engine');
const { ensureModels } = require('./models-download');

// Con el lanzador, los modelos están junto a la app. En la app instalada (.exe/.dmg) el programa va comprimido y es de solo
// lectura: se usan desde la carpeta de datos del usuario, y la app los baja sola la primera vez (models-download.js).
const MODELS_DIR = app.isPackaged ? path.join(app.getPath('userData'), 'models') : path.join(__dirname, 'models');

const DEFAULTS = {
  anthropicKey: '',
  deepgramKey: '',
  profile: '',
  model: 'claude-haiku-5-5',
  source: 'system',          // 'system' = audio del sistema; si no, deviceId de una entrada (BlackHole, CABLE Output…)
  hideFromCapture: true,
  alwaysOnTop: true,
  copilot: true,
  talkModel: 'claude-sonnet-5-6', // «Conversar»: el modelo que mejor conversa
  talkVoice: 'pro',          // «Conversar»: 'pro' = clon profesional · 'instant' = instantáneo
  micEngine: 'local',        // motor de tu micrófono en español: 'local' | 'deepgram'
  dgMigrated: 0,             // 2 = ya se volvió al motor de la computadora por defecto
  engine: 'local',           // 'local' = en tu computadora, gratis; 'deepgram' = en la nube
  autoStart: false,          // escuchar apenas se abre (en Ajustes)
  esLive: false,             // experimental: en español, por pedazos mientras hablan. Apagado: con trozos tan cortos salía con acento raro
  esMethod: null,            // sin elegir = leer el texto con tu voz (lo que mejor sonó, 0.3 s).
                             // cómo se convierte la voz en español: lo eliges en «Comparar voces» ({ kind, model, voice })
  esNatural: true,           // en español: voz a voz (conserva emoción, ritmo y risa); si falla, se lee el texto
  voiceLang: 'en',           // en qué idioma sale tu voz: 'en' (se traduce) o 'es' (lo que se dice, con tu voz)
  setupSkipMic: false,       // en la guía inicial eligió seguir sin micrófono virtual
  phone: false,              // teleprompter en el celular (misma wifi)
  answerView: 'full',        // 'full' = respuesta completa grande; 'keys' = ideas clave grandes
  job: '',                   // descripción del puesto de la entrevista actual
  prep: [],                  // preguntas y respuestas preparadas para esa oferta
  // «Mi voz en inglés»: hablas en español, sale en inglés por un micrófono virtual
  ttsProvider: 'elevenlabs', // 'elevenlabs' (puede clonar tu voz) | 'openai'
  elevenKey: '',
  elevenVoiceId: '',         // se llena solo al clonar tu voz
  openaiKey: '',
  openaiVoice: 'onyx',
  voiceOutput: '',           // deviceId de salida: BlackHole 2ch (Mac) o CABLE Input (Windows)
  voiceMonitor: true,        // escucharte también por tus audífonos
  voiceStream: true,         // la voz empieza a sonar mientras se genera (más rápido)
  hearSpanish: false,        // escuchar en tus audífonos, en español, lo que dice el otro (además de los subtítulos). Apagado por defecto
  onlyMyVoice: false,        // «Solo yo»: con tu huella de voz registrada, otra persona que se cuele por el micrófono no se traduce
  voicePrint: null,          // tu huella de voz (se registra en Ajustes)
  kbNotes: [],               // «Lo que sé»: tus notas para que la IA responda (cada una puede vencer hoy o en una semana)
  kbSuggest: true,           // mostrar en pantalla la respuesta cuando te preguntan algo que está en tus notas
  kbAutoAnswer: false,       // «Responder por mí»: contesta con tu voz, solo con lo que está en tus notas
  kbMyName: '',              // tu nombre: si está, solo responde por ti cuando te nombran («Oye Javier, ¿cómo va…?»)
  kbContexts: [{ id: 'general', name: 'General' }], // clientes o contextos (Contasis, Cálidda, Win…); «General» vale en todos
  kbCtx: 'general',          // el contexto activo ahora
  kbLearn: false,            // «Aprender de mis conversaciones»: anota decisiones, fechas y compromisos (nunca en Modo reunión)
  kbWeb: true,               // Jarvis busca en internet si tus notas no tienen la respuesta       // «Responder por mí»: contesta con tu voz, solo con lo que está en tus notas
  voiceBargeIn: true,        // en modo continuo, tu voz traducida se calla si la otra persona empieza a hablar
  voiceContinuous: true,     // modo continuo: traduce por pedazos que se entienden solos, audio seguido sin huecos, se calla si el otro habla
  voicePTT: true,
  aiSuggest: false,          // «💡 IA»: sugerencias de respuesta solo cuando las activas
  voiceSuggest: true,        // con «Mi voz» encendida, igual mostrar la respuesta sugerida (en español)
  meetingMode: false,        // 🛡 Modo reunión: no guarda lo que se dice ni graba la conversación
  retentionDays: 7,          // registros y grabaciones se borran solos pasados estos días
  holdKeyHook: false,        // tecla global (Command/Option derecha): APAGADA — en la Mac colgó el teclado y el mouse            // pulsar para hablar: Cmd/Ctrl+Option+B empieza, otra vez envía al instante
  voiceTone: true,           // tono suave en tus audífonos al terminar de sonar tu inglés
  micMigrated: false,        // la opción de abajo venía encendida: se apagó una vez (desconfiguraba el audio de otras apps)
  voiceAutoMic: false,        // al activar «Mi voz», la Mac usa el micrófono virtual como predeterminado y lo devuelve al apagarla
  sysmicPrevious: '',        // micrófono que había antes (para devolverlo aunque la app se cierre mal)
  voiceRecord: false,        // grabar la conversación (lo que te dicen + tu voz en inglés) para revisarla
  voiceSpeed: 1.0,
  voiceTone2: 'calm',
  voiceProsody: true,
  voicePassLaugh: true,      // tu risa (y «mmm», «ah») pasa con tu voz real, sin traducir        // tu voz en inglés acompaña tu forma de hablar (más rápido/lento, más calmado/expresivo)        // tono de tu voz clonada: calm (predeterminado), normal, expressive
};

const configPath = () => path.join(app.getPath('userData'), 'config.json');
let cfg = { ...DEFAULTS };
let win;
let lastCaptureProblem = '';

function loadConfig() {
  try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) }; } catch { cfg = { ...DEFAULTS }; }
  if (!cfg.micMigrated) { cfg.micMigrated = true; cfg.voiceAutoMic = false; }
  if (cfg.dgMigrated !== 2) { cfg.dgMigrated = 2; cfg.micEngine = 'local'; } // por defecto, la computadora; Deepgram se elige en el combo
  if (!cfg.liveMigrated) { cfg.liveMigrated = true; cfg.esLive = false; }
  // Si no pegaste un perfil en Ajustes, se usa perfil.txt junto a la app (fuera de Git).
  if (!cfg.profile || !cfg.profile.trim()) {
    try { cfg.profile = fs.readFileSync(path.join(__dirname, 'perfil.txt'), 'utf8'); } catch { /* sin perfil */ }
  }
}

function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  // Las notas de «Lo que sé» viven en sus archivos (una carpeta, un archivo por cliente), no en la configuración.
  const { kbNotes, kbContexts, ...rest } = cfg; void kbNotes; void kbContexts;
  fs.writeFileSync(configPath(), JSON.stringify(rest, null, 2));
}

function applyWindowSettings() {
  if (!win) return;
  // Windows: WDA_EXCLUDEFROMCAPTURE. Mac: sharingType = none (en macOS 15+ algunas apps igual la capturan).
  win.setContentProtection(!!cfg.hideFromCapture);
  win.setAlwaysOnTop(!!cfg.alwaysOnTop, 'floating');
}

// El lanzador que abres está en tu carpeta Projects (fuera del repositorio) y era una copia vieja: se actualiza solo
// con el del repositorio (guardando el anterior como .bak). Mac: «Iniciar JM Copilot.command»; Windows: «.cmd».
function updateLauncher(log) {
  try {
    const name = process.platform === 'win32' ? 'Iniciar JM Copilot.cmd' : process.platform === 'darwin' ? 'Iniciar JM Copilot.command' : null;
    if (!name) return;
    const mine = path.join(__dirname, name), yours = path.join(require('os').homedir(), 'Projects', name);
    if (!fs.existsSync(mine) || !fs.existsSync(yours)) return;
    const a = fs.readFileSync(mine, 'utf8'), b = fs.readFileSync(yours, 'utf8');
    if (a === b || !/JM Copilot/.test(b)) return;
    fs.copyFileSync(yours, yours + '.bak');
    const tmp = yours + '.nuevo';
    fs.writeFileSync(tmp, a);
    if (process.platform !== 'win32') fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, yours); // reemplazo de golpe: si el lanzador sigue abierto, no lee un archivo a medias
    log('ARRANQUE lanzador actualizado (el anterior quedó como .bak)');
  } catch (err) { log('ARRANQUE no pude actualizar el lanzador: ' + err.message); }
}

// ── «🧠 Lo que sé» en archivos (Mac, Windows y Linux por igual) ──
const kbDefaultDir = () => path.join(app.getPath('documents'), 'JM Copilot', 'Conocimiento');
const kbDir = () => cfg.kbDir || kbDefaultDir();
let kbStore = null;
let kbLog = () => {}; // se conecta al registro de la app al arrancar
function kbLoad() {
  const r = kbStore.load();
  cfg.kbNotes = r.notes;
  cfg.kbContexts = r.contexts.map(({ id, name }) => ({ id, name }));
  if (!cfg.kbContexts.some(c => c.id === cfg.kbCtx)) cfg.kbCtx = 'general';
}
function kbSave(contexts, notes) {
  const r = kbStore.save(contexts, notes);
  cfg.kbNotes = r.notes;
  cfg.kbContexts = r.contexts.map(({ id, name }) => ({ id, name }));
  if (r.merged) kbLog(`BASE ${r.merged} nota(s) llegaron de otra computadora o del archivo y se conservaron`);
}
function kbInit() {
  const old = Array.isArray(cfg.kbNotes) ? cfg.kbNotes : [];
  const oldCtx = Array.isArray(cfg.kbContexts) ? cfg.kbContexts : [];
  const oldActive = cfg.kbCtx;
  kbStore = new KbStore(kbDir());
  kbLoad();
  // Una sola vez: las notas que estaban en la configuración pasan a los archivos (con ids de cliente por nombre).
  if (old.length && !fs.readdirSync(kbDir()).some(f => /\.md$/i.test(f))) {
    const idMap = new Map(oldCtx.map(c => [c.id, c.id === 'general' ? 'general' : ctxIdOf(c.name)]));
    const contexts = [{ id: 'general', name: 'General' }, ...oldCtx.filter(c => c.id !== 'general').map(c => ({ id: ctxIdOf(c.name), name: c.name }))];
    kbSave(contexts, old.map(n => ({ ...n, ctx: idMap.get(n.ctx || 'general') || 'general' })));
    if (idMap.has(oldActive)) cfg.kbCtx = idMap.get(oldActive);
    kbLog(`BASE ${old.length} nota(s) pasadas a la carpeta ${kbDir()}`);
  }
  saveConfig();
  // Revisa cada 8 s si cambió algo por fuera (Drive/OneDrive desde otra computadora, o lo editaste a mano).
  setInterval(() => {
    try {
      if (!kbStore.changedOnDisk()) return;
      kbLoad();
      kbLog('BASE la carpeta cambió por fuera: notas recargadas');
      if (win && !win.isDestroyed()) win.webContents.send('kb:changed', { kbNotes: cfg.kbNotes, kbContexts: cfg.kbContexts, kbCtx: cfg.kbCtx });
    } catch (err) { kbLog('BASE no pude revisar la carpeta: ' + err.message); }
  }, 8000);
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

// Una sola ventana de JM Copilot: si se abre otra, se enfoca la que ya estaba.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

// Privacidad: los registros y grabaciones se borran solos pasados N días.
function cleanupOld(days, logDir) {
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  try {
    const dir = path.join(app.getPath('documents'), 'JM Copilot');
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (/\.wav$/i.test(f) && fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch { /* sin carpeta */ }
  try {
    const dir = path.join(logDir, 'pruebas');
    for (const f of fs.readdirSync(dir)) if (/^prueba-.*\.wav$/.test(f) && fs.statSync(path.join(dir, f)).mtimeMs < cutoff) fs.unlinkSync(path.join(dir, f));
  } catch { /* sin pruebas */ }
  try {
    const log = path.join(logDir, 'session.log');
    const iso = new Date(cutoff).toISOString();
    const kept = fs.readFileSync(log, 'utf8').split('\n').filter(l => l && l.slice(0, 24) >= iso);
    fs.writeFileSync(log, kept.join('\n') + (kept.length ? '\n' : ''));
  } catch { /* sin registro */ }
}

app.whenReady().then(() => {
  loadConfig();
  cleanupOld(cfg.retentionDays || 7, path.join(__dirname, 'logs'));

  // Audio del sistema: getDisplayMedia en la página + 'loopback' aquí (Windows; Mac 14.2+ con permiso de audio).
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] })
      .then(sources => {
        if (!sources.length) { lastCaptureProblem = 'sin-permiso'; return callback(null); }
        lastCaptureProblem = '';
        callback({ video: sources[0], audio: 'loopback' });
      })
      .catch(err => { lastCaptureProblem = String(err && err.message); callback(null); });
  });

  // Mac: estado del permiso «Grabación de pantalla y audio del sistema» y atajo a esa pantalla de Configuración.
  ipcMain.handle('capture:diagnose', () => ({
    platform: process.platform,
    screen: process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'n/a',
    microphone: process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'n/a',
    lastCaptureProblem,
  }));
  ipcMain.handle('capture:open-settings', () => {
    if (process.platform === 'darwin') shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  });

  ipcMain.handle('config:get', () => cfg);
  ipcMain.handle('config:set', (_e, patch) => {
    if (patch && (patch.kbNotes || patch.kbContexts) && kbStore) {
      const { kbNotes, kbContexts, ...rest } = patch;
      try { kbSave(kbContexts || cfg.kbContexts, kbNotes || cfg.kbNotes); } catch (err) { logLine('BASE no pude guardar: ' + err.message); throw new Error('No pude guardar en la carpeta de «Lo que sé»: ' + err.message); }
      patch = rest;
    }
    const whoBefore = cfg.onlyMyVoice, langBefore = cfg.voiceLang;
    cfg = { ...cfg, ...patch };
    saveConfig();
    if (cfg.onlyMyVoice !== whoBefore || cfg.voiceLang !== langBefore) engine.setVoice('yo', { ...myVoiceOpts(), guessEnd: cfg.voiceLang === 'es' }); // se aplica al instante
    applyWindowSettings();
    return cfg;
  });
  // ── voz a texto local (proceso aparte) ──
  // Un solo proceso con un solo motor para la reunión, tu micrófono y el entrenador (engine.js).
  const engine = new EngineHost(() => utilityProcess.fork(path.join(__dirname, 'stt-worker.js'), [], { serviceName: 'jm-copilot-voz' }));
  const killWorker = () => engine.stop('ellos');
  ipcMain.handle('stt:local-available', () => modelsReady(MODELS_DIR));
  // Mientras escuchas la reunión, las conexiones con la IA se mantienen abiertas: los subtítulos no pagan el «apretón de manos».
  let sttWarm = null;
  ipcMain.handle('stt:start', async e => {
    net.warm(cfg);
    clearInterval(sttWarm);
    sttWarm = setInterval(() => { if (engine.active('ellos')) net.warm(cfg); else clearInterval(sttWarm); }, 45000);
    const sender = e.sender, send = (ch, d) => { if (!sender.isDestroyed()) sender.send(ch, d); };
    try { await ensureModels(MODELS_DIR, text => send('stt:progress', text)); } catch (err) { return { ok: false, error: 'No pude descargar el motor de voz: ' + err.message }; }
    // En modo continuo el primer texto provisional del otro llega a los 0.5 s: así tu voz se calla rápido si te interrumpe.
    return engine.start('ellos', MODELS_DIR, cfg.voiceContinuous !== false ? { firstInterim: 0.5 } : {}, m => send('stt:message', m), err => send('stt:error', err));
  });
  ipcMain.on('stt:audio', (_e, buf) => engine.audio('ellos', buf));
  ipcMain.on('stt:stop', killWorker);
  app.on('will-quit', () => engine.kill());

  // Registro de prueba: solo si existe multiplataforma/debug.on. Queda en logs/ (fuera de Git) y no sale de tu computadora.
  // Se revisa cada 5 s si existe debug.on (antes se miraba el disco en cada línea).
  let debugFlag = fs.existsSync(path.join(__dirname, 'debug.on')), debugAt = Date.now(), logStream = null;
  const debugOn = () => { if (Date.now() - debugAt > 5000) { debugAt = Date.now(); debugFlag = fs.existsSync(path.join(__dirname, 'debug.on')); } return debugFlag; };
  const logLine = line => {
    if (!debugOn()) return;
    // Modo reunión: no se guarda lo que se dice, solo tiempos y errores.
    if (cfg.meetingMode) {
      if (/^(OIDO|TRAD|PRONUNCIACION|PRACTICA)\b/.test(line)) return;
      line = line.replace(/\[[^\]]*\]/g, '[…]').replace(/=> [^(]*/, '=> … ');
    }
    // Se escribe en segundo plano (antes cada línea frenaba un instante la app).
    if (!logStream) { fs.mkdirSync(path.join(__dirname, 'logs'), { recursive: true }); logStream = fs.createWriteStream(path.join(__dirname, 'logs', 'session.log'), { flags: 'a' }); }
    logStream.write(`${new Date().toISOString()} ${line}\n`);
  };
  app.on('will-quit', () => { if (logStream) logStream.end(); });
  ipcMain.on('log', (_e, line) => logLine(line));
  kbLog = logLine;
  updateLauncher(logLine);
  try { kbInit(); } catch (err) { logLine('BASE no pude abrir la carpeta de «Lo que sé»: ' + err.message); kbStore = kbStore || new KbStore(kbDefaultDir()); }

  // ── entrenador: transcribe tu grabación con el mismo motor ──
  ipcMain.handle('stt:decode', async (_e, buf) => { await ensureModels(MODELS_DIR); return engine.decode(MODELS_DIR, buf); });

  ipcMain.handle('ai:say', (e, id, spanish, context) =>
    ai.sayInEnglish(cfg, spanish, context, partial => { if (!e.sender.isDestroyed()) e.sender.send('ai:copilot-partial', id, partial); }));
  ipcMain.handle('ai:feedback', (_e, question, model, said) => ai.feedback(cfg, question, model, said));
  ipcMain.handle('ai:daily', (_e, spanish) => ai.daily(cfg, spanish));
  ipcMain.handle('words:compare', (_e, expected, heard) => ai.compareWords(expected, heard));

  // ── resumen de la entrevista: se guarda en «Documentos/JM Copilot/» ──
  ipcMain.handle('ai:summary', async (_e, sessionData) => {
    const md = await ai.summarize(cfg, sessionData);
    const dir = path.join(app.getPath('documents'), 'JM Copilot');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `Entrevista ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', 'h')}.md`);
    fs.writeFileSync(file, md + '\n');
    return { md, file };
  });
  ipcMain.handle('file:show', (_e, file) => shell.showItemInFolder(file));
  // Grabación de práctica: lo que te dijeron + tu voz en inglés, en un WAV en «Documentos/JM Copilot/».
  // «Grabar prueba de voz»: solo cuando la persona pulsa el botón. Queda en esta computadora, junto al registro.
  const testDir = path.join(__dirname, 'logs', 'pruebas');
  ipcMain.handle('testrec:save', (_e, buf) => {
    const pcm = Buffer.from(buf), h = Buffer.alloc(44), name = 'prueba-' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + '.wav';
    h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    fs.mkdirSync(testDir, { recursive: true }); fs.writeFileSync(path.join(testDir, name), Buffer.concat([h, pcm]));
    return name;
  });
  // «Comparar motores»: las dos últimas grabaciones pasan por el motor de esta computadora y por Deepgram.
  ipcMain.handle('testrec:compare', async e => {
    if (!cfg.deepgramKey) return { error: 'Falta la clave de Deepgram (⚙ Ajustes → Avanzado).' };
    const dg = require('./deepgram');
    let files = []; try { files = fs.readdirSync(testDir).filter(f => /^prueba-.*\.wav$/.test(f)).sort().slice(-2); } catch { /* no hay */ }
    if (!files.length) return { error: 'Primero graba una prueba.' };
    const saldo = await dg.balance(cfg.deepgramKey); logLine(`MOTORES saldo Deepgram: ${saldo === null ? 'la clave no permite verlo' : saldo.toFixed(2)}`);
    let ok = 0, bad = '';
    await Promise.all(files.flatMap(f => { const b = fs.readFileSync(path.join(testDir, f)).subarray(44), pcm = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - b.length % 2));
      return ['nova-3', 'flux'].map(m => dg.streamFile(cfg.deepgramKey, m, pcm).then(r => { ok++; const w = r.waits.slice().sort((x, y) => x - y); logLine(`MOTORES ${m} ${f}: espera típica ${w[w.length >> 1]} ms, máxima ${w[w.length - 1]} ms, ${r.parts} partes [${r.text}]`); }, err => { bad = err.message; logLine(`MOTORES ${m} ${f}: ERROR ${err.message}`); })); }));
    return ok ? { ok, saldo } : { error: 'Deepgram no respondió: ' + bad };
  });
  ipcMain.handle('testrec:delete', () => { let n = 0; try { for (const f of fs.readdirSync(testDir)) if (/^prueba-.*\.wav$/.test(f)) { fs.unlinkSync(path.join(testDir, f)); n++; } } catch { /* no hay */ } return n; });
  ipcMain.handle('voice:saveRec', (_e, buf) => {
    const dir = path.join(app.getPath('documents'), 'JM Copilot');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `Conversación ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', 'h')}.wav`);
    fs.writeFileSync(file, tts.pcmToWav(new Int16Array(buf)));
    return file;
  });

  // ── «Mi voz en inglés»: tu micrófono, con el mismo motor ──
  let warmTimer = null;
  // Deepgram en el micrófono: solo con salida en español y hablando cualquiera.
  let mic = null;
  const micWanted = () => cfg.micEngine === 'deepgram' && !!cfg.deepgramKey && cfg.voiceLang === 'es' && !(cfg.onlyMyVoice && cfg.voicePrint) && cfg.voiceContinuous !== false;
  function micStream() {
    if (mic) { mic.close(); mic = null; }
    if (micWanted()) mic = new (require('./deepgram').MicStream)(cfg.deepgramKey, t => logLine('MIVOZ ' + t));
  }
  const killVoice = () => { if (mic) { mic.close(); mic = null; } return engine.stop('yo'); };
  ipcMain.handle('voice:start', async e => {
    ensureClonedVoice();
    net.warm(cfg); // abre las conexiones mientras carga el motor de voz
    clearInterval(warmTimer);
    warmTimer = setInterval(() => { if (engine.active('yo')) net.warm(cfg); else clearInterval(warmTimer); }, 45000);
    const sender = e.sender, send = (ch, d) => { if (!sender.isDestroyed()) sender.send(ch, d); };
    try { await ensureModels(MODELS_DIR, text => send('stt:progress', text)); } catch (err) { return { ok: false, error: 'No pude descargar el motor de voz: ' + err.message }; }
    // Modo continuo: corta tu voz en pausas cortitas (0.28 s) para traducir mientras sigues hablando.
    const opts = cfg.voiceContinuous !== false ? { minSilence: 0.28, maxSpeech: 5, firstInterim: 0.6, interimEvery: 0.5, guessEnd: cfg.voiceLang === 'es', passNonSpeech: cfg.voicePassLaugh !== false, ...myVoiceOpts() } : myVoiceOpts();
    micStream();
    return engine.start('yo', MODELS_DIR, opts, m => { if (mic) mic.handle(m, x => send('voice:message', x)); else send('voice:message', m); }, err => { logLine('MIVOZ motor: ' + err); send('voice:error', err); });
  });
  // El reconocedor de tu voz (~26 MB) se baja solo la primera vez, sin depender del lanzador.
  let spkDownload = null;
  function ensureSpeakerModel() {
    const lst = require('./local-stt');
    if (lst.VoicePrint.ready(MODELS_DIR)) return Promise.resolve(true);
    if (spkDownload) return spkDownload;
    const url = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/' + lst.SPEAKER_MODEL;
    const dest = path.join(MODELS_DIR, lst.SPEAKER_MODEL);
    logLine('MIVOZ descargando el reconocedor de tu voz…');
    spkDownload = fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180000) })
      .then(async r => {
        if (!r.ok) throw new Error('descarga ' + r.status);
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length < 1000000) throw new Error('archivo incompleto');
        fs.mkdirSync(MODELS_DIR, { recursive: true });
        fs.writeFileSync(dest + '.part', buf); fs.renameSync(dest + '.part', dest);
        logLine('MIVOZ reconocedor de voz listo'); return true;
      })
      .catch(err => { logLine('MIVOZ no pude bajar el reconocedor de voz: ' + err.message); spkDownload = null; return false; });
    return spkDownload;
  }
  setTimeout(() => ensureSpeakerModel(), 5000);
  // Detector de risa (~28 MB comprimido, una sola vez).
  setTimeout(() => {
    const lst = require('./local-stt');
    if (lst.LaughDetector.ready(MODELS_DIR)) return;
    const url = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/audio-tagging-models/' + lst.LAUGH_DIR + '.tar.bz2';
    const tarPath = path.join(MODELS_DIR, lst.LAUGH_DIR + '.tar.bz2');
    fs.mkdirSync(MODELS_DIR, { recursive: true });
    logLine('MIVOZ descargando el detector de risa…');
    fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(300000) })
      .then(async r => { if (!r.ok) throw new Error('descarga ' + r.status); fs.writeFileSync(tarPath, Buffer.from(await r.arrayBuffer())); })
      .then(() => new Promise((res, rej) => require('child_process').execFile('tar', ['xjf', tarPath, '-C', MODELS_DIR], err => err ? rej(err) : res())))
      .then(() => { try { fs.unlinkSync(tarPath); } catch { /* */ } logLine('MIVOZ detector de risa listo (se usa la próxima vez que prendas Mi voz)'); })
      .catch(err => logLine('MIVOZ no pude bajar el detector de risa: ' + err.message));
  }, 12000);
  setTimeout(() => ensureClonedVoice().catch(() => {}), 8000); // al abrir: busca tu voz clonada más nueva
  function myVoiceOpts() {
    if (cfg.onlyMyVoice === false || !cfg.voicePrint) return {};
    if (!require('./local-stt').VoicePrint.ready(MODELS_DIR)) { logLine('MIVOZ falta el modelo de huella de voz: abre «Iniciar JM Copilot» para descargarlo'); return {}; }
    return { voicePrint: cfg.voicePrint, minScore: cfg.myVoiceScore || 0.34 };
  }
  // Registrar tu huella de voz (Ajustes → «Registrar mi voz»).
  ipcMain.handle('voice:enroll', async (_e, buf) => (await ensureSpeakerModel()) ? enroll(buf) : { ok: false, error: 'No pude bajar el reconocedor de voz (revisa internet y vuelve a intentar).' });
  const enroll = buf => new Promise(resolve => {
    const w = utilityProcess.fork(path.join(__dirname, 'stt-worker.js'), [], { serviceName: 'jm-copilot-huella' });
    const done = r => { try { w.kill(); } catch { /* */ } resolve(r); };
    w.on('message', m => {
      if (m.type !== 'enrolled') return;
      if (!m.print) return done({ ok: false, error: m.error || 'Muy corto: habla al menos 15 segundos.' });
      cfg = { ...cfg, voicePrint: m.print, onlyMyVoice: true }; saveConfig(); engine.setVoice('yo', myVoiceOpts());
      logLine(`MIVOZ huella de voz registrada (${m.parts} tramos)`);
      done({ ok: true, parts: m.parts });
    });
    w.on('exit', () => resolve({ ok: false, error: 'el motor se cerró' }));
    w.postMessage({ type: 'enroll', id: 1, buf, modelsDir: MODELS_DIR });
  });
  ipcMain.on('voice:audio', (_e, buf) => { if (mic) mic.audio(buf); engine.audio('yo', buf); });
  ipcMain.on('voice:stop', killVoice);
  ipcMain.on('voice:live', (_e, on) => engine.setVoice('yo', { ...myVoiceOpts(), live: !!on }));
  ipcMain.on('voice:end', () => engine.end('yo'));
  // Micrófono predeterminado del sistema ↔ micrófono virtual.
  const setPrev = prev => { cfg = { ...cfg, sysmicPrevious: prev || '' }; saveConfig(); };
  let beatTimer = null;
  ipcMain.handle('voice:sysmic', async (_e, on, hint) => {
    if (!on) {
      clearInterval(beatTimer); beatTimer = null; sysmic.stopBeat();
      const prev = cfg.sysmicPrevious; setPrev(''); return sysmic.restore(prev, logLine);
    }
    sysmic.beat(); clearInterval(beatTimer); beatTimer = setInterval(sysmic.beat, 10000);
    const r = await sysmic.useVirtual(hint, logLine);
    if (r.ok && r.previous && !cfg.sysmicPrevious) setPrev(r.previous); // nunca pisar el que ya estaba guardado
    return r;
  });
  // Al abrir: si la Mac quedó con el micrófono virtual (la app se cerró con «Mi voz» activa), se devuelve uno real.
  { const prev = cfg.sysmicPrevious; setPrev(''); sysmic.stopBeat(); sysmic.restore(prev, logLine); }
  if (process.platform === 'darwin') {
    sysmic.installGuard(logLine); // vigilante de la Mac: funciona aunque la app se cierre o se cuelgue
    // Y dentro de la app: con «Mi voz» apagada, el micrófono nunca debe quedarse en el virtual.
    setInterval(() => { if (!beatTimer) sysmic.restore('', logLine).catch(() => {}); }, 15000);
  }
  app.on('will-quit', () => { clearInterval(beatTimer); sysmic.stopBeat(); sysmic.restoreSync(cfg.sysmicPrevious); setPrev(''); });
  const toSpanish = text => (ai.looksEnglish(text) ? ai.translate(cfg, text) : Promise.resolve(text));
  // español → inglés (Claude) → audio (ElevenLabs/OpenAI). Devuelve { en, audio, msAi, msTts }.
  ipcMain.handle('voice:speak', async (_e, spanish, context) => {
    if (cfg.voiceLang === 'es') {
      const t0 = Date.now(), text = await toSpanish(spanish), msAi = Date.now() - t0;
      await ensureClonedVoice();
      return { en: text, audio: await tts.synthesize({ ...cfg, ttsLang: 'es' }, text), msAi, msTts: Date.now() - t0 - msAi };
    }
    const r = await ai.speakAs(cfg, spanish, context);
    if (!r.en) return { en: '', msAi: r.ms };
    await ensureClonedVoice();
    const t0 = Date.now();
    const audio = await tts.synthesize(cfg, r.en);
    return { en: r.en, audio, msAi: r.ms, msTts: Date.now() - t0 };
  });
  // Una vez por semana, con una frase real tuya que ya sonó, se cronometra cada modelo de voz a voz (cuesta unos 100 créditos).
  let stsTiming = false;
  async function pickStsModel(pcm) {
    const secs = pcm.byteLength / 32000;
    if (stsTiming || secs < 1 || secs > 4 || Date.now() - (cfg.stsCheckedAt || 0) < 7 * 24 * 3600 * 1000) return;
    stsTiming = true;
    const ms = {};
    for (const model of tts.STS_MODELS) {
      const t0 = Date.now(); let first = 0;
      try { await tts.convertStream({ ...cfg, stsModel: model }, pcm, () => { if (!first) first = Date.now() - t0; }); ms[model] = first || Infinity; }
      catch (err) { ms[model] = Infinity; logLine(`MIVOZ voz a voz ${model}: ${err.message}`); }
    }
    const [v1, v2] = tts.STS_MODELS;
    if (Math.min(ms[v1], ms[v2]) < Infinity) {
      cfg = { ...cfg, stsModel: ms[v2] <= ms[v1] + 100 ? v2 : v1, stsCheckedAt: Date.now() }; saveConfig(); // a igual tiempo, el nuevo
      logLine(`MIVOZ voz a voz medido: ${v1} ${ms[v1]} ms · ${v2} ${ms[v2]} ms → uso ${cfg.stsModel}`);
    }
    stsTiming = false;
  }
  // «Comparar voces»: la misma frase por cada camino, para elegir de oído y no a ciegas.
  const esCfg = m => (m.kind === 'sts' ? { ...cfg, stsModel: m.model, elevenStsVoice: m.voice, elevenInstantId: '' }
    : { ...cfg, ttsLang: 'es', elevenModel: m.model, elevenVoiceId: m.voice, elevenVoicePro: false, elevenInstantId: '' });
  ipcMain.handle('compare:run', async (e, buf) => {
    await ensureClonedVoice();
    const pcm = new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength), ab = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
    const text = await engine.decode(MODELS_DIR, ab);
    const inst = cfg.elevenInstantId || cfg.elevenVoiceId, pro = cfg.elevenVoicePro ? cfg.elevenVoiceId : '';
    const [v1, v2] = tts.STS_MODELS;
    const list = [{ kind: 'sts', model: v1, voice: inst }, pro && { kind: 'sts', model: v1, voice: pro }, { kind: 'sts', model: v2, voice: inst }, pro && { kind: 'sts', model: v2, voice: pro },
      { kind: 'tts', model: 'eleven_flash_v2_5', voice: pro || inst }, { kind: 'tts', model: 'eleven_multilingual_v2', voice: inst }, { kind: 'tts', model: 'eleven_v4', voice: inst }].filter(Boolean);
    const out = [];
    for (const m of list) {
      const t0 = Date.now(), parts = []; let ms = 0;
      const on = u => { if (!ms) ms = Date.now() - t0; parts.push(Buffer.from(u)); };
      try {
        if (m.kind === 'sts') await tts.convertStream(esCfg(m), pcm, on);
        else if (text) await tts.synthesizeStream(esCfg(m), text, on, { pcm: true });
        if (!parts.length) throw new Error('sin audio');
        out.push({ ...m, ms, pcm: new Uint8Array(Buffer.concat(parts)) });
        logLine(`COMPARAR ${m.kind} ${m.model} ${m.voice === pro ? 'profesional' : 'instantáneo'}: ${ms} ms`);
      } catch (err) { logLine(`COMPARAR ${m.kind} ${m.model} ${m.voice === pro ? 'profesional' : 'instantáneo'}: no disponible (${err.message})`); }
      if (!e.sender.isDestroyed()) e.sender.send('compare:step', { done: list.indexOf(m) + 1, total: list.length });
    }
    return { text, options: out };
  });
  // En español, voz a voz: el audio de quien habla sale con la voz clonada. Si falla, se lee el texto con la misma voz.
  ipcMain.handle('voice:convert', async (e, id, buf, text, live) => {
    const send = (ch, d) => { if (!e.sender.isDestroyed()) e.sender.send(ch, { id, ...d }); };
    const t0 = Date.now(); let first = 0, how = 'voz a voz';
    const out = u => { if (!first) first = Date.now() - t0; send('voice:segAudio', { seg: 0, buf: u }); };
    send('voice:seg', { seg: 0, en: text });
    try {
      await ensureClonedVoice();
      const pcm = new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength);
      const how1 = !live && cfg.esMethod;
      if (how1 && how1.kind === 'tts' && /\p{L}{2}/u.test(text)) { how = how1.model; await tts.synthesizeStream(esCfg(how1), text, out, { pcm: true }); send('voice:segEnd', { seg: 0 }); return { en: text, msAi: 0, msFirstAudio: first, segs: 1, how }; }
      try { await tts.convertStream(how1 && how1.kind === 'sts' ? esCfg(how1) : cfg, pcm, out); if (!live && !how1) setTimeout(() => pickStsModel(pcm), 3000); }
      catch (err) {
        logLine('MIVOZ voz a voz falló: ' + err.message);
        if (live || first || !/\p{L}{2}/u.test(text)) throw err; // ya había empezado a sonar, o era una risa: no se repite
        how = 'texto'; await tts.synthesizeStream({ ...cfg, ttsLang: 'es' }, text, out, { pcm: true });
      }
      send('voice:segEnd', { seg: 0 });
      return { en: text, msAi: 0, msFirstAudio: first, segs: 1, how };
    } catch (err) { send('voice:segEnd', { seg: 0, error: err.message }); return { error: err.message, segs: 1 }; }
  });
  // Versión rápida: la IA escribe el inglés frase por frase, y cada frase se convierte en voz por pedazos
  // apenas está lista. La página recibe: voice:seg {id, seg, en} · voice:segAudio {id, seg, buf} · voice:segEnd {id, seg, error?}
  // opts (modo continuo): { prev: inglés ya dicho de la misma idea, speed: 1.0–1.2 para alcanzar si vamos atrasados, pcm: audio crudo sin huecos }
  ipcMain.handle('voice:speakStream', async (e, id, spanish, context, opts = {}) => {
    const send = (ch, d) => { if (!e.sender.isDestroyed()) e.sender.send(ch, { id, ...d }); };
    await ensureClonedVoice();
    const t0 = Date.now();
    let seg = 0, firstAudio = 0;
    const jobs = [];
    // Salida en español: se dice lo mismo, con tu voz. Si quien habla lo dijo en inglés, primero se pasa al español.
    if ((opts.lang || cfg.voiceLang) === 'es') {
      const chosen = cfg.esMethod && cfg.esMethod.kind === 'tts' ? { elevenModel: cfg.esMethod.model, elevenVoiceId: cfg.esMethod.voice, elevenVoicePro: cfg.esMethod.voice === cfg.elevenVoiceId && cfg.elevenVoicePro } : {};
      const rawCfg = { ...cfg, ...chosen, ttsLang: 'es', ...(opts.speed ? { voiceSpeed: Math.min(1.1, Math.max(0.8, (cfg.voiceSpeed || 1) * opts.speed)) } : {}), ...(opts.tone && tts.VOICE_TONES[opts.tone] ? { voiceTone2: opts.tone } : {}), ...(opts.es ? { voiceSpeed: Math.min(1.2, Math.max(0.8, opts.es.speed * (cfg.voiceSpeed || 1))), voiceStability: tts.stabilityFor(opts.es.lively) } : {}) };
      try { spanish = await toSpanish(spanish); } catch (err) { return { error: err.message, segs: 0 }; }
      send('voice:seg', { seg: 0, en: spanish });
      let bytes = 0;
      try { await tts.synthesizeStream(rawCfg, spanish, u => { bytes += u.length; if (!firstAudio) firstAudio = Date.now() - t0; send('voice:segAudio', { seg: 0, buf: u }); }, { pcm: !!opts.pcm, prevText: opts.prevText || '', nextText: opts.nextText || '' }); send('voice:segEnd', { seg: 0 }); return { en: spanish, msAi: 0, msFirstAudio: firstAudio, segs: 1, secs: opts.pcm ? bytes / 48000 : 0 }; }
      catch (err) { send('voice:segEnd', { seg: 0, error: err.message }); return { error: err.message, segs: 1 }; }
    }
    let ttsCfg = opts.speed ? { ...cfg, voiceSpeed: Math.min(1.1, Math.max(0.8, (cfg.voiceSpeed || 1) * opts.speed)) } : cfg;
    let said = String(opts.prevText || ''); // lo ya dicho en inglés, para que la entonación continúe
    if (opts.tone && require('./tts').VOICE_TONES[opts.tone]) ttsCfg = { ...ttsCfg, voiceTone2: opts.tone };
    try {
      const r = await ai.speakAsStream(cfg, spanish, context, en => {
        const n = seg++;
        send('voice:seg', { seg: n, en });
        const prevText = said;
        said = (said + ' ' + en).trim().split(/\s+/).slice(-60).join(' ');
        jobs.push(tts.synthesizeStream(ttsCfg, en, u => {
          if (!firstAudio) firstAudio = Date.now() - t0;
          send('voice:segAudio', { seg: n, buf: u });
        }, { pcm: !!opts.pcm, prevText }).then(() => send('voice:segEnd', { seg: n }), err => send('voice:segEnd', { seg: n, error: err.message })));
      }, opts.prev);
      await Promise.all(jobs);
      return { en: r.en, msAi: r.ms, msFirstAudio: firstAudio, segs: seg };
    } catch (err) {
      await Promise.all(jobs);
      return { error: err.message, segs: seg };
    }
  });
  // La voz clonada vive en tu cuenta de ElevenLabs: en otra computadora basta pegar la clave y se encuentra sola.
  // Si aparece tu voz profesional (cuando ElevenLabs termina de entrenarla), se cambia sola a esa.
  let lastVoiceCheck = 0;
  // Tu voz profesional falló (p. ej. la borraste para grabarla de nuevo): se pasa una sola vez a la instantánea
  // y se vuelve a buscar en tu cuenta, así encuentra sola la nueva profesional cuando ElevenLabs termine de entrenarla.
  tts.onRetry = status => logLine(`MIVOZ ElevenLabs respondió ${status}: reintento con tu misma voz`);
  tts.onFallback = status => logLine(`MIVOZ ⚠ este pedazo salió con la voz instantánea (ElevenLabs ${status}): puede sonar más robótico`);
  tts.onProFail = status => {
    if (!cfg.elevenVoicePro) return;
    logLine(`MIVOZ la voz profesional no respondió (${status}): uso la instantánea`);
    cfg = { ...cfg, elevenVoiceId: cfg.elevenInstantId, elevenVoicePro: false, elevenModel: '' }; saveConfig();
    lastVoiceCheck = 0;
  };
  async function ensureClonedVoice() {
    if ((cfg.ttsProvider || 'elevenlabs') !== 'elevenlabs' || !cfg.elevenKey) return;
    // Con la PRO lista en flash se revisa cada hora (por si la borraste y grabaste otra); si no, cada 10 min.
    const every = cfg.elevenVoicePro && cfg.elevenModel === 'eleven_flash_v2_5' ? 60 : 10;
    if (cfg.elevenVoiceId && Date.now() - lastVoiceCheck < every * 60 * 1000) return;
    lastVoiceCheck = Date.now();
    try {
      const v = await tts.findClonedVoice(cfg);
      if (v && ((v.stsVoice || '') !== (cfg.elevenStsVoice || '') || v.id !== cfg.elevenVoiceId || v.pro !== !!cfg.elevenVoicePro || v.model !== (cfg.elevenModel || ''))) {
        cfg = { ...cfg, elevenStsVoice: v.stsVoice || '', elevenVoiceId: v.id, elevenVoicePro: v.pro, elevenModel: v.model, elevenInstantId: v.instantId }; saveConfig();
        logLine(`MIVOZ voz a voz usa ${v.stsVoice === v.id && v.pro ? 'la profesional' : 'el clon instantáneo'}`);
        logLine(`MIVOZ voz clonada ${v.pro ? 'PROFESIONAL (' + v.model + ')' : 'instantánea'} ${v.id.slice(-4)}`);
      }
    } catch { /* sin red: se usa la voz que ya había */ }
  }
  // «Escuchar al otro en español»: lo que dice el otro, ya traducido, en una voz estándar por tus audífonos (nunca tu voz clonada).
  ipcMain.handle('voice:sayEs', async (e, id, text) => {
    const send = (ch, d) => { if (!e.sender.isDestroyed()) e.sender.send(ch, { id, ...d }); };
    const esCfg = { ...cfg, ttsLang: 'es', elevenVoiceId: cfg.esVoiceId || tts.ELEVEN_DEFAULT_VOICE, elevenVoicePro: false, elevenModel: 'eleven_flash_v2_5', voiceSpeed: 1.1 };
    try {
      await tts.synthesizeStream(esCfg, text, u => send('es:audio', { buf: u }), { pcm: true });
      send('es:end', {});
    } catch (err) { send('es:end', { error: err.message }); }
  });
  ipcMain.handle('voice:tts', async (_e, text, lang) => { await ensureClonedVoice(); return tts.synthesize(lang === 'es' ? { ...cfg, ttsLang: 'es' } : cfg, text); });
  // Guía inicial: comprueba las claves antes de guardarlas y dice si ya hay una voz clonada en la cuenta.
  ipcMain.handle('setup:check', async (_e, keys) => {
    const test = { ...cfg, ...keys }, out = { ai: '', voice: '', cloned: false };
    try { await ai.translate(test, 'Hello'); } catch (err) { out.ai = err.message; }
    if (keys.elevenKey) try { out.cloned = !!(await tts.checkKey(test)); } catch (err) { out.voice = err.message; }
    return out;
  });
  ipcMain.handle('setup:virtual-mic', () => shell.openExternal(process.platform === 'darwin' ? 'https://existential.audio/blackhole/' : 'https://vb-audio.com/Cable/'));
  ipcMain.handle('voice:clone', async (_e, buf) => {
    const voiceId = await tts.cloneVoice(cfg, tts.pcmToWav(new Int16Array(buf)));
    cfg = { ...cfg, elevenVoiceId: voiceId, elevenVoicePro: false, elevenModel: '', elevenInstantId: voiceId, elevenStsVoice: voiceId, ttsProvider: 'elevenlabs' };
    saveConfig();
    return voiceId;
  });

  // ── teleprompter en el celular ──
  const phone = new PhoneServer();
  const applyPhone = async () => {
    if (!cfg.phone) { phone.stop(); return []; }
    try { return await phone.start(); } catch (err) { return { error: err.message }; }
  };
  ipcMain.handle('phone:apply', applyPhone);
  ipcMain.on('phone:push', (_e, answer) => { if (cfg.phone) phone.push(answer); });
  app.on('will-quit', () => phone.stop());
  if (cfg.phone) applyPhone();

  ai.onHedge = () => logLine('IA lenta: se lanzó un pedido de respaldo');
  ipcMain.handle('ai:translate', (_e, text) => ai.translate(cfg, text));
  // Mantener para hablar: Option derecha (Mac) o Alt Gr (Windows), desde cualquier app. Al soltar, se envía.
  // En Mac necesita el permiso de Accesibilidad para «Electron» (se pide una sola vez).
  let holdHook = null, holdDown = false, accessAsked = false;
  function startHoldKey() {
    if (holdHook || cfg.holdKeyHook !== true || cfg.voicePTT === false) return; // desactivada por defecto: colgó la Mac
    if (process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false)) {
      if (!accessAsked) { accessAsked = true; systemPreferences.isTrustedAccessibilityClient(true); logLine('PTT tecla: falta el permiso de Accesibilidad'); }
      setTimeout(startHoldKey, 5000);
      return;
    }
    try {
      const { uIOhook, UiohookKey } = require('uiohook-napi');
      const KEYS = new Set([UiohookKey.AltRight, UiohookKey.MetaRight]); // Option derecha o Command derecho
      const send = down => { if (win && !win.isDestroyed()) win.webContents.send('ptt:hold', down); };
      uIOhook.on('keydown', e => { if (KEYS.has(e.keycode) && !holdDown) { holdDown = true; send(true); } });
      uIOhook.on('keyup', e => { if (KEYS.has(e.keycode) && holdDown) { holdDown = false; send(false); } });
      uIOhook.start();
      holdHook = uIOhook;
      logLine('PTT tecla lista: mantener Command u Option derecha');
    } catch (err) { logLine('PTT tecla error ' + err.message); }
  }
  app.on('will-quit', () => { try { if (holdHook) holdHook.stop(); } catch { /* */ } });
  ipcMain.handle('ptt:status', () => ({ ready: !!holdHook, needsPermission: process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false) }));

  // ── Consumo del mes: tokens de Claude y caracteres de voz (se guardan por mes) ──
  const month = () => new Date().toISOString().slice(0, 7);
  const bump = (key, n) => {
    const u = cfg.usage && cfg.usage.month === month() ? { ...cfg.usage } : { month: month(), claudeIn: 0, claudeOut: 0, ttsChars: 0, requests: 0 };
    u[key] = (u[key] || 0) + n;
    cfg = { ...cfg, usage: u };
    clearTimeout(bump.t); bump.t = setTimeout(saveConfig, 2000);
  };
  ai.onUsage = u => { bump('claudeIn', u.input || 0); bump('claudeOut', u.output || 0); bump('requests', 1); };
  tts.onChars = n => bump('ttsChars', n);
  ipcMain.handle('usage:get', async () => {
    const out = { usage: cfg.usage && cfg.usage.month === month() ? cfg.usage : { month: month() } };
    if (cfg.elevenKey) {
      try {
        const r = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': cfg.elevenKey }, signal: AbortSignal.timeout(8000) });
        if (r.ok) { const j = await r.json(); out.eleven = { used: j.character_count, limit: j.character_limit, tier: j.tier, reset: j.next_character_count_reset_unix }; }
        else out.eleven = { error: `ElevenLabs ${r.status}` };
      } catch (err) { out.eleven = { error: err.message }; }
    }
    return out;
  });

  // ── 🛡 Modo reunión: revisa que todo esté listo antes de una reunión real ──
  ipcMain.handle('meeting:check', async () => {
    const checks = [];
    const add = (ok, text) => checks.push({ ok, text });
    add(!!cfg.anthropicKey, cfg.anthropicKey ? 'Clave de Claude lista' : 'Falta la clave de Claude (Ajustes)');
    const ttsOk = (cfg.ttsProvider || 'elevenlabs') === 'openai' ? !!cfg.openaiKey : !!cfg.elevenKey;
    add(ttsOk, ttsOk ? 'Voz (ElevenLabs/OpenAI) lista' : 'Falta la clave de voz (Ajustes → Mi voz)');
    add(!!cfg.elevenVoicePro, cfg.elevenVoicePro ? 'Usando tu voz profesional' : 'Usando la voz instantánea (no la profesional)');
    if (process.platform === 'darwin' && beatTimer) add(true, 'Mi voz encendida: el micrófono virtual ya está en uso');
    else if (process.platform === 'darwin') {
      const r = await sysmic.useVirtual('', () => {}).catch(err => ({ ok: false, error: err.message }));
      if (r.ok) { await sysmic.restore(r.previous || '', () => {}); add(true, `Micrófono virtual «${r.virtual}» funciona`); }
      else add(false, 'Micrófono virtual: ' + (r.error || 'no disponible'));
    }
    add(!cfg.voiceRecord, cfg.voiceRecord ? 'La grabación de la conversación está activada' : 'Sin grabar la conversación');
    return checks;
  });

  // «📷 Ver pantalla»: una foto de la pantalla (JM Copilot no sale en ella) que el copiloto usa por 3 minutos.
  let screenShot = null;
  async function captureScreen() {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1568, height: 980 } });
    if (!sources.length) throw new Error('Sin permiso de grabación de pantalla.');
    const jpg = sources[0].thumbnail.toJPEG(70);
    screenShot = { b64: jpg.toString('base64'), at: Date.now() };
    logLine(`PANTALLA capturada (${Math.round(jpg.length / 1024)} KB)`);
    return { ok: true, kb: Math.round(jpg.length / 1024) };
  }
  const freshScreen = () => (screenShot && Date.now() - screenShot.at < 3 * 60 * 1000 ? screenShot.b64 : null);
  ipcMain.handle('screen:capture', () => captureScreen().catch(err => ({ ok: false, error: err.message })));
  ipcMain.handle('screen:clear', () => { screenShot = null; return true; });
  ipcMain.handle('ai:copilot', (e, id, question, context) =>
    ai.copilot(cfg, question, context, partial => { if (!e.sender.isDestroyed()) e.sender.send('ai:copilot-partial', id, partial); }, freshScreen()));
  const kbActiveNotes = strict => {
    const now = Date.now();
    // strict: para hablar con tu voz solo vale lo que tú escribiste o confirmaste (no lo aprendido sin revisar)
    const ctx = cfg.kbCtx || 'general';
    // Solo las notas del cliente activo y las de «General»
    return (cfg.kbNotes || []).filter(n => (!n.until || n.until > now) && [ctx, 'general'].includes(n.ctx || 'general')
      && (!strict || n.source !== 'meeting' || n.confirmed));
  };
  ipcMain.handle('kb:folder', () => ({ dir: kbDir(), isDefault: !cfg.kbDir }));
  ipcMain.handle('kb:openFolder', () => shell.openPath(kbDir()));
  ipcMain.handle('kb:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Carpeta para «Lo que sé»', buttonLabel: 'Usar esta carpeta', defaultPath: kbDir(), properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { dir: kbDir(), changed: false };
    const dir = r.filePaths[0];
    // Lo que ya tienes se junta con lo que haya en la carpeta nueva (por ejemplo, desde tu otra computadora).
    const mineCtx = cfg.kbContexts || [], mine = cfg.kbNotes || [];
    const next = new KbStore(dir);
    const there = next.load();
    const ctxs = [...there.contexts.map(({ id, name }) => ({ id, name }))];
    for (const c of mineCtx) if (!ctxs.some(x => x.id === c.id)) ctxs.push(c);
    const ids = new Set(there.notes.map(n => n.id));
    const notes = [...there.notes, ...mine.filter(n => !ids.has(n.id))];
    kbStore = next; cfg.kbDir = dir;
    kbSave(ctxs, notes);
    saveConfig();
    logLine('BASE carpeta cambiada a ' + dir);
    return { dir, changed: true, kbNotes: cfg.kbNotes, kbContexts: cfg.kbContexts, kbCtx: cfg.kbCtx };
  });
  ipcMain.handle('kb:answer', (_e, question, context, strict) => ai.answerFromKb(cfg, question, context, kbActiveNotes(!!strict)));
  ipcMain.handle('kb:command', (_e, command) => ai.jarvisCommand(cfg, command, kbActiveNotes(false), (cfg.kbContexts || []).map(c => c.name)));
  ipcMain.handle('kb:ask', (_e, question, context) => ai.jarvisAsk(cfg, question, kbActiveNotes(false), context));
  ipcMain.handle('kb:learn', (_e, lines) => (cfg.meetingMode ? [] : ai.learnFromConversation(cfg, lines, kbActiveNotes(false))));
  // ── «Conversar»: el asistente con tu voz ──
  let agent = null;
  // Lo «Personal» (familia, gustos) solo lo usa esta charla; en las reuniones «Responder por mí» no lo ve, salvo que elijas ese grupo.
  // Lo «Privado» (documentos, dirección, teléfonos) ni siquiera se le entrega cuando está en una llamada con otra persona.
  const agentNotes = (call, who) => { const on = kbActiveNotes(false).filter(n => !call || n.ctx !== 'privado'), ids = new Set(on.map(n => n.id)), now = Date.now(); return [...on.filter(n => !who || n.ctx !== 'personas'), ...(cfg.kbNotes || []).filter(n => (n.ctx === 'personal' || (n.ctx === 'privado' && !call) || (n.ctx === 'personas' && !who)) && !ids.has(n.id) && (!n.until || n.until > now))].map(n => (call && !who && n.ctx === 'personas' ? { ...n, text: n.text.replace(/«[^»]*»/g, '…') } : n)); }; // con un desconocido, los ejemplos de lo que le cuentas a tu gente no se entregan
  const agentStop = () => { if (agent) { agent.close(); agent = null; } engine.stop('charla'); };
  ipcMain.handle('agent:start', async (e, opts = {}) => {
    agentStop();
    if (!cfg.anthropicKey || !cfg.elevenKey) return { ok: false, error: 'Faltan las claves de Anthropic y ElevenLabs (⚙ Ajustes).' };
    const sender = e.sender, send = (ch, d) => { if (!sender.isDestroyed()) sender.send(ch, d); };
    try { await ensureModels(MODELS_DIR, text => send('stt:progress', text)); await ensureClonedVoice(); } catch (err) { return { ok: false, error: err.message }; }
    if (!cfg.elevenVoiceId) return { ok: false, error: 'Todavía no hay una voz clonada (⚙ Ajustes → Clonar mi voz).' };
    net.warm(cfg);
    agent = new (require('./agent').Agent)(() => ({ cfg, notes: agentNotes(!!opts.call, opts.call && opts.who), name: (cfg.kbMyName || 'Javier').trim() || 'Javier', call: !!opts.call, rec: !!opts.rec, who: opts.call && opts.who ? require('./agent').parsePerson(opts.who) : null, aware: !!(opts.call && opts.who && opts.aware) }), send, t => logLine('CHARLA ' + t));
    return engine.start('charla', MODELS_DIR, { guessEnd: true, passNonSpeech: true }, m => send('agent:stt', m), err => logLine('CHARLA motor: ' + err));
  });
  ipcMain.on('agent:audioIn', (_e, buf) => engine.audio('charla', buf));
  ipcMain.handle('agent:say', (_e, id, text, cue) => (agent ? agent.respond(id, text, cue) : { error: 'La conversación ya terminó.' }));
  ipcMain.on('agent:cancel', () => { if (agent) agent.cancel(); });
  ipcMain.on('agent:remember', (_e, user, reply) => { if (agent) agent.remember(user, reply); });
  ipcMain.on('agent:stop', agentStop);
  ipcMain.handle('ai:prepare', async () => {
    const prep = await ai.prepare(cfg);
    cfg = { ...cfg, prep };
    saveConfig();
    return prep;
  });

  createWindow();

  // Mostrar/ocultar la ventana desde cualquier app.
  // Pedir la respuesta ya, sin esperar la pausa del entrevistador.
  // «Dilo en español»: pulsa para empezar a hablar, vuelve a pulsar para terminar.
  // «Mi voz en inglés»: activa o pausa la interpretación de tu micrófono.
  globalShortcut.register('CommandOrControl+Alt+L', () => { if (win) win.webContents.send('hotkey:say'); });
  globalShortcut.register('CommandOrControl+Alt+V', () => { if (win) win.webContents.send('hotkey:voice'); });
  globalShortcut.register('CommandOrControl+Alt+B', () => { if (win) win.webContents.send('hotkey:ptt'); });
  globalShortcut.register('CommandOrControl+Alt+S', () => { if (win) win.webContents.send('hotkey:screen'); });
  startHoldKey();
  globalShortcut.register('CommandOrControl+Alt+K', () => { if (win) win.webContents.send('hotkey:answer'); });
  globalShortcut.register('CommandOrControl+Alt+J', () => {
    if (!win) return;
    if (win.isVisible()) win.hide(); else win.showInactive();
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
