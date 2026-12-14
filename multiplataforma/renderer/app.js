// Página principal: captura el audio de la reunión, lo manda a Deepgram, muestra subtítulos
// traducidos y pide al copiloto una respuesta cuando el entrevistador termina de hablar.
/* global TranscriptState, deepgramUrl */

const $ = id => document.getElementById(id);
let cfg = {};
let session = null;   // { stream, ctx, ws, keepAlive }
let state = new TranscriptState();
let copilotRequest = 0;

const MAX_LINES = 60;
const MIN_QUESTION_WORDS = 4;

function setStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = 'status ' + kind;
}

// ───────────── ajustes ─────────────

async function loadSources() {
  const select = $('source');
  select.innerHTML = '';
  select.add(new Option('Audio del sistema (lo que suena en tu computadora)', 'system'));
  try {
    // Pide permiso de micrófono una vez para que aparezcan los nombres de los dispositivos.
    const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
    tmp.getTracks().forEach(t => t.stop());
  } catch { /* sin permiso: se listan sin nombre */ }
  const devices = await navigator.mediaDevices.enumerateDevices();
  devices.filter(d => d.kind === 'audioinput').forEach(d => {
    select.add(new Option(`Entrada: ${d.label || 'dispositivo ' + d.deviceId.slice(0, 6)}`, d.deviceId));
  });
  select.value = [...select.options].some(o => o.value === cfg.source) ? cfg.source : 'system';
  $('sourceNote').textContent = window.jmc.platform === 'darwin'
    ? 'En Mac: «Audio del sistema» necesita macOS 14.2 o posterior y el permiso de grabación de audio. Si no funciona, instala BlackHole y elige «BlackHole 2ch».'
    : 'En Windows: «Audio del sistema» captura todo lo que suena. Si ya usas VB-Cable, también puedes elegir su entrada.';
}

async function openSettings() {
  for (const k of ['anthropicKey', 'deepgramKey', 'profile']) $(k).value = cfg[k] || '';
  for (const k of ['copilot', 'hideFromCapture', 'alwaysOnTop']) $(k).checked = !!cfg[k];
  await loadSources();
  $('settings').showModal();
}

async function saveSettings() {
  cfg = await window.jmc.setConfig({
    anthropicKey: $('anthropicKey').value.trim(),
    deepgramKey: $('deepgramKey').value.trim(),
    profile: $('profile').value,
    source: $('source').value,
    copilot: $('copilot').checked,
    hideFromCapture: $('hideFromCapture').checked,
    alwaysOnTop: $('alwaysOnTop').checked,
  });
  setStatus(session ? 'Escuchando' : 'Ajustes guardados', session ? 'live' : '');
}

// ───────────── audio → Deepgram ─────────────

async function getAudioStream() {
  const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  if (cfg.source && cfg.source !== 'system') {
    return navigator.mediaDevices.getUserMedia({ audio: { ...raw, deviceId: { exact: cfg.source } } });
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  stream.getVideoTracks().forEach(t => t.stop()); // solo interesa el audio
  if (stream.getAudioTracks().length === 0) throw new Error('El sistema no entregó audio. Revisa los permisos o usa BlackHole / VB-Cable.');
  return stream;
}

async function start() {
  if (!cfg.deepgramKey) { setStatus('Falta la clave de Deepgram (⚙ Ajustes).', 'error'); return; }
  setStatus('Conectando…');
  try {
    const stream = await getAudioStream();
    const ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    const node = new AudioWorkletNode(ctx, 'pcm-worklet');
    ctx.createMediaStreamSource(stream).connect(node);

    const ws = new WebSocket(deepgramUrl(), ['token', cfg.deepgramKey]);
    ws.binaryType = 'arraybuffer';
    node.port.onmessage = e => { if (ws.readyState === WebSocket.OPEN) ws.send(e.data); };
    ws.onopen = () => setStatus('Escuchando', 'live');
    ws.onmessage = e => { try { onDeepgram(JSON.parse(e.data)); } catch { /* mensaje no JSON */ } };
    ws.onerror = () => setStatus('Error de conexión con Deepgram (¿clave correcta?).', 'error');
    ws.onclose = ev => { if (session && session.ws === ws) { stop(); setStatus(`Deepgram cerró la conexión (${ev.code}).`, 'error'); } };
    const keepAlive = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'KeepAlive' })); }, 8000);

    session = { stream, ctx, ws, keepAlive };
    state = new TranscriptState();
    $('startBtn').textContent = 'Detener';
  } catch (err) {
    setStatus('No se pudo capturar el audio: ' + err.message, 'error');
  }
}

function stop() {
  if (!session) return;
  const s = session;
  session = null;
  clearInterval(s.keepAlive);
  try { s.ws.send(JSON.stringify({ type: 'CloseStream' })); } catch { /* ya cerrada */ }
  try { s.ws.close(); } catch { /* ya cerrada */ }
  s.stream.getTracks().forEach(t => t.stop());
  s.ctx.close();
  $('interim').textContent = '';
  $('startBtn').textContent = 'Escuchar';
  setStatus('Detenido');
}

// ───────────── subtítulos y copiloto ─────────────

function onDeepgram(msg) {
  for (const ev of state.handle(msg)) {
    if (ev.type === 'interim') $('interim').textContent = ev.text;
    else if (ev.type === 'final') { $('interim').textContent = ''; addLine(ev.text); }
    else if (ev.type === 'turn-end') maybeAskCopilot(ev.question, ev.context);
  }
}

function addLine(original) {
  const line = document.createElement('div');
  line.className = 'line';
  const orig = document.createElement('div');
  orig.className = 'orig';
  orig.textContent = original;
  const tr = document.createElement('div');
  tr.className = 'tr';
  tr.textContent = '…';
  line.append(orig, tr);
  $('lines').append(line);
  while ($('lines').children.length > MAX_LINES) $('lines').firstChild.remove();
  $('lines').scrollTop = $('lines').scrollHeight;

  window.jmc.translate(original)
    .then(es => { tr.textContent = es; })
    .catch(err => { tr.textContent = '(sin traducción: ' + err.message + ')'; });
}

function maybeAskCopilot(question, context) {
  if (!cfg.copilot) return;
  if (question.split(/\s+/).filter(Boolean).length < MIN_QUESTION_WORDS) return; // «Okay», «Thanks»…
  askCopilot(question, context);
}

async function askCopilot(question, context) {
  const id = ++copilotRequest;
  $('copilotBox').classList.remove('hidden');
  $('copilotHint').textContent = 'Copiloto pensando…';
  $('copilotEn').textContent = '';
  $('copilotEs').textContent = '';
  try {
    const r = await window.jmc.copilot(question, context);
    if (id !== copilotRequest) return; // ya llegó otra pregunta
    $('copilotHint').textContent = (r.hint ? 'Preguntaron: ' + r.hint : 'Respuesta sugerida') + ` · ${(r.ms / 1000).toFixed(1)} s`;
    $('copilotEn').textContent = r.en;
    $('copilotEs').textContent = r.es;
  } catch (err) {
    if (id !== copilotRequest) return;
    $('copilotHint').textContent = 'Copiloto no disponible';
    $('copilotEs').textContent = err.message;
  }
}

// ───────────── arranque ─────────────

window.addEventListener('DOMContentLoaded', async () => {
  cfg = await window.jmc.getConfig();
  $('startBtn').onclick = () => (session ? stop() : start());
  $('settingsBtn').onclick = openSettings;
  $('settings').addEventListener('close', () => { if ($('settings').returnValue === 'save') saveSettings(); });
  $('askForm').onsubmit = e => {
    e.preventDefault();
    const q = $('askInput').value.trim();
    if (!q) return;
    askCopilot(q, state.context.slice(-6));
    $('askInput').value = '';
  };
  if (!cfg.anthropicKey || !cfg.deepgramKey) setStatus('Primero abre ⚙ Ajustes y pega tus claves.');
});
